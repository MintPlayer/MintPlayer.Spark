using System.Collections.Concurrent;
using System.Linq.Expressions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Abstractions.Views;
using MintPlayer.Spark.Indexes;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Storage.Raven;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;
using Raven.Client.Documents;
using Raven.Client.Documents.Indexes;
using Raven.Client.Documents.Operations.Indexes;
using static MintPlayer.Spark.Tests.Storage.SparkViewTests;

namespace MintPlayer.Spark.Tests.Storage;

/// <summary>
/// #536 D32 / S5 on RavenDB: the same <see cref="EmployeesWithCompany"/> declaration the in-memory test renders, deployed
/// as a static index of its name and queried through the provider, with the same rows.
/// </summary>
public class RavenSparkViewTests : IAsyncLifetime
{
    private readonly Driver driver = new();

    public Task InitializeAsync() => driver.InitializeAsync();

    public Task DisposeAsync() => driver.DisposeAsync();

    [Fact]
    public async Task A_view_deploys_as_a_static_index_and_reads_the_same_rows()
    {
        var store = new RavenSparkStore(driver.DocumentStore);
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new ViewCompany { Id = Id<ViewCompany>.FromTrusted("viewcompanies/1"), Name = "Acme" });
            await seed.StoreAsync(new ViewEmployee { Id = Id<ViewEmployee>.FromTrusted("viewemployees/1"), FirstName = "Ada", LastName = "Lovelace", Company = "ViewCompanies/1", Employer = Id<ViewCompany>.FromTrusted("viewcompanies/1"), Skills = ["math", "poetry"] });
            await seed.StoreAsync(new ViewEmployee { Id = Id<ViewEmployee>.FromTrusted("viewemployees/2"), FirstName = "Alan", LastName = "Turing", Company = "viewcompanies/404" });
            await seed.SaveChangesAsync();
        }

        new RavenIndexDeployment(driver.DocumentStore, NullLogger<RavenIndexDeployment>.Instance).Deploy([typeof(SparkViewTests).Assembly], t => t == typeof(EmployeesWithCompany));
        driver.WaitForIndexes();

        using var session = store.OpenSession();
        var provider = TestQueryProvider.For(session);
        var rows = (await provider.ToListAsync(
                provider.Project(provider.OpenIndex(typeof(ViewEmployee), typeof(EmployeesWithCompany), false), typeof(VEmployee)), default))
            .Cast<VEmployee>().OrderBy(r => r.FullName).ToList();

        rows.Should().HaveCount(2);
        rows[0].FullName.Should().Be("Ada Lovelace");
        rows[0].CompanyName.Should().Be("Acme");
        rows[0].EmployerName.Should().Be("Acme", "Load takes an Id<T> as its stored text (S-ID6)");
        rows[0].SkillCount.Should().Be(2);
        rows[1].CompanyName.Should().BeNull("a missing reference loads as null");
        rows[1].EmployerName.Should().BeNull();
    }

    /// <summary>
    /// #716: a class-based index <c>Employee_Names</c> was deployed as <c>Employee/Names</c>, and RavenDB keeps both names
    /// in one folder, <c>Employee_Names</c>. When a view of that name replaces the class, the server refuses the view while
    /// the old index exists ("would result in directory name collision"), so deployment removes the old index first.
    /// </summary>
    [Fact]
    public async Task A_view_replaces_the_class_based_index_it_superseded()
    {
        await driver.DocumentStore.Maintenance.SendAsync(new PutIndexesOperation(new IndexDefinition
        {
            Name = "Employee/Names",
            Maps = ["from e in docs.ViewEmployees select new { e.LastName }"],
        }));

        new RavenIndexDeployment(driver.DocumentStore, NullLogger<RavenIndexDeployment>.Instance)
            .Deploy([typeof(SparkViewTests).Assembly], t => t == typeof(EmployeeNames) || t == typeof(EmployeesWithCompany));

        var names = await driver.DocumentStore.Maintenance.SendAsync(new GetIndexNamesOperation(0, int.MaxValue));
        names.Should().Contain("Employee_Names");
        names.Should().Contain(nameof(EmployeesWithCompany));
        names.Should().NotContain("Employee/Names");
    }

    /// <summary>
    /// #716: the views were deployed in one batch, which RavenDB applies all or nothing, so one refused view kept every
    /// other view out of the database (messaging's <c>SparkMessages_ByState</c> among them). Each view now deploys on its
    /// own, and a refusal is logged as an error. An index locked with <see cref="IndexLockMode.LockedError"/> refuses the
    /// changed definition.
    /// </summary>
    [Fact]
    public async Task A_view_the_server_refuses_keeps_no_other_view_out()
    {
        await driver.DocumentStore.Maintenance.SendAsync(new PutIndexesOperation(new IndexDefinition
        {
            Name = nameof(EmployeesWithCompany),
            Maps = ["from e in docs.ViewEmployees select new { e.FirstName }"],
            LockMode = IndexLockMode.LockedError,
        }));
        var log = new RecordingLogger();

        new RavenIndexDeployment(driver.DocumentStore, log)
            .Deploy([typeof(SparkViewTests).Assembly], t => t == typeof(EmployeeNames) || t == typeof(EmployeesWithCompany));

        var names = await driver.DocumentStore.Maintenance.SendAsync(new GetIndexNamesOperation(0, int.MaxValue));
        names.Should().Contain("Employee_Names");
        log.Entries.Should().Contain(e => e.Level == LogLevel.Error && e.Message.Contains(nameof(EmployeesWithCompany)));
    }

    /// <summary>
    /// #756 A5 (PRD D7): a view new to the database builds from scratch, and until it has caught up a query reads part of
    /// its rows. CodeCoverage's ingestion writes what <c>Commits_ByRepository</c> answers, so deployment, which runs before
    /// Kestrel and the hosted services start, waits until a new view is non-stale.
    /// </summary>
    [Fact]
    public async Task A_view_new_to_a_database_has_caught_up_when_deployment_returns()
    {
        await SeedEmployeesAsync(5_000);

        new RavenIndexDeployment(driver.DocumentStore, NullLogger<RavenIndexDeployment>.Instance)
            .Deploy([typeof(SparkViewTests).Assembly], t => t == typeof(EmployeesWithCompany));

        var stats = await driver.DocumentStore.Maintenance.SendAsync(new GetIndexStatisticsOperation(nameof(EmployeesWithCompany)));
        stats.IsStale.Should().BeFalse("deployment waits for a view the database did not hold before");
        stats.EntriesCount.Should().Be(5_000);
    }

    /// <summary>A build that outlasts the bound is logged as an error, and startup goes on: a stuck index must not keep the site down.</summary>
    [Fact]
    public async Task A_view_still_building_when_the_bound_runs_out_is_logged_and_deployment_returns()
    {
        await SeedEmployeesAsync(5_000);
        var log = new RecordingLogger();

        new RavenIndexDeployment(driver.DocumentStore, log) { NewViewBuildBound = TimeSpan.Zero }
            .Deploy([typeof(SparkViewTests).Assembly], t => t == typeof(EmployeesWithCompany));

        log.Entries.Should().Contain(e => e.Level == LogLevel.Error && e.Message.Contains(nameof(EmployeesWithCompany)) && e.Message.Contains("still building"));
    }

    private async Task SeedEmployeesAsync(int count)
    {
        await using var bulk = driver.DocumentStore.BulkInsert();
        await bulk.StoreAsync(new ViewCompany { Id = Id<ViewCompany>.FromTrusted("viewcompanies/1"), Name = "Acme" }, "viewcompanies/1");
        for (var i = 0; i < count; i++)
            await bulk.StoreAsync(
                new ViewEmployee { Id = Id<ViewEmployee>.FromTrusted($"viewemployees/{i}"), FirstName = $"First{i}", LastName = $"Last{i}", Company = "viewcompanies/1" },
                $"viewemployees/{i}");
    }

    [Fact]
    public void The_catalog_enters_a_view_unless_a_native_index_of_its_name_shadows_it()
    {
        var catalog = new IndexCatalog();
        catalog.RegisterAssemblies([typeof(SparkViewTests).Assembly]);

        var entry = catalog.GetByIndexName(nameof(EmployeesWithCompany))!;
        entry.IndexType.Should().Be(typeof(EmployeesWithCompany));
        entry.ProjectionType.Should().Be(typeof(VEmployee));
        catalog.BuildDefinition(entry);

        var definition = IndexCatalog.TaskFor(typeof(EmployeesWithCompany))!.CreateIndexDefinition();
        definition.Name.Should().Be(nameof(EmployeesWithCompany));
        definition.Maps.Should().ContainSingle().Which.Should().Contain("LoadDocument").And.NotContain("Id =");
    }

    /// <summary>
    /// #756: <c>[GenerateIndex]</c> emits a native index and its view twin under one name, and on RavenDB the native
    /// index shadows the twin, which is never deployed. A query through the twin reads the native index, deployed as
    /// <c>Shadowed/Names</c>. It used to ask for an index named <c>Shadowed_Names</c>, which the server answers with 404,
    /// so Fleet's <c>Recent_Cars</c> listed nothing.
    /// </summary>
    [Fact]
    public async Task A_query_through_a_shadowed_view_reads_the_native_index_of_its_name()
    {
        var store = new RavenSparkStore(driver.DocumentStore);
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new ViewEmployee { Id = Id<ViewEmployee>.FromTrusted("viewemployees/1"), FirstName = "Ada", LastName = "Lovelace" });
            await seed.StoreAsync(new ViewEmployee { Id = Id<ViewEmployee>.FromTrusted("viewemployees/2"), FirstName = "Alan", LastName = "Turing" });
            await seed.SaveChangesAsync();
        }

        await new Shadowed_Names().ExecuteAsync(driver.DocumentStore);
        driver.WaitForIndexes();

        using var session = store.OpenSession();
        var rows = await session.ToListAsync(session.Query<VShadowedName, Shadowed_Names_View>().Where(r => r.FirstName == "Ada"));

        rows.Should().ContainSingle().Which.FirstName.Should().Be("Ada");
    }

    /// <summary>
    /// #756 M8: a test that deploys a whole assembly waits for the indexes it deployed, and a view a native index of its
    /// name shadows is not one of them, as the deployment skips it. <c>RavenIndexHelperSmokeTests</c>, which deploys this
    /// assembly, waited a minute for <c>Shadowed_Names</c> and failed.
    /// </summary>
    [Fact]
    public void The_view_index_names_leave_out_a_view_a_native_index_shadows()
    {
        var names = RavenSparkIndexes.ViewIndexNames(typeof(RavenSparkViewTests).Assembly);

        names.Should().NotContain(nameof(Shadowed_Names));
        names.Should().NotContain(nameof(Shadowed_FullNames));
        names.Should().Contain(new SparkViewTests.EmployeeNames().Name);
    }

    public sealed class VShadowedName
    {
        public string? Id { get; set; }
        public string FirstName { get; set; } = "";
    }

    /// <summary>The native half of the pair, as the generator emits it for a RavenDB app.</summary>
    public sealed class Shadowed_Names : AbstractIndexCreationTask<ViewEmployee>
    {
        public Shadowed_Names()
        {
            Map = employees => from e in employees
                               select new { e.FirstName };
            StoreAllFields(FieldStorage.Yes);
        }
    }

    /// <summary>The view twin: the index's name plus <c>_View</c>, with the index's name as its own.</summary>
    public sealed class Shadowed_Names_View : SparkView<VShadowedName>
    {
        public override string Name => nameof(Shadowed_Names);

        public override Expression<Func<ISparkViewSource, IQueryable<VShadowedName>>> Map => s =>
            from e in s.Set<ViewEmployee>()
            select new VShadowedName
            {
                Id = s.IdOf(e),
                FirstName = e.FirstName,
            };
    }

    /// <summary>
    /// #756 M8i: a shadowed view's rows are the native index's, as a deployed view's are. Without a projection RavenDB
    /// answered the query with the source documents, materialized as the row type: a column the index computes came back
    /// empty, and the session tracked each document as a row, so a load of the same id afterwards returned that row and
    /// failed its cast to the entity (CodeCoverage's report reaper: "Unable to cast VBuild to Build").
    /// </summary>
    [Fact]
    public async Task Rows_through_a_shadowed_view_are_the_indexes_and_a_load_still_returns_the_entity()
    {
        var store = new RavenSparkStore(driver.DocumentStore);
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new ViewEmployee { Id = Id<ViewEmployee>.FromTrusted("viewemployees/1"), FirstName = "Ada", LastName = "Lovelace" });
            await seed.SaveChangesAsync();
        }

        await new Shadowed_FullNames().ExecuteAsync(driver.DocumentStore);
        driver.WaitForIndexes();

        using var session = store.OpenSession();
        var rows = await session.ToListAsync(session.Query<VShadowedFullName, Shadowed_FullNames_View>());
        var employee = await session.LoadAsync<ViewEmployee>("viewemployees/1");

        rows.Should().ContainSingle().Which.FullName.Should().Be("Ada Lovelace");
        employee.Should().NotBeNull();
        employee!.LastName.Should().Be("Lovelace");
    }

    /// <summary>
    /// #756 M8i: a view with a row per entity also answers a query for its entities, from its index, as
    /// <c>Query&lt;Entity, NativeIndex&gt;()</c> did: no auto-index, and the documents are tracked, so an edit saves. Through a
    /// twin that is the native index; through a deployed view, the view's own.
    /// </summary>
    [Fact]
    public async Task A_row_per_entity_view_answers_a_query_for_its_entities_from_its_index()
    {
        var store = new RavenSparkStore(driver.DocumentStore);
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new ViewEmployee { Id = Id<ViewEmployee>.FromTrusted("viewemployees/1"), FirstName = "Ada", LastName = "Lovelace" });
            await seed.StoreAsync(new ViewEmployee { Id = Id<ViewEmployee>.FromTrusted("viewemployees/2"), FirstName = "Alan", LastName = "Turing" });
            await seed.SaveChangesAsync();
        }

        await new Shadowed_Names().ExecuteAsync(driver.DocumentStore);
        new RavenIndexDeployment(driver.DocumentStore, NullLogger<RavenIndexDeployment>.Instance)
            .Deploy([typeof(SparkViewTests).Assembly], t => t == typeof(SparkViewTests.EmployeeNames));
        driver.WaitForIndexes();

        using (var session = store.OpenSession())
        {
            var throughTwin = await session.ToListAsync(session.Query<ViewEmployee, Shadowed_Names_View>().Where(e => e.FirstName == "Ada"));
            var throughView = await session.ToListAsync(session.Query<ViewEmployee, SparkViewTests.EmployeeNames>());

            throughTwin.Should().ContainSingle().Which.LastName.Should().Be("Lovelace");
            throughView.Select(e => e.LastName).Order().Should().Equal("Lovelace", "Turing");
            throughTwin[0].FirstName = "Augusta Ada";
            await session.SaveChangesAsync();
        }

        var names = await driver.DocumentStore.Maintenance.SendAsync(new GetIndexNamesOperation(0, 64));
        names.Should().NotContain(n => n.StartsWith("Auto/", StringComparison.OrdinalIgnoreCase), "the index answers, not an auto-index");
        using var read = store.OpenSession();
        (await read.LoadAsync<ViewEmployee>("viewemployees/1"))!.FirstName.Should().Be("Augusta Ada");
    }

    /// <summary>
    /// #756 M8i: a row's id is lower case, as a loaded entity's is (#536 D7), though RavenDB keeps a key in the case it was
    /// stored under (CodeCoverage's accounts are <c>Accounts/github/1</c>). A projected row reads the key as stored.
    /// </summary>
    [Fact]
    public async Task A_rows_id_is_lower_case_whatever_case_the_key_was_stored_in()
    {
        using (var seed = driver.DocumentStore.OpenAsyncSession())
        {
            await seed.StoreAsync(new ViewEmployee { FirstName = "Grace", LastName = "Hopper" }, "ViewEmployees/7");
            await seed.SaveChangesAsync();
        }

        await new Shadowed_Names().ExecuteAsync(driver.DocumentStore);
        driver.WaitForIndexes();

        var store = new RavenSparkStore(driver.DocumentStore);
        using var session = store.OpenSession();
        var rows = await session.ToListAsync(session.Query<VShadowedName, Shadowed_Names_View>());
        var first = await session.FirstOrDefaultAsync(session.Query<VShadowedName, Shadowed_Names_View>());

        rows.Should().ContainSingle().Which.Id.Should().Be("viewemployees/7");
        first!.Id.Should().Be("viewemployees/7");
    }

    public sealed class VShadowedFullName
    {
        public string? Id { get; set; }
        public string FullName { get; set; } = "";
    }

    public sealed class Shadowed_FullNames : AbstractIndexCreationTask<ViewEmployee>
    {
        public Shadowed_FullNames()
        {
            Map = employees => from e in employees
                               select new { FullName = e.FirstName + " " + e.LastName };
            StoreAllFields(FieldStorage.Yes);
        }
    }

    public sealed class Shadowed_FullNames_View : SparkView<VShadowedFullName>
    {
        public override string Name => nameof(Shadowed_FullNames);

        public override Expression<Func<ISparkViewSource, IQueryable<VShadowedFullName>>> Map => s =>
            from e in s.Set<ViewEmployee>()
            select new VShadowedFullName
            {
                Id = s.IdOf(e),
                FullName = e.FirstName + " " + e.LastName,
            };
    }

    /// <summary>
    /// #756 M8i: RavenDB flattens a <see cref="DateTimeOffset"/> to UTC when it stores it in an index (ravendb#17901), so
    /// a view's offset member that reads the document's own member of its name is left unstored: RavenDB projects it from
    /// the document, offset intact. A computed one has no document counterpart and stays stored, so its instant is kept.
    /// </summary>
    [Fact]
    public async Task A_view_reads_a_documents_DateTimeOffset_with_its_offset()
    {
        var at = new DateTimeOffset(2026, 3, 9, 10, 0, 0, TimeSpan.FromHours(5.5));
        var store = new RavenSparkStore(driver.DocumentStore);
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new ViewMeeting { Id = "viewmeetings/1", Title = "Standup", At = at });
            await seed.SaveChangesAsync();
        }

        new RavenIndexDeployment(driver.DocumentStore, NullLogger<RavenIndexDeployment>.Instance)
            .Deploy([typeof(RavenSparkViewTests).Assembly], t => t == typeof(Meetings_At));
        driver.WaitForIndexes();

        using var session = store.OpenSession();
        var rows = await session.ToListAsync(session.Query<VMeeting, Meetings_At>().Where(m => m.At < at.AddDays(1)));

        rows.Should().HaveCount(1);
        var row = rows[0];
        row.Title.Should().Be("Standup");
        row.At.Should().Be(at);
        row.At!.Value.Offset.Should().Be(TimeSpan.FromHours(5.5), "the document holds the offset, and the index would hold UTC");
        row.Later!.Value.UtcTicks.Should().Be(at.AddHours(1).UtcTicks, "a computed offset member is stored: its instant survives");
    }

    /// <summary>
    /// #756 M8i: a view's complex member (an object, not a value) is stored but not indexed, as the generator declares it
    /// for <c>[GenerateIndex]</c>. Corax refuses to index an object and parks the whole index in error, every query failing.
    /// </summary>
    [Fact]
    public async Task A_view_carries_a_complex_member_without_indexing_it()
    {
        var store = new RavenSparkStore(driver.DocumentStore);
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new ViewMeeting { Id = "viewmeetings/1", Title = "Standup", Room = new ViewRoom { Name = "Blue", Seats = 6 } });
            await seed.SaveChangesAsync();
        }

        new RavenIndexDeployment(driver.DocumentStore, NullLogger<RavenIndexDeployment>.Instance)
            .Deploy([typeof(RavenSparkViewTests).Assembly], t => t == typeof(Meetings_Rooms));
        driver.WaitForIndexes();

        var definition = await driver.DocumentStore.Maintenance.SendAsync(new GetIndexOperation(new Meetings_Rooms().Name));
        definition.Fields.Should().ContainKey(nameof(VMeetingRoom.Room));
        definition.Fields[nameof(VMeetingRoom.Room)].Indexing.Should().Be(FieldIndexing.No);

        using var session = store.OpenSession();
        var rows = await session.ToListAsync(session.Query<VMeetingRoom, Meetings_Rooms>().Where(m => m.Title == "Standup"));

        rows.Should().HaveCount(1);
        rows[0].Room!.Seats.Should().Be(6);
    }

    public sealed class ViewRoom
    {
        public string Name { get; set; } = "";
        public int Seats { get; set; }
    }

    public sealed class ViewMeeting
    {
        public string? Id { get; set; }
        public string Title { get; set; } = "";
        public DateTimeOffset? At { get; set; }
        public ViewRoom? Room { get; set; }
    }

    public sealed class VMeetingRoom
    {
        public string? Id { get; set; }
        public string Title { get; set; } = "";
        public ViewRoom? Room { get; set; }
    }

    public sealed class Meetings_Rooms : SparkView<VMeetingRoom>
    {
        public override Expression<Func<ISparkViewSource, IQueryable<VMeetingRoom>>> Map => s =>
            from m in s.Set<ViewMeeting>()
            select new VMeetingRoom
            {
                Id = s.IdOf(m),
                Title = m.Title,
                Room = m.Room,
            };
    }

    public sealed class VMeeting
    {
        public string? Id { get; set; }
        public string Title { get; set; } = "";
        public DateTimeOffset? At { get; set; }
        public DateTimeOffset? Later { get; set; }
    }

    public sealed class Meetings_At : SparkView<VMeeting>
    {
        public override Expression<Func<ISparkViewSource, IQueryable<VMeeting>>> Map => s =>
            from m in s.Set<ViewMeeting>()
            select new VMeeting
            {
                Id = s.IdOf(m),
                Title = m.Title,
                At = m.At,
                Later = m.At!.Value.AddHours(1),
            };
    }

    [Fact]
    public void The_catalog_elects_no_view_it_does_not_claim()
    {
        var catalog = new IndexCatalog();
        catalog.RegisterIndex(typeof(EmployeesWithCompany));
        catalog.RegisterIndex(typeof(EmployeeDetails));

        ((Action)catalog.Freeze).Should().NotThrow(
            "every view has a row type, so having one chooses nothing: a view is a default only by [DefaultIndex] (#536 D48)");
        catalog.GetDefaultFor(typeof(ViewEmployee)).Should().BeNull();
    }

    private sealed class Driver : RavenSparkTestDriver
    {
        public IDocumentStore DocumentStore => Store;

        public void WaitForIndexes() => WaitForIndexing(Store);
    }

    private sealed class RecordingLogger : ILogger<RavenIndexDeployment>
    {
        public ConcurrentQueue<(LogLevel Level, string Message)> Entries { get; } = new();

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            => Entries.Enqueue((logLevel, formatter(state, exception)));
    }
}
