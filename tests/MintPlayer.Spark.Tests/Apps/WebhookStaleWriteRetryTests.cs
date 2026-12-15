using System.Net;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Apps;
using MintPlayer.Spark.Apps.Models;
using MintPlayer.Spark.Apps.Services;
using MintPlayer.Spark.IdentityProvider.Extensions;
using MintPlayer.Spark.Tests.IdentityProvider;

namespace MintPlayer.Spark.Tests.Apps;

/// <summary>
/// #857 (<c>docs/apps_webhooks_PRD.md</c> D42): the delivery engine writes an endpoint after every delivery, in a save of
/// its own. An owner's change that loses to that write is done again on the stored endpoint, so it succeeds and the
/// engine's write is kept. CI met the race by chance (two 409s on SQL Server, run 49601092816); here it is certain: when the
/// change's own session is about to write the endpoint, another session writes it first, as the engine would.
/// </summary>
public class WebhookStaleWriteRetryTests : AppsTestHost
{
    /// <summary>What the stand-in for the engine writes; the engine itself never sets this date, a success leaves it alone.</summary>
    private static readonly DateTime EngineMarker = new(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc);

    protected override void ConfigureAppsBuilder(AppsBuilder apps) => apps.EnableApps().MapPermission("orders:read", "OrderReaders");

    protected override void ConfigureHostSpark(ISparkBuilder spark) => spark.AddIdentityProvider(o =>
    {
        o.Issuer = "https://idp.example.com";
        o.SigningKeyPath = OidcTestHost.CopyOfSharedSigningKey();
    });

    [Fact]
    public async Task Clearing_an_Apps_webhook_while_a_delivery_writes_it_deletes_it_on_the_next_attempt()
    {
        var ann = await SeedUserAsync("ann");
        var endpointId = await CreateAppWithWebhookAsync(ann.Id!, "bot");

        using var scope = Factory.CreateScope();
        var raced = RaceEndpointWrites(ScopeSession(scope), endpointId, onDelete: true);
        var result = await scope.ServiceProvider.GetRequiredService<SparkAppManager>()
            .UpdateAsync(new SparkAppChange("bot", null, null, null, "", null, null, null, null), ann.Id!, CancellationToken.None);

        result.Outcome.Should().Be(WebhookOutcome.Ok, result.Error);
        raced().Should().Be(1, "the engine wrote the webhook while the change was deleting it");
        result.Value!.App.WebhookEndpointId.Should().BeNull("the App has no webhook any more");
        using var session = Factory.OpenSession();
        (await session.ExistsAsync(typeof(WebhookEndpoint), WebhookEndpoint.IdPrefix + endpointId)).Should().BeFalse("the next attempt deleted it");
    }

    [Fact]
    public async Task Moving_an_Apps_webhook_while_a_delivery_writes_it_keeps_what_the_delivery_wrote()
    {
        var ann = await SeedUserAsync("ann");
        var endpointId = await CreateAppWithWebhookAsync(ann.Id!, "bot");

        using var scope = Factory.CreateScope();
        var raced = RaceEndpointWrites(ScopeSession(scope), endpointId);
        var result = await scope.ServiceProvider.GetRequiredService<SparkAppManager>()
            .UpdateAsync(new SparkAppChange("bot", null, null, null, "https://hooks.example.com/moved", null, null, null, null), ann.Id!, CancellationToken.None);

        result.Outcome.Should().Be(WebhookOutcome.Ok, result.Error);
        raced().Should().Be(1, "the engine wrote the webhook while the change was storing it");
        var stored = await EndpointAsync(endpointId);
        stored.Url.Should().Be("https://hooks.example.com/moved");
        stored.LastFailureUtc.Should().Be(EngineMarker, "the next attempt read the webhook again instead of saving its stale copy");
    }

