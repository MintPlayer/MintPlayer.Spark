using System.Text;
using CodeCoverage.Entities;
using CodeCoverage.Migrations;
using Microsoft.Extensions.Logging.Abstractions;
using MintPlayer.Spark;
using MintPlayer.Spark.Messaging.Models;
using Raven.Client.Documents;
using Xunit;

namespace CodeCoverage.Tests.Migrations;

/// <summary>
/// The move of the ids outside their collection to the same id with the collection in front (#777): the documents a
/// commit owns, the run data and the package records, with every reference to a moved id, the builds' attachments and the
/// open messages' build ids. RavenDB only: no other store was ever written with these ids.
/// </summary>
public class OwnedIdsUnderTheirCollectionMigrationTests : CoverageRavenTest
{
    private const string CommitId = "Commits/github/1/abc";
    private const string BuildId = CommitId + "/builds/7-1";
    private const string AssemblyId = "commits/github/1/abc/assembly";
    private const string Report = "uploads/0123456789ab/0-lcov.info";
    private const string ReportText = "TN:\nSF:a.ts\nDA:1,1\nend_of_record";
    private const string MessageId = "SparkMessages/parse-1";

    [Fact]
    public async Task Every_document_moves_under_its_collection_with_its_references_and_attachments()
    {
        using var store = GetDocumentStore();
        await SeedLegacyAsync(store);

        await Migration(store).UpAsync(CancellationToken.None);

        AssertMoved(store);
        using var session = store.OpenAsyncSession();
        var build = await session.LoadAsync<Build>("Builds/" + BuildId);
        using var report = await session.Advanced.Attachments.GetAsync(build, Report);
        new StreamReader(report.Stream, Encoding.UTF8).ReadToEnd().Should().Be(ReportText, "an uploaded report cannot be rebuilt");
    }

    [Fact]
    public async Task A_second_run_finds_nothing_left_to_move()
    {
        using var store = GetDocumentStore();
        await SeedLegacyAsync(store);

        await Migration(store).UpAsync(CancellationToken.None);
        await Migration(store).UpAsync(CancellationToken.None);

        AssertMoved(store);
    }

    [Fact]
    public async Task Without_RavenDB_the_migration_does_nothing()
    {
        using var store = GetDocumentStore();

        await new M_202612062100_OwnedIdsUnderTheirCollection(
            raven: null, sparkStore: store.AsSparkStore(), logger: NullLogger<M_202612062100_OwnedIdsUnderTheirCollection>.Instance)
            .UpAsync(CancellationToken.None);
    }

    private static M_202612062100_OwnedIdsUnderTheirCollection Migration(IDocumentStore store)
        => new(raven: store, sparkStore: store.AsSparkStore(), logger: NullLogger<M_202612062100_OwnedIdsUnderTheirCollection>.Instance);

    private static void AssertMoved(IDocumentStore store)
    {
        using var session = store.OpenSession();

        session.Load<Commit>(CommitId).LatestBuildId.Should().Be("Builds/" + BuildId);
        session.Load<Build>(BuildId).Should().BeNull();
        session.Load<Build>("Builds/" + BuildId).Commit.Should().Be(CommitId);

        session.Load<FileCoverage>(BuildId + "/files/f1").Should().BeNull();
        session.Load<FileCoverage>("FileCoverages/" + BuildId + "/files/f1").BuildId.Should().Be("Builds/" + BuildId);
        session.Load<BuildTreeSummary>(BuildId + "/tree").Should().BeNull();
        session.Load<BuildTreeSummary>("BuildTreeSummaries/" + BuildId + "/tree").BuildId.Should().Be("Builds/" + BuildId);

        session.Load<CommitAssembly>(AssemblyId).Should().BeNull();
        session.Load<CommitAssembly>("CommitAssemblies/" + AssemblyId).Builds.Should().ContainSingle()
            .Which.BuildId.Should().Be("Builds/" + BuildId);
        session.Load<FileCoverage>(AssemblyId + "/files/f1").Should().BeNull();
        var assembled = session.Load<FileCoverage>("FileCoverages/" + AssemblyId + "/files/f1");
        assembled.BuildId.Should().Be("Builds/" + BuildId);
        assembled.Origin!.FromBuildId.Should().Be("Builds/" + BuildId);
        session.Load<BuildTreeSummary>(AssemblyId + "/tree").Should().BeNull();
        session.Load<BuildTreeSummary>("BuildTreeSummaries/" + AssemblyId + "/tree").BuildId
            .Should().Be("CommitAssemblies/" + AssemblyId);

        session.Load<DependencyUpdateRunData>("DependencyUpdateRunData/github/1").Should().BeNull();
        session.Load<DependencyUpdateRunData>(DependencyUpdateRunData.Prefix + "github/1").Run.Should().Be(3);
        session.Load<PackageReleaseRecord>("PackageReleases/npm/x").Should().BeNull();
        session.Load<PackageReleaseRecord>(PackageReleaseRecord.Prefix + "npm/x").Package.Should().Be("x");

        // Only the build id moves: the commit id beside it is the commit's.
        session.Load<SparkMessage>(MessageId).PayloadJson.Should()
            .Be($$"""{"BuildId":"Builds/{{BuildId}}","CommitId":"{{CommitId}}"}""");
    }

    private static async Task SeedLegacyAsync(IDocumentStore store)
    {
        using var seed = store.OpenAsyncSession();
        await seed.StoreAsync(new Commit { LatestBuildId = BuildId }, CommitId);

        var build = new Build
        {
            Commit = CommitId,
            Status = "Finalized",
        };
        await seed.StoreAsync(build, BuildId);
        seed.Advanced.Attachments.Store(build, Report, new MemoryStream(Encoding.UTF8.GetBytes(ReportText)));

        await seed.StoreAsync(new FileCoverage { BuildId = BuildId, Path = "a.ts" }, BuildId + "/files/f1");
        await seed.StoreAsync(new BuildTreeSummary { BuildId = BuildId }, BuildId + "/tree");
        // The assembly's ids lower case, as production wrote them: the assembler builds them from a loaded commit's id.
        await seed.StoreAsync(new CommitAssembly { Builds = [new AssemblyBuild { BuildId = BuildId }] }, AssemblyId);
        await seed.StoreAsync(new FileCoverage
        {
            BuildId = BuildId,
            Path = "a.ts",
            Origin = new FileOrigin { FromBuildId = BuildId },
        }, AssemblyId + "/files/f1");
        await seed.StoreAsync(new BuildTreeSummary { BuildId = AssemblyId }, AssemblyId + "/tree");

        await seed.StoreAsync(new DependencyUpdateRunData { Run = 3 }, "DependencyUpdateRunData/github/1");
        await seed.StoreAsync(new PackageReleaseRecord { Kind = "npm", Package = "x" }, "PackageReleases/npm/x");
        await seed.StoreAsync(new SparkMessage
        {
            QueueName = "coverage-parse",
            MessageType = "ParseSessionMessage",
            PayloadJson = $$"""{"BuildId":"{{BuildId}}","CommitId":"{{CommitId}}"}""",
        }, MessageId);
        await seed.SaveChangesAsync();
    }
}
