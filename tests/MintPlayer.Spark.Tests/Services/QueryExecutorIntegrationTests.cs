using MintPlayer.Spark.Abstractions.Storage;
using Microsoft.Extensions.DependencyInjection;
using System.Linq;
using System.Reflection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Configuration;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Services.Breadcrumb;
using MintPlayer.Spark.Testing;
using NSubstitute;
using MintPlayer.Spark.Tests._Infrastructure;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// Integration tests for QueryExecutor that exercise real RavenDB through RavenSparkTestDriver.
/// Database queries reflect on a SparkContext subclass for the IQueryable property; these
/// tests use a fixture context with seeded Person documents.
/// </summary>
public class QueryExecutorIntegrationTests : SparkTestDriver
{
    /// <summary>The documents the tests store, so a relational store maps their table (#777).</summary>
    protected override void ConfigureServices(IServiceCollection services) => services.AddSparkStoredType<Person>();

    /// <summary>The scopes the executors run in, each one request's worth; disposed with the test.</summary>
    private readonly List<AsyncServiceScope> scopes = [];

    public override async Task DisposeAsync()
    {
        foreach (var scope in scopes)
            await scope.DisposeAsync();
        await base.DisposeAsync();
    }

    private static readonly Guid PersonTypeId = Guid.Parse("eeeeeeee-2222-2222-2222-222222222222");

    public class Person
    {
        public string? Id { get; set; }
        public string FirstName { get; set; } = string.Empty;
        public string LastName { get; set; } = string.Empty;
    }

    public class TestSparkContext : SparkContext
    {
        public IQueryable<Person> People => Session.Query<Person>();
    }

    private readonly IModelLoader _modelLoader = Substitute.For<IModelLoader>();
    private readonly ISparkContextResolver _contextResolver = Substitute.For<ISparkContextResolver>();
    private readonly IIndexCatalog _indexCatalog = Substitute.For<IIndexCatalog>();
    private readonly IPermissionService _permissionService = Substitute.For<IPermissionService>();
    private readonly IActionsResolver _actionsResolver = Substitute.For<IActionsResolver>();
    private readonly IReferenceResolver _referenceResolver = Substitute.For<IReferenceResolver>();

    private QueryExecutor CreateExecutor()
    {
        // EntityMapper is concrete + uses real reflection — give it a real instance.
        var entityMapper = new EntityMapper(_modelLoader);

        // Default substitutions
        _modelLoader.GetEntityType(PersonTypeId).Returns(PersonTypeDefinition());
        _modelLoader.GetEntityTypeByClrType(typeof(Person).FullName!).Returns(PersonTypeDefinition());

        _contextResolver.ResolveContext(Arg.Any<MintPlayer.Spark.Abstractions.Storage.ISparkSession>())
            .Returns(ci =>
            {
                var ctx = new TestSparkContext();
                typeof(SparkContext)
                    .GetProperty(nameof(SparkContext.Session))!
                    .SetValue(ctx, ci.Arg<MintPlayer.Spark.Abstractions.Storage.ISparkSession>());
                return ctx;
            });

        _indexCatalog.GetByIndexName(Arg.Any<string>()).Returns((IndexCatalogEntry?)null);
        _referenceResolver.GetReferenceProperties(typeof(Person), typeof(Person))
            .Returns(new List<(PropertyInfo Property, ReferenceAttribute Attribute)>());

        // A real breadcrumb resolver so POs get their server-resolved Name/Breadcrumb.
        var rowSecurity = Substitute.For<IRowSecurity>();
        rowSecurity.IsAllowedAsync(default!, default!, default!).ReturnsForAnyArgs(true);
        var breadcrumbResolver = new BreadcrumbResolver(
            _modelLoader, new BreadcrumbClosure(_modelLoader), rowSecurity, new SparkOptions());

        // A scope that lives for the lifetime of this executor, as a request's does in production: the store's
        // session, and its query provider over that session (#777).
        var scope = Services.CreateAsyncScope();
        scopes.Add(scope);
        var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
        var executorRowSecurity = new PermissiveRowSecurity();
        return new QueryExecutor(
            session, entityMapper, _modelLoader, _contextResolver,
            _indexCatalog, _permissionService, _actionsResolver, _referenceResolver, breadcrumbResolver,
            // Not the substitute above: that one exists for the breadcrumb resolver and answers only
            // IsAllowedAsync, so its ComposeRowFilterAsync returns null and nulls the queryable. The
            // executor and its gate share one permissive rule, which is what keeps them agreeing.
            executorRowSecurity,
            TestRowSecurityGate.For(executorRowSecurity, entityMapper, breadcrumbResolver),
            TestQueryResultProjector.For(session, _modelLoader),
            queryProvider: scope.ServiceProvider.GetRequiredService<ISparkQueryProvider>());
    }

