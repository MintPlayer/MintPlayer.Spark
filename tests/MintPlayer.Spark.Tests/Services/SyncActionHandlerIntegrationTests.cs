using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// Integration tests for <see cref="ISyncActionHandler"/> covering the reflective
/// dispatch chain that the ReflectionCache migration touched: collection name →
/// CLR type resolution, "Id" PropertyInfo extraction, and the actions-pipeline
/// MethodInfo lookups (OnSaveAsync / OnDeleteAsync). Existing
/// <see cref="SyncActionHandlerBuildPersistentObjectTests"/> covers the
/// PersistentObject construction step in isolation; this file exercises the
/// full HandleSaveAsync / HandleDeleteAsync flows against a real document store
/// through <see cref="SparkEndpointFactory{TContext}"/>.
/// </summary>
public class SyncActionHandlerIntegrationTests : SparkTestDriver
{
    private static readonly Guid DocTypeId = Guid.Parse("9c0a33aa-33aa-33aa-33aa-9c0a33aa33aa");

    private SparkEndpointFactory<GuardedContext> _factory = null!;
    private ISyncActionHandler _handler = null!;

    public override async Task InitializeAsync()
    {
        await base.InitializeAsync();
        _factory = new SparkEndpointFactory<GuardedContext>(Database, [GuardedDocModel.For(DocTypeId)]);
        _handler = _factory.GetService<ISyncActionHandler>();
    }

    public override async Task DisposeAsync()
    {
        await _factory.DisposeAsync();
        await base.DisposeAsync();
    }

    private async Task<string> SeedAsync(GuardedDoc doc)
    {
        using var session = _factory.OpenSession();
        await session.StoreAsync(doc);
        await session.SaveChangesAsync();
        return doc.Id!;
    }

    // --- HandleSaveAsync: insert path ----------------------------------------

    [Fact]
    public async Task HandleSaveAsync_with_null_documentId_creates_a_new_document_and_returns_generated_Id()
    {
        var data = new Dictionary<string, object?>
        {
            ["Name"] = "from-sync",
            ["IsVisible"] = true,
        };

        var generatedId = await _handler.HandleSaveAsync("GuardedDocs", documentId: null, data, properties: null);

        generatedId.Should().NotBeNullOrEmpty(
            "the insert path should reflect the generated Id off the saved entity via cached PropertyInfo");

        using var session = _factory.OpenSession();
        var loaded = await session.LoadAsync<GuardedDoc>(generatedId);
        loaded.Should().NotBeNull();
        loaded!.Name.Should().Be("from-sync");
        loaded.IsVisible.Should().BeTrue();
    }

    // --- HandleSaveAsync: update path ----------------------------------------

    [Fact]
    public async Task HandleSaveAsync_partial_update_leaves_unnamed_fields_at_their_stored_values()
    {
        // The regression this pins, end to end: a partial sync used to blank every model attribute
        // it did not mention, because the PO carried them all with a null value and the write path
        // does not consult IsValueChanged. Here IsVisible must survive a sync that only sends Name
        // — and it is load-bearing on this fixture, since IsVisible false would also lock the row
        // out of its own IsAllowedAsync gate on any later sync.
        var id = await SeedAsync(new GuardedDoc { Name = "before-sync", IsVisible = true });

        await _handler.HandleSaveAsync(
            "GuardedDocs", id,
            new Dictionary<string, object?> { ["Name"] = "after-sync" },
            properties: ["Name"]);

        using var session = _factory.OpenSession();
        var doc = await session.LoadAsync<GuardedDoc>(id);

        doc.Name.Should().Be("after-sync");
        doc.IsVisible.Should().BeTrue("a partial sync must not overwrite a field it never sent");
    }

    [Fact]
    public async Task HandleSaveAsync_with_existing_documentId_updates_the_document()
    {
        var id = await SeedAsync(new GuardedDoc { Name = "before-sync", IsVisible = true });

        var data = new Dictionary<string, object?>
        {
            ["Name"] = "after-sync",
            ["IsVisible"] = true,
        };

        var resultId = await _handler.HandleSaveAsync("GuardedDocs", id, data, properties: ["Name"]);

        resultId.Should().Be(id);

        using var session = _factory.OpenSession();
        var loaded = await session.LoadAsync<GuardedDoc>(id);
        loaded!.Name.Should().Be("after-sync");
    }

