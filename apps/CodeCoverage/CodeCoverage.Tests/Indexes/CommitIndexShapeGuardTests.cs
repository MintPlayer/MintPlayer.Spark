using System.Reflection;
using CodeCoverage.Indexes;
using CodeCoverage.Entities;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Views;
using Raven.Client.Documents.Indexes;
using Xunit;

namespace CodeCoverage.Tests.Indexes;

/// <summary>
/// Guards the property that makes this app's <see cref="DateTimeOffset"/> data safe — which is
/// currently the absence of one line, not a design decision anyone wrote down.
/// </summary>
/// <remarks>
/// <para>
/// RavenDB destroys a <c>DateTimeOffset</c>'s offset when the value becomes a <em>stored scalar index
/// field</em> read back through a projection. <see cref="Commit"/> is the only <em>indexed</em> entity
/// in this app carrying a <c>DateTimeOffset</c> (<c>AuthoredAt</c>, <c>FirstSeenAtUtc</c>, <c>Date</c>) —
/// and it has no generated index, so the trigger and the type never meet. (Entities that are only
/// loaded by id, such as <c>RepositoryManifest</c>, may carry one: the document keeps the offset.) Every generated index
/// emits <c>StoreAllFields</c> unconditionally.
/// </para>
/// <para>
/// <see cref="Commits_ByRepository"/> is a Spark view since #756 M8i. The provider leaves a view's member unstored
/// when it is the document's own <c>DateTimeOffset</c>, so RavenDB reads it from the document with its offset, and
/// stores the rest; that the deployed index keeps <c>Date</c> unstored is checked against the server in
/// <see cref="CommitsByRepositoryViewTests"/>.
/// </para>
/// <para>
/// Those offsets are real data, not incidental: a git author timestamp carries the committer's own
/// timezone and arrives that way from the GitHub webhook, and it is displayed — via
/// <c>BrowseController</c>'s commit list and the trend chart. Adding <c>[GenerateIndex]</c> to
/// <c>Commit</c>, or a <c>StoreAllFields</c> / <c>Store(...)</c> to this index, would silently start
/// flattening them. Nothing would fail: ordering, filtering and row counts all stay correct, because
/// the instant is preserved.
/// </para>
/// <para>
/// If you are here because this test failed, the fix is not to delete it. Add the
/// <c>{Name}Raw</c> wrapper companions so the offsets survive the projection — see
/// <c>docs/guide-dates-and-sorting.md</c>.
/// </para>
/// </remarks>
public class CommitIndexShapeGuardTests
{
    [Fact]
    public void Commit_has_no_generated_index()
    {
        typeof(Commit).GetCustomAttributes()
            .Any(a => a.GetType().Name == "GenerateIndexAttribute")
            .Should().BeFalse(
                "a generated index emits StoreAllFields unconditionally, which would flatten every " +
                "DateTimeOffset on Commit the moment it is projected");
    }

    /// <summary>
    /// The claim the two tests above rest on. If a <c>DateTimeOffset</c> ever appears on another
    /// entity, that entity needs checking too — most likely it has a generated index and therefore
    /// needs wrapper companions.
    /// <para>
    /// ⚠️ Scoped to the entity namespace, deliberately. It used to scan the whole assembly, which
    /// made it fire on <c>BranchCommitPushed.AuthoredAt</c> — a bus message payload that is never a
    /// document, never indexed and never projected. That is a false positive, and the tempting
    /// "fix" of changing the message to <c>DateTime</c> would have dropped the offset in transit:
    /// precisely the class of silent loss this guard was written to catch.
    /// </para>
    /// </summary>
    /// <remarks>
    /// Scoped to entities an index reads, deliberately. A document that is only ever loaded by id
    /// (<c>RepositoryManifest.ScannedAt</c>) keeps its offset: RavenDB stores a <c>DateTimeOffset</c>
    /// in the document JSON intact, and the defect needs a stored index field read back through a
    /// projection. Banning the type on every entity forced such fields to <c>DateTime</c> for no
    /// reason. An entity that gains an index is caught again the moment it does.
    /// </remarks>
    [Fact]
    public void Commit_is_still_the_only_indexed_entity_carrying_a_DateTimeOffset()
    {
        var offenders = DateTimeOffsetOffenders(EntityTypes(), IndexedEntities(EntityTypes(), IndexTypes()))
            .Where(o => !o.StartsWith(nameof(Commit) + ".", StringComparison.Ordinal))
            .ToList();

        offenders.Should().BeEmpty(
            "every other temporal field an index reads is a plain DateTime, which the defect does not " +
            "touch; a new DateTimeOffset on an indexed entity needs its index shape checked");
    }