    private static EntityTypeDefinition PersonTypeDefinition() => new()
    {
        Id = PersonTypeId,
        Name = "Person",
        ClrType = typeof(Person).FullName!,
        Breadcrumb = "{LastName}",
        Attributes =
        [
            new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "FirstName", DataType = "string" },
            new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "LastName", DataType = "string" },
        ]
    };

    private Task SeedPeopleAsync(params (string id, string first, string last)[] people)
        => SeedAsync(async session =>
        {
            foreach (var (id, first, last) in people)
            {
                await session.StoreAsync(new Person { FirstName = first, LastName = last }, id);
            }
        });

    private static SparkQuery DatabasePeopleQuery() => new()
    {
        Id = Guid.NewGuid(),
        Name = "AllPeople",
        Source = "Database.People",
    };

    [Fact]
    public async Task Database_query_returns_all_seeded_documents()
    {
        await SeedPeopleAsync(
            ("people/1", "Alice", "Smith"),
            ("people/2", "Bob", "Jones"),
            ("people/3", "Carol", "Davis"));

        var executor = CreateExecutor();

        var result = await executor.ExecuteQueryAsync(DatabasePeopleQuery());

        result.TotalItems.Should().Be(3);
        result.Items.Select(p => p.Id).Should().BeEquivalentTo(["people/1", "people/2", "people/3"]);
    }

    [Fact]
    public async Task Database_query_calls_permission_service_with_Query_action()
    {
        await SeedPeopleAsync(("people/1", "Alice", "Smith"));
        var executor = CreateExecutor();

        await executor.ExecuteQueryAsync(DatabasePeopleQuery());

        await _permissionService.Received(1).EnsureAuthorizedAsync("Query", "Person", Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Database_query_propagates_permission_denial()
    {
        await SeedPeopleAsync(("people/1", "Alice", "Smith"));
        _permissionService
            .EnsureAuthorizedAsync("Query", "Person", Arg.Any<CancellationToken>())
            .Returns(_ => Task.FromException(new SparkAccessDeniedException("denied")));
        var executor = CreateExecutor();

        var act = () => executor.ExecuteQueryAsync(DatabasePeopleQuery());

        await act.Should().ThrowAsync<SparkAccessDeniedException>();
    }

    [Fact]
    public async Task Search_filters_results_by_attribute_value_substring()
    {
        await SeedPeopleAsync(
            ("people/1", "Alice", "Smith"),
            ("people/2", "Bob", "Jones"),
            ("people/3", "Carol", "Davis"));
        var executor = CreateExecutor();

        var result = await executor.ExecuteQueryAsync(DatabasePeopleQuery(), search: "alice");

        result.TotalItems.Should().Be(1);
        result.Items.Should().ContainSingle().Which.Id.Should().Be("people/1");
    }

    [Fact]
    public async Task Search_is_case_insensitive()
    {
        await SeedPeopleAsync(
            ("people/1", "Alice", "Smith"),
            ("people/2", "Bob", "Jones"));
        var executor = CreateExecutor();

        var result = await executor.ExecuteQueryAsync(DatabasePeopleQuery(), search: "SMITH");

        result.TotalItems.Should().Be(1);
    }

    /// <summary>
    /// The narrowing a pushdown cannot avoid, pinned so it is a documented limit: the in-memory filter also
    /// matched a numeric or date attribute's rendered text, while a database search only sees text fields.
    /// </summary>
    [Fact]
    public async Task Search_no_longer_matches_a_non_text_attribute()
    {
        await SeedPeopleAsync(("people/1", "Alice", "Smith"));
        var executor = CreateExecutor();

        var result = await executor.ExecuteQueryAsync(DatabasePeopleQuery(), search: "people/1");

        result.TotalItems.Should().Be(0, "the document id is not a searchable field");
    }

    [Fact]
    public async Task Pagination_skips_and_takes_correctly()
    {
        await SeedPeopleAsync(
            Enumerable.Range(1, 10)
                .Select(i => ($"people/{i}", $"First{i}", $"Last{i}"))
                .ToArray());
        var executor = CreateExecutor();

        var result = await executor.ExecuteQueryAsync(DatabasePeopleQuery(), skip: 3, take: 4);

        result.TotalItems.Should().Be(10);   // unfiltered total
        result.Items.Count().Should().Be(4);    // only the page
        result.Skip.Should().Be(3);
        result.Take.Should().Be(4);
    }

    [Fact]
    public async Task Empty_database_returns_empty_result()
    {
        var executor = CreateExecutor();

        var result = await executor.ExecuteQueryAsync(DatabasePeopleQuery());

        result.TotalItems.Should().Be(0);
        result.Items.Should().BeEmpty();
    }

    /// <summary>The RavenDB half: the RQL a pushed-down search becomes is the Raven provider's own (#777 S6).</summary>
    public sealed class OnRavenDB : MintPlayer.Spark.Testing.RavenSparkTestDriver
    {
        /// <summary>
        /// Proves the search actually reached RavenDB rather than falling back to the in-memory filter — which the
        /// two tests above cannot distinguish, because both paths return the same rows.
        /// <para>
        /// Asserted on the emitted RQL via <c>OnBeforeQuery</c>: a <c>search(...)</c> clause with the framework's
        /// wildcard-wrapped term is the observable difference between a pushdown and a full-collection fetch.
        /// </para>
        /// </summary>
        [Fact]
        public async Task Search_is_pushed_into_the_database()
        {
            await SeedPeopleAsync(("people/1", "Alice", "Smith"), ("people/2", "Bob", "Jones"));
            // Attached before the executor opens its session: RavenDB copies the store's handlers into a
            // session at construction time, so a later subscription would never fire.
            using var recorder = RqlRecorder.Attach(Store);

            var executor = CreateExecutor();

            var result = await executor.ExecuteQueryAsync(DatabasePeopleQuery(), search: "alice");

            result.TotalItems.Should().Be(1);
            recorder.Should().NotBeEmpty("the query must have gone to the server");
            // The term itself is parameterized ($p0), so the shape is what there is to assert: one clause per
            // searchable field, OR-ed inside a group, with SearchOperator.And applied within each clause.
            // Paging pushdown (#431 M14) issues a count before the page, so a query that can push
            // down emits two statements rather than one. They are identical in shape here, which
            // is why asserting on all of them is as strong as asserting on the one.
            // Asserted as a substring rather than the whole statement: the paging suffix
            // (`limit $p2, $p3`) is not what this test is about, and pinning it here would make every
            // future change to paging fail a search test.
            recorder.Should().NotBeEmpty().And.OnlyContain(q =>
                q.Contains("from 'People' where (search(FirstName, $p0, and) or search(LastName, $p1, and))"));
        }

        private readonly IModelLoader _modelLoader = Substitute.For<IModelLoader>();

        private readonly ISparkContextResolver _contextResolver = Substitute.For<ISparkContextResolver>();

        private readonly IIndexCatalog _indexCatalog = Substitute.For<IIndexCatalog>();

        private readonly IPermissionService _permissionService = Substitute.For<IPermissionService>();

        private readonly IActionsResolver _actionsResolver = Substitute.For<IActionsResolver>();

        private readonly IReferenceResolver _referenceResolver = Substitute.For<IReferenceResolver>();

        private QueryExecutor CreateExecutor()
        {
            // EntityMapper is concrete + uses real reflection — give it a real instance.
            var entityMapper = new EntityMapper(_modelLoader);

            // Default substitutions
            _modelLoader.GetEntityType(PersonTypeId).Returns(PersonTypeDefinition());
            _modelLoader.GetEntityTypeByClrType(typeof(Person).FullName!).Returns(PersonTypeDefinition());

            _contextResolver.ResolveContext(Arg.Any<MintPlayer.Spark.Abstractions.Storage.ISparkSession>())
                .Returns(ci =>
                {
                    var ctx = new TestSparkContext();
                    typeof(SparkContext)
                        .GetProperty(nameof(SparkContext.Session))!
                        .SetValue(ctx, ci.Arg<MintPlayer.Spark.Abstractions.Storage.ISparkSession>());
                    return ctx;
                });

            _indexCatalog.GetByIndexName(Arg.Any<string>()).Returns((IndexCatalogEntry?)null);
            _referenceResolver.GetReferenceProperties(typeof(Person), typeof(Person))
                .Returns(new List<(PropertyInfo Property, ReferenceAttribute Attribute)>());

            // A real breadcrumb resolver so POs get their server-resolved Name/Breadcrumb.
            var rowSecurity = Substitute.For<IRowSecurity>();
            rowSecurity.IsAllowedAsync(default!, default!, default!).ReturnsForAnyArgs(true);
            var breadcrumbResolver = new BreadcrumbResolver(
                _modelLoader, new BreadcrumbClosure(_modelLoader), rowSecurity, new SparkOptions());

            // Open a session that lives for the lifetime of this executor — mirrors what the
            // request-scoped DI registration provides in production.
            var session = Store.OpenAsyncSession();
            var executorRowSecurity = new PermissiveRowSecurity();
            return new QueryExecutor(
                session.AsSparkSession(), entityMapper, _modelLoader, _contextResolver,
                _indexCatalog, _permissionService, _actionsResolver, _referenceResolver, breadcrumbResolver,
                // Not the substitute above: that one exists for the breadcrumb resolver and answers only
                // IsAllowedAsync, so its ComposeRowFilterAsync returns null and nulls the queryable. The
                // executor and its gate share one permissive rule, which is what keeps them agreeing.
                executorRowSecurity,
                TestRowSecurityGate.For(executorRowSecurity, entityMapper, breadcrumbResolver),
                TestQueryResultProjector.For(session, _modelLoader),
                queryProvider: TestQueryProvider.For(session.AsSparkSession(), _indexCatalog));
        }

        private Task SeedPeopleAsync(params (string id, string first, string last)[] people)
            => SeedAsync(async session =>
            {
                foreach (var (id, first, last) in people)
                {
                    await session.StoreAsync(new Person { FirstName = first, LastName = last }, id);
                }
            });
    }
}
