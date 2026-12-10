using System.Reflection;
using Mercator.Actions;
using Mercator.Entities;
using Mercator.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Interceptors;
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

    private ServiceProvider Container(User user, Action<MercatorQuotas>? quotas = null)
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.AddLogging();
        services.AddSingleton<ISparkCurrentPrincipal>(user);
        services.AddSingleton<IGroupMembershipProvider>(user);
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(q => quotas?.Invoke(q));
        services.AddSingleton<DrawingChannels>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<DrawingLeases>();
        services.AddScoped<MercatorAccess>();
        services.AddScoped<DrawingService>();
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

    private async Task<Folder> SeedFolderAsync(string id, string name, string owner, string? parentId = null)
    {
        var folder = new Folder { Id = id, Name = name, ParentId = parentId, CreatedBy = owner };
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
}
