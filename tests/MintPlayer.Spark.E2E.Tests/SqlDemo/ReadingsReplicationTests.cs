using System.Diagnostics;
using System.Net;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Client;
using MintPlayer.Spark.Client.Authorization;
using MintPlayer.Spark.E2E.Tests._Infrastructure;

namespace MintPlayer.Spark.E2E.Tests.SqlDemo;

/// <summary>
/// #756 M2b (PRD D11, A10): replication between two apps on PostgreSQL, with the registry on PostgreSQL too. SqlDemo owns
/// the authors; Readings keeps a copy, may change an author's country, and may not delete one (SqlDemo's security.json,
/// group <c>Module:Readings</c>). Each test uses an author of its own.
/// </summary>
[Collection(SqlDemoE2ECollection.Name)]
public class ReadingsReplicationTests
{
    private static readonly TimeSpan Bound = TimeSpan.FromSeconds(30);

    private readonly SqlDemoE2ECollectionFixture fixture;
    public ReadingsReplicationTests(SqlDemoE2ECollectionFixture fixture) => this.fixture = fixture;

    [Fact]
    public async Task An_author_created_in_SqlDemo_is_copied_to_Readings()
    {
        var name = $"Gabriela {Run()}";
        var id = await CreateSqlDemoAuthorAsync(name, "Chile");

        using var anonymous = fixture.Readings.NewClient();
        var row = await EventuallyAsync(
            async () => (await anonymous.ExecuteQueryAsync(ReadingsTestHost.GetAuthorsQueryId, take: 500)).Items.SingleOrDefault(i => i.Id == id),
            row => row is not null,
            $"the copy of {id} in Readings' author list");
        Cell(row!, "Name").Should().Be(name);
        Cell(row!, "Country").Should().Be("Chile");
    }

    [Fact]
    public async Task A_country_changed_in_Readings_reaches_SqlDemo_and_stays_on_the_copy()
    {
        var id = await CreateSqlDemoAuthorAsync($"Pablo {Run()}", "Chile");
        using var readings = await ReadingsAdminAsync();
        await WaitForCopyAsync(readings, id);

        await readings.EditAsync(ReadingsTestHost.AuthorTypeId, id, "Country", "Spain");

        using var sqlDemo = await SqlDemoAdminAsync();
        await EventuallyAsync(
            async () => (await TryLoadAsync(sqlDemo, SqlDemoTestHost.AuthorTypeId, id))?["Country"].Value?.ToString(),
            country => country == "Spain",
            $"SqlDemo's author {id} to take the change made in Readings");

        // SqlDemo's push of its own row brings the same value back: the copy keeps it, and carries no refusal.
        var copy = await LoadAsync(readings, ReadingsTestHost.AuthorTypeId, id);
        copy["Country"].Value?.ToString().Should().Be("Spain");
        var (status, body) = await readings.LoadRawAsync(ReadingsTestHost.AuthorTypeId, id);
        status.Should().Be(200);
        body.TryGetProperty("notifications", out _).Should().BeFalse("SqlDemo took the change, so no refusal is shown");
    }

    [Fact]
    public async Task A_copy_deleted_in_Readings_is_refused_by_SqlDemo_and_comes_back_with_a_warning()
    {
        var name = $"Isabel {Run()}";
        var id = await CreateSqlDemoAuthorAsync(name, "Chile");
        using var readings = await ReadingsAdminAsync();
        await WaitForCopyAsync(readings, id);

        // Readings' own security.json lets its administrators delete a copy; SqlDemo grants Readings no Delete.
        await readings.DeleteAsLoadedAsync(ReadingsTestHost.AuthorTypeId, id);

        // Read raw: a page notification is output only, so the typed client leaves it out (PersistentObject.Notifications).
        var warnings = await EventuallyAsync(
            async () => await readings.LoadRawAsync(ReadingsTestHost.AuthorTypeId, id) is (200, var body)
                && body.TryGetProperty("notifications", out var list)
                    ? list.EnumerateArray().Select(n => n.GetProperty("message").GetProperty("en").GetString()).ToList()
                    : null,
            list => list is { Count: > 0 },
            $"the copy of {id} to come back with SqlDemo's refusal");
        warnings.Should().ContainSingle().Which.Should().StartWith("SqlDemo refused the last change of this row");
        (await LoadAsync(readings, ReadingsTestHost.AuthorTypeId, id))["Name"].Value?.ToString().Should().Be(name);

        using var sqlDemo = await SqlDemoAdminAsync();
        (await TryLoadAsync(sqlDemo, SqlDemoTestHost.AuthorTypeId, id)).Should().NotBeNull("SqlDemo refused the delete");
    }

