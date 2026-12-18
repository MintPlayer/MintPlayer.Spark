using System.Reflection;
using System.Text.Json;
using Mercator.Actions;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// A user's projects and the links their drawings hold (docs/mercator_pcb_PRD.md D21, D22, D24, §5.8 J1–J3): owner-only, a quota,
/// members that are the caller's own and listed once, an overview that states each link's state, and links stated by a save.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class ProjectTests : MercatorTest
{
    private sealed class User(string? id, params string[] groups) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>(groups);
    }

    private sealed record Account(string Id) : ISparkAccount
    {
        public string? UserName => null;
        public string? Email => null;
        public bool EmailConfirmed => false;
        public string? PreferredCulture => null;
    }

    /// <summary>An awaited call that is asserted to throw.</summary>
    private static class FluentActions
    {
        public static Func<Task> Awaiting(Func<Task> call) => call;
    }

    private static readonly User Alice = new("users/alice");
    private static readonly User Bob = new("users/bob");
    private static readonly User Admin = new("users/admin", MercatorAccess.AdministratorGroup);

    private ServiceProvider Container(User user, Action<MercatorQuotas>? quotas = null)
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.AddSingleton<ISparkCurrentPrincipal>(user);
        services.AddSingleton<IGroupMembershipProvider>(user);
        services.AddSingleton<IPermissionService>(new HeldRights());
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(q => quotas?.Invoke(q));
        services.AddSingleton<DrawingChannels>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<DrawingLeases>();
        services.AddScoped<MercatorAccess>();
        services.AddScoped<DrawingService>();
        AddTiles(services);
        services.AddScoped<FolderService>();
        services.AddScoped<ProjectService>();
        // The actions' base takes a mapper; the hooks under test never use it.
        services.AddScoped(_ => DispatchProxy.Create<IEntityMapper, DrawingServiceTests.Unused>());
        return services.BuildServiceProvider();
    }

    private static async Task<T> Call<T>(ServiceProvider sp, Func<ProjectService, Task<T>> call)
    {
        using var scope = sp.CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<ProjectService>());
    }

    private static async Task<T> CallDrawings<T>(ServiceProvider sp, Func<DrawingService, Task<T>> call)
    {
        using var scope = sp.CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<DrawingService>());
    }

    private static int Status(IResult result) => result switch
    {
        IStatusCodeHttpResult { StatusCode: { } code } => code,
        _ => 200,
    };

    private static JsonElement Body(IResult result) => JsonSerializer.SerializeToElement(((IValueHttpResult)result).Value, JsonSerializerOptions.Web);

    private async Task<string> SeedDrawingAsync(string owner, string name, EMercatorDrawingKind kind = EMercatorDrawingKind.Drawing, DateTimeOffset? modified = null, DateTimeOffset? entitiesModified = null)
    {
        var key = Guid.NewGuid().ToString("D");
        using var session = Store.OpenSession();
        var drawing = new Drawing { Id = $"drawings/{key}", Name = name, Kind = kind, CreatedBy = owner, ModifiedAt = modified ?? DateTimeOffset.UtcNow, EntitiesModifiedAt = entitiesModified };
        await session.StoreAsync(drawing, drawing.Id);
        await session.SaveChangesAsync();
        return key;
    }

    private async Task<string> SeedProjectAsync(string owner, string name, params ProjectMember[] members)
    {
        var key = Guid.NewGuid().ToString("D");
        using var session = Store.OpenSession();
        var project = new Project { Id = $"projects/{key}", Name = name, CreatedBy = owner, Members = [.. members] };
        await session.StoreAsync(project, project.Id);
        await session.SaveChangesAsync();
        await Store.WaitForConsistencyAsync(null, [Store.GetCollectionName(typeof(Project))], DrawingService.IndexWait, null, default);
        return key;
    }

    private static ProjectMember Drawing(string key) => new() { Drawing = $"drawings/{key}" };

    private async Task<Project> ReadProjectAsync(string key)
    {
        using var session = Store.OpenSession();
        return (await session.LoadAsync<Project>($"Projects/{key}"))!;
    }

    [Fact]
    public async Task A_project_is_its_owners_and_an_administrator_reads_every_one()
    {
        await SeedProjectAsync(Alice.Id!, "Alice's");
        await SeedProjectAsync(Bob.Id!, "Bob's");

        async Task<List<string>> Mine(User user)
        {
            using var scope = Container(user).CreateScope();
            var actions = ActivatorUtilities.CreateInstance<ProjectActions>(scope.ServiceProvider);
            var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
            var args = new CustomQueryArgs { Query = new SparkQuery { Id = Guid.NewGuid(), Name = "My_Projects", Source = "Custom.My_Projects" } };
            return [.. (await session.ToListAsync(await actions.My_Projects(args))).Select(p => p.Name)];
        }

        (await Mine(Alice)).Should().Equal("Alice's");
        (await Mine(Admin)).Should().BeEmpty();

        using var scope = Container(Alice).CreateScope();
        var filter = (await ActivatorUtilities.CreateInstance<ProjectActions>(scope.ServiceProvider).GetRowFilterAsync("Read"))!.Compile();
        filter(new Project { CreatedBy = Alice.Id }).Should().BeTrue();
        filter(new Project { CreatedBy = Bob.Id }).Should().BeFalse();
        using var adminScope = Container(Admin).CreateScope();
        var admin = ActivatorUtilities.CreateInstance<ProjectActions>(adminScope.ServiceProvider);
        (await admin.GetRowFilterAsync("Query")).Should().BeNull();
        (await admin.GetRowFilterAsync("Edit"))!.Compile()(new Project { CreatedBy = Bob.Id }).Should().BeFalse();
    }

    [Fact]
    public async Task Past_the_project_quota_the_list_withholds_New_and_says_why()
    {
        await SeedProjectAsync(Alice.Id!, "One");
        await SeedProjectAsync(Alice.Id!, "Two");
        using var scope = Container(Alice, q => q.MaxProjects = 2).CreateScope();
        var actions = ActivatorUtilities.CreateInstance<ProjectActions>(scope.ServiceProvider);

        var list = new DrawingServiceTests.Target();
        await actions.OnDisableActionsAsync(list, new DisableActionsContext { Phase = DisableActionsPhase.Load, TargetKind = DisableActionsTargetKind.Query });
        list.Disabled.Should().Equal("New");
        list.Notifications.Should().ContainSingle().Which.Message.GetValue("en").Should().Be("You have 2 projects, the most allowed is 2. Delete one first.");

        var submit = new DrawingServiceTests.Target();
        await actions.OnDisableActionsAsync(submit, new DisableActionsContext { Phase = DisableActionsPhase.Submit, TargetKind = DisableActionsTargetKind.PersistentObject, ActionName = "New" });
        submit.Disabled.Should().Equal("New");
        using var bobs = Container(Bob, q => q.MaxProjects = 2).CreateScope();
        (await bobs.ServiceProvider.GetRequiredService<ProjectService>().NewProjectRefusalAsync(Bob.Id!, default)).Should().BeNull();
    }

    [Fact]
    public async Task A_save_refuses_members_that_are_not_the_callers_own_that_repeat_or_that_are_too_many()
    {
        var mine = await SeedDrawingAsync(Alice.Id!, "Mine");
        var his = await SeedDrawingAsync(Bob.Id!, "His");
        using var scope = Container(Alice).CreateScope();
        IBeforeSave<Project> actions = ActivatorUtilities.CreateInstance<ProjectActions>(scope.ServiceProvider);
        SaveContext Save(Project project, PersistentObjectOperation operation, Project? before = null) => new()
        {
            EntityType = typeof(Project),
            Operation = operation,
            PersistentObject = new PersistentObject { Name = nameof(Project), ObjectTypeId = Guid.NewGuid() },
            Entity = project,
            Before = before,
        };
        Task Run(Project p, Project? before = null) => actions.OnBeforeSaveAsync(p, Save(p, before is null ? PersistentObjectOperation.New : PersistentObjectOperation.Save, before)).AsTask();

        await Run(new Project { Name = "Fine", Members = [Drawing(mine)] });

        var notMine = new Project { Name = "Not mine", Members = [Drawing(mine), Drawing(his)] };
        (await FluentActions.Awaiting(() => Run(notMine)).Should().ThrowAsync<SparkValidationException>()).Which.AttributeName.Should().Be(nameof(Project.Members));
        await FluentActions.Awaiting(() => Run(new Project { Members = [Drawing(mine), Drawing(mine)] })).Should().ThrowAsync<SparkValidationException>();
        // Two references in one row, or none, name no single document.
        await FluentActions.Awaiting(() => Run(new Project { Members = [new ProjectMember { Drawing = $"drawings/{mine}", Component = "PcbComponents/x" }] })).Should().ThrowAsync<SparkValidationException>();
        await FluentActions.Awaiting(() => Run(new Project { Members = [new ProjectMember()] })).Should().ThrowAsync<SparkValidationException>();
        await FluentActions.Awaiting(() => Run(new Project { Members = [.. Enumerable.Range(0, ProjectService.MaxMembers + 1).Select(n => new ProjectMember { Component = $"PcbComponents/{n}" })] }))
            .Should().ThrowAsync<SparkValidationException>();

        // A new row must name a document that exists; a row the project already had may name one deleted since.
        var gone = Guid.NewGuid().ToString("D");
        await FluentActions.Awaiting(() => Run(new Project { Members = [Drawing(gone)] })).Should().ThrowAsync<SparkValidationException>();
        var before = new Project { Members = [Drawing(gone)] };
        await Run(new Project { Members = [Drawing(gone), Drawing(mine)] }, before);
    }

    [Fact]
    public async Task The_overview_names_the_members_and_states_each_link()
    {
        var t0 = new DateTimeOffset(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);
        var board = await SeedDrawingAsync(Alice.Id!, "Board", EMercatorDrawingKind.PcbDesign);
        var enclosure = await SeedDrawingAsync(Alice.Id!, "Enclosure", modified: t0.AddHours(1));
        var frozen = await SeedDrawingAsync(Alice.Id!, "Frozen source", modified: t0.AddHours(1));
        var fresh = await SeedDrawingAsync(Alice.Id!, "Fresh source", modified: t0);
        // Saved later, but only its head (a link's own bookkeeping): its entities are as the copy has them (§5.8, the settle rule).
        var bookkept = await SeedDrawingAsync(Alice.Id!, "Bookkept source", modified: t0.AddHours(1), entitiesModified: t0);
        var deleted = Guid.NewGuid().ToString("D");
        var elsewhere = await SeedDrawingAsync(Alice.Id!, "Outside", modified: t0);

        using (var session = Store.OpenSession())
        {
            var drawing = (await session.LoadAsync<Drawing>($"drawings/{board}"))!;
            drawing.Links =
            [
                new DrawingLink { Kind = "boardOutline", SourceId = $"drawings/{enclosure}", SourceModified = t0 },
                new DrawingLink { Kind = "reference", SourceId = $"drawings/{frozen}", SourceModified = t0, Frozen = true, Conflicts = 2 },
                new DrawingLink { Kind = "reference", SourceId = $"drawings/{fresh}", SourceModified = t0 },
                new DrawingLink { Kind = "reference", SourceId = $"drawings/{bookkept}", SourceModified = t0 },
                new DrawingLink { Kind = "reference", SourceId = $"drawings/{deleted}", SourceModified = t0 },
                new DrawingLink { Kind = "reference", SourceId = $"drawings/{elsewhere}", SourceModified = t0 },
            ];
            await session.SaveChangesAsync();
        }
        var key = await SeedProjectAsync(Alice.Id!, "Job", Drawing(board), Drawing(enclosure), Drawing(frozen), Drawing(fresh), new ProjectMember { Component = "PcbComponents/gone" });

        var sp = Container(Alice);
        var result = await Call(sp, s => s.OverviewAsync(key, default));
        Status(result).Should().Be(200);
        var body = Body(result);

        body.GetProperty("name").GetString().Should().Be("Job");
        var members = body.GetProperty("members").EnumerateArray().ToList();
        members.Should().HaveCount(5);
        members.Single(m => m.GetProperty("name").GetString() == "Board").GetProperty("kind").GetString().Should().Be("pcbDesign");
        members.Single(m => !m.GetProperty("available").GetBoolean()).GetProperty("type").GetString().Should().Be("component");

        var links = body.GetProperty("links").EnumerateArray().ToDictionary(l => l.GetProperty("sourceKey").GetString()!);
        links[enclosure].GetProperty("state").GetString().Should().Be("updatesWaiting");
        links[enclosure].GetProperty("sourceInProject").GetBoolean().Should().BeTrue();
        links[frozen].GetProperty("state").GetString().Should().Be("frozen");
        links[frozen].GetProperty("updatesWaiting").GetBoolean().Should().BeTrue();
        links[frozen].GetProperty("conflicts").GetInt32().Should().Be(2);
        links[fresh].GetProperty("state").GetString().Should().Be("upToDate");
        links[bookkept].GetProperty("state").GetString().Should().Be("upToDate");
        links[deleted].GetProperty("state").GetString().Should().Be("unavailable");
        links[deleted].GetProperty("sourceName").ValueKind.Should().Be(JsonValueKind.Null);
        links[elsewhere].GetProperty("sourceInProject").GetBoolean().Should().BeFalse();

        // Another user's project is no one's but its owner's.
        Status(await Call(Container(Bob), s => s.OverviewAsync(key, default))).Should().Be(404);
    }

    [Fact]
    public async Task Members_are_added_and_taken_out_and_taking_one_out_deletes_nothing()
    {
        var a = await SeedDrawingAsync(Alice.Id!, "A");
        var b = await SeedDrawingAsync(Alice.Id!, "B");
        var his = await SeedDrawingAsync(Bob.Id!, "His");
        var key = await SeedProjectAsync(Alice.Id!, "Job", Drawing(a));
        var sp = Container(Alice);

        Status(await Call(sp, s => s.ChangeMembersAsync(key, new ProjectMembersRequest([new("drawing", $"drawings/{b}"), new("drawing", $"drawings/{a}")], null), default))).Should().Be(200);
        (await ReadProjectAsync(key)).Members.Should().HaveCount(2);

        Status(await Call(sp, s => s.ChangeMembersAsync(key, new ProjectMembersRequest([new("drawing", $"drawings/{his}")], null), default))).Should().Be(400);
        Status(await Call(sp, s => s.ChangeMembersAsync(key, new ProjectMembersRequest([new("drawing", $"drawings/{Guid.NewGuid():D}")], null), default))).Should().Be(400);
        Status(await Call(sp, s => s.ChangeMembersAsync(key, new ProjectMembersRequest([new("shape", "x")], null), default))).Should().Be(400);
        Status(await Call(Container(Bob), s => s.ChangeMembersAsync(key, new ProjectMembersRequest(null, [new("drawing", $"drawings/{a}")]), default))).Should().Be(404);

        Status(await Call(sp, s => s.ChangeMembersAsync(key, new ProjectMembersRequest(null, [new("drawing", $"drawings/{a}")]), default))).Should().Be(200);
        (await ReadProjectAsync(key)).Members.Select(m => m.Drawing).Should().Equal($"drawings/{b}");
        using var session = Store.OpenSession();
        (await session.LoadAsync<Drawing>($"drawings/{a}")).Should().NotBeNull("taking a document out of a project deletes nothing");

        // The picker offers what the project does not list, of the kind asked, the caller's own only.
        var candidates = Body(await Call(sp, s => s.CandidatesAsync(key, "drawing", "Drawing", default))).GetProperty("documents").EnumerateArray().Select(d => d.GetProperty("name").GetString());
        candidates.Should().Equal("A");
    }

    [Fact]
    public async Task A_drawing_put_beside_another_joins_its_projects_or_the_two_get_one_named_after_it()
    {
        // docs/mercator_command_ui_PRD.md D56: a design's new enclosure stands in the design's project.
        var design = await SeedDrawingAsync(Alice.Id!, "Doorbell", EMercatorDrawingKind.PcbDesign);
        var loose = await SeedDrawingAsync(Alice.Id!, "Lamp", EMercatorDrawingKind.PcbDesign);
        var box = await SeedDrawingAsync(Alice.Id!, "Doorbell enclosure");
        var his = await SeedDrawingAsync(Bob.Id!, "His");
        var first = await SeedProjectAsync(Alice.Id!, "Job", Drawing(design));
        var second = await SeedProjectAsync(Alice.Id!, "Front door", Drawing(design), Drawing(box));
        await using var sp = Container(Alice);
        Task<IResult> Put(string drawing, string beside) => Call(sp, s => s.PutBesideAsync(new ProjectBesideRequest($"drawings/{drawing}", $"drawings/{beside}"), default));

        Status(await Put(box, design)).Should().Be(200);
        (await ReadProjectAsync(first)).Members.Select(m => m.Drawing).Should().Equal($"drawings/{design}", $"drawings/{box}");
        // Already there: listed once.
        (await ReadProjectAsync(second)).Members.Should().HaveCount(2);

        var made = Body(await Put(box, loose)).GetProperty("projects").EnumerateArray().Single().GetString()!;
        var project = await ReadProjectAsync(made[(made.IndexOf('/') + 1)..]);
        project.Name.Should().Be("Lamp");
        project.CreatedBy.Should().Be(Alice.Id);
        project.Members.Select(m => m.Drawing).Should().Equal($"drawings/{loose}", $"drawings/{box}");

        // Another user's drawing is nobody's to put anywhere, and nothing is put beside it.
        Status(await Put(his, design)).Should().Be(400);
        Status(await Put(box, his)).Should().Be(404);
        (await ReadProjectAsync(first)).Members.Should().HaveCount(2);
    }

    [Fact]
    public async Task Deleting_an_account_deletes_its_projects_and_no_documents()
    {
        var a = await SeedDrawingAsync(Alice.Id!, "A");
        await SeedProjectAsync(Alice.Id!, "Job", Drawing(a));
        await SeedProjectAsync(Bob.Id!, "His");

        using (var scope = Container(Alice).CreateScope())
        {
            var contributor = ActivatorUtilities.CreateInstance<MercatorProjectsPersonalData>(scope.ServiceProvider);
            contributor.Name.Should().Be("projects");
            var export = JsonSerializer.SerializeToElement(await contributor.GetPersonalDataAsync(new Account(Alice.Id!), default), JsonSerializerOptions.Web);
            export.EnumerateArray().Select(p => p.GetProperty("name").GetString()).Should().Equal("Job");
        }
        using (var scope = Container(Alice).CreateScope())
            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider).OnDeletingAccountAsync(new Account(Alice.Id!), default);

        await Store.WaitForConsistencyAsync(null, [Store.GetCollectionName(typeof(Project))], DrawingService.IndexWait, null, default);
        using var session = Store.OpenSession();
        (await session.ToListAsync(session.Query<Project>())).Select(p => p.CreatedBy).Should().Equal(Bob.Id);
    }

    // ---------------------------------------------------------------- J2: the links a save states

    private static ApplyOpsRequest Save(long version, List<DrawingLinkState>? links)
        => new(version, [new DrawingOp("upsert", "2", null, JsonDocument.Parse("""{"$t":"Point"}""").RootElement.Clone())], null, null, null, links);

    private async Task<(ServiceProvider Sp, string Key)> DrawingWithContentAsync(User user)
    {
        var sp = Container(user);
        var made = await CallDrawings(sp, s => s.CreateAsync(new CreateDrawingRequest("Enclosure", null, null, null), default));
        return (sp, Body(made).GetProperty("key").GetString()!);
    }

    private async Task<List<DrawingLink>> LinksOfAsync(string key)
    {
        using var session = Store.OpenSession();
        return (await session.LoadAsync<Drawing>($"drawings/{key}"))!.Links;
    }

    [Fact]
    public async Task A_save_states_the_links_none_sent_leaves_them_and_a_list_replaces_them()
    {
        var (sp, key) = await DrawingWithContentAsync(Alice);
        var source = await SeedDrawingAsync(Alice.Id!, "Board", EMercatorDrawingKind.PcbDesign);
        var modified = new DateTimeOffset(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);
        var gone = Guid.NewGuid().ToString("D");

        // The source as its key or as its id; one that does not exist is kept, shown as no longer available.
        var links = new List<DrawingLinkState>
        {
            new(source, "reference", modified, false, 0),
            new($"drawings/{gone}", "boardOutline", modified, true, 3),
        };
        Status(await CallDrawings(sp, s => s.ApplyAsync(key, Save(1, links), default))).Should().Be(200);
        var stored = await LinksOfAsync(key);
        stored.Select(l => (l.Kind, l.SourceId, l.SourceModified, l.Frozen, l.Conflicts)).Should().Equal(
            ("reference", $"drawings/{source}", modified, false, 0),
            ("boardOutline", $"drawings/{gone}", modified, true, 3));

        // None sent leaves the list; an empty list takes every link away.
        Status(await CallDrawings(sp, s => s.ApplyAsync(key, Save(2, null), default))).Should().Be(200);
        (await LinksOfAsync(key)).Should().HaveCount(2);
        Status(await CallDrawings(sp, s => s.ApplyAsync(key, Save(3, []), default))).Should().Be(200);
        (await LinksOfAsync(key)).Should().BeEmpty();
    }

    [Fact]
    public async Task A_link_to_another_users_drawing_to_itself_or_past_the_limit_is_refused_and_nothing_is_saved()
    {
        var (sp, key) = await DrawingWithContentAsync(Alice);
        var his = await SeedDrawingAsync(Bob.Id!, "His");
        var modified = DateTimeOffset.UtcNow;

        async Task<int> Try(List<DrawingLinkState> links) => Status(await CallDrawings(sp, s => s.ApplyAsync(key, Save(1, links), default)));

        (await Try([new(his, "reference", modified, false, 0)])).Should().Be(400);
        (await Try([new(key, "reference", modified, false, 0)])).Should().Be(400);
        (await Try([new(Guid.NewGuid().ToString("D"), "tower", modified, false, 0)])).Should().Be(400);
        (await Try([new("not-a-key", "reference", modified, false, 0)])).Should().Be(400);
        (await Try([new(Guid.NewGuid().ToString("D"), "reference", null, false, 0)])).Should().Be(400);
        (await Try([.. Enumerable.Range(0, DrawingService.MaxLinks + 1).Select(_ => new DrawingLinkState(Guid.NewGuid().ToString("D"), "reference", modified, false, 0))])).Should().Be(400);
        (await Try([.. Enumerable.Range(0, DrawingService.MaxLinks).Select(_ => new DrawingLinkState(Guid.NewGuid().ToString("D"), "reference", modified, false, 0))])).Should().Be(200);
    }
}
