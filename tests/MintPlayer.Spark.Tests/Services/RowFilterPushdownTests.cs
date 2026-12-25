using MintPlayer.Spark.Tests._Infrastructure;
using System.Reflection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Configuration;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Services.Breadcrumb;
using MintPlayer.Spark.Testing;
using NSubstitute;
using Raven.Client.Documents;
using Raven.Client.Documents.Linq;
using Raven.Client.Documents.Session;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// M1 (#236), #912: the access rule as an expression the framework composes into the
/// RavenDB query, with single-row checks derived by compiling the same expression.
/// <para>
/// Derivation, not interaction: a rule of expressions gives list and detail from one source of truth, and a type with a
/// check too must pass both. A rule that is true for every row means "no restriction for this caller"; one that is false for
/// every row means "nothing", evaluated in memory because a constant predicate need not (and may not) survive query
/// translation.
/// </para>
/// </summary>
public class RowFilterPushdownTests : RavenSparkTestDriver
{
    public class Note
    {
        public string? Id { get; set; }
        public string Title { get; set; } = string.Empty;
        public string Owner { get; set; } = string.Empty;
    }

    public class VNote
    {
        public string? Id { get; set; }
        public string Title { get; set; } = string.Empty;
    }

    /// <summary>Who is asking.</summary>
    public sealed class Caller
    {
        public string? UserId { get; set; } = "alice";
        public bool IsAdmin { get; set; }
        /// <summary>How often a scope was resolved, to pin the M2 memo.</summary>
        public int Resolutions { get; set; }
    }

    public sealed record Me(string? UserId, bool IsAdmin);

    /// <summary>Expressions only. The scope is asked per type and action, as one that depends on the action would be.</summary>
    public sealed class ScopedNoteRules(Caller caller) : SparkAccessRules
    {
        private readonly Caller caller = caller;

        protected override void Configure(AccessRulesBuilder rules)
        {
            rules.Scope<ScopedNoteRules, Me>(async (self, context, _) =>
            {
                await Task.Yield();   // prove the async path: genuinely suspends before returning
                self.caller.Resolutions++;
                return new Me(self.caller.UserId, self.caller.IsAdmin);
            });
            rules.For<Note>().Using<Me>("Own notes")
                .Read((row, me) => me.IsAdmin || row.Owner == me.UserId)
                .WriteAsRead();
        }
    }

    /// <summary>Both: the expression narrows to the owner, the check refines per action.</summary>
    public sealed class GuardedNoteRules : SparkAccessRules
    {
        protected override void Configure(AccessRulesBuilder rules)
            => rules.For<Note>().Using("Alice's notes")
                .Read((row, _) => row.Owner == "alice")
                .WriteAsRead()
                .Check<GuardedNoteRules>("Only an edit is refused", (_, rows, context, _) =>
                    ValueTask.FromResult<IReadOnlyCollection<Note>>([.. rows.Where(row => context.Action != "Edit" || !row.Title.Contains("locked"))]));
    }

    private readonly Caller caller = new();

    private RowSecurity Scoped() => DeclaredRules.RowSecurity<ScopedNoteRules>(services: caller);

    [Fact]
    public async Task A_scope_is_resolved_once_per_type_action_per_request_independent_of_row_count()
    {
        // M2 (#239): a scope that does I/O must be resolved a bounded number of times — bounded by
        // the model (distinct type×action), never by rows/pages/batches — or the breadcrumb loop
        // alone blows RavenDB's 30-request session cap. RowSecurity is scoped, so one instance = one
        // request; the memo must collapse repeated (type, action) resolutions to a single invocation.
        var rowSecurity = Scoped();

        // Ten single-row checks + a 50-row list filter, all action "Read".
        for (var i = 0; i < 10; i++)
            await rowSecurity.IsAllowedAsync(typeof(Note), "Read", new Note { Owner = "alice" });
        using var session = Store.OpenAsyncSession();
        var rows = Enumerable.Range(0, 50).Select(_ => (object)new Note { Owner = "alice" }).ToList();
        await rowSecurity.FilterAsync(session.AsSparkSession(), rows, typeof(Note), typeof(Note), "Read");

        caller.Resolutions.Should().Be(1,
            "the scope is memoized per (type, action) per request — invariant of row count");

        // A different action is a distinct key → one more resolution, not zero and not per-row.
        await rowSecurity.IsAllowedAsync(typeof(Note), "Edit", new Note { Owner = "alice" });
        caller.Resolutions.Should().Be(2);
    }

