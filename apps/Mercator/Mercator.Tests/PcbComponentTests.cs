using System.Reflection;
using System.Text.Json;
using Mercator.Actions;
using Mercator.Entities;
using Mercator.Services;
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
/// A user's own PCB components (docs/mercator_pcb_PRD.md D6, D24, F5): owner-only, under a quota of their own, and taken
/// along by the account's deletion and its personal data export, page by page.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class PcbComponentTests : MercatorTest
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
        services.AddScoped<PcbComponentService>();
        // The actions' base takes a mapper; the hooks under test never use it.
        services.AddScoped(_ => DispatchProxy.Create<IEntityMapper, DrawingServiceTests.Unused>());
        return services.BuildServiceProvider();
    }

    private async Task SeedAsync(string owner, int count, string prefix = "Part")
    {
        using var session = Store.OpenSession();
        for (var n = 0; n < count; n++)
        {
            var component = new PcbComponent
            {
                Id = $"pcbcomponents/{owner.Replace('/', '-')}-{n:d4}",
                Name = $"{prefix} {n:d4}",
                Prefix = "R",
                CreatedBy = owner,
                Gates = [new PcbComponentGate { Name = "A", Symbol = "resistor" }],
                Footprints = [new PcbComponentFootprint { Name = "0603", Footprint = "R_0603" }],
                PinPads = [new PcbComponentPinPad { Package = "0603", Gate = "A", Pin = "1", Pad = "1" }],
            };
            await session.StoreAsync(component, component.Id);
        }
        await session.SaveChangesAsync();
        await Store.WaitForConsistencyAsync(null, [Store.GetCollectionName(typeof(PcbComponent))], DrawingService.IndexWait, null, default);
    }

    private async Task<List<string>> MyComponentsAsync(User user)
    {
        using var scope = Container(user).CreateScope();
        var actions = ActivatorUtilities.CreateInstance<PcbComponentActions>(scope.ServiceProvider);
        var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
        var args = new CustomQueryArgs { Query = new SparkQuery { Id = Guid.NewGuid(), Name = "My_PcbComponents", Source = "Custom.My_PcbComponents" } };
        return [.. (await session.ToListAsync(await actions.My_PcbComponents(args))).Select(c => c.Name!)];
    }

    [Fact]
    public async Task A_component_is_its_owners_and_an_administrator_reads_every_one()
    {
        await SeedAsync(Alice.Id!, 2, "Alice's");
        await SeedAsync(Bob.Id!, 1, "Bob's");

        (await MyComponentsAsync(Alice)).Should().BeEquivalentTo(["Alice's 0000", "Alice's 0001"]);
        // An administrator's own list is theirs alone: the others' components are in no one's list but their owner's.
        (await MyComponentsAsync(Admin)).Should().BeEmpty();

        using var scope = Container(Alice).CreateScope();
        var filter = (await ActivatorUtilities.CreateInstance<PcbComponentActions>(scope.ServiceProvider).GetRowFilterAsync("Read"))!.Compile();
        filter(new PcbComponent { CreatedBy = Alice.Id }).Should().BeTrue();
        filter(new PcbComponent { CreatedBy = Bob.Id }).Should().BeFalse();

        using var adminScope = Container(Admin).CreateScope();
        var admin = ActivatorUtilities.CreateInstance<PcbComponentActions>(adminScope.ServiceProvider);
        (await admin.GetRowFilterAsync("Query")).Should().BeNull();
        // An administrator reads every user's components, and changes none of them.
        (await admin.GetRowFilterAsync("Edit"))!.Compile()(new PcbComponent { CreatedBy = Bob.Id }).Should().BeFalse();
    }

    [Fact]
    public async Task Past_the_component_quota_the_list_withholds_New_and_says_why()
    {
        await SeedAsync(Alice.Id!, 2);
        var sp = Container(Alice, q => q.MaxPcbComponents = 2);

        using var scope = sp.CreateScope();
        var actions = ActivatorUtilities.CreateInstance<PcbComponentActions>(scope.ServiceProvider);
        var list = new DrawingServiceTests.Target();
        await actions.OnDisableActionsAsync(list, new DisableActionsContext { Phase = DisableActionsPhase.Load, TargetKind = DisableActionsTargetKind.Query });
        list.Disabled.Should().Equal("New");
        list.Notifications.Should().ContainSingle().Which.Message.GetValue("en")
            .Should().Be("You have 2 components, the most allowed is 2. Delete one first.");

        // Asked again when New is submitted, and Bob's own quota is his.
        var submit = new DrawingServiceTests.Target();
        await actions.OnDisableActionsAsync(submit, new DisableActionsContext { Phase = DisableActionsPhase.Submit, TargetKind = DisableActionsTargetKind.PersistentObject, ActionName = "New" });
        submit.Disabled.Should().Equal("New");
        using var bobs = Container(Bob, q => q.MaxPcbComponents = 2).CreateScope();
        (await bobs.ServiceProvider.GetRequiredService<PcbComponentService>().NewComponentRefusalAsync(Bob.Id!, default)).Should().BeNull();
    }

    [Fact]
    public async Task A_component_made_in_the_form_is_the_users_own_and_an_edit_keeps_its_source()
    {
        // §5.4 L7, D8: Source and Licence are read-only, so the save stamps a new component's, and leaves an existing one's.
        using var scope = Container(Alice).CreateScope();
        IBeforeSave<PcbComponent> actions = ActivatorUtilities.CreateInstance<PcbComponentActions>(scope.ServiceProvider);
        SaveContext Save(PcbComponent component, PersistentObjectOperation operation) => new()
        {
            EntityType = typeof(PcbComponent),
            Operation = operation,
            PersistentObject = new PersistentObject { Name = nameof(PcbComponent), ObjectTypeId = Guid.NewGuid() },
            Entity = component,
        };

        var made = new PcbComponent { Name = "Mine" };
        await actions.OnBeforeSaveAsync(made, Save(made, PersistentObjectOperation.New));
        (made.Source, made.Licence).Should().Be((PcbComponentActions.OwnSource, (string?)null));

        var copied = new PcbComponent { Name = "R_0603", Source = "kicad", Licence = "CC-BY-SA-4.0" };
        await actions.OnBeforeSaveAsync(copied, Save(copied, PersistentObjectOperation.Save));
        (copied.Source, copied.Licence).Should().Be(("kicad", "CC-BY-SA-4.0"));
    }

    [Fact]
    public async Task Deleting_an_account_deletes_its_components_page_by_page_and_no_one_elses()
    {
        // More than a page (256), so the deletion reads a second page after deleting the first.
        await SeedAsync(Alice.Id!, 300);
        await SeedAsync(Bob.Id!, 1);

        using (var scope = Container(Alice).CreateScope())
        {
            var contributor = ActivatorUtilities.CreateInstance<MercatorPcbComponentsPersonalData>(scope.ServiceProvider);
            contributor.Name.Should().Be("pcbComponents");
            var export = JsonSerializer.SerializeToElement(await contributor.GetPersonalDataAsync(new Account(Alice.Id!), default), JsonSerializerOptions.Web);
            var names = export.EnumerateArray().Select(c => c.GetProperty("name").GetString()).ToList();
            names.Should().HaveCount(300).And.BeInAscendingOrder(StringComparer.Ordinal);
            export[0].GetProperty("gates")[0].GetProperty("symbol").GetString().Should().Be("resistor");
        }

        using (var scope = Container(Alice).CreateScope())
            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider).OnDeletingAccountAsync(new Account(Alice.Id!), default);

        await Store.WaitForConsistencyAsync(null, [Store.GetCollectionName(typeof(PcbComponent))], DrawingService.IndexWait, null, default);
        using var session = Store.OpenSession();
        (await session.ToListAsync(session.Query<PcbComponent>())).Select(c => c.CreatedBy).Should().Equal(Bob.Id);
    }
}
