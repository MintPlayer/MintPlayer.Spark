using CodeCoverage.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Migrations;
using Raven.Client.Documents;
using Raven.Client.Documents.Operations;
using Raven.Client.Documents.Queries;

namespace CodeCoverage.Migrations;

/// <summary>
/// Writes <c>Date</c> onto every commit saved before <see cref="Commit.Date"/> existed (#756 M8i).
/// </summary>
/// <remarks>
/// <para>
/// <c>Commits_ByRepository</c> is a view since #756, and its <c>Date</c> is <c>commit.Date</c>, the document's own field,
/// so RavenDB projects it from the document with its offset (a stored <see cref="DateTimeOffset"/> is flattened to UTC,
/// ravendb#17901). The native index computed <c>AuthoredAt ?? FirstSeenAtUtc</c> instead, and kept a stored
/// <c>DateRaw</c> wrapper for a document with no <c>Date</c>. A commit saved since the getter exists carries the field; an
/// older one sorted last and showed no date until something saved it again. This writes the same coalesce onto each of
/// them, as text, so the offset is the one the document holds.
/// </para>
/// <para>
/// One patch over the collection: a commit that has its date already is left as it is, and RavenDB writes no document the
/// script does not change. RavenDB only (PRD D3 (b)): a database on another store stores the getter with every commit.
/// </para>
/// </remarks>
public partial class M_202612061300_CommitsCarryTheirDate : ISparkMigration
{
    public static long Version => 202612061300;
    public static string? Description => "Commits saved before Commit.Date existed carry it";

    [Inject] private readonly IDocumentStore? raven;
    [Inject] private readonly ILogger<M_202612061300_CommitsCarryTheirDate>? logger;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        if (raven is null)
            return;

        var collection = RqlIdentifier.Collection(raven.Conventions.FindCollectionName(typeof(Commit)));
        var result = await RavenBulkOperation.RunAsync(raven, new PatchByQueryOperation(new IndexQuery
        {
            Query = $$"""
                from '{{collection}}' as c update {
                    if (c.Date == null) {
                        var date = c.AuthoredAt != null ? c.AuthoredAt : c.FirstSeenAtUtc;
                        if (date != null) { c.Date = date; }
                    }
                }
                """,
        }), cancellationToken);

        logger?.LogInformation("Commits given their date: {Total} examined", result.Total);
    }
}
