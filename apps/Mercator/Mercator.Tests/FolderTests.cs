using System.Reflection;
using System.Text.Json;
using Mercator.Actions;
using Mercator.CustomActions;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// The folders of a user's drawing library (docs/mercator_drawing_folders_PRD.md D1–D4, M1). A folder is its owner's, as a
/// drawing is. A name is unique among its sibling folders, ignoring case but not accents, as the file manager compares them.
/// A user has at most <see cref="MercatorQuotas.MaxFolders"/>. Nothing is filed into another user's folder. The rules are
/// FolderActions' and DrawingActions' before-save hooks, driven here as Spark's save drives them. Store-neutral.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class FolderTests : MercatorTest
{
    private sealed class User(string? id, params string[] groups) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>(groups);
    }

    private static readonly User Alice = new("users/alice");
    private static readonly User Bob = new("users/bob");

    // A PCB right, so the PCB tree is the caller's (PCB PRD D25); a test takes it away to see a PCB folder refused.
    private HeldRights rights = new($"{PcbKinds.NewPcbDesign}/Drawing");

    private ServiceProvider Container(User user, Action<MercatorQuotas>? quotas = null)
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.AddLogging();
        services.AddSingleton<ISparkCurrentPrincipal>(user);
        services.AddSingleton<IGroupMembershipProvider>(user);
        services.AddSingleton<IPermissionService>(rights);
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(q => quotas?.Invoke(q));
        services.AddSingleton<DrawingChannels>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<DrawingLeases>();
        services.AddScoped<MercatorAccess>();
        services.AddScoped<DrawingService>();
        AddTiles(services);
        services.AddScoped<FolderService>();
        services.AddScoped(_ => DispatchProxy.Create<IEntityMapper, DrawingServiceTests.Unused>());
        return services.BuildServiceProvider();
    }

    private static SaveContext Context(object entity, object? before) => new()
    {
        EntityType = entity.GetType(),
        Operation = before is null ? PersistentObjectOperation.New : PersistentObjectOperation.Save,
        PersistentObject = new PersistentObject { Name = entity.GetType().Name, ObjectTypeId = Guid.NewGuid() },
        Entity = entity,
        Before = before,
    };

    /// <summary>A folder's save as <paramref name="user"/>: a create without <paramref name="before"/>, else an edit.</summary>
    private async Task SaveAsync(User user, Folder folder, Folder? before = null, Action<MercatorQuotas>? quotas = null)
    {
        using var scope = Container(user, quotas).CreateScope();
        IBeforeSave<Folder> actions = ActivatorUtilities.CreateInstance<FolderActions>(scope.ServiceProvider);
        await actions.OnBeforeSaveAsync(folder, Context(folder, before));
    }

    private async Task SaveAsync(User user, Drawing drawing, Drawing? before = null)
    {
        using var scope = Container(user).CreateScope();
        IBeforeSave<Drawing> actions = ActivatorUtilities.CreateInstance<DrawingActions>(scope.ServiceProvider);
        await actions.OnBeforeSaveAsync(drawing, Context(drawing, before));
    }

    /// <summary>The message a refused save carries, or null when the save passes.</summary>
    private static async Task<string?> RefusalAsync(Func<Task> save)
    {
        try
        {
            await save();
            return null;
        }
        catch (SparkValidationException refused)
        {
            return refused.Message;
        }
    }

    private async Task<Folder> SeedFolderAsync(string id, string name, string owner, string? parentId = null, EMercatorFolderScope scope = EMercatorFolderScope.Drawings)
    {
        var folder = new Folder { Id = id, Name = name, ParentId = parentId, CreatedBy = owner, Scope = scope };
        using var session = Store.OpenSession();
        await session.StoreAsync(folder, id);
        await session.SaveChangesAsync();
        return folder;
    }

    private static Folder Copy(Folder folder) => new() { Id = folder.Id, Name = folder.Name, ParentId = folder.ParentId, CreatedBy = folder.CreatedBy };

    // ---- D2: a folder is its owner's -----------------------------------------------------------------------------

    [Fact]
    public async Task A_folder_is_its_owners_and_an_administrator_sees_every_one()
    {
        var mine = new Folder { Id = "folders/mine", Name = "Gent", CreatedBy = Alice.Id };
        var theirs = new Folder { Id = "folders/theirs", Name = "Gent", CreatedBy = Bob.Id };

        async Task<(bool Mine, bool Theirs)> VisibleAsync(User user, string action)
        {
            using var scope = Container(user).CreateScope();
            var filter = await ActivatorUtilities.CreateInstance<FolderActions>(scope.ServiceProvider).GetRowFilterAsync(action);
            return (filter is null || filter.Compile()(mine), filter is null || filter.Compile()(theirs));
        }

        foreach (var action in new[] { "Read", "Query", "Edit", "Delete" })
        {
            (await VisibleAsync(Alice, action)).Should().Be((true, false));
            (await VisibleAsync(new User(null), action)).Should().Be((false, false));
            (await VisibleAsync(new User("users/admin", MercatorAccess.AdministratorGroup), action)).Should().Be((true, true));
        }
    }

    // ---- D3: names ------------------------------------------------------------------------------------------------

    [Fact]
    public async Task A_name_is_trimmed_and_holds_1_to_200_characters()
    {
        var folder = new Folder { Name = "  Gent  " };
        (await RefusalAsync(() => SaveAsync(Alice, folder))).Should().BeNull();
        folder.Name.Should().Be("Gent");

        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "   " }))).Should().NotBeNull();
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = new string('a', 201) }))).Should().NotBeNull();
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = new string('a', 200) }))).Should().BeNull();
    }

    [Fact]
    public async Task A_name_a_sibling_folder_has_is_refused_ignoring_case_but_not_accents()
    {
        var gent = await SeedFolderAsync("folders/gent", "Gent", Alice.Id!);
        await SeedFolderAsync("folders/leuven", "Leuven", Alice.Id!);

        // Beside it: refused in any case.
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "gent" }))).Should().NotBeNull();
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "GENT" }))).Should().NotBeNull();
        // An accent makes another name, as the file manager's 'case-insensitive' (sensitivity 'accent') has it.
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "Gënt" }))).Should().BeNull();
        // Inside it, or in another user's library, the name is free.
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "Gent", ParentId = gent.Id }))).Should().BeNull();
        (await RefusalAsync(() => SaveAsync(Bob, new Folder { Name = "Gent" }))).Should().BeNull();

        // A rename to its own name in another case is a rename; to a sibling's name, it is refused.
        var renamed = Copy(gent);
        renamed.Name = "GENT";
        (await RefusalAsync(() => SaveAsync(Alice, renamed, gent))).Should().BeNull();
        var clash = Copy(gent);
        clash.Name = "leuven";
        (await RefusalAsync(() => SaveAsync(Alice, clash, gent))).Should().NotBeNull();
    }

    // ---- D4: the folder quota -------------------------------------------------------------------------------------

    [Fact]
    public async Task Past_the_folder_quota_a_new_folder_is_refused_and_a_rename_is_not()
    {
        var first = await SeedFolderAsync("folders/one", "One", Alice.Id!);
        await SeedFolderAsync("folders/two", "Two", Alice.Id!);
        void TwoFolders(MercatorQuotas q) => q.MaxFolders = 2;

        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "Three" }, quotas: TwoFolders))).Should().Contain("2");
        var renamed = Copy(first);
        renamed.Name = "First";
        (await RefusalAsync(() => SaveAsync(Alice, renamed, first, TwoFolders))).Should().BeNull();
        (await RefusalAsync(() => SaveAsync(Bob, new Folder { Name = "Three" }, quotas: TwoFolders))).Should().BeNull();

        new MercatorQuotas().MaxFolders.Should().Be(200);
    }

    private async Task<DrawingServiceTests.Target> AskAsync(User user, DisableActionsPhase phase, DisableActionsTargetKind kind, string? actionName, Action<MercatorQuotas>? quotas = null)
    {
        using var scope = Container(user, quotas).CreateScope();
        var target = new DrawingServiceTests.Target();
        await ActivatorUtilities.CreateInstance<FolderActions>(scope.ServiceProvider).OnDisableActionsAsync(target, new DisableActionsContext
        {
            Phase = phase,
            TargetKind = kind,
            ActionName = actionName,
        });
        return target;
    }

    [Fact]
    public async Task Past_the_folder_quota_the_folder_list_withholds_New_and_says_why()
    {
        void TwoFolders(MercatorQuotas q) => q.MaxFolders = 2;
        await SeedFolderAsync("folders/one", "One", Alice.Id!);

        var list = await AskAsync(Alice, DisableActionsPhase.Load, DisableActionsTargetKind.Query, null, TwoFolders);
        list.Disabled.Should().BeEmpty();
        list.Notifications.Should().BeEmpty();

        await SeedFolderAsync("folders/two", "Two", Alice.Id!);

        list = await AskAsync(Alice, DisableActionsPhase.Load, DisableActionsTargetKind.Query, null, TwoFolders);
        list.Disabled.Should().BeEquivalentTo(["New"]);
        var notice = list.Notifications.Should().ContainSingle().Which;
        notice.Kind.Should().Be(NotificationKind.Warning);
        notice.Message.GetValue("en").Should().Be("You have 2 folders, the most allowed is 2. Delete one first.");
        var create = await AskAsync(Alice, DisableActionsPhase.Submit, DisableActionsTargetKind.PersistentObject, "New", TwoFolders);
        create.Disabled.Should().BeEquivalentTo(["New"]);
        create.Notifications.Should().BeEmpty();
        (await AskAsync(Bob, DisableActionsPhase.Load, DisableActionsTargetKind.Query, null, TwoFolders)).Disabled.Should().BeEmpty();
    }

    // ---- M4: what the file manager lists ---------------------------------------------------------------------------

    /// <summary>The ids <c>My_Folders</c> lists for <paramref name="user"/>, once the store has caught up with the seeds.</summary>
    private async Task<List<string>> MyFoldersAsync(User user, bool pcb = false)
    {
        await Store.WaitForConsistencyAsync(null, [Store.GetCollectionName(typeof(Folder))], DrawingService.IndexWait, null, default);
        using var scope = Container(user).CreateScope();
        var actions = ActivatorUtilities.CreateInstance<FolderActions>(scope.ServiceProvider);
        var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
        var name = pcb ? "My_PcbFolders" : "My_Folders";
        var args = new CustomQueryArgs { Query = new SparkQuery { Id = Guid.NewGuid(), Name = name, Source = $"Custom.{name}" } };
        var query = pcb ? await actions.My_PcbFolders(args) : await actions.My_Folders(args);
        return [.. (await session.ToListAsync(query)).Select(f => f.Id!)];
    }

    [Fact]
    public async Task My_folders_lists_the_callers_own_folders_even_for_an_administrator()
    {
        await SeedFolderAsync("folders/a", "Gent", Alice.Id!);
        await SeedFolderAsync("folders/b", "Gent", Bob.Id!);
        await SeedFolderAsync("folders/c", "Leuven", "users/admin");

        (await MyFoldersAsync(Alice)).Should().BeEquivalentTo(["folders/a"]);
        // The library is the caller's own: an administrator's row filter shows every folder, the file manager does not.
        (await MyFoldersAsync(new User("users/admin", MercatorAccess.AdministratorGroup))).Should().BeEquivalentTo(["folders/c"]);
        (await MyFoldersAsync(new User(null))).Should().BeEmpty();
    }

    // ---- D2: nothing is filed into another user's folder ----------------------------------------------------------

    [Fact]
    public async Task A_folder_is_made_only_inside_a_folder_of_its_owner()
    {
        var mine = await SeedFolderAsync("folders/mine", "Mine", Alice.Id!);
        await SeedFolderAsync("folders/theirs", "Theirs", Bob.Id!);

        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "In mine", ParentId = mine.Id }))).Should().BeNull();
        var foreign = await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "In theirs", ParentId = "folders/theirs" }));
        var missing = await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "In none", ParentId = "folders/none" }));
        foreign.Should().NotBeNull();
        // One message for both: a refusal never tells whether another user's folder exists.
        missing.Should().Be(foreign);
    }

    [Fact]
    public async Task A_save_never_moves_a_folder()
    {
        var a = await SeedFolderAsync("folders/a", "A", Alice.Id!);
        var b = await SeedFolderAsync("folders/b", "B", Alice.Id!);

        // Into its own child, into another folder or back to the top: a move is the move endpoint's (D5, S5).
        var moved = Copy(a);
        moved.ParentId = b.Id;
        (await RefusalAsync(() => SaveAsync(Alice, moved, a))).Should().NotBeNull();
        var inner = await SeedFolderAsync("folders/inner", "Inner", Alice.Id!, a.Id);
        var lifted = Copy(inner);
        lifted.ParentId = null;
        (await RefusalAsync(() => SaveAsync(Alice, lifted, inner))).Should().NotBeNull();
    }

    [Fact]
    public async Task A_drawing_is_filed_only_into_a_folder_of_its_owner()
    {
        var mine = await SeedFolderAsync("folders/mine", "Mine", Alice.Id!);
        await SeedFolderAsync("folders/theirs", "Theirs", Bob.Id!);

        (await RefusalAsync(() => SaveAsync(Alice, new Drawing { Name = "Plan", FolderId = mine.Id }))).Should().BeNull();
        (await RefusalAsync(() => SaveAsync(Alice, new Drawing { Name = "Plan" }))).Should().BeNull();
        var foreign = await RefusalAsync(() => SaveAsync(Alice, new Drawing { Name = "Plan", FolderId = "folders/theirs" }));
        var missing = await RefusalAsync(() => SaveAsync(Alice, new Drawing { Name = "Plan", FolderId = "folders/none" }));
        foreign.Should().NotBeNull();
        missing.Should().Be(foreign);

        // An edit that files Alice's drawing elsewhere is judged the same way.
        var stored = new Drawing { Id = "drawings/plan", Name = "Plan", CreatedBy = Alice.Id };
        var edited = new Drawing { Id = stored.Id, Name = "Plan", CreatedBy = Alice.Id, FolderId = "folders/theirs" };
        (await RefusalAsync(() => SaveAsync(Alice, edited, stored))).Should().Be(foreign);

        // An administrator files a drawing only into its owner's folders, not into their own.
        var admin = new User("users/admin", MercatorAccess.AdministratorGroup);
        var intoOwners = new Drawing { Id = stored.Id, Name = "Plan", CreatedBy = Alice.Id, FolderId = mine.Id };
        (await RefusalAsync(() => SaveAsync(admin, intoOwners, stored))).Should().BeNull();
        var intoBobs = new Drawing { Id = stored.Id, Name = "Plan", CreatedBy = Alice.Id, FolderId = "folders/theirs" };
        (await RefusalAsync(() => SaveAsync(admin, intoBobs, stored))).Should().Be(foreign);
    }

    // ---- M5: new drawings in the open folder (D16, D17) -----------------------------------------------------------

    /// <summary>The drawings <paramref name="user"/> made, once the store has caught up with the writes.</summary>
    private async Task<List<Drawing>> DrawingsOfAsync(User user)
    {
        await Store.WaitForConsistencyAsync(null, [Store.GetCollectionName(typeof(Drawing))], DrawingService.IndexWait, null, default);
        using var scope = Container(user).CreateScope();
        var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
        return [.. await session.ToListAsync(session.Query<Drawing>().Where(d => d.CreatedBy == user.Id))];
    }

    private static PersistentObject FolderObject(string id) => new() { Id = id, Name = "Folder", ObjectTypeId = Guid.NewGuid() };

    [Fact]
    public async Task An_upload_makes_its_drawing_in_a_folder_of_the_callers_and_nowhere_else()
    {
        var mine = await SeedFolderAsync("folders/mine", "Mine", Alice.Id!);
        await SeedFolderAsync("folders/theirs", "Theirs", Bob.Id!);
        async Task<int> CreateInAsync(string? folderId)
        {
            using var scope = Container(Alice).CreateScope();
            var request = new CreateDrawingRequest("Plan", null, null, null, FolderId: folderId);
            return Status(await scope.ServiceProvider.GetRequiredService<DrawingService>().CreateAsync(request, default));
        }

        (await CreateInAsync(mine.Id)).Should().Be(200);
        (await DrawingsOfAsync(Alice)).Should().ContainSingle().Which.FolderId.Should().Be(mine.Id);

        // Another user's folder and a missing one are the same refusal, and nothing is made.
        (await CreateInAsync("folders/theirs")).Should().Be(404);
        (await CreateInAsync("folders/none")).Should().Be(404);
        (await DrawingsOfAsync(Alice)).Should().HaveCount(1);

        (await CreateInAsync(null)).Should().Be(200);
        (await DrawingsOfAsync(Alice)).Select(d => d.FolderId).Should().BeEquivalentTo([mine.Id, null]);
    }

    [Fact]
    public async Task New_style_drawing_makes_it_in_the_open_folder()
    {
        var mine = await SeedFolderAsync("folders/mine", "Mine", Alice.Id!);
        using var scope = Container(Alice).CreateScope();
        var client = new DrawingServiceTests.RecordingClient();
        var manager = DispatchProxy.Create<IManager, DrawingServiceTests.ManagerProxy>();
        ((DrawingServiceTests.ManagerProxy)(object)manager).Use(null, client);
        var action = ActivatorUtilities.CreateInstance<NewStyleDrawingAction>(scope.ServiceProvider, manager);

        await action.ExecuteAsync(new CustomActionArgs { QueryParent = FolderObject(mine.Id!), QueryParentType = "Folder" });

        var made = (await DrawingsOfAsync(Alice)).Should().ContainSingle().Which;
        made.Kind.Should().Be(EMercatorDrawingKind.StyleDrawing);
        made.FolderId.Should().Be(mine.Id);
        client.Operations.OfType<NavigateOperation>().Should().ContainSingle();
    }

    [Fact]
    public async Task New_in_the_open_folder_files_the_drawing_there()
    {
        var mine = await SeedFolderAsync("folders/mine", "Mine", Alice.Id!);
        await SeedFolderAsync("folders/theirs", "Theirs", Bob.Id!);
        async Task<Drawing> CreateUnderAsync(string parentId)
        {
            var drawing = new Drawing { Name = "Plan" };
            using var scope = Container(Alice).CreateScope();
            IBeforeSave<Drawing> actions = ActivatorUtilities.CreateInstance<DrawingActions>(scope.ServiceProvider);
            var context = Context(drawing, null);
            // What Spark's create hands the save hooks: the parent the query page's New named, read through its gate.
            context.PersistentObject.Parent = FolderObject(parentId);
            await actions.OnBeforeSaveAsync(drawing, context);
            return drawing;
        }

        (await CreateUnderAsync(mine.Id!)).FolderId.Should().Be(mine.Id);
        (await RefusalAsync(() => CreateUnderAsync("folders/theirs"))).Should().NotBeNull();

        // Spark accepts a parent for New only from one of the parent type's sub-queries (SubQueryNewParent).
        using var model = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "App_Data", "Model", "Folder.json")));
        model.RootElement.GetProperty("persistentObject").GetProperty("queries").EnumerateArray().Select(q => q.GetString())
            .Should().Contain("my-drawings");
    }

    // ---- M2: moving (S5, D5) --------------------------------------------------------------------------------------

    private static int Status(IResult result) => result is IStatusCodeHttpResult { StatusCode: { } code } ? code : 200;

    /// <summary>A move as <paramref name="user"/>: its status, and the requests the request's session spent on it.</summary>
    private async Task<(int Status, int Requests)> MoveAsync(User user, string? target, params string[] sources)
    {
        using var scope = Container(user).CreateScope();
        var result = await scope.ServiceProvider.GetRequiredService<FolderService>().MoveAsync(new MoveRequest(sources, target), default);
        return (Status(result), scope.ServiceProvider.GetRequiredService<ISparkSession>().NumberOfRequests);
    }

    private async Task<string> SeedDrawingAsync(string owner, string? folderId = null, bool withContent = false, EMercatorDrawingKind kind = EMercatorDrawingKind.Drawing)
    {
        var key = Guid.NewGuid().ToString();
        var drawing = new Drawing { Id = DrawingService.DrawingId(key), Name = "Plan", CreatedBy = owner, FolderId = folderId, Kind = kind };
        using var session = Store.OpenSession();
        await session.StoreAsync(drawing, drawing.Id!);
        if (withContent)
        {
            var content = DrawingService.EmptyContent(drawing, key);
            await session.StoreAsync(content, content.Id!);
        }
        await session.SaveChangesAsync();
        return drawing.Id!;
    }

    private async Task<T?> LoadAsync<T>(string id) where T : class
    {
        using var session = Store.OpenSession();
        return await session.LoadAsync<T>(id);
    }

    [Fact]
    public async Task A_move_files_folders_and_drawings_into_a_folder_in_three_requests()
    {
        var gent = await SeedFolderAsync("folders/gent", "Gent", Alice.Id!);
        var leuven = await SeedFolderAsync("folders/leuven", "Leuven", Alice.Id!);
        var drawings = new List<string>();
        using (var session = Store.OpenSession())
        {
            for (var i = 0; i < 100; i++)
            {
                var drawing = new Drawing { Id = DrawingService.DrawingId(Guid.NewGuid().ToString()), Name = "Plan", CreatedBy = Alice.Id };
                await session.StoreAsync(drawing, drawing.Id!);
                drawings.Add(drawing.Id!);
            }
            await session.SaveChangesAsync();
        }

        // S5: one query for the folders, one batch load of the drawings, one save, however many are moved.
        var (status, requests) = await MoveAsync(Alice, gent.Id, [leuven.Id!, .. drawings]);
        status.Should().Be(204);
        requests.Should().BeLessThanOrEqualTo(3);

        (await LoadAsync<Folder>(leuven.Id!))!.ParentId.Should().Be(gent.Id);
        using (var session = Store.OpenSession())
            (await session.LoadAsync<Drawing>(drawings)).Values.Should().AllSatisfy(d => d!.FolderId.Should().Be(gent.Id));

        // Back to the top level.
        (await MoveAsync(Alice, null, drawings[0], leuven.Id!)).Status.Should().Be(204);
        (await LoadAsync<Drawing>(drawings[0]))!.FolderId.Should().BeNull();
        (await LoadAsync<Folder>(leuven.Id!))!.ParentId.Should().BeNull();
    }

    [Fact]
    public async Task A_folder_is_never_moved_into_itself_or_below_it()
    {
        var gent = await SeedFolderAsync("folders/gent", "Gent", Alice.Id!);
        var leuven = await SeedFolderAsync("folders/leuven", "Leuven", Alice.Id!, gent.Id);
        var year = await SeedFolderAsync("folders/2024", "2024", Alice.Id!, leuven.Id);

        (await MoveAsync(Alice, gent.Id, gent.Id!)).Status.Should().Be(400);
        (await MoveAsync(Alice, year.Id, gent.Id!)).Status.Should().Be(400);
        (await MoveAsync(Alice, leuven.Id, gent.Id!)).Status.Should().Be(400);
        (await LoadAsync<Folder>(gent.Id!))!.ParentId.Should().BeNull();

        // Into the folder it already sits in, or up to the top: allowed.
        (await MoveAsync(Alice, gent.Id, leuven.Id!)).Status.Should().Be(204);
        (await MoveAsync(Alice, null, year.Id!)).Status.Should().Be(204);
        (await LoadAsync<Folder>(year.Id!))!.ParentId.Should().BeNull();
    }

    [Fact]
    public async Task A_move_of_anything_not_the_callers_is_a_404_and_moves_nothing()
    {
        var mine = await SeedFolderAsync("folders/mine", "Mine", Alice.Id!);
        var theirs = await SeedFolderAsync("folders/theirs", "Theirs", Bob.Id!);
        var plan = await SeedDrawingAsync(Alice.Id!);
        var bobsPlan = await SeedDrawingAsync(Bob.Id!);

        (await MoveAsync(Alice, theirs.Id, plan)).Status.Should().Be(404);
        (await MoveAsync(Alice, "folders/none", plan)).Status.Should().Be(404);
        (await MoveAsync(Alice, mine.Id, plan, bobsPlan)).Status.Should().Be(404);
        (await MoveAsync(Alice, mine.Id, plan, theirs.Id!)).Status.Should().Be(404);
        (await MoveAsync(Alice, mine.Id, plan, DrawingService.DrawingId(Guid.NewGuid().ToString()))).Status.Should().Be(404);
        // A folder's id is no drawing, and a drawing's no folder.
        (await MoveAsync(Alice, plan, mine.Id!)).Status.Should().Be(404);
        (await MoveAsync(new User(null), mine.Id, plan)).Status.Should().Be(401);
        // All or nothing: the refused moves above moved Alice's drawing nowhere.
        (await LoadAsync<Drawing>(plan))!.FolderId.Should().BeNull();

        (await MoveAsync(Alice, mine.Id)).Status.Should().Be(400);
    }

    [Fact]
    public async Task A_move_refuses_a_folder_name_the_target_already_has()
    {
        var gent = await SeedFolderAsync("folders/gent", "Gent", Alice.Id!);
        await SeedFolderAsync("folders/plans-in-gent", "Plans", Alice.Id!, gent.Id);
        var plans = await SeedFolderAsync("folders/plans", "PLANS", Alice.Id!);
        var a = await SeedFolderAsync("folders/a", "A", Alice.Id!);
        var lowerA = await SeedFolderAsync("folders/lower-a", "a", Alice.Id!, plans.Id);

        (await MoveAsync(Alice, gent.Id, plans.Id!)).Status.Should().Be(409);
        // Two folders of one name, moved together into one folder.
        (await MoveAsync(Alice, gent.Id, a.Id!, lowerA.Id!)).Status.Should().Be(409);
        (await LoadAsync<Folder>(a.Id!))!.ParentId.Should().BeNull();

        // Drawings may share a name (F5), with each other and with a folder.
        var plan = await SeedDrawingAsync(Alice.Id!);
        (await MoveAsync(Alice, gent.Id, plan, await SeedDrawingAsync(Alice.Id!))).Status.Should().Be(204);
    }

    // ---- PCB PRD D1, F6: the drawings' tree and the PCB tree ---------------------------------------------------------

    [Fact]
    public async Task A_folder_is_made_in_its_parents_tree_and_stays_in_it()
    {
        var plans = await SeedFolderAsync("folders/plans", "Plans", Alice.Id!);
        var boards = await SeedFolderAsync("folders/boards", "Boards", Alice.Id!, scope: EMercatorFolderScope.Pcb);

        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "Amplifiers", ParentId = boards.Id, Scope = EMercatorFolderScope.Pcb }))).Should().BeNull();
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "Amplifiers", ParentId = plans.Id, Scope = EMercatorFolderScope.Pcb }))).Should().NotBeNull();
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "Amplifiers", ParentId = boards.Id }))).Should().NotBeNull();
        // A name is unique among the siblings of its own tree only.
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "Plans", Scope = EMercatorFolderScope.Pcb }))).Should().BeNull();
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "Plans" }))).Should().NotBeNull();

        // A folder's tree is set when it is made.
        var retreed = new Folder { Id = boards.Id, Name = "Boards", CreatedBy = Alice.Id };
        (await RefusalAsync(() => SaveAsync(Alice, retreed, boards))).Should().NotBeNull();

        // My folders is the drawings' tree; the PCB lists' file manager has the PCB tree (§5.4 L8).
        (await MyFoldersAsync(Alice)).Should().Equal(plans.Id);
        (await MyFoldersAsync(Alice, pcb: true)).Should().Equal(boards.Id);
        (await MyFoldersAsync(Bob, pcb: true)).Should().BeEmpty();

        // The PCB tree is behind the PCB's rights until P4 (D25): without one, no PCB folder is made or listed.
        rights = new HeldRights();
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "Filters", Scope = EMercatorFolderScope.Pcb }))).Should().NotBeNull();
        (await RefusalAsync(() => SaveAsync(Alice, new Folder { Name = "Filters" }))).Should().BeNull();
        (await MyFoldersAsync(Alice, pcb: true)).Should().BeEmpty();
    }

    [Fact]
    public async Task A_PCB_drawing_is_filed_in_the_PCB_tree_and_a_drawing_never_is()
    {
        var plans = await SeedFolderAsync("folders/plans", "Plans", Alice.Id!);
        var boards = await SeedFolderAsync("folders/boards", "Boards", Alice.Id!, scope: EMercatorFolderScope.Pcb);
        Drawing Board(string? folderId) => new() { Id = "drawings/board", Name = "Board", CreatedBy = Alice.Id, Kind = EMercatorDrawingKind.PcbDesign, FolderId = folderId };
        Drawing Plan(string? folderId) => new() { Id = "drawings/plan", Name = "Plan", CreatedBy = Alice.Id, FolderId = folderId };

        (await RefusalAsync(() => SaveAsync(Alice, Board(boards.Id), Board(null)))).Should().BeNull();
        (await RefusalAsync(() => SaveAsync(Alice, Board(plans.Id), Board(null)))).Should().NotBeNull();
        (await RefusalAsync(() => SaveAsync(Alice, Plan(boards.Id), Plan(null)))).Should().NotBeNull();
        // Spark's New makes a drawing: a PCB kind comes from its own action, under its right and quota (D25).
        (await RefusalAsync(() => SaveAsync(Alice, new Drawing { Name = "Board", Kind = EMercatorDrawingKind.PcbFootprint }))).Should().NotBeNull();

        // A move keeps to one tree: the target's.
        var board = await SeedDrawingAsync(Alice.Id!, kind: EMercatorDrawingKind.PcbSymbol);
        var plan = await SeedDrawingAsync(Alice.Id!);
        (await MoveAsync(Alice, plans.Id, board)).Status.Should().Be(400);
        (await MoveAsync(Alice, boards.Id, plan)).Status.Should().Be(400);
        (await MoveAsync(Alice, null, board, plan)).Status.Should().Be(400);
        (await MoveAsync(Alice, plans.Id, boards.Id!)).Status.Should().Be(400);
        (await LoadAsync<Drawing>(board))!.FolderId.Should().BeNull();
        (await LoadAsync<Folder>(boards.Id!))!.ParentId.Should().BeNull();

        (await MoveAsync(Alice, boards.Id, board)).Status.Should().Be(204);
        (await MoveAsync(Alice, plans.Id, plan)).Status.Should().Be(204);
        (await LoadAsync<Drawing>(board))!.FolderId.Should().Be(boards.Id);
    }

    // ---- M2: deleting (Q3 (b)) ------------------------------------------------------------------------------------

    /// <summary>
    /// A folder's delete as Spark runs it: the before-delete hooks, the delete and the commit, then the after-delete hooks.
    /// Returns the requests the before-delete hook spent on the request's session.
    /// </summary>
    private async Task<int> DeleteAsync(User user, string folderId)
    {
        using var scope = Container(user).CreateScope();
        var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
        var actions = ActivatorUtilities.CreateInstance<FolderActions>(scope.ServiceProvider);
        var folder = (await session.LoadAsync<Folder>(folderId))!;
        var context = new DeleteContext { EntityType = typeof(Folder), Operation = PersistentObjectOperation.Delete, Id = folderId, Entity = folder };

        var before = session.NumberOfRequests;
        await ((IBeforeDelete<Folder>)actions).OnBeforeDeleteAsync(folder, context);
        var requests = session.NumberOfRequests - before;
        session.Evict(folder);
        session.Delete(typeof(Folder), folderId);
        await session.SaveChangesAsync();
        await ((IAfterDelete<Folder>)actions).OnAfterDeleteAsync(folder, context);
        return requests;
    }

    [Fact]
    public async Task Deleting_a_folder_deletes_everything_inside_it_with_the_drawings_content()
    {
        var gent = await SeedFolderAsync("folders/gent", "Gent", Alice.Id!);
        var leuven = await SeedFolderAsync("folders/leuven", "Leuven", Alice.Id!, gent.Id);
        var year = await SeedFolderAsync("folders/2024", "2024", Alice.Id!, leuven.Id);
        var beside = await SeedFolderAsync("folders/beside", "Beside", Alice.Id!);
        var inside = new List<string> { await SeedDrawingAsync(Alice.Id!, gent.Id, withContent: true) };
        // A library's 19 style drawings, deeper down (the main PRD's 19-group PYTHAGOR.LIB).
        for (var i = 0; i < 19; i++) inside.Add(await SeedDrawingAsync(Alice.Id!, i % 2 == 0 ? leuven.Id : year.Id, withContent: true));
        var outside = await SeedDrawingAsync(Alice.Id!, beside.Id, withContent: true);
        var bobs = await SeedDrawingAsync(Bob.Id!, withContent: true);

        // Two queries, however many drawings and folders are inside: well under the session's 30.
        (await DeleteAsync(Alice, gent.Id!)).Should().BeLessThanOrEqualTo(2);

        // Batch loads: one session takes 30 requests.
        using var session = Store.OpenSession();
        (await session.LoadAsync<Folder>([gent.Id!, leuven.Id!, year.Id!])).Values.Should().AllSatisfy(f => f.Should().BeNull());
        (await session.LoadAsync<Drawing>(inside)).Values.Should().AllSatisfy(d => d.Should().BeNull());
        (await session.LoadAsync<DrawingContent>(inside.Select(ContentIdOf))).Values.Should().AllSatisfy(c => c.Should().BeNull());
        (await session.LoadAsync<Folder>(beside.Id!)).Should().NotBeNull();
        (await session.LoadAsync<Drawing>([outside, bobs])).Values.Should().AllSatisfy(d => d.Should().NotBeNull());
        (await session.LoadAsync<DrawingContent>([ContentIdOf(outside), ContentIdOf(bobs)])).Values.Should().AllSatisfy(c => c.Should().NotBeNull());
    }

    private static string ContentIdOf(string drawingId) => DrawingService.ContentId(drawingId["Drawings/".Length..]);

    [Fact]
    public async Task A_bulk_delete_of_many_folders_reads_the_library_once()
    {
        // Spark's bulk delete runs every row's before-delete in one session, then commits once (DatabaseAccess, #460 D18).
        var ids = new List<string>();
        var drawings = new List<string>();
        for (var i = 0; i < 20; i++)
        {
            ids.Add((await SeedFolderAsync($"folders/f{i}", $"F{i}", Alice.Id!)).Id!);
            drawings.Add(await SeedDrawingAsync(Alice.Id!, ids[^1], withContent: true));
        }
        // A folder selected with its parent: the parent's delete takes it, and its own finds it gone already.
        ids.Add((await SeedFolderAsync("folders/inner", "Inner", Alice.Id!, ids[0])).Id!);

        using (var scope = Container(Alice).CreateScope())
        {
            var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
            var actions = ActivatorUtilities.CreateInstance<FolderActions>(scope.ServiceProvider);
            var loaded = await session.LoadAsync<Folder>(ids);
            var contexts = ids.Select(id => new DeleteContext { EntityType = typeof(Folder), Operation = PersistentObjectOperation.Delete, Id = id, Entity = loaded[id]! }).ToList();

            var before = session.NumberOfRequests;
            foreach (var context in contexts)
                await ((IBeforeDelete<Folder>)actions).OnBeforeDeleteAsync((Folder)context.Entity, context);
            (session.NumberOfRequests - before).Should().BeLessThanOrEqualTo(2);

            foreach (var context in contexts)
            {
                session.Evict(context.Entity);
                session.Delete(typeof(Folder), context.Id);
            }
            await session.SaveChangesAsync();
            foreach (var context in contexts)
                await ((IAfterDelete<Folder>)actions).OnAfterDeleteAsync((Folder)context.Entity, context);
        }

        using var check = Store.OpenSession();
        (await check.LoadAsync<Folder>(ids)).Values.Should().AllSatisfy(f => f.Should().BeNull());
        (await check.LoadAsync<Drawing>(drawings)).Values.Should().AllSatisfy(d => d.Should().BeNull());
        (await check.LoadAsync<DrawingContent>(drawings.Select(ContentIdOf))).Values.Should().AllSatisfy(c => c.Should().BeNull());
    }

    [Fact]
    public async Task An_administrator_deleting_a_users_folder_deletes_that_users_content_inside_it()
    {
        var gent = await SeedFolderAsync("folders/gent", "Gent", Alice.Id!);
        var plan = await SeedDrawingAsync(Alice.Id!, gent.Id);
        var adminsPlan = await SeedDrawingAsync("users/admin", null);

        await DeleteAsync(new User("users/admin", MercatorAccess.AdministratorGroup), gent.Id!);

        (await LoadAsync<Drawing>(plan)).Should().BeNull();
        (await LoadAsync<Drawing>(adminsPlan)).Should().NotBeNull();
    }

    // ---- M2: the account (main PRD D26, §5.27) --------------------------------------------------------------------

    private sealed record Account(string Id) : ISparkAccount
    {
        public string? UserName => null;
        public string? Email => null;
        public bool EmailConfirmed => false;
        public string? PreferredCulture => null;
    }

    [Fact]
    public async Task Deleting_an_account_deletes_its_folders_and_no_one_elses()
    {
        await SeedFolderAsync("folders/gent", "Gent", Alice.Id!);
        await SeedFolderAsync("folders/leuven", "Leuven", Alice.Id!, "folders/gent");
        await SeedFolderAsync("folders/theirs", "Theirs", Bob.Id!);

        using (var scope = Container(Alice).CreateScope())
            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider).OnDeletingAccountAsync(new Account(Alice.Id!), default);

        (await LoadAsync<Folder>("folders/gent")).Should().BeNull();
        (await LoadAsync<Folder>("folders/leuven")).Should().BeNull();
        (await LoadAsync<Folder>("folders/theirs")).Should().NotBeNull();
    }

    [Fact]
    public async Task The_personal_data_export_lists_the_users_folders_and_where_each_drawing_is()
    {
        await SeedFolderAsync("folders/gent", "Gent", Alice.Id!);
        await SeedFolderAsync("folders/leuven", "Leuven", Alice.Id!, "folders/gent");
        await SeedFolderAsync("folders/theirs", "Theirs", Bob.Id!);
        await SeedDrawingAsync(Alice.Id!, "folders/leuven");

        using var scope = Container(Alice).CreateScope();
        var account = new Account(Alice.Id!);
        var folders = JsonSerializer.SerializeToElement(
            await ActivatorUtilities.CreateInstance<MercatorFoldersPersonalData>(scope.ServiceProvider).GetPersonalDataAsync(account, default),
            JsonSerializerOptions.Web);
        folders.EnumerateArray().Select(f => string.Join('/', f.GetProperty("path").EnumerateArray().Select(p => p.GetString())))
            .Should().BeEquivalentTo(["Gent", "Gent/Leuven"]);

        var drawings = JsonSerializer.SerializeToElement(
            await ActivatorUtilities.CreateInstance<MercatorPersonalData>(scope.ServiceProvider).GetPersonalDataAsync(account, default),
            JsonSerializerOptions.Web);
        drawings.EnumerateArray().Single().GetProperty("folder").EnumerateArray().Select(p => p.GetString())
            .Should().Equal("Gent", "Leuven");
    }
}