    [Fact]
    public async Task ResetRequestFilterCache_forces_the_next_check_to_resolve_the_scope_again()
    {
        // M3 (#239): the streaming re-auth tick calls ResetRequestFilterCache so a frozen row
        // filter can't keep serving revoked rows for the socket's life. Proves the reset clears
        // the memo — after it, a shrunk allow-list is re-read.
        var rowSecurity = Scoped();

        await rowSecurity.IsAllowedAsync(typeof(Note), "Read", new Note { Owner = "alice" });
        await rowSecurity.IsAllowedAsync(typeof(Note), "Read", new Note { Owner = "alice" });
        caller.Resolutions.Should().Be(1, "memoized within the request");

        rowSecurity.ResetRequestFilterCache();

        await rowSecurity.IsAllowedAsync(typeof(Note), "Read", new Note { Owner = "alice" });
        caller.Resolutions.Should().Be(2, "the reset drops the memo, so the scope is resolved again (allow-list re-read)");
    }

    [Fact]
    public async Task The_per_row_can_block_differentiates_edit_from_delete()
    {
        // G5 (#236): read-everyone, edit/delete only your own — the detail page must gate its
        // Edit and Delete buttons independently, which only per-row evaluation can express.
        var rowSecurity = DeclaredRules.RowSecurity<GuardedNoteRules>();
        var lockedRow = new Note { Owner = "alice", Title = "Alice's locked" };

        (await rowSecurity.IsAllowedAsync(typeof(Note), "Edit", lockedRow))
            .Should().BeFalse("the check refuses Edit on a locked row");
        (await rowSecurity.IsAllowedAsync(typeof(Note), "Delete", lockedRow))
            .Should().BeTrue("but Delete is still allowed — the block must carry both, not one flag");
    }

    [Fact]
    public void A_type_with_no_row_rule_reports_no_row_rule_so_the_can_block_is_skipped()
    {
        DeclaredRules.RowSecurity([]).HasRowRule(typeof(Note)).Should().BeFalse(
            "GetPersistentObjectAsync only computes the can block when HasRowRule is true — "
            + "unruled types leave it null and clients fall back to type-level permissions");
    }

    private Task SeedNotesAsync()
        => SeedAsync(async session =>
        {
            await session.StoreAsync(new Note { Title = "Alice's first", Owner = "alice" });
            await session.StoreAsync(new Note { Title = "Alice's locked", Owner = "alice" });
            await session.StoreAsync(new Note { Title = "Bob's secret", Owner = "bob" });
        });

    [Fact]
    public async Task The_filter_composes_into_the_raven_query_and_narrows_it_server_side()
    {
        await SeedNotesAsync();

        var rowSecurity = Scoped();
        using var session = Store.OpenAsyncSession();

        var composition = await rowSecurity.ComposeRowFilterAsync(session.Query<Note>(), typeof(Note), typeof(Note), "Query");
        composition.Mode.Should().Be(RowFilterMode.PushedDown, "the expression composed into the query");
        var composed = composition.Queryable;

        composed.ToString().Should().Contain("Owner",
            "the predicate must land in the RQL itself — that is what keeps a row-scoped type "
            + "from reading its whole collection");

        var results = await ((IRavenQueryable<Note>)composed).ToListAsync();
        results.Should().HaveCount(2).And.OnlyContain(n => n.Owner == "alice");
    }

    [Fact]
    public async Task Filter_only_mode_derives_single_row_checks_from_the_same_expression()
    {
        var rowSecurity = Scoped();

        (await rowSecurity.IsAllowedAsync(typeof(Note), "Read", new Note { Owner = "alice" }))
            .Should().BeTrue();
        (await rowSecurity.IsAllowedAsync(typeof(Note), "Read", new Note { Owner = "bob" }))
            .Should().BeFalse("list and detail derive from one expression and cannot diverge");

        rowSecurity.HasRowRule(typeof(Note)).Should().BeTrue(
            "an expression is a row rule — the strict unverifiable-row handling must apply");
    }

