using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Readings.Migrations.PostgreSql;

/// <inheritdoc />
public partial class _20270102170845_SignInSessions : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "SignInSessions",
            columns: table => new
            {
                Id = table.Column<string>(type: "character varying(450)", maxLength: 450, nullable: false, collation: "C"),
                UserId = table.Column<string>(type: "text", nullable: false, collation: "spark_ignore_case"),
                StartedWith = table.Column<string>(type: "text", nullable: true, collation: "spark_ignore_case"),
                CreatedAtUtc = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                ExpiresAtUtc = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                SparkChangeStamp = table.Column<ulong>(type: "xid8", nullable: false, defaultValueSql: "pg_current_xact_id()"),
                SparkExpiresAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                Version = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SignInSessions", x => x.Id);
            });

        migrationBuilder.CreateIndex(
            name: "IX_SignInSessions_SparkChangeStamp",
            table: "SignInSessions",
            column: "SparkChangeStamp");

        migrationBuilder.CreateIndex(
            name: "IX_SignInSessions_SparkExpiresAt",
            table: "SignInSessions",
            column: "SparkExpiresAt");

        migrationBuilder.Sql("CREATE TRIGGER spark_change_stamp BEFORE INSERT OR UPDATE ON \"SignInSessions\" FOR EACH ROW EXECUTE FUNCTION spark.set_change_stamp();");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "SignInSessions");
    }
}
