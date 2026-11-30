using System.Net;
using System.Text.Json;
using BookingPlatform.IntegrationTests.Infrastructure;

namespace BookingPlatform.IntegrationTests;

/// <summary>
/// T42: GET /v1/admin/owners (decided 2026-11-30), so an admin can find an owner whose invite to
/// resend (resendInvite takes a userId). Admin only (specs/07-nfr.md); every business with its
/// owner, newest first (created_at, then id), paged with the cursor pattern decided 2026-11-19.
/// </summary>
public class AdminOwnersListTests(ApiFixture fixture) : IClassFixture<ApiFixture>
{
    private const string Path = "/v1/admin/owners";

    private async Task<HttpClient> AdminAsync() => fixture.Api.ClientFor(await fixture.Sql.InsertAdminUserAsync());

    /// <summary>A business created at <paramref name="createdAt"/>, owned by a new account.</summary>
    private async Task<(Guid BusinessId, Guid OwnerId, string Email)> InsertOwnerAsync(
        DateTime createdAt, string businessName, string ownerName, string? passwordHash)
    {
        var email = ApiFixture.NewEmail();
        var owner = await fixture.Sql.InsertUserAsync(email, passwordHash, ownerName);
        var id = Guid.NewGuid();
        await fixture.Sql.ExecuteAsync(
            "INSERT INTO businesses (id, name, owner_user_id, time_zone, created_at) VALUES (@id, @businessName, @owner, 'Europe/London', @createdAt)",
            new { id, businessName, owner, createdAt });
        return (id, owner, email);
    }

    private static async Task<JsonElement> PageAsync(HttpClient client, string query = "") =>
        await Json.ReadAsync(await client.GetAsync(Path + query), HttpStatusCode.OK);

    [Fact]
    public async Task Lists_each_business_with_its_owner_newest_first_then_by_id_descending()
    {
        // Later than any other business in this class's database, so these three come first.
        var older = await InsertOwnerAsync(new DateTime(2030, 1, 1, 9, 0, 0, DateTimeKind.Utc), "Older Cuts", "Olive Owner", "not-a-real-hash");
        var tieA = await InsertOwnerAsync(new DateTime(2030, 1, 2, 9, 0, 0, DateTimeKind.Utc), "Tie A", "Pat Pending", passwordHash: null);
        var tieB = await InsertOwnerAsync(new DateTime(2030, 1, 2, 9, 0, 0, DateTimeKind.Utc), "Tie B", "Quinn Owner", "not-a-real-hash");
        var (first, second) = string.CompareOrdinal(tieA.BusinessId.ToString(), tieB.BusinessId.ToString()) > 0 ? (tieA, tieB) : (tieB, tieA);

        var items = (await PageAsync(await AdminAsync(), "?limit=3")).GetProperty("items").EnumerateArray().ToList();

        Assert.Equal([first.BusinessId, second.BusinessId, older.BusinessId], items.Select(i => Guid.Parse(i.GetProperty("businessId").GetString()!)));
        var pending = items.Single(i => i.GetProperty("businessId").GetString() == tieA.BusinessId.ToString());
        Assert.Equal("Tie A", pending.GetProperty("businessName").GetString());
        Assert.Equal(tieA.OwnerId.ToString(), pending.GetProperty("ownerUserId").GetString());
        Assert.Equal("Pat Pending", pending.GetProperty("ownerName").GetString());
        Assert.Equal(tieA.Email, pending.GetProperty("ownerEmail").GetString());
        Assert.True(pending.GetProperty("invitePending").GetBoolean()); // no password yet
        Assert.False(items[2].GetProperty("invitePending").GetBoolean());
        Assert.Equal(6, pending.EnumerateObject().Count()); // nothing else about the business or account
    }

    [Fact]
    public async Task Pages_follow_the_cursor_until_it_is_null_without_repeats()
    {
        var admin = await AdminAsync();
        for (var i = 0; i < 3; i++)
            await InsertOwnerAsync(Sql.Now.AddDays(-1), $"Business {i}", "Same Time", "not-a-real-hash"); // a tie the id breaks

        var seen = new List<string>();
        string? cursor = null;
        var pages = 0;
        do
        {
            Assert.True(++pages < 50, "the cursor never reached the last page");
            var page = await PageAsync(admin, "?limit=2" + (cursor is null ? "" : "&cursor=" + Uri.EscapeDataString(cursor)));
            seen.AddRange(page.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("businessId").GetString()!));
            cursor = page.GetProperty("nextCursor").GetString();
        } while (cursor is not null);

        var all = Convert.ToInt64(await fixture.Sql.ScalarAsync("SELECT COUNT(*) FROM businesses", new { }));
        Assert.Equal(all, seen.Count);
        Assert.Equal(seen.Count, seen.Distinct().Count());
    }

    [Fact]
    public async Task A_cursor_from_another_kind_of_list_is_refused()
    {
        // A (name, id) cursor, as listStaff and listServices return.
        var nameIdCursor = Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(new { n = "x", i = Guid.NewGuid() }))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');

        await Json.ErrorAsync(await (await AdminAsync()).GetAsync(Path + "?cursor=" + nameIdCursor), HttpStatusCode.BadRequest, "ValidationFailed");
        await Json.ErrorAsync(await (await AdminAsync()).GetAsync(Path + "?limit=0"), HttpStatusCode.BadRequest, "ValidationFailed");
    }

    [Fact]
    public async Task Non_admin_gets_403_Forbidden_even_an_owner()
    {
        // specs/07-nfr.md: admin is only a platform_admins row.
        var customer = await fixture.Sql.InsertUserAsync(passwordHash: "not-a-real-hash");
        var owner = await fixture.Sql.InsertUserAsync(passwordHash: "not-a-real-hash");
        await fixture.Sql.InsertBusinessAsync(owner);

        await Json.ErrorAsync(await fixture.Api.ClientFor(customer).GetAsync(Path), HttpStatusCode.Forbidden, "Forbidden");
        await Json.ErrorAsync(await fixture.Api.ClientFor(owner).GetAsync(Path), HttpStatusCode.Forbidden, "Forbidden");
    }

    [Fact]
    public async Task Without_a_token_the_request_gets_401()
    {
        await Json.ErrorAsync(await fixture.Api.CreateClient().GetAsync(Path), HttpStatusCode.Unauthorized, "Unauthenticated");
    }

    [Fact]
    public async Task An_owner_created_through_the_API_is_listed_and_its_invite_can_be_resent_by_id()
    {
        // The point of the list (T42): createOwner's answer has no owner id, the list does.
        var admin = await AdminAsync();
        var email = ApiFixture.NewEmail();
        var created = await Json.ReadAsync(await admin.PostJsonAsync(Path,
            new { ownerName = "New Owner", ownerEmail = email, businessName = "Fresh Cuts", businessTimeZone = "Europe/London" }), HttpStatusCode.Created);

        var row = (await PageAsync(admin, "?limit=200")).GetProperty("items").EnumerateArray()
            .Single(i => i.GetProperty("businessId").GetString() == created.GetProperty("id").GetString());
        Assert.Equal(email, row.GetProperty("ownerEmail").GetString());
        Assert.True(row.GetProperty("invitePending").GetBoolean());

        var resend = await admin.PostAsync($"/v1/users/{row.GetProperty("ownerUserId").GetString()}/resend-invite", null);
        Assert.Equal(HttpStatusCode.NoContent, resend.StatusCode);
    }
}