    [Fact]
    public async Task A_rule_that_is_true_for_every_row_means_no_restriction_for_this_caller()
    {
        await SeedNotesAsync();
        caller.IsAdmin = true;
        var rowSecurity = Scoped();

        using var session = Store.OpenAsyncSession();
        var notes = (await session.Query<Note>().ToListAsync()).Cast<object>().ToList();
        var visible = await rowSecurity.FilterAsync(session.AsSparkSession(), notes, typeof(Note), typeof(Note), "Query");

        visible.Should().HaveCount(3, "the rule names the administrator, so nothing is restricted");
        (await rowSecurity.IsAllowedAsync(typeof(Note), "Edit", new Note { Owner = "bob" })).Should().BeTrue();
    }

    [Fact]
    public async Task A_constant_false_filter_denies_everything_without_query_translation()
    {
        await SeedNotesAsync();
        caller.UserId = null;
        var rowSecurity = Scoped();

        using var session = Store.OpenAsyncSession();

        // The constant predicate must not be pushed into RQL (the provider may not translate it) …
        var queryable = session.Query<Note>();
        var constant = await rowSecurity.ComposeRowFilterAsync(queryable, typeof(Note), typeof(Note), "Query");
        constant.Queryable.Should().BeSameAs(queryable);
        constant.Mode.Should().Be(RowFilterMode.ConstantPredicate);
        constant.CanPageInDatabase.Should().BeFalse(
            "an in-memory post-filter removes rows, so the database page and the caller page differ");

        // … and the in-memory evaluation still drops every row.
        var notes = (await session.Query<Note>().ToListAsync()).Cast<object>().ToList();
        var visible = await rowSecurity.FilterAsync(session.AsSparkSession(), notes, typeof(Note), typeof(Note), "Query");
        visible.Should().BeEmpty();
    }

    [Fact]
    public async Task An_expression_and_a_check_must_both_allow()
    {
        var rowSecurity = DeclaredRules.RowSecurity<GuardedNoteRules>();

        var lockedOwnRow = new Note { Owner = "alice", Title = "Alice's locked" };
        var openOwnRow = new Note { Owner = "alice", Title = "Alice's first" };
        var foreignRow = new Note { Owner = "bob", Title = "Bob's open" };

        (await rowSecurity.IsAllowedAsync(typeof(Note), "Read", lockedOwnRow)).Should().BeTrue();
        (await rowSecurity.IsAllowedAsync(typeof(Note), "Edit", lockedOwnRow)).Should().BeFalse(
            "the filter admits the owner but the check refuses Edit on a locked row — AND semantics");
        (await rowSecurity.IsAllowedAsync(typeof(Note), "Edit", openOwnRow)).Should().BeTrue();
        (await rowSecurity.IsAllowedAsync(typeof(Note), "Edit", foreignRow)).Should().BeFalse(
            "the filter already excludes foreign rows regardless of what the check would say");
    }

    [Fact]
    public async Task A_projection_falls_back_to_the_batched_reload_with_the_compiled_filter()
    {
        var rowSecurity = Scoped();

        string aliceId, bobId;
        using (var session = Store.OpenAsyncSession())
        {
            var alice = new Note { Title = "Alice's", Owner = "alice" };
            var bob = new Note { Title = "Bob's", Owner = "bob" };
            await session.StoreAsync(alice);
            await session.StoreAsync(bob);
            await session.SaveChangesAsync();
            aliceId = alice.Id!;
            bobId = bob.Id!;
        }

        using var filterSession = Store.OpenAsyncSession();

        // The filter cannot compose into a projection query …
        var queryable = filterSession.Query<Note>();
        var projected = await rowSecurity.ComposeRowFilterAsync(queryable, typeof(Note), typeof(VNote), "Query");
        projected.Queryable.Should().BeSameAs(queryable);
        projected.Mode.Should().Be(RowFilterMode.ProjectionFallback);
        projected.CanPageInDatabase.Should().BeFalse(
            "the post-materialization gate is the filter here, so paging cannot be pushed down");

        // … so FilterAsync loads the base documents (one batch) and judges those.
        var projections = new List<object>
        {
            new VNote { Id = aliceId, Title = "Alice's" },
            new VNote { Id = bobId, Title = "Bob's" },
        };
        var visible = await rowSecurity.FilterAsync(
            filterSession.AsSparkSession(), projections, typeof(Note), typeof(VNote), "Query");

        visible.Should().ContainSingle().Which.Should().BeOfType<VNote>()
            .Which.Title.Should().Be("Alice's");
        filterSession.Advanced.NumberOfRequests.Should().Be(1);
    }

