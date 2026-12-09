using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using BookingPlatform.IntegrationTests.Infrastructure;
using BookingPlatform.Tests.Shared;

namespace BookingPlatform.IntegrationTests;

/// <summary>
/// T39a: POST /v1/services/{serviceId}/remove (story "Owner removes a service"; R6, R8). Decisions 2026-11-29
/// (plan/tasks.md, T39a): removal archives the service (removed_at; the row and its staff links stay); its Confirmed
/// bookings that have not started, with any staff member, go through the confirm pattern and are cancelled with
/// reason ServiceRemoved; a booking in progress is not affected; removing a removed service is a 200 no-op; no
/// restore; owner only (404 only for an unknown service, else 403); the locks of the time zone change (ADR 0002). A
/// removed service is not listed, gets no slots, can't be booked, rescheduled or assigned, and getService still
/// answers. The business is in UTC; staff A and B are available 09:00-12:00 every day and perform the service
/// (60 minutes, 15-minute buffers) and another service. "Day" is three days ahead.
/// </summary>
public class ServiceRemovalTests(FrozenClockApiFixture fixture) : IClassFixture<FrozenClockApiFixture>
{
    private sealed record Shop(Guid OwnerId, Guid BusinessId, Guid ServiceId, Guid OtherServiceId, Guid StaffA, Guid UserA, Guid StaffB, Guid UserB, Guid CustomerId);

    private const string Message =
        "This service has {0} booking(s) that have not started; confirming removes it, cancels those bookings and notifies everyone affected.";

    private DateOnly Day => DateOnly.FromDateTime(fixture.Now).AddDays(3);

    private static DateTime On(DateOnly date, int hour, int minute = 0) => date.ToDateTime(new TimeOnly(hour, minute), DateTimeKind.Utc);

