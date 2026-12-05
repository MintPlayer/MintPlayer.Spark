using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using MintPlayer.Spark.E2E.Tests._Infrastructure;

namespace MintPlayer.Spark.E2E.Tests.Security;

/// <summary>
/// Cross-module replication against a real Fleet process (#766): a consumer's write-back through
/// <c>/spark/sync/apply</c>, and the feed Fleet's feed manager sets up for a consumer that registers a copy.
/// <para>
/// The load-bearing test here is the <b>success</b> case. F13 was a defect in a fix: no cross-module endpoint established
/// <c>HttpContext.User</c>, so every module arrived at the permission check holding only <c>anonymous</c>'s rights.
/// A suite that only checks refusals passes just as happily when the feature is broken end to end.
/// </para>
/// <para>
/// <b>What this does not cover:</b> the certificate itself. These run against a dedicated host in <c>Development</c>
/// certificate mode, which verifies the caller names a registered module but does not check a thumbprint. The
/// requirement to present a certificate at all is covered end to end by <c>ReplicationEndpointAuthTests</c> against the
/// strict shared host. Two modules replicating both ways, on every store, are the acceptance tests in
/// <c>MintPlayer.Spark.Tests/Replication</c>, where both hosts run in one process.
/// </para>
/// </summary>
[Collection(CrossModuleE2ECollection.Name)]
public class CrossModuleSyncTests
{
    private readonly CrossModuleE2EFixture _fixture;
    public CrossModuleSyncTests(CrossModuleE2EFixture fixture) => _fixture = fixture;

    /// <summary>Fleet's security.json grants this module <c>Replicate/Cars</c> + <c>ReadEditNew/Car</c>.</summary>
    private const string GrantedModule = "HR";

    /// <summary>
    /// Registered, so authentication succeeds, but named in no right, so authorization must not. The pair with
    /// <see cref="GrantedModule"/> is what separates "the endpoint works" from "the endpoint lets any authenticated module
    /// write anything", which is exactly F4.
    /// </summary>
    private const string UnprivilegedModule = "Marketing";

    private HttpClient NewClient() => new(new HttpClientHandler
    {
        ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator,
    })
    { BaseAddress = new Uri(_fixture.Host.FleetUrl) };

    /// <summary>A consumer's write-back of a new car: each value is the JSON of the attribute, as a copy sends it.</summary>
    private static object InsertCar(string module, string documentId, string licensePlate) => new
    {
        requestingModule = module,
        changes = new[]
        {
            new
            {
                kind = "Upsert",
                collection = "Cars",
                id = documentId,
                values = new Dictionary<string, string> { ["LicensePlate"] = JsonSerializer.Serialize(licensePlate) },
            },
        },
    };

    private static async Task<(string? Outcome, string? Reason)> OutcomeAsync(HttpResponseMessage response)
    {
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var result = json.RootElement.GetProperty("results")[0];
        return (result.GetProperty("outcome").GetString(), result.TryGetProperty("reason", out var reason) ? reason.GetString() : null);
    }

    [Fact]
    public async Task A_granted_module_can_write_through_sync_apply()
    {
        await _fixture.Host.SeedModuleAsync(GrantedModule);
        var documentId = $"Cars/e2e-sync-{Guid.NewGuid():N}";
        using var client = NewClient();

        var response = await client.PostAsJsonAsync("/spark/sync/apply", InsertCar(GrantedModule, documentId, "SYNC-OK"));

        response.StatusCode.Should().Be(HttpStatusCode.OK,
            "\n--- Registry ---\n" + await _fixture.Host.DescribeModulesAsync() + "\n--- Fleet log ---\n" + _fixture.Host.RecentLog(25));
        (await OutcomeAsync(response)).Outcome.Should().Be("Applied",
            "a module granted ReadEditNew/Car may write Cars; anything else means the chokepoint refuses a legitimate caller");

        // The outcome alone would pass if the endpoint reported success without writing. Point-load: no index involved.
        var stored = await _fixture.Host.LoadAsync<Dictionary<string, object?>>(documentId);
        stored.Should().NotBeNull("the write-back was applied, so the document must exist");
    }

