using CodeCoverage.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Migrations;
using Raven.Client;
using Raven.Client.Documents;
using Raven.Client.Documents.Commands.Batches;
using Raven.Client.Documents.Operations;
using Raven.Client.Documents.Queries;

namespace CodeCoverage.Migrations;

/// <summary>
/// Moves every document whose id is outside its collection to the same id with its collection in front (#777): the
/// builds, file coverages, tree summaries and commit assemblies nested under a commit's id
/// (<c>Commits/github/1/{sha}/builds/{run}-{attempt}</c> becomes <c>Builds/Commits/github/1/{sha}/builds/{run}-{attempt}</c>),
/// the run data under the singular <c>DependencyUpdateRunData/</c> and the package records under <c>PackageReleases/</c>.
/// </summary>
/// <remarks>
/// <para>
/// A relational store keys a natural id by its collection's prefix, so these ids were no ids of their table there, and
/// CodeCoverage could not run on PostgreSQL or SQL Server. RavenDB keeps the collection in the document's metadata and
/// took any id, which is where the documents this moves were written. SeoTester's page results moved the same way
/// (<c>M_202612061800_NaturalIdsUnderTheirCollection</c>, #756 M9).
/// </para>
/// <para>
/// The four phases of <see cref="M_202609210900_ForgeQualifiedDocumentIds"/>, which re-keyed the same collections on a
/// restored production copy, in the same order, because the order is what makes a failure recoverable:
/// </para>
/// <list type="number">
/// <item><description>
/// <b>Put</b> every document at its new id, with the ids it refers to (<c>LatestBuildId</c>, <c>BuildId</c>,
/// <c>Origin.FromBuildId</c>, an assembly's builds) rewritten by the same rule in the same script. The open messages'
/// payloads name builds too, and are rewritten in place, so a parse or a comment queued before the deploy finds its build.
/// </description></item>
/// <item><description>
/// <b>Copy the attachments</b> of each build onto its new id: <c>put()</c> does not carry them, and they are the uploaded
/// reports and file lists (<see cref="Ingestion.IRunDataFiles"/>), which nothing can rebuild. A copy shares the stored
/// bytes (spike A4 of #756).
/// </description></item>
/// <item><description>
/// <b>Verify</b> that a collection holding old ids holds new ones too, and refuse to continue otherwise.
/// </description></item>
/// <item><description>
/// <b>Delete</b> the old ids, last, which deletes the old builds' attachments with them.
/// </description></item>
/// </list>
/// <para>
/// Re-entrant: the applied marker is written only after <c>Up</c> returns, so a failure anywhere means the next start
/// runs this again from the top. Each script acts only on an old id, and an attachment copied again replaces itself, so
/// a second run finishes what the first began. RavenDB only (#756 PRD D3 (b)): a database on another store was never
/// written with these ids.
/// </para>
/// </remarks>
public partial class M_202612062100_OwnedIdsUnderTheirCollection : ISparkMigration
{
    public static long Version => 202612062100;
    public static string? Description => "Builds, file coverages, tree summaries, assemblies, run data and package records under their collection";

    /// <summary>The prefix every id nested under a commit started with.</summary>
    private const string CommitsPrefix = "Commits/";

    /// <summary>Attachments copied per save (one build has several).</summary>
    private const int AttachmentBatch = 64;

    /// <summary>How long the counts and the delete may wait for RavenDB to catch up with the put phase.</summary>
    /// <remarks>See <see cref="M_202609210900_ForgeQualifiedDocumentIds.IndexCatchUpBudget"/>: a bulk operation on a stale
    /// result is refused, and a stale count would decide a delete on the database as it was before this ran.</remarks>
    internal static TimeSpan CatchUpBudget { get; set; } = TimeSpan.FromMinutes(10);

