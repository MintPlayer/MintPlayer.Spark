using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark;
using CodeCoverage.Forge;
using System.Text;
using CodeCoverage.Entities;
using CodeCoverage.Ingestion;
using CodeCoverage.Ingestion.Parsing;
using CodeCoverage.Tests.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace CodeCoverage.Tests.Ingestion;

/// <summary>
/// Two CI runs (distinct <c>runId</c>) for the same commit each upload a report
/// covering a disjoint file. Each run is its own <see cref="Build"/>, so the
/// per-build session merge never sees the other run's files, and
/// <see cref="BuildFinalizer"/> promotes <c>build.Coverage</c> onto the Commit
/// wholesale — whichever build finalizes last wins.
///
/// The commit's coverage should be the union of every build for that sha,
/// independent of finalize order. These tests assert that union; before the
/// assembler existed they were red because the commit carried only the
/// last-finalized build's totals.
/// </summary>
public class CrossRunAssemblyTests : CoverageTest
{
    private const long RepoId = 7;
    private const string Sha = "abc";
    private static readonly string CommitId = Commit.DocumentId(EForgeProvider.GitHub, RepoId, Sha);
    private static readonly string Build1 = Build.DocumentId(EForgeProvider.GitHub, RepoId, Sha, runId: 1, runAttempt: 1);
    private static readonly string Build2 = Build.DocumentId(EForgeProvider.GitHub, RepoId, Sha, runId: 2, runAttempt: 1);

    // Report A: src/a.cs, 3 coverable lines, 2 covered.
    private const string ReportA = "SF:/w/src/a.cs\nDA:1,1\nDA:2,1\nDA:3,0\nend_of_record\n";
    // Report B: src/b.cs, 2 coverable lines, 1 covered.
    private const string ReportB = "SF:/w/src/b.cs\nDA:1,1\nDA:2,0\nend_of_record\n";

    private ParseSessionRecipient CreateRecipient(ISparkStore store, ISparkSession session)
    {
        var services = new ServiceCollection()
            .AddSingleton(store)
            .AddAppSession(session, Services)
            .AddSingleton<ICoverageParserFactory, CoverageParserFactory>()
            .AddSingleton<CodeCoverage.Webhooks.CoverageWebhookPublisher>()
            .AddSingleton(typeof(ILogger<>), typeof(NullLogger<>))
            .BuildServiceProvider();
        return ActivatorUtilities.CreateInstance<ParseSessionRecipient>(services);
    }

    /// <summary>One Commit, two Builds (runId 1 and 2), one lcov session each.</summary>
    private async Task Seed(ISparkStore store)
    {
        using var seed = store.OpenSession();
        await seed.StoreAsync(new Commit { Sha = Sha, FirstSeenAtUtc = DateTimeOffset.UtcNow }, CommitId);
        await SeedBuild(seed, Build1, ciRunId: 1, "s1", ReportA, "src/a.cs");
        await SeedBuild(seed, Build2, ciRunId: 2, "s2", ReportB, "src/b.cs");
        await seed.SaveChangesAsync();
    }

    private async Task SeedBuild(ISparkSession seed, string buildId, long ciRunId, string sessionId, string lcov, string fileList)
    {
        var reportName = UploadAttachments.ReportName(sessionId, 0, "lcov.info");
        var build = new Build
        {
            Commit = CommitId,
            CiRunId = ciRunId,
            CiRunAttempt = 1,
            Run = Build.ComposeRun(ciRunId, 1),
            CreatedAtUtc = DateTime.UtcNow,
            Sessions = [new BuildSession { SessionId = sessionId, RootDir = "/w", RawFileNames = [reportName] }],
        };
        await seed.StoreAsync(build, buildId);
        await RunData.Entities.StoreAsync(seed, seed.GetId(build)!, reportName, new MemoryStream(Encoding.UTF8.GetBytes(lcov)), null, CancellationToken.None);
        await RunData.Entities.StoreAsync(seed, seed.GetId(build)!, UploadAttachments.FileListName(sessionId), new MemoryStream(Encoding.UTF8.GetBytes(fileList)), null, CancellationToken.None);
    }

    private async Task Parse(ISparkStore store, string buildId, string sessionId)
    {
        using var session = store.OpenSession();
        var recipient = CreateRecipient(store, session);
        await recipient.HandleAsync(new ParseSessionMessage { BuildId = buildId, SessionId = sessionId });
    }

    /// <summary>Finalize + assemble, as the queue does it: finalize saves, then the assembler runs in its own session.</summary>
    private async Task Finalize(ISparkStore store, string buildId)
    {
        using (var session = store.OpenSession())
        {
            var build = await session.LoadAsync<Build>(buildId);
            await BuildFinalizer.Finalize(session, new ScriptedDiffService(), build, "Explicit", CancellationToken.None);
            await session.SaveChangesAsync();
        }

        using (var session = store.OpenSession())
        {
            var assembler = CommitAssemblerTests.CreateAssembler(Services, store, session, new ScriptedDiffService());
            await assembler.AssembleAsync(CommitId);
            await session.SaveChangesAsync();
        }
    }

    private static async Task<Commit> LoadCommit(ISparkStore store)
    {
        using var verify = store.OpenSession();
        return await verify.LoadAsync<Commit>(CommitId);
    }

    /// <summary>A ∪ B: 2 files, 5 coverable lines, 3 covered — in either order.</summary>
    private static void ShouldBeUnionOfBothRuns(Commit commit)
    {
        commit.Coverage.Should().NotBeNull();
        commit.Coverage!.LinesCoverable.Should().Be(5);
        commit.Coverage.LinesCovered.Should().Be(3);
        commit.Coverage.FilesCount.Should().Be(2);
    }

    [Fact]
    public async Task Finalizing_run_1_then_run_2_yields_the_union_on_the_commit()
    {
        var store = Store;
        await Seed(store);
        await Parse(store, Build1, "s1");
        await Parse(store, Build2, "s2");

        await Finalize(store, Build1);
        await Finalize(store, Build2);

        // Without the assembler: B alone (FilesCount 1, LinesCoverable 2, LinesCovered 1).
        ShouldBeUnionOfBothRuns(await LoadCommit(store));
    }

    [Fact]
    public async Task Finalizing_run_2_then_run_1_yields_the_union_on_the_commit()
    {
        var store = Store;
        await Seed(store);
        await Parse(store, Build1, "s1");
        await Parse(store, Build2, "s2");

        await Finalize(store, Build2);
        await Finalize(store, Build1);

        // Without the assembler: A alone (FilesCount 1, LinesCoverable 3, LinesCovered 2).
        ShouldBeUnionOfBothRuns(await LoadCommit(store));
    }
}