    // --- E2E through the real QueryExecutor, a rule of expressions -----------------------

    private static readonly Guid NoteTypeId = Guid.Parse("c7c7c7c7-7777-7777-7777-c7c7c7c7c7c7");

    public class TestContext : SparkContext
    {
        public IQueryable<Note> Notes => Session.Query<Note>();
    }

    [Fact]
    public async Task A_list_query_through_the_executor_returns_only_the_callers_rows()
    {
        await SeedNotesAsync();

        var modelLoader = Substitute.For<IModelLoader>();
        var contextResolver = Substitute.For<ISparkContextResolver>();
        var indexCatalog = Substitute.For<IIndexCatalog>();
        var permissionService = Substitute.For<IPermissionService>();
        var actionsResolver = Substitute.For<IActionsResolver>();
        var referenceResolver = Substitute.For<IReferenceResolver>();

        var entityMapper = new EntityMapper(modelLoader);
        var noteDef = new EntityTypeDefinition
        {
            Id = NoteTypeId,
            Name = "Note",
            ClrType = typeof(Note).FullName!,
            Attributes =
            [
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Title", DataType = "string", Order = 1 },
            ],
            Breadcrumb = "{Title}",
        };
        modelLoader.GetEntityTypeByClrType(typeof(Note).FullName!).Returns(noteDef);
        modelLoader.GetEntityType(noteDef.Id).Returns(noteDef);

        contextResolver.ResolveContext(Arg.Any<MintPlayer.Spark.Abstractions.Storage.ISparkSession>()).Returns(ci =>
        {
            var ctx = new TestContext();
            typeof(SparkContext).GetProperty(nameof(SparkContext.Session))!
                .SetValue(ctx, ci.Arg<MintPlayer.Spark.Abstractions.Storage.ISparkSession>());
            return ctx;
        });
        indexCatalog.GetByIndexName(Arg.Any<string>()).Returns((IndexCatalogEntry?)null);
        referenceResolver.GetReferenceProperties(Arg.Any<Type>(), Arg.Any<Type>())
            .Returns(new List<(PropertyInfo Property, ReferenceAttribute Attribute)>());
        actionsResolver.ResolveForType(typeof(Note)).Returns(new MintPlayer.Spark.Actions.DefaultPersistentObjectActions<Note>(entityMapper));

        var rowSecurity = Scoped();
        using var session = Store.OpenAsyncSession();
        var executor = new QueryExecutor(
            session.AsSparkSession(), entityMapper, modelLoader, contextResolver, indexCatalog,
            permissionService, actionsResolver, referenceResolver,
            new BreadcrumbResolver(modelLoader, new BreadcrumbClosure(modelLoader), rowSecurity, new SparkOptions()),
            rowSecurity,
            TestRowSecurityGate.For(rowSecurity, entityMapper),
            TestQueryResultProjector.For(session, modelLoader),
            queryProvider: TestQueryProvider.For(session.AsSparkSession(), indexCatalog));

        var query = new SparkQuery
        {
            Id = Guid.NewGuid(),
            Name = "GetNotes",
            Source = "Database.Notes",
            EntityType = "Note",
        };
        var result = await executor.ExecuteQueryAsync(query);

        result.Items.Should().HaveCount(2);
        result.TotalItems.Should().Be(2, "totals must be computed on the filtered set");
        result.Items.Select(po => po.Values.Single(a => a.Key == "Title").Value?.ToString())
            .Should().BeEquivalentTo(["Alice's first", "Alice's locked"]);
    }
}
