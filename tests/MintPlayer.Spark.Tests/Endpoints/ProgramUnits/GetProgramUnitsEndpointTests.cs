using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;
using MintPlayer.Spark.Tests.Endpoints.PersistentObject;
using NSubstitute;

namespace MintPlayer.Spark.Tests.Endpoints.ProgramUnits;

/// <summary>
/// Endpoint tests for GET /spark/program-units. The endpoint walks the configured
/// program-unit groups, resolves each unit's target via either the model registry
/// (persistentObject id) or the SparkContext property map (Database.* / Custom.*
/// query source), and filters by the right the unit's CLICK will demand: "Query"
/// for query units, "Read" for persistentObject units (whose target is a detail
/// page, with or without an objectId). Url units carry no entity and pass through.
///
/// We swap <see cref="IProgramUnitsLoader"/> for an in-memory stub so we don't have to
/// hand-write programUnits.json into each test's content root, and stub
/// <see cref="IPermissionService"/> so we can drive the allow/deny matrix directly.
/// </summary>
public class GetProgramUnitsEndpointTests(SparkSharedDatabase database)
    : SparkSharedTestDriver(database), IClassFixture<SparkSharedDatabase>
{
    private static readonly Guid PersonTypeId = Guid.Parse("aaaaaaaa-1111-1111-1111-111111111111");
    private static readonly Guid CompanyTypeId = Guid.Parse("bbbbbbbb-2222-2222-2222-222222222222");

    private static readonly Guid PeopleQueryId = Guid.Parse("cccccccc-3333-3333-3333-333333333333");
    private static readonly Guid CustomQueryId = Guid.Parse("dddddddd-4444-4444-4444-444444444444");

    private static readonly Guid GroupAId = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid GroupBId = Guid.Parse("22222222-2222-2222-2222-222222222222");

    private SparkEndpointFactory CreateFactory(
        ProgramUnitsConfiguration config,
        IPermissionService? permissionService = null,
        IQueryLoader? queryLoader = null)
    {
        var perms = permissionService ?? AllowAllPermissions();
        var queries = queryLoader ?? Substitute.For<IQueryLoader>();

        return new SparkEndpointFactory(
            Database,
            [TestModels.Person(PersonTypeId), CompanyModel(CompanyTypeId)],
            services =>
            {
                services.RemoveAll<IProgramUnitsLoader>();
                services.AddSingleton<IProgramUnitsLoader>(new StubProgramUnitsLoader(config));

                services.RemoveAll<IPermissionService>();
                services.AddSingleton(perms);

                services.RemoveAll<IQueryLoader>();
                services.AddSingleton(queries);
            });
    }

    private static IPermissionService AllowAllPermissions()
    {
        var service = Substitute.For<IPermissionService>();
        service.IsAllowedAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromResult(true));
        return service;
    }

    private static async Task<ProgramUnitsConfiguration> GetConfigAsync(SparkEndpointFactory factory)
    {
        using var client = factory.CreateClient();
        var response = await client.GetAsync("/spark/program-units");
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return await response.Content.ReadFromJsonAsync<ProgramUnitsConfiguration>(
            new JsonSerializerOptions(JsonSerializerDefaults.Web)) ?? new ProgramUnitsConfiguration();
    }

    [Fact]
    public async Task Returns_empty_groups_when_loader_has_no_configuration()
    {
        await using var factory = CreateFactory(new ProgramUnitsConfiguration());

        var config = await GetConfigAsync(factory);

        config.ProgramUnitGroups.Should().BeEmpty();
    }

    [Fact]
    public async Task PersistentObject_unit_is_retained_when_permission_allows()
    {
        var unit = MakePoUnit("People", PersonTypeId);
        var config = OneGroup("People & Companies", unit);
        await using var factory = CreateFactory(config);

        var result = await GetConfigAsync(factory);

        result.ProgramUnitGroups.Should().ContainSingle()
            .Which.ProgramUnits.Should().ContainSingle()
            .Which.Id.Should().Be(unit.Id);
    }

    [Fact]
    public async Task PersistentObject_unit_gates_on_Read_not_Query()
    {
        // A PO unit's click loads a detail page, which demands "Read" — gating it on "Query"
        // (the old behavior) showed menu entries whose click 404s.
        var unit = MakePoUnit("People", PersonTypeId);
        var config = OneGroup("People", unit);
        var perms = Substitute.For<IPermissionService>();
        perms.IsAllowedAsync("Query", "Person", Arg.Any<CancellationToken>()).Returns(Task.FromResult(true));
        perms.IsAllowedAsync("Read", "Person", Arg.Any<CancellationToken>()).Returns(Task.FromResult(false));
        await using var factory = CreateFactory(config, permissionService: perms);

        var result = await GetConfigAsync(factory);

        result.ProgramUnitGroups.Should().BeEmpty(
            "the only unit was denied Read → its group has zero units → group is dropped");
    }

    [Fact]
    public async Task PersistentObject_unit_with_Read_but_without_Query_is_visible()
    {
        var unit = MakePoUnit("People", PersonTypeId);
        unit.ObjectId = "start"; // a deep link / composed page: exactly the Read-only shape
        var perms = Substitute.For<IPermissionService>();
        perms.IsAllowedAsync("Read", "Person", Arg.Any<CancellationToken>()).Returns(Task.FromResult(true));
        perms.IsAllowedAsync("Query", "Person", Arg.Any<CancellationToken>()).Returns(Task.FromResult(false));
        await using var factory = CreateFactory(OneGroup("People", unit), permissionService: perms);

        var result = await GetConfigAsync(factory);

        var returned = result.ProgramUnitGroups.Should().ContainSingle()
            .Which.ProgramUnits.Should().ContainSingle().Which;
        returned.Id.Should().Be(unit.Id);
        returned.ObjectId.Should().Be("start", "the deep-link target must survive serialization");
    }

    [Fact]
    public async Task Database_query_unit_resolves_via_SparkContext_property_then_filters_by_permission()
    {
        var query = new SparkQuery
        {
            Id = PeopleQueryId, Name = "AllPeople", Source = "Database.People",
        };
        var queryLoader = Substitute.For<IQueryLoader>();
        queryLoader.GetQuery(PeopleQueryId).Returns(query);

        var unit = MakeQueryUnit("AllPeople", PeopleQueryId);
        var perms = Substitute.For<IPermissionService>();
        // 'People' is the Database.* property name → mapped via TestSparkContext property
        // 'People' (IRavenQueryable<Person>) → entity type 'Person' → permission target.
        perms.IsAllowedAsync("Query", "Person", Arg.Any<CancellationToken>()).Returns(Task.FromResult(true));
        await using var factory = CreateFactory(OneGroup("g", unit), permissionService: perms, queryLoader: queryLoader);

        var result = await GetConfigAsync(factory);

        result.ProgramUnitGroups.Should().ContainSingle()
            .Which.ProgramUnits.Should().ContainSingle()
            .Which.Id.Should().Be(unit.Id);
    }

    [Fact]
    public async Task Custom_query_unit_uses_EntityType_directly_for_permission_target()
    {
        var query = new SparkQuery
        {
            Id = CustomQueryId, Name = "CustomPeople",
            Source = "Custom.SomeMethod",
            EntityType = "Person",
        };
        var queryLoader = Substitute.For<IQueryLoader>();
        queryLoader.GetQuery(CustomQueryId).Returns(query);

        var unit = MakeQueryUnit("Custom", CustomQueryId);
        var perms = Substitute.For<IPermissionService>();
        perms.IsAllowedAsync("Query", "Person", Arg.Any<CancellationToken>()).Returns(Task.FromResult(true));
        await using var factory = CreateFactory(OneGroup("g", unit), permissionService: perms, queryLoader: queryLoader);

        var result = await GetConfigAsync(factory);

        result.ProgramUnitGroups.Should().ContainSingle()
            .Which.ProgramUnits.Should().ContainSingle()
            .Which.Id.Should().Be(unit.Id);
    }

    [Fact]
    public async Task Custom_query_unit_without_EntityType_is_hidden_fail_closed()
    {
        // Security sweep L2: a query unit names an entity type, so one whose target can't be
        // resolved (Custom. source, no EntityType) must be HIDDEN — showing it leaks that a query
        // menu item exists to a caller who can't be confirmed to have rights. (Previously this
        // failed open and kept the unit.) A group left with no visible units is dropped entirely.
        var query = new SparkQuery
        {
            Id = CustomQueryId, Name = "CustomBare", Source = "Custom.Bare", EntityType = null,
        };
        var queryLoader = Substitute.For<IQueryLoader>();
        queryLoader.GetQuery(CustomQueryId).Returns(query);

        var unit = MakeQueryUnit("Bare", CustomQueryId);
        await using var factory = CreateFactory(OneGroup("g", unit), queryLoader: queryLoader);

        var result = await GetConfigAsync(factory);

        result.ProgramUnitGroups.Should().BeEmpty(
            "a typed query unit that can't be resolved is hidden, so its now-empty group drops out");
    }

    [Fact]
    public async Task Group_with_all_units_filtered_out_is_dropped_entirely()
    {
        var allowed = MakePoUnit("Companies", CompanyTypeId);
        var denied = MakePoUnit("People", PersonTypeId);
        var config = new ProgramUnitsConfiguration
        {
            ProgramUnitGroups =
            [
                new ProgramUnitGroup
                {
                    Id = GroupAId, Name = TranslatedString.Create("CompaniesOnly"), Order = 0,
                    ProgramUnits = [allowed],
                },
                new ProgramUnitGroup
                {
                    Id = GroupBId, Name = TranslatedString.Create("PeopleOnly"), Order = 1,
                    ProgramUnits = [denied],
                },
            ],
        };
        var perms = Substitute.For<IPermissionService>();
        perms.IsAllowedAsync("Read", "Company", Arg.Any<CancellationToken>()).Returns(Task.FromResult(true));
        perms.IsAllowedAsync("Read", "Person", Arg.Any<CancellationToken>()).Returns(Task.FromResult(false));
        await using var factory = CreateFactory(config, permissionService: perms);

        var result = await GetConfigAsync(factory);

        result.ProgramUnitGroups.Should().ContainSingle()
            .Which.Id.Should().Be(GroupAId);
    }

    [Fact]
    public async Task Url_unit_is_kept_unrestricted_and_carries_its_url()
    {
        // A url unit names no entity type — nothing to leak, always visible, regardless of the
        // caller's rights (the deny-all matrix would hide everything typed).
        var unit = new ProgramUnit
        {
            Id = Guid.NewGuid(),
            Name = TranslatedString.Create("Status"),
            Type = "url",
            Url = "https://status.example.com",
        };
        var denyAll = Substitute.For<IPermissionService>();
        denyAll.IsAllowedAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromResult(false));
        await using var factory = CreateFactory(OneGroup("g", unit), permissionService: denyAll);

        var result = await GetConfigAsync(factory);

        var returned = result.ProgramUnitGroups.Should().ContainSingle()
            .Which.ProgramUnits.Should().ContainSingle().Which;
        returned.Type.Should().Be("url");
        returned.Url.Should().Be("https://status.example.com");
    }

    /// <summary>
    /// A unit's and a group's <c>rights</c> come on top of the target's right (docs/mercator_pcb_PRD.md D25): a feature
    /// that only some callers see. Each must be held; a url unit, which demands nothing itself, is hidden by them too.
    /// </summary>
    [Fact]
    public async Task Named_rights_hide_a_unit_and_a_group_unless_every_one_is_held()
    {
        var plain = MakePoUnit("People", PersonTypeId);
        var gated = MakePoUnit("Companies", CompanyTypeId);
        gated.Rights = ["NewPcbDesign/Person", "Preview/Company"];
        var link = new ProgramUnit
        {
            Id = Guid.NewGuid(),
            Name = TranslatedString.Create("Status"),
            Type = "url",
            Url = "https://status.example.com",
            Rights = ["Preview/Company"],
        };
        var group = new ProgramUnitGroup
        {
            Id = GroupBId,
            Name = TranslatedString.Create("PCB"),
            Rights = ["NewPcbDesign/Person"],
            ProgramUnits = [MakePoUnit("Designs", PersonTypeId)],
        };
        var config = new ProgramUnitsConfiguration
        {
            ProgramUnitGroups =
            [
                new ProgramUnitGroup { Id = GroupAId, Name = TranslatedString.Create("g"), ProgramUnits = [plain, gated, link] },
                group,
            ],
        };
        var perms = Substitute.For<IPermissionService>();
        perms.IsAllowedAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(Task.FromResult(true));
        perms.IsAllowedAsync("Preview", "Company", Arg.Any<CancellationToken>()).Returns(Task.FromResult(false));
        await using (var factory = CreateFactory(config, permissionService: perms))
        {
            var result = await GetConfigAsync(factory);

            result.ProgramUnitGroups.Select(g => g.Id).Should().Equal([GroupAId, GroupBId], "the group's own right is held");
            result.ProgramUnitGroups[0].ProgramUnits.Select(u => u.Id).Should().Equal(
                [plain.Id], "one of the gated unit's two rights, and the url unit's only right, are missing");
        }

        var noPcb = Substitute.For<IPermissionService>();
        noPcb.IsAllowedAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(Task.FromResult(true));
        noPcb.IsAllowedAsync("NewPcbDesign", "Person", Arg.Any<CancellationToken>()).Returns(Task.FromResult(false));
        await using (var factory = CreateFactory(config, permissionService: noPcb))
        {
            var result = await GetConfigAsync(factory);

            result.ProgramUnitGroups.Select(g => g.Id).Should().Equal(
                [GroupAId], "the group's right is missing, so none of its units shows, whatever their own rights");
            result.ProgramUnitGroups[0].ProgramUnits.Select(u => u.Id).Should().Equal([plain.Id, link.Id]);
        }
    }

    /// <summary>
    /// The menu loads in <c>UseSpark</c>, like the action catalogue, so a programUnits.json the loader refuses (an
    /// unknown type, a missing target, a url that is neither an app path nor an absolute http(s) URL) stops the host
    /// instead of failing the first GET /spark/program-units after the deployment went green.
    /// </summary>
    [Fact]
    public async Task The_menu_is_loaded_at_startup_before_any_request()
    {
        var loader = new StubProgramUnitsLoader(new ProgramUnitsConfiguration());
        await using var factory = new SparkEndpointFactory(Database, [TestModels.Person(PersonTypeId)], services =>
        {
            services.RemoveAll<IProgramUnitsLoader>();
            services.AddSingleton<IProgramUnitsLoader>(loader);
        });

        loader.Calls.Should().BeGreaterThan(0, "the host has started and no request was sent");
    }

    // ---- helpers --------------------------------------------------------

    private static ProgramUnitsConfiguration OneGroup(string name, params ProgramUnit[] units) => new()
    {
        ProgramUnitGroups =
        [
            new ProgramUnitGroup
            {
                Id = GroupAId,
                Name = TranslatedString.Create(name),
                Order = 0,
                ProgramUnits = units,
            }
        ],
    };

    private static ProgramUnit MakePoUnit(string name, Guid persistentObjectId) => new()
    {
        Id = Guid.NewGuid(),
        Name = TranslatedString.Create(name),
        Type = "persistentObject",
        PersistentObjectId = persistentObjectId,
    };

    private static ProgramUnit MakeQueryUnit(string name, Guid queryId) => new()
    {
        Id = Guid.NewGuid(),
        Name = TranslatedString.Create(name),
        Type = "query",
        QueryId = queryId,
    };

    private static EntityTypeFile CompanyModel(Guid id) => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = id,
            Name = "Company",
            ClrType = typeof(Company).FullName!,
            Breadcrumb = "{Name}",
            Attributes =
            [
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Name", DataType = "string" },
            ],
        }
    };

    private sealed class StubProgramUnitsLoader : IProgramUnitsLoader
    {
        private readonly ProgramUnitsConfiguration _config;
        public StubProgramUnitsLoader(ProgramUnitsConfiguration config) => _config = config;
        public int Calls { get; private set; }
        public ProgramUnitsConfiguration GetProgramUnits()
        {
            Calls++;
            return _config;
        }
    }
}