    [Fact]
    public async Task Changing_a_webhook_while_a_delivery_writes_it_keeps_what_the_delivery_wrote()
    {
        var ann = await SeedUserAsync("ann");
        var (endpointId, _) = await CreateEndpointAsync(ann.Id!, WebhookOwner.User(ann.Id!));

        using var scope = Factory.CreateScope();
        var raced = RaceEndpointWrites(ScopeSession(scope), endpointId);
        var result = await scope.ServiceProvider.GetRequiredService<WebhookEndpointManager>()
            .UpdateAsync(new WebhookEndpointChange(endpointId, "https://hooks.example.com/elsewhere", null, null), ann.Id!, CancellationToken.None);

        result.Outcome.Should().Be(WebhookOutcome.Ok, result.Error);
        raced().Should().Be(1, "the engine wrote the webhook while the change was storing it");
        var stored = await EndpointAsync(endpointId);
        stored.Url.Should().Be("https://hooks.example.com/elsewhere");
        stored.LastFailureUtc.Should().Be(EngineMarker, "the next attempt read the webhook again instead of saving its stale copy");
    }

    [Fact]
    public async Task A_webhook_written_at_every_attempt_still_answers_the_conflict()
    {
        var ann = await SeedUserAsync("ann");
        var (endpointId, _) = await CreateEndpointAsync(ann.Id!, WebhookOwner.User(ann.Id!));

        using var scope = Factory.CreateScope();
        var raced = RaceEndpointWrites(ScopeSession(scope), endpointId, times: StaleWriteRetry.Attempts);
        var result = await scope.ServiceProvider.GetRequiredService<WebhookEndpointManager>()
            .UpdateAsync(new WebhookEndpointChange(endpointId, "https://hooks.example.com/elsewhere", null, null), ann.Id!, CancellationToken.None);

        result.Outcome.Should().Be(WebhookOutcome.Conflict);
        result.Error.Should().Be("The webhook changed meanwhile; reload and try again.");
        raced().Should().Be(StaleWriteRetry.Attempts, "every attempt lost to the engine, and the retries stop there");
        (await EndpointAsync(endpointId)).Url.Should().Be(ReceiverUrl, "no attempt was saved");
    }

    /// <summary>
    /// Registers an App with a webhook, and waits until the engine has written the result of the App's first ping to the
    /// webhook, so that the engine's own write cannot land inside the test's race.
    /// </summary>
    private async Task<string> CreateAppWithWebhookAsync(string userId, string slug)
    {
        var (status, body) = await SendAsync("/spark/apps/apps", new
        {
            ownerKind = WebhookOwner.UserKind,
            ownerKey = userId,
            slug,
            name = "Shipping bot",
            permissions = new[] { "orders:read" },
            events = new[] { "order.shipped" },
            webhookUrl = ReceiverUrl,
        }, userId);
        status.Should().Be(HttpStatusCode.OK, "the developer registers the App: " + body);
        var endpointId = body.GetProperty("app").GetProperty("webhookEndpointId").GetString()!;
        await UntilEndpointAsync(endpointId, e => e.LastSuccessUtc is not null, "the engine wrote the ping's success to the webhook");
        return endpointId;
    }

    /// <summary>
    /// The first <paramref name="times"/> times <paramref name="session"/> is about to store the endpoint (or to delete it,
    /// with <paramref name="onDelete"/>), another session writes it first, as the engine does after a failed delivery.
    /// Returns how often that happened so far.
    /// </summary>
    private Func<int> RaceEndpointWrites(ISparkSession session, string endpointId, bool onDelete = false, int times = 1)
    {
        var raced = 0;
        void Interleave(object entity)
        {
            if (raced == times || entity is not WebhookEndpoint endpoint || endpoint.PublicId != endpointId)
                return;
            Task.Run(async () =>
            {
                using var engine = Factory.OpenSession();
                var stored = await engine.LoadAsync<WebhookEndpoint>(WebhookEndpoint.IdFor(endpointId).Value);
                stored!.ConsecutiveFailures++;
                stored.LastFailureUtc = EngineMarker;
                await engine.SaveChangesAsync();
            }).GetAwaiter().GetResult();
            raced++;
        }

        if (onDelete)
            session.BeforeDelete += Interleave;
        else
            session.BeforeStore += Interleave;
        return () => raced;
    }
}