    [Fact]
    public async Task A_registered_module_with_no_rights_is_refused_and_writes_nothing()
    {
        await _fixture.Host.SeedModuleAsync(UnprivilegedModule);
        var documentId = $"Cars/e2e-sync-{Guid.NewGuid():N}";
        using var client = NewClient();

        var response = await client.PostAsJsonAsync("/spark/sync/apply", InsertCar(UnprivilegedModule, documentId, "SYNC-DENIED"));

        // Authentication succeeded (the module is registered), so this is not a 401/403 at the gate: the change itself is
        // refused, for good, and says so per change (F-A).
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        (await OutcomeAsync(response)).Outcome.Should().Be("Refused",
            "the module authenticates but holds no right on Car, so its change must be refused, not retried");

        var stored = await _fixture.Host.LoadAsync<Dictionary<string, object?>>(documentId);
        stored.Should().BeNull("a refused write-back must leave no document behind");
    }

    [Fact]
    public async Task An_unregistered_module_is_refused_outright()
    {
        var documentId = $"Cars/e2e-sync-{Guid.NewGuid():N}";
        using var client = NewClient();

        var response = await client.PostAsJsonAsync("/spark/sync/apply", InsertCar($"Ghost-{Guid.NewGuid():N}", documentId, "SYNC-GHOST"));

        // F1: Development mode used to accept any module name at all, making {"RequestingModule": "anything"} from an
        // unauthenticated caller a write primitive.
        response.StatusCode.Should().Be(HttpStatusCode.Forbidden, "naming a module that never registered is not authentication");

        var stored = await _fixture.Host.LoadAsync<Dictionary<string, object?>>(documentId);
        stored.Should().BeNull();
    }

    /// <summary>
    /// D13 on a real RavenDB owner: a consumer that registers a copy of Cars, on RavenDB, gets an ETL task on Fleet, and
    /// the pair's mode is in the registry (F-D). Needs a licence with ETL, as CI's Developer licence has (R1).
    /// </summary>
    [Fact]
    public async Task A_consumer_registering_a_copy_gets_an_etl_task_on_the_owner()
    {
        await _fixture.Host.SeedModuleAsync(GrantedModule, feeds: ("Cars", ["LicensePlate", "Model", "Year"]));

        // The task is deployed before the pair's state is written, in the same pass: wait for both.
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (DateTime.UtcNow < deadline
            && !(await _fixture.Host.EtlTaskExistsAsync($"spark-etl-{GrantedModule.ToLowerInvariant()}")
                && (await _fixture.Host.PairStateAsync(GrantedModule))?.Contains("\"Mode\":1") == true))
            await Task.Delay(250);

        (await _fixture.Host.EtlTaskExistsAsync($"spark-etl-{GrantedModule.ToLowerInvariant()}")).Should().BeTrue(
            "Fleet's feed manager deploys an ETL task to a RavenDB consumer granted Replicate/Cars\n--- Pair ---\n"
            + await _fixture.Host.PairStateAsync(GrantedModule) + "\n--- Fleet log ---\n" + _fixture.Host.RecentLog(25));
        (await _fixture.Host.PairStateAsync(GrantedModule)).Should().Contain("\"Mode\":1", "the registry records the pair on ETL");
    }

    /// <summary>
    /// F12, kept by #766: a consumer declares what it copies, but only the owner decides what it shares. A module with no
    /// <c>Replicate/Cars</c> right gets no feed, and the pair's errors say why.
    /// </summary>
    [Fact]
    public async Task A_consumer_without_the_replicate_right_gets_no_feed()
    {
        await _fixture.Host.SeedModuleAsync(UnprivilegedModule, feeds: ("Cars", ["LicensePlate"]));

        string? pair = null;
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while ((pair = await _fixture.Host.PairStateAsync(UnprivilegedModule)) is null && DateTime.UtcNow < deadline)
            await Task.Delay(250);

        pair.Should().NotBeNull("Fleet's feed manager records every consumer that asks it for a collection");
        pair.Should().Contain("Replicate/Cars", "the refusal names the missing right");
        (await _fixture.Host.EtlTaskExistsAsync($"spark-etl-{UnprivilegedModule.ToLowerInvariant()}"))
            .Should().BeFalse("a module that may not replicate Cars must get no copy of them, by ETL or otherwise");
    }
}