    [Fact]
    public async Task A_reading_references_a_copied_author()
    {
        var name = $"Roberto {Run()}";
        var id = await CreateSqlDemoAuthorAsync(name, "Chile");
        using var readings = await ReadingsAdminAsync();
        await WaitForCopyAsync(readings, id);

        var reading = await readings.CreatePersistentObjectAsync(new PersistentObject
        {
            Name = "Reading",
            ObjectTypeId = ReadingsTestHost.ReadingTypeId,
            Attributes =
            [
                new PersistentObjectAttribute { Name = "Title", Value = "2666, part one", IsValueChanged = true },
                new PersistentObjectAttribute { Name = "Date", Value = "2026-12-24", IsValueChanged = true },
                new PersistentObjectAttribute { Name = "Venue", Value = "The city library", IsValueChanged = true },
                new PersistentObjectAttribute { Name = "Author", Value = id, DataType = "Reference", IsValueChanged = true },
            ],
        });

        var stored = await LoadAsync(readings, ReadingsTestHost.ReadingTypeId, reading.Id!);
        stored["Author"].Value?.ToString().Should().Be(id);
        stored["Author"].Breadcrumb.Should().Be(name, "the reference resolves to the copied author");
    }

    // ---- Helpers ----

    private static string Run() => Guid.NewGuid().ToString("N")[..8];

    private async Task<string> CreateSqlDemoAuthorAsync(string name, string country)
    {
        using var admin = await SqlDemoAdminAsync();
        var created = await admin.CreatePersistentObjectAsync(new PersistentObject
        {
            Name = "Author",
            ObjectTypeId = SqlDemoTestHost.AuthorTypeId,
            Attributes =
            [
                new PersistentObjectAttribute { Name = "Name", Value = name, IsValueChanged = true },
                new PersistentObjectAttribute { Name = "Country", Value = country, IsValueChanged = true },
            ],
        });
        created.Id.Should().NotBeNullOrEmpty($"SqlDemo creates the author '{name}'");
        return created.Id!;
    }

    private Task WaitForCopyAsync(SparkClient readings, string id)
        => EventuallyAsync(() => TryLoadAsync(readings, ReadingsTestHost.AuthorTypeId, id), copy => copy is not null, $"the copy of {id} in Readings");

    private async Task<SparkClient> SqlDemoAdminAsync()
    {
        var client = fixture.Host.NewClient();
        await client.LoginAsync(fixture.Host.AdminEmailAddress, fixture.Host.AdminPass);
        return client;
    }

    private async Task<SparkClient> ReadingsAdminAsync()
    {
        var client = fixture.Readings.NewClient();
        await client.LoginAsync(fixture.Readings.AdminEmailAddress, fixture.Readings.AdminPass);
        return client;
    }

    private static async Task<PersistentObject> LoadAsync(SparkClient client, Guid typeId, string id)
        => await TryLoadAsync(client, typeId, id) ?? throw new InvalidOperationException($"{id} is not visible to this caller.");

    private static async Task<PersistentObject?> TryLoadAsync(SparkClient client, Guid typeId, string id)
    {
        try
        {
            return await client.GetPersistentObjectAsync(typeId, id);
        }
        catch (SparkClientException ex) when (ex.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }
    }

    /// <summary>Polls <paramref name="probe"/> until <paramref name="done"/>; on the bound, fails with both apps' logs.</summary>
    private async Task<T?> EventuallyAsync<T>(Func<Task<T?>> probe, Func<T?, bool> done, string what)
    {
        var clock = Stopwatch.StartNew();
        T? last = default;
        while (clock.Elapsed < Bound)
        {
            last = await probe();
            if (done(last))
                return last;
            await Task.Delay(200);
        }
        throw new Xunit.Sdk.XunitException(
            $"Waited {Bound.TotalSeconds:0} s for {what}; last seen: {last}.\n"
            + $"--- SqlDemo log ---\n{fixture.Host.RecentLog(60)}\n--- Readings log ---\n{fixture.Readings.RecentLog(60)}");
    }

    private static string? Cell(QueryResultItem row, string column)
        => row.Values.SingleOrDefault(v => v.Key == column)?.Value switch
        {
            null => null,
            System.Text.Json.JsonElement { ValueKind: System.Text.Json.JsonValueKind.Null } => null,
            System.Text.Json.JsonElement { ValueKind: System.Text.Json.JsonValueKind.String } e => e.GetString(),
            var other => other.ToString(),
        };
}
