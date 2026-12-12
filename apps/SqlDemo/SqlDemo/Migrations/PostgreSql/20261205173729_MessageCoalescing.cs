using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SqlDemo.Migrations.PostgreSql;

/// <inheritdoc />
public partial class _20261205173729_MessageCoalescing : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("DROP VIEW \"SparkMessages_ByState\";");

        migrationBuilder.AddColumn<string>(
            name: "CoalesceKey",
            table: "SparkMessages",
            type: "text",
            nullable: true,
            collation: "spark_ignore_case");

        migrationBuilder.AddColumn<string>(
            name: "SupersededBy",
            table: "SparkMessages",
            type: "text",
            nullable: true,
            collation: "spark_ignore_case");

        migrationBuilder.Sql("CREATE VIEW \"SparkMessages_ByState\" AS\nSELECT s.\"Id\", s.\"QueueName\", s.\"Status\", s.\"Priority\", s.\"Expedite\", s.\"QueuedAtUtc\", s.\"CreatedAtUtc\", s.\"NextAttemptAtUtc\", s.\"WakeUp\", s.\"ClaimExpiresAtUtc\", s.\"CoalesceKey\"\nFROM \"SparkMessages\" AS s;");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("DROP VIEW \"SparkMessages_ByState\";");

        migrationBuilder.DropColumn(
            name: "CoalesceKey",
            table: "SparkMessages");

        migrationBuilder.DropColumn(
            name: "SupersededBy",
            table: "SparkMessages");

        migrationBuilder.Sql("CREATE VIEW \"SparkMessages_ByState\" AS\nSELECT s.\"Id\", s.\"QueueName\", s.\"Status\", s.\"Priority\", s.\"Expedite\", s.\"QueuedAtUtc\", s.\"CreatedAtUtc\", s.\"NextAttemptAtUtc\", s.\"WakeUp\", s.\"ClaimExpiresAtUtc\"\nFROM \"SparkMessages\" AS s;");
    }
}
