using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace BookingPlatform.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class ServiceRemovedAt : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "removed_at",
                table: "services",
                type: "datetime(6)",
                nullable: true);

            migrationBuilder.AlterColumn<string>(
                name: "cancellation_reason",
                table: "bookings",
                type: "enum('CustomerCancelled','BusinessCancelled','TimeOff','AvailabilityChanged','StaffRemoved','ServiceRemoved')",
                nullable: true,
                oldClrType: typeof(string),
                oldType: "enum('CustomerCancelled','BusinessCancelled','TimeOff','AvailabilityChanged','StaffRemoved')",
                oldNullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Shrinking the enum fails while any booking has the reason ServiceRemoved; cancel-reason data would have to
            // be changed by hand first (T39a).
            migrationBuilder.DropColumn(
                name: "removed_at",
                table: "services");

            migrationBuilder.AlterColumn<string>(
                name: "cancellation_reason",
                table: "bookings",
                type: "enum('CustomerCancelled','BusinessCancelled','TimeOff','AvailabilityChanged','StaffRemoved')",
                nullable: true,
                oldClrType: typeof(string),
                oldType: "enum('CustomerCancelled','BusinessCancelled','TimeOff','AvailabilityChanged','StaffRemoved','ServiceRemoved')",
                oldNullable: true);
        }
    }
}
