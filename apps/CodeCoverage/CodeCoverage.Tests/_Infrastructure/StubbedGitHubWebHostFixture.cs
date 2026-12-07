using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.Spark.Webhooks.GitHub.Services;

namespace CodeCoverage.Tests._Infrastructure;

/// <summary>
/// The real application with GitHub replaced by <see cref="StubGitHub"/>, for HTTP tests whose
/// request reaches a forge call — a fork upload reads its pull request back from GitHub.
/// </summary>
/// <remarks>
/// Only the installation service is swapped; everything above it (<c>GitHubForgeClient</c>, the
/// integration, the resolver) is the app's own registration, so the request travels the same path
/// it does in production and stops only where it would leave the process. Shared through
/// <see cref="CoverageWebHostCollection"/>; see there for why it must not boot alongside another host.
/// </remarks>
public sealed class StubbedGitHubWebHostFixture : CoverageHostFixture
{
    internal StubGitHub GitHub { get; } = new();

    protected override CoverageWebAppFactory CreateFactory() => new(Database, services =>
    {
        services.RemoveAll<IGitHubInstallationService>();
        services.AddSingleton<IGitHubInstallationService>(GitHub);
    });
}
