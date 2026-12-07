using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Qvizz.Data.Migrations
{
    /// <inheritdoc />
    public partial class Cheers : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "CheersJson",
                table: "games",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CheersJson",
                table: "games");
        }
    }
}