    private static string Iso(DateTime t) => t.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);

    private async Task<Shop> ShopAsync()
    {
        var owner = await fixture.Sql.InsertUserAsync(name: "Olive Owner");
        var business = await fixture.Sql.InsertBusinessAsync(owner);
        await fixture.Sql.ExecuteAsync("UPDATE businesses SET time_zone = 'UTC' WHERE id = @business", new { business });
        var service = await fixture.Sql.InsertServiceAsync(business, "Haircut");
        var other = await fixture.Sql.InsertServiceAsync(business, "Beard trim");

        async Task<(Guid Staff, Guid User)> StaffAsync(string name)
        {
            var user = await fixture.Sql.InsertUserAsync(name: name);
            var staff = await fixture.Sql.InsertStaffAsync(business, user);
            await fixture.Sql.AssignStaffToServiceAsync(staff, service);
            await fixture.Sql.AssignStaffToServiceAsync(staff, other);
            foreach (var day in Enum.GetNames<DayOfWeek>())
            {
                await fixture.Sql.ExecuteAsync(
                    "INSERT INTO availability_rules (id, staff_id, day_of_week, start_local, end_local) VALUES (@id, @staff, @day, '09:00', '12:00')",
                    new { id = Guid.NewGuid(), staff, day });
            }
            return (staff, user);
        }

        var a = await StaffAsync("Sam Staff");
        var b = await StaffAsync("Bea Staff");
        return new Shop(owner, business, service, other, a.Staff, a.User, b.Staff, b.User, await fixture.Sql.InsertUserAsync(name: "Cara Customer"));
    }

    /// <summary>A Confirmed one-hour booking with 15-minute buffers (version 1), of the service unless another is given.</summary>
    private async Task<Guid> BookingAsync(Shop shop, DateTime start, Guid? staffId = null, Guid? serviceId = null, bool cancelled = false)
    {
        var parameters = Sql.BookingParameters(new(shop.BusinessId, staffId ?? shop.StaffA, serviceId ?? shop.ServiceId, shop.CustomerId));
        parameters["start"] = start;
        parameters["end"] = start.AddHours(1);
        parameters["blockedStart"] = start.AddMinutes(-15);
        parameters["blockedEnd"] = start.AddMinutes(75);
        if (cancelled)
        {
            parameters["status"] = "Cancelled";
            parameters["cancelledAt"] = fixture.Now;
            parameters["cancelledBy"] = shop.CustomerId;
            parameters["reason"] = "CustomerCancelled";
        }
        await fixture.Sql.ExecuteAsync(Sql.InsertBookingSql, parameters);
        return (Guid)parameters["id"]!;
    }

    private Task<HttpResponseMessage> Remove(Guid callerId, Guid serviceId, params Guid[] confirm) =>
        confirm.Length == 0
            ? RemoveRaw(callerId, serviceId, null)
            : fixture.Api.ClientFor(callerId).PostJsonAsync($"/v1/services/{serviceId}/remove", new { confirm = new { affectedBookingIds = confirm } });

    /// <summary>POST with exactly this body (null: no body and no Content-Type).</summary>
    private Task<HttpResponseMessage> RemoveRaw(Guid callerId, Guid serviceId, string? json) =>
        fixture.Api.ClientFor(callerId).PostAsync($"/v1/services/{serviceId}/remove",
            json is null ? null : new StringContent(json, Encoding.UTF8, "application/json"));

    private Task MarkRemovedAsync(Guid serviceId, DateTime at) =>
        fixture.Sql.ExecuteAsync("UPDATE services SET removed_at = @at WHERE id = @serviceId", new { at, serviceId });

    private async Task<long> CountAsync(string sql, object parameters) => Convert.ToInt64(await fixture.Sql.ScalarAsync(sql, parameters));

    private async Task<DateTime?> RemovedAtAsync(Guid serviceId) =>
        await fixture.Sql.ScalarAsync("SELECT removed_at FROM services WHERE id = @serviceId", new { serviceId }) is DateTime t ? t : null;

    private async Task<string> StatusAsync(Guid id) => Convert.ToString(await fixture.Sql.ScalarAsync("SELECT status FROM bookings WHERE id = @id", new { id }))!;

    private static async Task<List<Guid>> AffectedAsync(HttpResponseMessage response)
    {
        var error = await Json.ErrorAsync(response, HttpStatusCode.Conflict, "ConfirmationRequired");
        Assert.Equal("R6", error.GetProperty("rule").GetString());
        return error.GetProperty("details").GetProperty("affectedBookings").EnumerateArray().Select(b => b.GetProperty("bookingId").GetGuid()).ToList();
    }

    private async Task AssertCancelledAsync(Guid id, Guid by)
    {
        var row = (await fixture.Sql.RowAsync("SELECT * FROM bookings WHERE id = @id", new { id }))!;
        Assert.Equal("Cancelled", row["status"]);
        Assert.Equal("ServiceRemoved", row["cancellation_reason"]);
        Assert.Equal(by, Guid.Parse(Convert.ToString(row["cancelled_by"])!));
        Assert.Equal(fixture.Now, (DateTime)row["cancelled_at"]!);
        Assert.Equal(2, Convert.ToInt32(row["version"]));
        Assert.Equal(1, await CountAsync("SELECT COUNT(*) FROM outbox WHERE message_group_id = @id AND event_type = 'BookingCancelled'", new { id = id.ToString() }));
        var payload = Convert.ToString(await fixture.Sql.ScalarAsync(
            "SELECT payload FROM outbox WHERE message_group_id = @id AND event_type = 'BookingCancelled'", new { id = id.ToString() }))!;
        EventSchemas.AssertValid(payload);
        var data = JsonDocument.Parse(payload).RootElement.GetProperty("data");
        Assert.Equal("ServiceRemoved", data.GetProperty("reason").GetString());
        Assert.Equal(2, data.GetProperty("bookingVersion").GetInt32());
        Assert.Equal(by, data.GetProperty("cancelledBy").GetProperty("userId").GetGuid());
        Assert.Equal("Owner", data.GetProperty("cancelledBy").GetProperty("role").GetString());
    }

    private async Task AssertUntouchedAsync(Guid id)
    {
        Assert.Equal("Confirmed", await StatusAsync(id));
        Assert.Equal(0, await CountAsync("SELECT COUNT(*) FROM outbox WHERE message_group_id = @id", new { id = id.ToString() }));
    }

    private string SlotsPath(Guid serviceId) => $"/v1/services/{serviceId}/slots?from={Day:yyyy-MM-dd}&to={Day:yyyy-MM-dd}";

    // ------------------------------------------------------------ The story

    [Fact]
    public async Task A_service_without_bookings_is_removed_unlisted_unbookable_and_still_readable()
    {
        var shop = await ShopAsync();
        var client = fixture.Api.ClientFor(shop.CustomerId);
        Assert.NotEmpty((await Json.ReadAsync(await client.GetAsync(SlotsPath(shop.ServiceId)), HttpStatusCode.OK)).GetProperty("slots").EnumerateArray());

        var body = await Json.ReadAsync(await Remove(shop.OwnerId, shop.ServiceId), HttpStatusCode.OK);

        // The ServiceDetail, with removedAt.
        Assert.Equal(shop.ServiceId, body.GetProperty("id").GetGuid());
        Assert.Equal("Haircut", body.GetProperty("name").GetString());
        Assert.Equal(fixture.Now, body.GetProperty("removedAt").GetDateTime().ToUniversalTime());
        Assert.Equal(fixture.Now, await RemovedAtAsync(shop.ServiceId));
        // Not listed; no slots; getService still answers, with removedAt (past bookings keep the name).
        var services = await Json.ReadAsync(await client.GetAsync($"/v1/businesses/{shop.BusinessId}/services"), HttpStatusCode.OK);
        Assert.Equal([shop.OtherServiceId], services.GetProperty("items").EnumerateArray().Select(s => s.GetProperty("id").GetGuid()));
        Assert.Empty((await Json.ReadAsync(await client.GetAsync(SlotsPath(shop.ServiceId)), HttpStatusCode.OK)).GetProperty("slots").EnumerateArray());
        var read = await Json.ReadAsync(await client.GetAsync($"/v1/services/{shop.ServiceId}"), HttpStatusCode.OK);
        Assert.Equal(fixture.Now, read.GetProperty("removedAt").GetDateTime().ToUniversalTime());
        // Its staff links are unused, so it lists no staff, in the removal's answer too (T39a review).
        Assert.Empty(read.GetProperty("staff").EnumerateArray());
        Assert.Empty(body.GetProperty("staff").EnumerateArray());
        // The staff links are kept (unused), but the owner's view of a member leaves the service out.
        Assert.Equal(2, await CountAsync("SELECT COUNT(*) FROM staff_services WHERE service_id = @id", new { id = shop.ServiceId }));
        var member = await Json.ReadAsync(await fixture.Api.ClientFor(shop.OwnerId).GetAsync($"/v1/staff/{shop.StaffA}"), HttpStatusCode.OK);
        Assert.Equal([shop.OtherServiceId], member.GetProperty("serviceIds").EnumerateArray().Select(e => e.GetGuid()));
        // No event for the removal itself.
        Assert.Equal(0, await CountAsync("SELECT COUNT(*) FROM outbox WHERE payload LIKE @pattern", new { pattern = $"%{shop.ServiceId}%" }));
    }

    [Fact]
    public async Task A_service_that_was_never_removed_reads_with_a_null_removedAt()
    {
        var shop = await ShopAsync();

        var read = await Json.ReadAsync(await fixture.Api.ClientFor(shop.CustomerId).GetAsync($"/v1/services/{shop.ServiceId}"), HttpStatusCode.OK);

        Assert.Equal(JsonValueKind.Null, read.GetProperty("removedAt").ValueKind);
    }

    [Fact]
    public async Task R6_a_service_with_bookings_that_have_not_started_is_warned_about_and_nothing_changes()
    {
        var shop = await ShopAsync();
        var id = await BookingAsync(shop, On(Day, 10));

        var error = await Json.ErrorAsync(await Remove(shop.OwnerId, shop.ServiceId), HttpStatusCode.Conflict, "ConfirmationRequired");

        Assert.Equal("R6", error.GetProperty("rule").GetString());
        Assert.Equal(string.Format(CultureInfo.InvariantCulture, Message, 1), error.GetProperty("message").GetString());
        var listed = Assert.Single(error.GetProperty("details").GetProperty("affectedBookings").EnumerateArray());
        Assert.Equal(id, listed.GetProperty("bookingId").GetGuid());
        Assert.Equal(shop.StaffA, listed.GetProperty("staffId").GetGuid());
        Assert.Equal(Iso(On(Day, 10)), listed.GetProperty("startUtc").GetString());
        Assert.Equal(Iso(On(Day, 11)), listed.GetProperty("endUtc").GetString());
        Assert.Null(await RemovedAtAsync(shop.ServiceId));
        await AssertUntouchedAsync(id);
    }

    [Fact]
    public async Task R6_on_confirmation_the_service_is_removed_and_its_bookings_with_any_staff_cancelled_and_notified()
    {
        var shop = await ShopAsync();
        var withA = await BookingAsync(shop, On(Day, 10));
        var withB = await BookingAsync(shop, On(Day, 9), staffId: shop.StaffB);

        Assert.Equal([withB, withA], await AffectedAsync(await Remove(shop.OwnerId, shop.ServiceId)));
        var body = await Json.ReadAsync(await Remove(shop.OwnerId, shop.ServiceId, withA, withB), HttpStatusCode.OK);

        Assert.Equal(fixture.Now, body.GetProperty("removedAt").GetDateTime().ToUniversalTime());
        await AssertCancelledAsync(withA, shop.OwnerId);
        await AssertCancelledAsync(withB, shop.OwnerId);
    }

    // ------------------------------------------------------------ Which bookings are affected

    [Fact]
    public async Task R6_bookings_that_have_started_of_other_services_or_cancelled_are_not_affected()
    {
        var shop = await ShopAsync();
        var past = await BookingAsync(shop, fixture.Now.AddDays(-2));
        var inProgress = await BookingAsync(shop, fixture.Now.AddMinutes(-30));
        var startingNow = await BookingAsync(shop, fixture.Now); // has started
        await BookingAsync(shop, On(Day, 10), cancelled: true);
        var otherService = await BookingAsync(shop, On(Day, 10), serviceId: shop.OtherServiceId);

        await Json.ReadAsync(await Remove(shop.OwnerId, shop.ServiceId), HttpStatusCode.OK);

        foreach (var id in new[] { past, inProgress, startingNow, otherService }) await AssertUntouchedAsync(id);
    }

    [Fact]
    public async Task R6_every_booking_that_has_not_started_is_listed_by_start_however_far_ahead_and_the_window_does_not_apply()
    {
        var shop = await ShopAsync();
        var farAhead = await BookingAsync(shop, On(Day.AddYears(2), 10));
        var soon = await BookingAsync(shop, fixture.Now.AddHours(2)); // inside the 24-hour R4 window
        var mid = await BookingAsync(shop, On(Day, 10), staffId: shop.StaffB);

        Assert.Equal([soon, mid, farAhead], await AffectedAsync(await Remove(shop.OwnerId, shop.ServiceId)));
        await Json.ReadAsync(await Remove(shop.OwnerId, shop.ServiceId, farAhead, mid, soon), HttpStatusCode.OK);

        foreach (var id in new[] { soon, mid, farAhead }) await AssertCancelledAsync(id, shop.OwnerId);
    }

    [Fact]
    public async Task R6_a_booking_with_a_removed_staff_member_is_cancelled_too()
    {
        var shop = await ShopAsync();
        var id = await BookingAsync(shop, On(Day, 10));
        await fixture.Sql.RemoveStaffAsync(shop.StaffA);

        Assert.Equal([id], await AffectedAsync(await Remove(shop.OwnerId, shop.ServiceId)));
        await Json.ReadAsync(await Remove(shop.OwnerId, shop.ServiceId, id), HttpStatusCode.OK);

        await AssertCancelledAsync(id, shop.OwnerId);
    }

    [Fact]
    public async Task The_returned_removedAt_is_the_stored_one_to_the_microsecond()
    {
        var shop = await ShopAsync();
        fixture.Clock.Advance(TimeSpan.FromTicks(15)); // 1.5 µs past the frozen second
        try
        {
            var body = await Json.ReadAsync(await Remove(shop.OwnerId, shop.ServiceId), HttpStatusCode.OK);

            var stored = await RemovedAtAsync(shop.ServiceId);
            Assert.Equal(fixture.Now.AddTicks(-5), stored);
            Assert.Equal(stored, body.GetProperty("removedAt").GetDateTime().ToUniversalTime());
        }
        finally
        {
            fixture.Clock.Advance(TimeSpan.FromTicks(-15));
        }
    }

    [Fact]
    public async Task Removing_a_removed_service_is_a_200_no_op()
    {
        var shop = await ShopAsync();
        var removedAt = fixture.Now.AddDays(-1);
        await MarkRemovedAsync(shop.ServiceId, removedAt);

        var body = await Json.ReadAsync(await Remove(shop.OwnerId, shop.ServiceId, Guid.NewGuid()), HttpStatusCode.OK);

        Assert.Equal(removedAt, body.GetProperty("removedAt").GetDateTime().ToUniversalTime());
        Assert.Equal(removedAt, await RemovedAtAsync(shop.ServiceId));
    }

    // ------------------------------------------------------------ The confirm pattern

    [Fact]
    public async Task R6_a_confirmation_that_no_longer_matches_is_asked_again_and_nothing_changes()
    {
        var shop = await ShopAsync();
        var first = await BookingAsync(shop, On(Day, 9));
        var second = await BookingAsync(shop, On(Day, 11));

        Assert.Equal([first, second], await AffectedAsync(await Remove(shop.OwnerId, shop.ServiceId, first)));
        Assert.Equal([first, second], await AffectedAsync(await Remove(shop.OwnerId, shop.ServiceId, first, second, Guid.NewGuid())));

        Assert.Null(await RemovedAtAsync(shop.ServiceId));
        await AssertUntouchedAsync(first);
    }

    [Fact]
    public async Task R6_a_confirmation_no_longer_needed_goes_ahead()
    {
        var shop = await ShopAsync();
        var id = await BookingAsync(shop, On(Day, 10), cancelled: true);

        await Json.ReadAsync(await Remove(shop.OwnerId, shop.ServiceId, id), HttpStatusCode.OK);
        Assert.Equal(fixture.Now, await RemovedAtAsync(shop.ServiceId));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("{}")]
    public async Task The_body_is_optional(string? json)
    {
        var shop = await ShopAsync();

        await Json.ReadAsync(await RemoveRaw(shop.OwnerId, shop.ServiceId, json), HttpStatusCode.OK);
        Assert.Equal(fixture.Now, await RemovedAtAsync(shop.ServiceId));
    }

    [Theory]
    [InlineData("""{"confirm":{"affectedBookingIds":[]}}""", "confirm")]
    [InlineData("""{"confirm":{}}""", "confirm")]
    [InlineData("""{"reason":"x"}""", "")]
    [InlineData("[]", "")]
    public async Task An_invalid_body_is_400_and_nothing_changes(string json, string field)
    {
        var shop = await ShopAsync();

        var error = await Json.ErrorAsync(await RemoveRaw(shop.OwnerId, shop.ServiceId, json), HttpStatusCode.BadRequest, "ValidationFailed");

        Assert.Contains(Json.FieldNames(error), f => f.StartsWith(field, StringComparison.OrdinalIgnoreCase));
        Assert.Null(await RemovedAtAsync(shop.ServiceId));
    }

    // ------------------------------------------------------------ Access (specs/07-nfr.md)

    [Fact]
    public async Task An_unknown_service_is_404()
    {
        var shop = await ShopAsync();

        await Json.ErrorAsync(await Remove(shop.OwnerId, Guid.NewGuid()), HttpStatusCode.NotFound, "NotFound");
    }

    [Fact]
    public async Task Only_the_owner_may_remove_a_service_and_nobody_else_sees_the_affected_bookings()
    {
        var shop = await ShopAsync();
        var id = await BookingAsync(shop, On(Day, 10));
        var otherOwner = await fixture.Sql.InsertUserAsync();
        await fixture.Sql.InsertBusinessAsync(otherOwner);
        var admin = await fixture.Sql.InsertAdminUserAsync();

        foreach (var caller in new[] { shop.UserA, shop.UserB, shop.CustomerId, otherOwner, admin })
        {
            var response = await Remove(caller, shop.ServiceId);
            var text = await response.Content.ReadAsStringAsync();
            await Json.ErrorAsync(response, HttpStatusCode.Forbidden, "Forbidden");
            Assert.DoesNotContain(id.ToString(), text, StringComparison.OrdinalIgnoreCase);
        }
        Assert.Null(await RemovedAtAsync(shop.ServiceId));
        await AssertUntouchedAsync(id);
    }

    // ------------------------------------------------------------ A removed service elsewhere

    [Fact]
    public async Task R8_a_removed_service_can_not_be_booked()
    {
        var shop = await ShopAsync();
        await MarkRemovedAsync(shop.ServiceId, fixture.Now);

        var response = await fixture.Api.ClientFor(shop.CustomerId).PostJsonAsync("/v1/bookings",
            new { serviceId = shop.ServiceId, staffId = shop.StaffA, startUtc = Iso(On(Day, 10)) });

        await Json.ErrorAsync(response, HttpStatusCode.UnprocessableEntity, "SlotUnavailable");
        Assert.Equal(0, await CountAsync("SELECT COUNT(*) FROM bookings WHERE service_id = @id", new { id = shop.ServiceId }));
    }

    [Fact]
    public async Task R8_a_booking_of_a_removed_service_can_not_be_moved()
    {
        var shop = await ShopAsync();
        var id = await BookingAsync(shop, On(Day, 9));
        await MarkRemovedAsync(shop.ServiceId, fixture.Now); // as if it had been left behind

        var response = await fixture.Api.ClientFor(shop.OwnerId).PostJsonAsync($"/v1/bookings/{id}/reschedule", new { startUtc = Iso(On(Day, 10)) });

        await Json.ErrorAsync(response, HttpStatusCode.UnprocessableEntity, "SlotUnavailable");
        Assert.Equal(On(Day, 9), (DateTime)(await fixture.Sql.ScalarAsync("SELECT start_utc FROM bookings WHERE id = @id", new { id }))!);
    }

    [Fact]
    public async Task A_removed_service_can_not_be_assigned_to_staff()
    {
        var shop = await ShopAsync();
        await MarkRemovedAsync(shop.ServiceId, fixture.Now);

        var error = await Json.ErrorAsync(await fixture.Api.ClientFor(shop.OwnerId).PutAsync($"/v1/staff/{shop.StaffA}/services",
            Json.Body(JsonSerializer.Serialize(new { serviceIds = new[] { shop.OtherServiceId, shop.ServiceId } }))), HttpStatusCode.BadRequest, "ValidationFailed");

        Assert.Contains("serviceIds", Json.FieldNames(error));
    }

    [Fact]
    public async Task A_removed_service_can_still_be_edited()
    {
        var shop = await ShopAsync();
        await MarkRemovedAsync(shop.ServiceId, fixture.Now);

        var body = await Json.ReadAsync(await fixture.Api.ClientFor(shop.OwnerId).PatchAsync($"/v1/services/{shop.ServiceId}",
            Json.Body("""{"name":"Old haircut"}""")), HttpStatusCode.OK);

        Assert.Equal("Old haircut", body.GetProperty("name").GetString());
        Assert.Equal(fixture.Now, body.GetProperty("removedAt").GetDateTime().ToUniversalTime());
    }

    // ------------------------------------------------------------ Locks (ADR 0002)

    [Fact]
    public async Task ADR0002_the_owner_row_is_taken_before_the_business_row()
    {
        var shop = await ShopAsync();
        Task<HttpResponseMessage> request;

        await using (var held = await fixture.Sql.LockUserRowAsync(shop.OwnerId))
        {
            request = Remove(shop.OwnerId, shop.ServiceId);
            await fixture.Sql.WaitForLockWaitAsync("users");
            await using var probe = await fixture.Sql.BeginTransactionAsync();
            await probe.ExecuteAsync("SELECT id FROM businesses WHERE id = @id FOR UPDATE NOWAIT", new { id = shop.BusinessId });
        }

        await Json.ReadAsync(await request, HttpStatusCode.OK);
    }

    [Fact]
    public async Task ADR0002_the_business_row_is_taken_before_any_staff_row()
    {
        var shop = await ShopAsync();
        Task<HttpResponseMessage> request;

        await using (var held = await fixture.Sql.LockRowAsync("businesses", shop.BusinessId))
        {
            request = Remove(shop.OwnerId, shop.ServiceId);
            await fixture.Sql.WaitForLockWaitAsync("businesses");
            await using var probe = await fixture.Sql.BeginTransactionAsync();
            await probe.ExecuteAsync("SELECT id FROM staff WHERE business_id = @id FOR UPDATE NOWAIT", new { id = shop.BusinessId });
        }

        await Json.ReadAsync(await request, HttpStatusCode.OK);
    }

    [Fact]
    public async Task ADR0002_every_staff_row_of_the_business_is_locked_even_one_not_assigned()
    {
        var shop = await ShopAsync();
        var unassigned = await fixture.Sql.InsertStaffAsync(shop.BusinessId);
        Task<HttpResponseMessage> request;

        await using (var held = await fixture.Sql.LockRowAsync("staff", unassigned))
        {
            request = Remove(shop.OwnerId, shop.ServiceId);
            await fixture.Sql.WaitForLockWaitAsync("staff");
            Assert.Null(await RemovedAtAsync(shop.ServiceId));
        }

        await Json.ReadAsync(await request, HttpStatusCode.OK);
    }

    [Fact]
    public async Task R6_the_affected_set_is_worked_out_again_under_the_staff_locks()
    {
        var shop = await ShopAsync();
        var shown = await BookingAsync(shop, On(Day, 9));
        Task<HttpResponseMessage> request;
        var sneaked = Guid.NewGuid();

        await using (var held = await fixture.Sql.LockRowAsync("staff", shop.StaffB))
        {
            request = Remove(shop.OwnerId, shop.ServiceId, shown);
            await fixture.Sql.WaitForLockWaitAsync("staff");
            await held.ExecuteAsync(Sql.InsertBookingSql, new
            {
                id = sneaked,
                staff = shop.StaffB,
                service = shop.ServiceId,
                customer = shop.CustomerId,
                start = On(Day, 11),
                end = On(Day, 12),
                blockedStart = On(Day, 10, 45),
                blockedEnd = On(Day, 12, 15),
                status = "Confirmed",
                now = fixture.Now,
                cancelledAt = (DateTime?)null,
                cancelledBy = (Guid?)null,
                reason = (string?)null,
            });
            await held.CommitAsync();
        }

        Assert.Equal([shown, sneaked], await AffectedAsync(await request));
        Assert.Null(await RemovedAtAsync(shop.ServiceId));
    }

    [Fact]
    public async Task R6_a_booking_waiting_on_the_staff_lock_is_refused_once_the_removal_commits()
    {
        // The removal relies on booking creation reading the service under the staff lock, so no Confirmed future
        // booking can be left with a removed service.
        var shop = await ShopAsync();
        Task<HttpResponseMessage> pending;

        await using (var held = await fixture.Sql.LockRowAsync("staff", shop.StaffA))
        {
            pending = fixture.Api.ClientFor(shop.CustomerId).PostJsonAsync("/v1/bookings",
                new { serviceId = shop.ServiceId, staffId = shop.StaffA, startUtc = Iso(On(Day, 10)) });
            await fixture.Sql.WaitForLockWaitAsync("staff");
            await held.ExecuteAsync("UPDATE services SET removed_at = @now WHERE id = @id", new { now = fixture.Now, id = shop.ServiceId });
            await held.CommitAsync();
        }

        await Json.ErrorAsync(await pending, HttpStatusCode.UnprocessableEntity, "SlotUnavailable");
        Assert.Equal(0, await CountAsync("SELECT COUNT(*) FROM bookings WHERE service_id = @id", new { id = shop.ServiceId }));
    }

    [Fact]
    public async Task R6_a_reschedule_waiting_on_the_staff_lock_is_refused_once_the_removal_commits()
    {
        var shop = await ShopAsync();
        var id = await BookingAsync(shop, On(Day, 9));
        Task<HttpResponseMessage> pending;

        await using (var held = await fixture.Sql.LockRowAsync("staff", shop.StaffA))
        {
            pending = fixture.Api.ClientFor(shop.OwnerId).PostJsonAsync($"/v1/bookings/{id}/reschedule", new { startUtc = Iso(On(Day, 10)) });
            await fixture.Sql.WaitForLockWaitAsync("staff");
            await held.ExecuteAsync("UPDATE services SET removed_at = @now WHERE id = @id", new { now = fixture.Now, id = shop.ServiceId });
            await held.CommitAsync();
        }

        await Json.ErrorAsync(await pending, HttpStatusCode.UnprocessableEntity, "SlotUnavailable");
        Assert.Equal(On(Day, 9), (DateTime)(await fixture.Sql.ScalarAsync("SELECT start_utc FROM bookings WHERE id = @id", new { id }))!);
    }

    [Fact]
    public async Task A_removal_committed_while_another_waited_makes_the_second_a_no_op()
    {
        var shop = await ShopAsync();
        Task<HttpResponseMessage> request;

        await using (var held = await fixture.Sql.LockRowAsync("businesses", shop.BusinessId))
        {
            request = Remove(shop.OwnerId, shop.ServiceId);
            await fixture.Sql.WaitForLockWaitAsync("businesses");
            await held.ExecuteAsync("UPDATE services SET removed_at = @at WHERE id = @id", new { at = fixture.Now.AddMinutes(-1), id = shop.ServiceId });
            await held.CommitAsync();
        }

        var body = await Json.ReadAsync(await request, HttpStatusCode.OK);
        Assert.Equal(fixture.Now.AddMinutes(-1), body.GetProperty("removedAt").GetDateTime().ToUniversalTime());
    }
}
