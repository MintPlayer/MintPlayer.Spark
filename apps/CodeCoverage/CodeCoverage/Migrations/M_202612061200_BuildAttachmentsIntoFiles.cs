using CodeCoverage.Entities;
using CodeCoverage.Ingestion;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Migrations;
using Raven.Client.Documents;
using Raven.Client.Documents.Commands.Batches;
using Raven.Client.Documents.Operations;

namespace CodeCoverage.Migrations;

/// <summary>
/// Renames every build's upload attachments to the names <see cref="UploadAttachments"/> gives them since #756 (M8d, PRD
/// D13, spike A4).
/// </summary>
/// <remarks>
/// <para>
/// Before #756 a build's reports and file lists were RavenDB attachments named <c>sessions/{id}/{index}-{file}</c> and
/// <c>sessions/{id}/filelist</c>. Files cannot address those names (a <c>/</c>, and non-ASCII letters), and the
/// ingestion now reads them through Files' <c>IFileStore</c>. On RavenDB that store is the documents' attachments
/// (<see cref="IRunDataFiles"/>), even where production keeps the users' uploads in Garage over S3 (<c>Files:S3</c>), so
/// no byte moves: each legacy attachment is copied to <see cref="UploadAttachments.FromLegacy"/>'s name on the same
/// document, which shares the stored bytes (A4 measured no growth, ~10,000 a second), and the old name is deleted.
/// <c>BuildSession.RawFileNames</c> is rewritten by the same rule, in the same batch. The file lists are what matters:
/// they are read for as long as the build is a comparison or carry-forward base. Reports are reaped after their
/// retention, so few are left.
/// </para>
/// <para>
/// RavenDB only (PRD D3 (b)): a database on another store was never written with the legacy names. A build with no
/// legacy name is skipped, so a run that stopped halfway resumes where it left off.
/// </para>
/// </remarks>
public partial class M_202612061200_BuildAttachmentsIntoFiles : ISparkMigration
{
    public static long Version => 202612061200;
    public static string? Description => "Upload attachments are renamed to Files-legal names";

    /// <summary>Builds per batch.</summary>
    private const int PageSize = 64;

    /// <summary>Renames each session's file names by the map in <c>args.names</c>; a name not in it stays.</summary>
    private const string RenameScript = """
        var sessions = this.Sessions || [];
        for (var i = 0; i < sessions.length; i++) {
            var raw = sessions[i].RawFileNames;
            if (!raw) continue;
            for (var j = 0; j < raw.length; j++) {
                var renamed = args.names[raw[j]];
                if (renamed) raw[j] = renamed;
            }
        }
        """;

    [Inject] private readonly IDocumentStore? raven;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ILogger<M_202612061200_BuildAttachmentsIntoFiles>? logger;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        if (raven is null || store.ProviderName != SparkStoreProviders.RavenDb)
            return;

        var pending = await LegacyBuildsAsync(raven, cancellationToken);
        var moved = 0;
        foreach (var page in pending.Chunk(PageSize))
        {
            using var session = raven.OpenAsyncSession();
            foreach (var build in page)
            {
                foreach (var (from, to) in build.Attachments)
                {
                    session.Advanced.Defer(new CopyAttachmentCommandData(build.Id, from, build.Id, to, null));
                    session.Advanced.Defer(new DeleteAttachmentCommandData(build.Id, from, null));
                    moved++;
                }

                if (build.RawNames.Count > 0)
                {
                    session.Advanced.Defer(new PatchCommandData(build.Id, null, new PatchRequest
                    {
                        Script = RenameScript,
                        Values = { ["names"] = build.RawNames },
                    }));
                }
            }
            await session.SaveChangesAsync(cancellationToken);
        }

        logger?.LogInformation("Renamed {Attachments} upload attachment(s) of {Builds} build(s) to Files-legal names",
            moved, pending.Count);
    }

    /// <summary>Every build holding a legacy attachment or naming one in its sessions, with its renames.</summary>
    /// <remarks>
    /// A collection scan with a JavaScript projection: it reads the names off each document's metadata and needs no
    /// index, so it is never stale. The collection name is a validated identifier.
    /// </remarks>
    private static async Task<List<LegacyBuild>> LegacyBuildsAsync(IDocumentStore raven, CancellationToken cancellationToken)
    {
        var collection = RqlIdentifier.Collection(raven.Conventions.FindCollectionName(typeof(Build)));
        var pending = new List<LegacyBuild>();
        using var scan = raven.OpenAsyncSession();
        var query = scan.Advanced.AsyncRawQuery<BuildNames>($$"""
            from '{{collection}}' as b select {
                Id: id(b),
                Attachments: (getMetadata(b)['@attachments'] || []).map(function (a) { return a.Name; }),
                Raw: (b.Sessions || []).reduce(function (all, s) { return all.concat(s.RawFileNames || []); }, [])
            }
            """);
        await using var stream = await scan.Advanced.StreamAsync(query, cancellationToken);
        while (await stream.MoveNextAsync())
        {
            var row = stream.Current.Document;
            var id = row.Id ?? stream.Current.Id;
            var attachments = Renames(row.Attachments);
            var raw = Renames(row.Raw);
            if (attachments.Count > 0 || raw.Count > 0)
                pending.Add(new LegacyBuild(id, attachments, raw));
        }
        return pending;
    }

    private static Dictionary<string, string> Renames(IEnumerable<string>? names)
    {
        var renames = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var name in names ?? [])
            if (UploadAttachments.FromLegacy(name) is { } renamed)
                renames[name] = renamed;
        return renames;
    }

    private sealed record LegacyBuild(string Id, Dictionary<string, string> Attachments, Dictionary<string, string> RawNames);

    private sealed class BuildNames
    {
        public string? Id { get; set; }
        public List<string>? Attachments { get; set; }
        public List<string>? Raw { get; set; }
    }
}
