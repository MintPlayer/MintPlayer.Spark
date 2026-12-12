using MintPlayer.Spark.Abstractions.Storage;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Indexes;
using CodeCoverage.Migrations;
using MintPlayer.Spark;
using Xunit;

namespace CodeCoverage.Tests.Indexes;

/// <summary>
/// <see cref="Commits_ByRepository"/> as a Spark view on RavenDB (#756 M8i): a commit's date keeps the offset its author
/// wrote, and <see cref="M_202612061300_CommitsCarryTheirDate"/> gives the date to a commit saved before
/// <see cref="Commit.Date"/> existed.
/// </summary>
/// <remarks>
/// RavenDB flattens a stored <see cref="DateTimeOffset"/> index field to UTC when a projection reads it back
/// (ravendb#17901). The native index kept <c>Date</c> unstored and a stored <c>DateRaw</c> wrapper for documents without
/// the field. The view leaves the document's own <c>DateTimeOffset</c> unstored (the provider's rule), and the migration
/// writes the field onto the older documents, so no wrapper is needed. See <see cref="CommitIndexShapeGuardTests"/>.
/// </remarks>
public class CommitsByRepositoryViewTests : CoverageTest
{

    private static readonly string Repository = CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, 1);
    private static readonly DateTimeOffset Authored = new(2026, 10, 1, 10, 0, 0, TimeSpan.FromHours(2));
    private static readonly DateTimeOffset FirstSeen = new(2026, 10, 2, 8, 30, 0, TimeSpan.FromHours(-5));

    private static async Task SeedAsync(ISparkStore store)
    {
        using var session = store.OpenSession();
        await session.StoreAsync(
            new Commit
            {
                Repository = Repository,
                Sha = "authored",
                Branch = "main",
                AuthoredAt = Authored,
                FirstSeenAtUtc = FirstSeen,
            },
            Commit.DocumentId(EForgeProvider.GitHub, 1, "authored"));
        await session.StoreAsync(
            new Commit
            {
                Repository = Repository,
                Sha = "seen",
                Branch = "main",
                FirstSeenAtUtc = FirstSeen,
            },
            Commit.DocumentId(EForgeProvider.GitHub, 1, "seen"));
        await session.SaveChangesAsync();
    }

    private static async Task<Dictionary<string, DateTimeOffset?>> DatesAsync(ISparkStore store)
    {
        using var session = store.OpenSession();
        var spark = session;
        var rows = await spark.ToListAsync(spark.Query<VCommit, Commits_ByRepository>().Where(c => c.Repository == Repository));
        return rows.ToDictionary(r => r.Sha, r => r.Date);
    }

    /// <summary>The document's own <c>Date</c>, read through the view, with the offset its author wrote.</summary>
    [Fact]
    public async Task A_commits_date_keeps_its_offset_through_the_view()
    {
        var store = Store;
        await SeedAsync(store);
        await WaitForConsistencyAsync();

        var dates = await DatesAsync(store);

        dates["authored"].Should().Be(Authored);
        // PostgreSQL keeps the instant, at offset 0: timestamptz has no offset (guide-relational-stores.md).
        if (Store.ProviderName == SparkStoreProviders.PostgreSql)
            return;
        dates["authored"]!.Value.Offset.Should().Be(TimeSpan.FromHours(2));
        dates["seen"]!.Value.Offset.Should().Be(TimeSpan.FromHours(-5), "a commit without an author date falls back to when it was first seen");
    }

    /// <summary>
    /// The deployed index leaves <c>Date</c> unstored, so a projection reads it from the document, and does not index the
    /// complex <c>Coverage</c>, which Corax refuses. A <c>StoreAllFields</c> coming back would flatten every offset.
    /// </summary>
    [SkippableFact]
    public void The_deployed_view_reads_the_date_from_the_document()
    {
        Skip.IfNot(Store.ProviderName == SparkStoreProviders.RavenDb, "The index definition is RavenDB's (#777).");
        var store = Store.AsRavenStore();

        var definition = store.Maintenance.Send(new Raven.Client.Documents.Operations.Indexes.GetIndexOperation(nameof(Commits_ByRepository)));

        definition.Should().NotBeNull();
        definition.Fields.TryGetValue(nameof(VCommit.Date), out var date);
        (date?.Storage == Raven.Client.Documents.Indexes.FieldStorage.Yes).Should().BeFalse("a stored DateTimeOffset is flattened to UTC");
        definition.Fields[nameof(VCommit.Coverage)].Indexing.Should().Be(Raven.Client.Documents.Indexes.FieldIndexing.No);
        definition.Fields[nameof(VCommit.HasCoverage)].Storage.Should().Be(Raven.Client.Documents.Indexes.FieldStorage.Yes, "a computed field exists only in the index");
    }

    /// <summary>
    /// A commit saved before <see cref="Commit.Date"/> existed has no <c>Date</c> field, so the view has no date for it;
    /// the migration writes the same coalesce the getter computes, with the document's offsets.
    /// </summary>
    [SkippableFact]
    public async Task The_migration_gives_a_commit_without_a_date_its_date()
    {
        Skip.IfNot(Store.ProviderName == SparkStoreProviders.RavenDb, "A RavenDB data migration over documents that lack a field (#777).");
        var store = Store;
        await SeedAsync(store);
        await RavenBulkOperation.RunAsync(store.AsRavenStore(), new Raven.Client.Documents.Operations.PatchByQueryOperation(new Raven.Client.Documents.Queries.IndexQuery
        {
            Query = "from Commits as c update { delete c.Date; }",
        }), CancellationToken.None);
        await WaitForConsistencyAsync();
        (await DatesAsync(store)).Values.All(d => d is null).Should().BeTrue("the documents are the shape an older release wrote");

        await new M_202612061300_CommitsCarryTheirDate(raven: store.AsRavenStore(), logger: null).UpAsync(CancellationToken.None);
        await WaitForConsistencyAsync();

        var dates = await DatesAsync(store);
        dates["authored"].Should().Be(Authored);
        dates["authored"]!.Value.Offset.Should().Be(TimeSpan.FromHours(2));
        dates["seen"].Should().Be(FirstSeen);
        dates["seen"]!.Value.Offset.Should().Be(TimeSpan.FromHours(-5));
    }

    /// <summary>On another store the migration has no RavenDB and returns at once (PRD D3 (b)).</summary>
    [Fact]
    public async Task Without_RavenDB_the_migration_does_nothing()
        => await new M_202612061300_CommitsCarryTheirDate(raven: null, logger: null).UpAsync(CancellationToken.None);
}