    /// <summary>
    /// The new id of an id nested under a commit, by its shape: the one rule every reference is rewritten by. An id that is
    /// no such id (a commit's, or one already moved) comes back unchanged.
    /// </summary>
    /// <remarks>
    /// ⚠️ No regex and no backslash in a patch script: RavenDB's query scanner reads every string literal inside the
    /// function body, and a regex such as <c>/"(Commits\/[^"]*)"/</c> holds a string with <c>\/</c> in it, which it refuses
    /// as an unrecognized escape (PR #779's first run). Ids are compared case-insensitively, as RavenDB compares them.
    /// </remarks>
    private const string RekeyFunction = """
        function endsWith(value, suffix) {
            return value.length >= suffix.length && value.substring(value.length - suffix.length).toLowerCase() === suffix;
        }
        function lastSegmentAfter(value, marker) {
            var at = value.toLowerCase().lastIndexOf(marker);
            return at > 0 && at + marker.length < value.length && value.indexOf('/', at + marker.length) < 0;
        }
        function rekey(value) {
            if (typeof value !== 'string' || value.toLowerCase().indexOf('commits/') !== 0) return value;
            if (lastSegmentAfter(value, '/assembly/files/')) return 'FileCoverages/' + value;
            if (endsWith(value, '/assembly/tree')) return 'BuildTreeSummaries/' + value;
            if (endsWith(value, '/assembly')) return 'CommitAssemblies/' + value;
            if (lastSegmentAfter(value, '/files/')) return 'FileCoverages/' + value;
            if (endsWith(value, '/tree')) return 'BuildTreeSummaries/' + value;
            if (lastSegmentAfter(value, '/builds/')) return 'Builds/' + value;
            return value;
        }
        function rekeyPayload(json) {
            var keys = ['"BuildId":"', '"buildId":"'];
            for (var k = 0; k < keys.length; k++) {
                var from = 0;
                var at;
                while ((at = json.indexOf(keys[k], from)) >= 0) {
                    var start = at + keys[k].length;
                    var end = json.indexOf('"', start);
                    if (end < 0) break;
                    var moved = rekey(json.substring(start, end));
                    json = json.substring(0, start) + moved + json.substring(end);
                    from = start + moved.length + 1;
                }
            }
            return json;
        }
        """;

    [Inject] private readonly IDocumentStore? raven;
    [Inject] private readonly ISparkStore sparkStore;
    [Inject] private readonly ILogger<M_202612062100_OwnedIdsUnderTheirCollection> logger;

    private IDocumentStore store => raven ?? throw new InvalidOperationException("A RavenDB migration ran without RavenDB.");

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        if (raven is null || sparkStore.ProviderName != SparkStoreProviders.RavenDb)
            return;

        // Phase 1: put, with the references rewritten in the same pass.
        await PatchAsync("Commits", $$"""
            from Commits as d update {
                {{RekeyFunction}}
                if (d.LatestBuildId) { d.LatestBuildId = rekey(d.LatestBuildId); }
            }
            """, cancellationToken);

        await PatchAsync("Builds", """
            from Builds as d update {
                if (id(d).toLowerCase().indexOf('commits/') === 0) { put('Builds/' + id(d), d); }
            }
            """, cancellationToken);

        await PatchAsync("FileCoverages", $$"""
            from FileCoverages as d update {
                {{RekeyFunction}}
                if (id(d).toLowerCase().indexOf('commits/') === 0) {
                    d.BuildId = rekey(d.BuildId);
                    if (d.Origin) { d.Origin.FromBuildId = rekey(d.Origin.FromBuildId); }
                    put('FileCoverages/' + id(d), d);
                }
            }
            """, cancellationToken);

        await PatchAsync("BuildTreeSummaries", $$"""
            from BuildTreeSummaries as d update {
                {{RekeyFunction}}
                if (id(d).toLowerCase().indexOf('commits/') === 0) {
                    d.BuildId = rekey(d.BuildId);
                    put('BuildTreeSummaries/' + id(d), d);
                }
            }
            """, cancellationToken);

        await PatchAsync("CommitAssemblies", $$"""
            from CommitAssemblies as d update {
                {{RekeyFunction}}
                if (id(d).toLowerCase().indexOf('commits/') === 0) {
                    if (d.Builds) {
                        for (var i = 0; i < d.Builds.length; i++) { d.Builds[i].BuildId = rekey(d.Builds[i].BuildId); }
                    }
                    put('CommitAssemblies/' + id(d), d);
                }
            }
            """, cancellationToken);