    /// <summary>
    /// Makes the guard above falsifiable: if index discovery found nothing, it would pass vacuously.
    /// These are the app's indexed entities as of 2026-10-09 — two hand-written indexes and five
    /// <c>[GenerateIndex]</c> entities.
    /// </summary>
    [Fact]
    public void Index_discovery_finds_the_known_indexed_entities()
    {
        var indexed = IndexedEntities(EntityTypes(), IndexTypes()).Select(t => t.Name).ToList();

        indexed.Should().Contain(nameof(Commit));
        indexed.Should().Contain(nameof(ApiToken));
        indexed.Should().Contain(nameof(Repository));
        indexed.Should().Contain(nameof(Account));
        indexed.Should().NotContain(nameof(RepositoryManifest), "it is loaded by id only");
    }

    [Fact]
    public void A_DateTimeOffset_is_an_offender_only_on_an_indexed_entity()
    {
        var entities = new[] { typeof(IndexedFixture), typeof(UnindexedFixture) };
        var indexed = IndexedEntities(entities, [typeof(IndexedFixtureIndex)]);

        DateTimeOffsetOffenders(entities, indexed).Should().Equal("IndexedFixture.When");
    }

    private static IEnumerable<Type> EntityTypes() => typeof(Commit).Assembly.GetTypes()
        // Entities only: a bus message payload lives inside SparkMessage's JSON and is never indexed
        // (BranchCommitPushed.AuthoredAt), and forcing it to DateTime would drop the offset in transit.
        .Where(t => t.Namespace == typeof(Commit).Namespace && t.IsClass && !t.IsAbstract);

    private static IEnumerable<Type> IndexTypes() =>
        typeof(Commits_ByRepository).Assembly.GetTypes().Concat(typeof(Commit).Assembly.GetTypes());

    /// <summary>
    /// The entities an index maps: a <c>[GenerateIndex]</c> entity, the document type of an
    /// <see cref="AbstractIndexCreationTask{TDocument}"/>, or every type a Spark view reads, its <c>Load</c>s included
    /// (<see cref="ISparkView.ReadTypes"/>). ⚠️ A <c>LoadDocument&lt;T&gt;</c> inside a native index's map is not
    /// visible to reflection; such a T must also be indexed directly or carry no DateTimeOffset.
    /// </summary>
    private static List<Type> IndexedEntities(IEnumerable<Type> entities, IEnumerable<Type> indexTypes)
    {
        var concrete = indexTypes.Where(t => t.IsClass && !t.IsAbstract).ToList();
        var mapped = concrete
            .Select(DocumentTypeOf)
            .OfType<Type>()
            .Concat(concrete
                .Where(t => typeof(ISparkView).IsAssignableFrom(t))
                .SelectMany(t => ((ISparkView)Activator.CreateInstance(t)!).ReadTypes))
            .ToHashSet();
        return entities
            .Where(t => mapped.Contains(t) || t.GetCustomAttribute<GenerateIndexAttribute>() is not null)
            .ToList();
    }

    private static Type? DocumentTypeOf(Type index)
    {
        for (var t = index.BaseType; t is not null; t = t.BaseType)
            if (t.IsGenericType && t.GetGenericTypeDefinition() == typeof(AbstractIndexCreationTask<>))
                return t.GetGenericArguments()[0];
        return null;
    }

    private static IEnumerable<string> DateTimeOffsetOffenders(IEnumerable<Type> entities, IReadOnlyCollection<Type> indexed) =>
        entities
            .Where(indexed.Contains)
            .SelectMany(t => t.GetProperties(BindingFlags.Public | BindingFlags.Instance)
                .Where(p => (Nullable.GetUnderlyingType(p.PropertyType) ?? p.PropertyType) == typeof(DateTimeOffset))
                .Select(p => $"{t.Name}.{p.Name}"))
            .OrderBy(x => x, StringComparer.Ordinal);

    private sealed class IndexedFixture { public DateTimeOffset When { get; set; } }
    private sealed class UnindexedFixture { public DateTimeOffset When { get; set; } }
    private sealed class IndexedFixtureIndex : AbstractIndexCreationTask<IndexedFixture> { }
}
