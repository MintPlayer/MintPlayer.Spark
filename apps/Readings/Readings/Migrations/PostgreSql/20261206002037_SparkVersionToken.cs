using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Readings.Migrations.PostgreSql;

/// <inheritdoc />
public partial class _20261206002037_SparkVersionToken : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<long>(
            name: "SparkVersion",
            table: "SparkMigrationRecords",
            type: "bigint",
            nullable: false,
            defaultValue: 0L);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "SparkVersion",
            table: "SparkMigrationRecords");
    }
}