    // #467, D15: a replica's Update of a row this (owner) module deleted meanwhile — the ETL delete
    // had not reached the replica yet — is refused, never recreated from the replica's stale copy.
    [Fact]
    public async Task HandleSaveAsync_update_of_a_row_deleted_here_is_refused_and_not_recreated()
    {
        var id = await SeedAsync(new GuardedDoc { Name = "owned", IsVisible = true });
        using (var delete = _factory.OpenSession())
        {
            delete.Delete(typeof(GuardedDoc), id);
            await delete.SaveChangesAsync();
        }

        var data = new Dictionary<string, object?> { ["Name"] = "edited-on-replica", ["IsVisible"] = true };
        var act = () => _handler.HandleSaveAsync("GuardedDocs", id, data, properties: ["Name"], mustExist: true);

        await act.Should().ThrowAsync<MintPlayer.Spark.Exceptions.SparkConcurrencyException>();
        using var session = _factory.OpenSession();
        (await session.LoadAsync<GuardedDoc>(id)).Should().BeNull("the owner's delete stands");
    }

    // An Insert under the replica's id still creates (mustExist: false).
    [Fact]
    public async Task HandleSaveAsync_insert_under_a_replica_id_creates()
    {
        const string id = "GuardedDocs/from-replica";
        var data = new Dictionary<string, object?> { ["Name"] = "created-on-replica", ["IsVisible"] = true };

        // Ids compare ignoring case: a relational store keeps them lower case (#536 D7).
        (await _handler.HandleSaveAsync("GuardedDocs", id, data, properties: null))!.ToLowerInvariant().Should().Be(id.ToLowerInvariant());

        using var session = _factory.OpenSession();
        (await session.LoadAsync<GuardedDoc>(id))!.Name.Should().Be("created-on-replica");
    }

    // --- Collection name resolution ------------------------------------------

    [Fact]
    public async Task HandleSaveAsync_throws_when_collection_does_not_resolve_to_any_entity_type()
    {
        // ResolveEntityType walks every registered EntityTypeDefinition, looks up the CLR
        // type via cached resolution, and asks the document store's convention for the
        // collection name. An unknown collection should surface as an InvalidOperationException
        // rather than silently no-oping.
        var data = new Dictionary<string, object?> { ["Name"] = "x" };

        var act = () => _handler.HandleSaveAsync("DefinitelyNotARealCollectionName", null, data, null);

        await act.Should().ThrowAsync<InvalidOperationException>()
            .Where(e => e.Message.Contains("DefinitelyNotARealCollectionName"));
    }

    [Fact]
    public async Task HandleSaveAsync_collection_name_lookup_is_case_insensitive()
    {
        // The collection cache uses StringComparer.OrdinalIgnoreCase explicitly — pinned
        // because the new ReflectionCache primitive is case-sensitive, so we deliberately
        // kept the local cache for collection-name lookups.
        var data = new Dictionary<string, object?>
        {
            ["Name"] = "case-test",
            ["IsVisible"] = true,
        };

        // Lowercase variant must still resolve.
        var generatedId = await _handler.HandleSaveAsync("guardeddocs", documentId: null, data, properties: null);

        generatedId.Should().NotBeNullOrEmpty();
    }

    // --- HandleDeleteAsync ----------------------------------------------------

    [Fact]
    public async Task HandleDeleteAsync_removes_the_document_through_the_actions_pipeline()
    {
        var id = await SeedAsync(new GuardedDoc { Name = "to-delete", IsVisible = true });

        await _handler.HandleDeleteAsync("GuardedDocs", id);

        using var session = _factory.OpenSession();
        var loaded = await session.LoadAsync<GuardedDoc>(id);
        loaded.Should().BeNull();
    }

    [Fact]
    public async Task HandleDeleteAsync_throws_when_collection_is_unknown()
    {
        var act = () => _handler.HandleDeleteAsync("DefinitelyNotARealCollectionName", "docs/anything");

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    // --- Repeat-call cache stability -----------------------------------------

    [Fact]
    public async Task Repeat_HandleSaveAsync_calls_for_the_same_collection_succeed_consistently()
    {
        // The collection-name cache and the ResolveType cache (now backed by ReflectionCache)
        // should make the second call see the cached resolution. Verify both calls succeed
        // and produce documents of the right shape.
        var data1 = new Dictionary<string, object?> { ["Name"] = "first", ["IsVisible"] = true };
        var data2 = new Dictionary<string, object?> { ["Name"] = "second", ["IsVisible"] = true };

        var id1 = await _handler.HandleSaveAsync("GuardedDocs", null, data1, null);
        var id2 = await _handler.HandleSaveAsync("GuardedDocs", null, data2, null);

        id1.Should().NotBeNullOrEmpty();
        id2.Should().NotBeNullOrEmpty();
        id1.Should().NotBe(id2);

        using var session = _factory.OpenSession();
        var doc1 = await session.LoadAsync<GuardedDoc>(id1);
        var doc2 = await session.LoadAsync<GuardedDoc>(id2);
        doc1!.Name.Should().Be("first");
        doc2!.Name.Should().Be("second");
    }
}