        await PatchAsync("DependencyUpdateRunDatas", """
            from DependencyUpdateRunDatas as d update {
                if (id(d).toLowerCase().indexOf('dependencyupdaterundata/') === 0) {
                    put('DependencyUpdateRunDatas/' + id(d).substring('DependencyUpdateRunData/'.length), d);
                }
            }
            """, cancellationToken);

        await PatchAsync("PackageReleaseRecords", """
            from PackageReleaseRecords as d update {
                if (id(d).toLowerCase().indexOf('packagereleases/') === 0) {
                    put('PackageReleaseRecords/' + id(d).substring('PackageReleases/'.length), d);
                }
            }
            """, cancellationToken);

        // A message's payload is a JSON string; only its build ids move. Property names are matched either way round,
        // as the serializer's options decide them; the serializer writes no whitespace.
        await PatchAsync("SparkMessages", $$"""
            from SparkMessages as d update {
                {{RekeyFunction}}
                if (d.PayloadJson && d.PayloadJson.toLowerCase().indexOf('"commits/') >= 0) {
                    var rewritten = rekeyPayload(d.PayloadJson);
                    if (rewritten !== d.PayloadJson) { d.PayloadJson = rewritten; }
                }
            }
            """, cancellationToken);

        // Phase 2: the builds' attachments, before anything is deleted.
        await CopyBuildAttachmentsAsync(cancellationToken);

