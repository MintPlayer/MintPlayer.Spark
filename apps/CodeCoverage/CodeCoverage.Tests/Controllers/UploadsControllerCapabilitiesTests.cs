using CodeCoverage.Forge;
using System.Security.Claims;
using CodeCoverage.ApiTokens;
using CodeCoverage.Controllers;
using CodeCoverage.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Messaging.Abstractions;
using Raven.Client.Documents.Session;
using Xunit;

namespace CodeCoverage.Tests.Controllers;

/// <summary>
/// GET /api/uploads/capabilities — how an action discovers what the server it is
/// actually talking to can do.
/// <para>
/// The action is consumed from a git ref while this server ships as a docker
/// image the VPS pulls, so the two versions are never guaranteed to match. These
/// tests pin the half of that contract living here: the endpoint needs no
/// database, never writes, reports a contract integer, and only advertises
/// features that are really implemented.
/// </para>
/// </summary>
public class UploadsControllerCapabilitiesTests
{
    /// <summary>Capabilities is a pure read; the bus only serves the POST paths.</summary>
    private sealed class NullMessageBus : IMessageBus
    {
        // Routes the options overload onto the three this fake records, so it sees every publish.
        public Task BroadcastAsync<TMessage>(TMessage message, BroadcastOptions options, CancellationToken cancellationToken = default)
            => options.DeduplicationKey is { } key ? BroadcastOnceAsync(message, key, cancellationToken)
             : options.Delay is { } delay ? DelayBroadcastAsync(message, delay, cancellationToken)
             : BroadcastAsync(message, cancellationToken);

        public Task BroadcastAsync<TMessage>(TMessage message, CancellationToken cancellationToken = default)
            => Task.CompletedTask;

        public Task BroadcastOnceAsync<TMessage>(TMessage message, string deduplicationKey, CancellationToken cancellationToken = default)
            => Task.CompletedTask;

        public Task DelayBroadcastAsync<TMessage>(TMessage message, TimeSpan delay, CancellationToken cancellationToken = default)
            => Task.CompletedTask;
    }

    /// <summary>
    /// Deliberately null: reaching a session would be the defect. A probe that
    /// touched RavenDB would put a database round-trip in front of every upload,
    /// and would fail exactly when a client most needs to know what it is talking
    /// to.
    /// </summary>
    private static UploadsController CreateController()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<MintPlayer.Spark.Abstractions.Storage.ISparkSession>(_ => null!);
        services.AddSingleton<CodeCoverage.Ingestion.IRunDataFiles>(_ => null!);
        services.AddSingleton<IMessageBus>(new NullMessageBus());
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        var scriptedForge = new Services.ScriptedDiffService();
        services.AddSingleton<IForgeIntegration>(scriptedForge);
        services.AddSingleton<IForgeIntegrationResolver>(scriptedForge);
        services.AddScoped<IBaseResolver, BaseResolver>();
        services.AddScoped<CodeCoverage.Services.IRepositoryResolver>(sp =>
            new TestRepositoryResolver(sp.GetService<Raven.Client.Documents.Session.IAsyncDocumentSession>()));
        services.AddScoped<CodeCoverage.Ingestion.IUploadIngestor, CodeCoverage.Ingestion.UploadIngestor>();
        services.AddScoped<UploadsController>();

        var controller = services.BuildServiceProvider().GetRequiredService<UploadsController>();
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                    [new Claim(ApiTokenAuthenticationHandler.ScopeClaim, "Account")],
                    ApiTokenAuthenticationHandler.SchemeName)),
            },
        };
        return controller;
    }

    private static UploadsController.CapabilitiesResponse Body(
        ActionResult<UploadsController.CapabilitiesResponse> result)
        => (UploadsController.CapabilitiesResponse)((OkObjectResult)result.Result!).Value!;

    [Fact]
    public void Reports_a_contract_version()
    {
        var response = Body(CreateController().Capabilities());

        // A client treats a missing endpoint as contract 0, so the served value
        // must be at least 1 or an up-to-date server is indistinguishable from an
        // image that predates the endpoint entirely.
        response.Contract.Should().BeGreaterThanOrEqualTo(1);
    }

    [Fact]
    public void Advertises_partial_uploads_because_they_are_implemented()
    {
        var response = Body(CreateController().Capabilities());

        // The one feature the action branches on today: without it, `partial:
        // true` is silently dropped and a subset gets compared against a
        // whole-workspace baseline.
        response.Features.Should().Contain("partial-uploads");
    }

    [Fact]
    public void Advertises_only_named_features()
    {
        var response = Body(CreateController().Capabilities());

        response.Features.Should().AllSatisfy(feature =>
        {
            feature.Should().NotBeNullOrWhiteSpace();
            // Lower-kebab, like the flag vocabulary — a client compares these as
            // literals, so casing drift is a silent mismatch.
            feature.Should().MatchRegex("^[a-z0-9-]+$");
        });
        response.Features.Distinct().Count().Should().Be(response.Features.Length);
    }

    /// <summary>
    /// The probe runs in front of every upload, including on a server whose
    /// database is unreachable. Constructing the controller with a null session
    /// and still answering proves the read is genuinely pure.
    /// </summary>
    [Fact]
    public void Needs_no_database()
    {
        var controller = CreateController();

        var result = controller.Capabilities();

        result.Result.Should().BeOfType<OkObjectResult>();
    }
}
