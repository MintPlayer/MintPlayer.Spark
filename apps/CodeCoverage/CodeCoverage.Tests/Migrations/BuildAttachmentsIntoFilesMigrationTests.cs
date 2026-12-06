using System.Text;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Ingestion;
using CodeCoverage.Migrations;
using MintPlayer.Spark;
using MintPlayer.Spark.Files;
using Raven.Client.Documents;
using Xunit;

namespace CodeCoverage.Tests.Migrations;

/// <summary>
/// The rename of a pre-#756 build's upload attachments to Files-legal names (M8d, PRD D13, spike A4): the bytes stay the
/// document's attachments, and the ingestion reads them through the run-data store under their new names.
/// </summary>
public class BuildAttachmentsIntoFilesMigrationTests : CoverageRavenTest
{
    private const long RepoId = 204431316;
    private const string Sha = "67262d58656fa932d363bcb3287e60c7542665ea";
    private const string Session = "0123456789ab";
    private const string LegacyReport = "sessions/" + Session + "/0-lcov.info";
    private const string LegacyFileList = "sessions/" + Session + "/filelist";
    private const string Report = "TN:\nSF:a.ts\nDA:1,1\nend_of_record";
    private const string FileList = "a.ts";

    [Fact]
    public async Task A_legacy_build_is_renamed_in_place_and_reads_back_through_the_run_data_store()
    {
        using var store = GetDocumentStore();
        var id = await SeedLegacyBuildAsync(store);

        await Migration(store).UpAsync(CancellationToken.None);

        var report = UploadAttachments.ReportName(Session, 0, "lcov.info");
        var fileList = UploadAttachments.FileListName(Session);
        using (var session = store.OpenAsyncSession())
        {
            var build = await session.LoadAsync<Build>(id);
            session.Advanced.Attachments.GetNames(build).Select(a => a.Name).Should().BeEquivalentTo([report, fileList]);
            build.Sessions.Should().ContainSingle().Which.RawFileNames.Should().Equal([report]);
        }

        // The run data stays in RavenDB's attachments on RavenDB (#756 D13), which is what this migration renames.
        var runData = new RunDataFiles(new MintPlayer.Spark.Files.Storage.RavenAttachmentFileStore(store)).Store;
        (await ReadAsync(runData, runData.EntityKey(id, report))).Should().Be(Report);
        (await ReadAsync(runData, runData.EntityKey(id, fileList))).Should().Be(FileList);
    }

    [Fact]
    public async Task A_second_run_finds_nothing_left_to_rename()
    {
        using var store = GetDocumentStore();
        var id = await SeedLegacyBuildAsync(store);

        await Migration(store).UpAsync(CancellationToken.None);
        await Migration(store).UpAsync(CancellationToken.None);

        using var session = store.OpenAsyncSession();
        var build = await session.LoadAsync<Build>(id);
        session.Advanced.Attachments.GetNames(build).Select(a => a.Name).Should().BeEquivalentTo(
            [UploadAttachments.ReportName(Session, 0, "lcov.info"), UploadAttachments.FileListName(Session)]);
    }

    [Fact]
    public async Task Without_RavenDB_the_migration_does_nothing()
    {
        using var store = GetDocumentStore();

        await new M_202612061200_BuildAttachmentsIntoFiles(store: store.AsSparkStore(), raven: null, logger: null).UpAsync(CancellationToken.None);
    }

    private static M_202612061200_BuildAttachmentsIntoFiles Migration(IDocumentStore store)
        => new(store: store.AsSparkStore(), raven: store, logger: null);

    private static async Task<string> SeedLegacyBuildAsync(IDocumentStore store)
    {
        using var seed = store.OpenAsyncSession();
        var build = new Build
        {
            Commit = Commit.DocumentId(EForgeProvider.GitHub, RepoId, Sha),
            Status = "Finalized",
            CreatedAtUtc = DateTime.UtcNow.AddDays(-30),
            FinalizedAtUtc = DateTime.UtcNow.AddDays(-29),
            Sessions = [new BuildSession { SessionId = Session, RootDir = "/w", RawFileNames = [LegacyReport] }],
        };
        var id = Build.DocumentId(EForgeProvider.GitHub, RepoId, Sha, 31694883768, 2);
        await seed.StoreAsync(build, id);
        seed.Advanced.Attachments.Store(build, LegacyReport, new MemoryStream(Encoding.UTF8.GetBytes(Report)));
        seed.Advanced.Attachments.Store(build, LegacyFileList, new MemoryStream(Encoding.UTF8.GetBytes(FileList)));
        await seed.SaveChangesAsync();
        return id;
    }

    private static async Task<string?> ReadAsync(MintPlayer.Spark.Files.Storage.IFileStore files, string key)
    {
        await using var stream = await files.OpenReadAsync(key, CancellationToken.None);
        if (stream is null)
            return null;
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return await reader.ReadToEndAsync();
    }
}