        // Phases 3 and 4.
        foreach (var (collection, legacy, moved) in Targets)
            await VerifyAndDeleteAsync(collection, legacy, moved, cancellationToken);
    }

    /// <summary>The collections whose ids move: the prefix of the old ids, and of the new ones.</summary>
    private static readonly (string Collection, string Legacy, string Moved)[] Targets =
    [
        ("FileCoverages", CommitsPrefix, FileCoverage.Prefix),
        ("BuildTreeSummaries", CommitsPrefix, BuildTreeSummary.Prefix),
        ("CommitAssemblies", CommitsPrefix, CommitAssembly.Prefix),
        ("Builds", CommitsPrefix, Build.Prefix),
        ("DependencyUpdateRunDatas", "DependencyUpdateRunData/", DependencyUpdateRunData.Prefix),
        ("PackageReleaseRecords", "PackageReleases/", PackageReleaseRecord.Prefix),
    ];

    private async Task PatchAsync(string collection, string script, CancellationToken cancellationToken)
    {
        var result = await MintPlayer.Spark.RavenBulkOperation.RunAsync(store,
            new PatchByQueryOperation(new IndexQuery { Query = script }, new QueryOperationOptions { StaleTimeout = CatchUpBudget }),
            cancellationToken);
        // "Scanned", not "moved": the script skips a document already at its new id, which the operation still matched.
        logger.LogInformation("Ids under their collection, {Collection}: {Count} documents scanned", collection, result.Total);
    }

    /// <summary>Copies every attachment of each old build onto its new id.</summary>
    /// <remarks>
    /// <para>
    /// A client-side loop, because a patch script cannot reach attachments. The names come off each old document's
    /// metadata in one scan with a JavaScript projection, a collection query that needs no index and so is never stale.
    /// </para>
    /// <para>
    /// ⚠️ Every name is copied, also on a second run, and none is skipped for being on the new id already: the new id's
    /// metadata was written by <c>put()</c> from the old document's, so it is no proof that the bytes are there. A copy onto
    /// a name the new id has replaces it with the same bytes.
    /// </para>
    /// </remarks>
    private async Task CopyBuildAttachmentsAsync(CancellationToken cancellationToken)
    {
        var pending = new List<(string From, string To, string Name)>();
        using (var scan = store.OpenAsyncSession())
        {
            var query = scan.Advanced.AsyncRawQuery<BuildAttachments>("""
                from Builds as b where startsWith(id(b), $legacy) select {
                    Id: id(b),
                    Names: (getMetadata(b)['@attachments'] || []).map(function (a) { return a.Name; })
                }
                """).AddParameter("legacy", CommitsPrefix);
            await using var stream = await scan.Advanced.StreamAsync(query, cancellationToken);
            while (await stream.MoveNextAsync())
            {
                var row = stream.Current.Document;
                if ((row.Id ?? stream.Current.Id) is not { } id || !id.StartsWith(CommitsPrefix, StringComparison.OrdinalIgnoreCase))
                    continue;
                foreach (var name in row.Names ?? [])
                    pending.Add((id, Build.Prefix + id, name));
            }
        }

        foreach (var batch in pending.Chunk(AttachmentBatch))
        {
            using var session = store.OpenAsyncSession();
            foreach (var (from, to, name) in batch)
                session.Advanced.Defer(new CopyAttachmentCommandData(from, name, to, name, null));
            await session.SaveChangesAsync(cancellationToken);
        }

        logger.LogInformation("Ids under their collection: {Count} build attachments copied onto the moved builds", pending.Count);
    }

    /// <summary>Refuses to delete a collection's old ids unless new ones are there, then deletes them.</summary>
    /// <remarks>
    /// The guard is what makes a failed put phase recoverable: a script that silently processed nothing (a mistyped field or
    /// collection is enough, and reports success) would otherwise be followed by a delete of the only copy.
    /// </remarks>
    private async Task VerifyAndDeleteAsync(string collection, string legacy, string moved, CancellationToken cancellationToken)
    {
        var legacyCount = await CountAsync(collection, legacy, cancellationToken);
        if (legacyCount == 0)
            return;

        var movedCount = await CountAsync(collection, moved, cancellationToken);
        if (movedCount < legacyCount)
        {
            throw new InvalidOperationException(
                $"Refusing to delete {legacyCount} '{collection}' documents under '{legacy}': only {movedCount} were found under "
                + $"'{moved}', so deleting would destroy the only copy of the rest. The put phase did not move them all; the old "
                + "documents are untouched, so the next start runs this migration again.");
        }

        var result = await MintPlayer.Spark.RavenBulkOperation.RunAsync(store, new PatchByQueryOperation(new IndexQuery
        {
            // The prefix is a value, so a parameter; only the collection is spliced, and validated (#264).
            Query = $"from {RqlIdentifier.Collection(collection)} as d where startsWith(id(d), $legacy) update {{ del(id(d)); }}",
            QueryParameters = new Parameters { ["legacy"] = legacy },
            WaitForNonStaleResults = true,
            WaitForNonStaleResultsTimeout = CatchUpBudget,
        }, new QueryOperationOptions { StaleTimeout = CatchUpBudget }), cancellationToken);

        logger.LogInformation("Ids under their collection, {Collection}: {Moved} moved, {Removed} old ids removed ({Scanned} scanned)",
            collection, movedCount, legacyCount, result.Total);
    }

    /// <summary>How many documents of <paramref name="collection"/> have an id starting with <paramref name="prefix"/>.</summary>
    /// <remarks><c>limit 0</c> and the query statistics, as <c>select count()</c> works in group-by queries only.</remarks>
    private async Task<long> CountAsync(string collection, string prefix, CancellationToken cancellationToken)
    {
        using var session = store.OpenAsyncSession();
        var query = session.Advanced
            .AsyncRawQuery<object>($"from {RqlIdentifier.Collection(collection)} as d where startsWith(id(d), $p) limit 0")
            .AddParameter("p", prefix)
            .WaitForNonStaleResults(CatchUpBudget)
            .Statistics(out var statistics);
        await query.ToListAsync(cancellationToken);

        if (statistics.IsStale)
        {
            throw new InvalidOperationException(
                $"Counting '{collection}' documents under '{prefix}' timed out waiting for RavenDB to catch up ({CatchUpBudget}); "
                + "the old documents are untouched, so the next start runs this migration again.");
        }
        return statistics.TotalResults;
    }

    private sealed class BuildAttachments
    {
        public string? Id { get; set; }
        public List<string>? Names { get; set; }
    }
}
