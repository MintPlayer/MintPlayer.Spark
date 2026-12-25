using Mercator.Tests._Infrastructure;
using System.Reflection;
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
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Notifications;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// The makers of circuit boards and the reports about them (docs/mercator_pcb_quality_PRD.md Q-D21g, Q-D21h): whose they are, what
/// a maker may say, the copy, the sharing, and the administrators' notification. Store-neutral.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class PcbMakerTests : MercatorTest
{
    private sealed class User(string? id, params string[] groups) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>(groups);
    }

    /// <summary>Records what the bell was asked to show.</summary>
    private sealed class Bell : ISparkNotifier
    {
        public List<SparkNotification> Sent { get; } = [];

        public Task<SparkNotifyReceipt> NotifyAsync(SparkNotification notification, CancellationToken cancellationToken = default)
        {
            Sent.Add(notification);
            return Task.FromResult(new SparkNotifyReceipt([], 0, 0));
        }
    }

    private sealed class Administrators(params string[] ids) : IMercatorAdministrators
    {
        public Task<IReadOnlyList<string>> IdsAsync() => Task.FromResult<IReadOnlyList<string>>(ids);
    }

    private static readonly User Alice = new("users/alice");
    private static readonly User Bob = new("users/bob");
    private static readonly User Visitor = new(null);
    private static readonly User Administrator = new("users/admin", MercatorAccess.AdministratorGroup);

    private readonly Bell bell = new();

    private ServiceProvider Container(User user, int? quota = null, string[]? administrators = null)
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.AddLogging();
        services.AddSingleton<ISparkCurrentPrincipal>(user);
        services.AddSingleton<IGroupMembershipProvider>(user);
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(q =>
        {
            q.MaxPcbMakers = quota ?? q.MaxPcbMakers;
            q.MaxPcbMakerReports = quota ?? q.MaxPcbMakerReports;
        });
        services.AddSingleton<ISparkNotifier>(bell);
        services.AddSingleton<IMercatorAdministrators>(new Administrators(administrators ?? ["users/admin"]));
        services.AddSingleton(DispatchProxy.Create<IManager, MercatorLegalNoticeTests.FakeManager>());
        services.AddScoped<MercatorAccess>();
        services.AddScoped<PcbMakerService>();
        services.AddScoped(_ => DispatchProxy.Create<IEntityMapper, DrawingServiceTests.Unused>());
        services.AddSingleton(Services.GetRequiredService<IModelLoader>());
        return services.BuildServiceProvider();
    }

    private async Task<T> AsAsync<T>(User user, Func<PcbMakerService, Task<T>> call, int? quota = null)
    {
        using var scope = Container(user, quota).CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<PcbMakerService>());
    }

    private async Task<int> SeedStartersAsync()
    {
        using var scope = Container(Visitor).CreateScope();
        return await ActivatorUtilities.CreateInstance<PcbMakerSeeder>(scope.ServiceProvider).SeedAsync(default);
    }

    private async Task<string> SeedAsync(User owner, string name, bool shared = false, double clearance = 0.15)
    {
        using var session = Store.OpenSession();
        var maker = new PcbMaker { Name = name, CreatedBy = owner.Id, ModifiedBy = owner.Id, Shared = shared, MinClearance = clearance };
        await session.StoreAsync(maker);
        await session.SaveChangesAsync();
        return maker.Id!;
    }

    private async Task<PcbMaker?> StoredAsync(string id)
    {
        using var session = Store.OpenSession();
        return await session.LoadAsync<PcbMaker>(id);
    }

    private static string? Refusal(PcbMaker maker)
    {
        try
        {
            PcbMakerService.Check(maker);
            return null;
        }
        catch (MercatorRefusalException refused)
        {
            return $"{refused.AttributeName}:{refused.Refusal.Code}";
        }
    }

    // ---- the makers Mercator comes with ---------------------------------------------------------------------------

    [Fact]
    public void The_makers_Mercator_comes_with_hold_to_the_rules_and_only_a_fab_plates_holes()
    {
        PcbMakerStarters.All.Select(m => m.Name).Should().Equal(
            "JLCPCB", "PCBWay", "Eurocircuits (class 6C)", "Aisler, 2 layers", "Aisler, 4 layers", "Hand-made, rivets", "Hand-made, wires");
        PcbMakerStarters.All.Where(m => !m.PlatesHoles).Select(m => m.Id).Should().Equal(PcbMakerStarters.RivetsId, PcbMakerStarters.WiresId);
        foreach (var maker in PcbMakerStarters.All)
        {
            Refusal(maker).Should().BeNull();
            maker.Shared.Should().BeTrue();
            maker.Id.Should().MatchRegex("^pcbmakers/[0-9a-f-]{36}$");
        }

        // A rivet is pressed flat, and the solder of a wire stands out.
        PcbMakerStarters.All.Where(m => !m.ViasUnderParts).Select(m => m.Id).Should().Equal(PcbMakerStarters.WiresId);
        new PcbMaker().ViasUnderParts.Should().BeTrue("a maker from before says nothing of it");

        // How a fab reads the turn of a part on the bottom: seen in JLCPCB's viewer (SP4), and said on PCBWay's page.
        PcbMakerStarters.All.Where(m => m.BottomParts != EMercatorBottomParts.NotChecked).Select(m => (m.Name, m.BottomParts)).Should().Equal(
            ("JLCPCB", EMercatorBottomParts.SeenFromBelow), ("PCBWay", EMercatorBottomParts.SeenFromAbove));

        // The owner's own sizes: copper of 3 mm round a rivet, and tracks of 0.6 mm (Q-D21e).
        var rivets = PcbMakerStarters.All.Single(m => m.Id == PcbMakerStarters.RivetsId);
        (rivets.StartViaDiameter, rivets.StartTrackWidth, rivets.ViaDrills).Should().Be((3, 0.6, "0.7 0.9 1.1 1.5 1.7 2"));
    }

    [Fact]
    public async Task The_seeder_leaves_a_maker_alone_that_an_administrator_changed()
    {
        (await SeedStartersAsync()).Should().Be(PcbMakerStarters.All.Count);
        (await SeedStartersAsync()).Should().Be(0);

        using (var session = Store.OpenSession())
        {
            (await session.LoadAsync<PcbMaker>(PcbMakerStarters.JlcpcbId))!.MinClearance = 0.5;
            var changed = (await session.LoadAsync<PcbMaker>(PcbMakerStarters.PcbwayId))!;
            changed.MinClearance = 0.5;
            changed.ModifiedBy = Administrator.Id;
            await session.SaveChangesAsync();
        }

        (await SeedStartersAsync()).Should().Be(1);
        (await StoredAsync(PcbMakerStarters.JlcpcbId))!.MinClearance.Should().Be(0.1);
        (await StoredAsync(PcbMakerStarters.PcbwayId))!.MinClearance.Should().Be(0.5);
    }

    [Fact]
    public async Task A_maker_that_is_no_longer_shared_stays_so_at_the_next_start()
    {
        await SeedStartersAsync();
        await AsAsync(Administrator, async s =>
        {
            await s.StopSharingAsync(PcbMakerStarters.JlcpcbId, Administrator.Id!, default);
            return true;
        });

        (await SeedStartersAsync()).Should().Be(0);
        (await StoredAsync(PcbMakerStarters.JlcpcbId))!.Shared.Should().BeFalse();
    }

    // ---- whose it is ----------------------------------------------------------------------------------------------

    [Fact]
    public void A_shared_maker_is_read_by_everyone_and_changed_by_an_administrator_and_ones_own_by_its_owner()
    {
        var mine = new PcbMaker { CreatedBy = Alice.Id };
        var theirs = new PcbMaker { CreatedBy = Bob.Id };
        var shared = new PcbMaker { CreatedBy = "users/another-admin", Shared = true };
        var starter = PcbMakerStarters.All[0];

        (bool Mine, bool Theirs, bool Shared, bool Starter) Allowed(User user, string action)
        {
            bool May(PcbMaker maker) => DeclaredRules.Allows(maker, action, user.Id, user == Administrator);
            return (May(mine), May(theirs), May(shared), May(starter));
        }

        foreach (var action in new[] { "Read", "Query" })
        {
            Allowed(Alice, action).Should().Be((true, false, true, true));
            Allowed(Visitor, action).Should().Be((false, false, true, true));
            Allowed(Administrator, action).Should().Be((true, true, true, true));
        }
        Allowed(Alice, CopyPcbMakerAction.Name).Should().Be((true, false, true, true));
        Allowed(Visitor, CopyPcbMakerAction.Name).Should().Be((false, false, false, false));

        Allowed(Alice, "Edit").Should().Be((true, false, false, false));
        Allowed(Alice, "Delete").Should().Be((true, false, false, false));
        Allowed(Visitor, "Edit").Should().Be((false, false, false, false));
        // An administrator does not change what is a user's own, and cannot delete what the next start would bring back.
        Allowed(Administrator, "Edit").Should().Be((false, false, true, true));
        Allowed(Administrator, "Delete").Should().Be((false, false, true, false));

        Allowed(Administrator, SharePcbMakerAction.Name).Should().Be((true, true, false, false));
        Allowed(Administrator, StopSharingPcbMakerAction.Name).Should().Be((false, false, true, true));
        Allowed(Alice, SharePcbMakerAction.Name).Should().Be((false, false, false, false));
        Allowed(Alice, StopSharingPcbMakerAction.Name).Should().Be((false, false, false, false));
    }

    [Fact]
    public async Task The_list_has_the_shared_makers_and_ones_own_for_an_administrator_too()
    {
        await SeedAsync(Administrator, "Fab", shared: true);
        await SeedAsync(Alice, "My kitchen");
        await SeedAsync(Bob, "Their garage");

        async Task<List<string>> NamesAsync(User user)
        {
            using var scope = Container(user).CreateScope();
            var query = await ActivatorUtilities.CreateInstance<PcbMakerActions>(scope.ServiceProvider).My_PcbMakers(null!);
            return (await scope.ServiceProvider.GetRequiredService<ISparkSession>().ToListAsync(query)).Select(m => m.Name).ToList();
        }

        (await NamesAsync(Alice)).Should().BeEquivalentTo(["Fab", "My kitchen"]);
        (await NamesAsync(Visitor)).Should().BeEquivalentTo(["Fab"]);
        (await NamesAsync(Administrator)).Should().BeEquivalentTo(["Fab"]);
    }

    private static SaveContext Saving(object entity, object? before = null) => new()
    {
        EntityType = entity.GetType(),
        Operation = before is null ? PersistentObjectOperation.New : PersistentObjectOperation.Save,
        PersistentObject = new PersistentObject { Name = entity.GetType().Name, ObjectTypeId = Guid.NewGuid() },
        Entity = entity,
        Before = before,
    };

    [Fact]
    public async Task A_save_never_shares_a_maker_and_never_stops_sharing_one()
    {
        using var scope = Container(Alice).CreateScope();
        IBeforeSave<PcbMaker> actions = ActivatorUtilities.CreateInstance<PcbMakerActions>(scope.ServiceProvider);

        var posted = new PcbMaker { Name = " My kitchen ", Shared = true };
        await actions.OnBeforeSaveAsync(posted, Saving(posted));
        (posted.Name, posted.Shared).Should().Be(("My kitchen", false));

        var edited = new PcbMaker { Name = "Fab", Shared = false };
        await actions.OnBeforeSaveAsync(edited, Saving(edited, new PcbMaker { Name = "Fab", Shared = true }));
        edited.Shared.Should().BeTrue();
    }

    // ---- what a maker may say -------------------------------------------------------------------------------------

    [Fact]
    public void A_number_out_of_range_is_refused_at_its_own_attribute()
    {
        static PcbMaker With(Action<PcbMaker> change)
        {
            var maker = new PcbMaker { Name = "Fab" };
            change(maker);
            return maker;
        }

        Refusal(With(_ => { })).Should().BeNull();
        Refusal(With(m => m.Name = " ")).Should().Be("Name:pcbMaker.name");
        Refusal(With(m => m.Website = "www.example.com")).Should().Be("Website:pcbMaker.website");
        Refusal(With(m => m.Website = "javascript:alert(1)")).Should().Be("Website:pcbMaker.website");
        Refusal(With(m => m.Website = "https://example.com/numbers")).Should().BeNull();
        Refusal(With(m => m.MinClearance = -0.1)).Should().Be("MinClearance:pcbMaker.rule");
        Refusal(With(m => m.CopperToHole = 10.1)).Should().Be("CopperToHole:pcbMaker.rule");
        Refusal(With(m => m.MinSilkWidth = double.NaN)).Should().Be("MinSilkWidth:pcbMaker.rule");
        Refusal(With(m => m.StartTrackWidth = 0)).Should().Be("StartTrackWidth:pcbMaker.size");
        Refusal(With(m => m.MaxBoardThickness = 0)).Should().Be("MaxBoardThickness:pcbMaker.size");
        Refusal(With(m => m.MaxCopperLayers = 33)).Should().Be("MaxCopperLayers:pcbMaker.layers");
    }

    [Fact]
    public void A_new_boards_sizes_pass_the_makers_own_check()
    {
        static PcbMaker Rivets(Action<PcbMaker> change)
        {
            var maker = PcbMakerService.CopyOf(PcbMakerStarters.All.Single(m => m.Id == PcbMakerStarters.RivetsId));
            change(maker);
            return maker;
        }

        Refusal(Rivets(m => m.StartClearance = 0.3)).Should().Be("StartClearance:pcbMaker.below");
        Refusal(Rivets(m => m.StartTrackWidth = 0.3)).Should().Be("StartTrackWidth:pcbMaker.below");
        Refusal(Rivets(m => m.StartViaDrill = 0.6)).Should().Be("StartViaDrill:pcbMaker.below");
        Refusal(Rivets(m => m.StartViaDrill = 1)).Should().Be("StartViaDrill:pcbMaker.startDrill");
        // A hole of 0.9 with a ring of 0.5 on both sides needs 1.9.
        Refusal(Rivets(m => m.StartViaDiameter = 1.8)).Should().Be("StartViaDiameter:pcbMaker.below");
        Refusal(Rivets(m => m.StartViaDiameter = 1.9)).Should().BeNull();
    }

    [Fact]
    public void The_sizes_of_the_rivets_are_read_with_a_decimal_comma_and_stored_in_order()
    {
        var maker = new PcbMaker { Name = "Kitchen", StartViaDrill = 0.9, StartViaDiameter = 3, ViaDrills = " 1,1; 0,7  0.9 0.7 " };
        Refusal(maker).Should().BeNull();
        maker.ViaDrills.Should().Be("0.7 0.9 1.1");

        Refusal(new PcbMaker { Name = "Kitchen", ViaDrills = "wide" }).Should().Be("ViaDrills:pcbMaker.viaDrills");
        Refusal(new PcbMaker { Name = "Kitchen", ViaDrills = "0" }).Should().Be("ViaDrills:pcbMaker.viaDrills");
        var none = new PcbMaker { Name = "Kitchen", ViaDrills = "  " };
        Refusal(none).Should().BeNull();
        none.ViaDrills.Should().BeNull();
    }

    // ---- the copy and the sharing ---------------------------------------------------------------------------------

    [Fact]
    public async Task A_copy_of_a_shared_maker_is_the_users_own_with_the_same_numbers()
    {
        await SeedStartersAsync();
        var copy = (await AsAsync(Alice, s => s.CopyAsync(PcbMakerStarters.RivetsId, Alice.Id!, default)))!;
        (copy.Name, copy.CreatedBy, copy.Shared).Should().Be(("Hand-made, rivets (2)", Alice.Id, false));
        copy.Id.Should().NotBe(PcbMakerStarters.RivetsId);
        (copy.StartViaDiameter, copy.ViaDrills, copy.FileNames).Should().Be((3, "0.7 0.9 1.1 1.5 1.7 2", EMercatorFabFiles.Generic));

        // Another user's own is as one that is not there.
        (await AsAsync(Bob, s => s.CopyAsync(copy.Id!, Bob.Id!, default))).Should().BeNull();
        (await AsAsync(Bob, s => s.CopyAsync("drawings/1", Bob.Id!, default))).Should().BeNull();
    }

    [Fact]
    public async Task A_copy_keeps_whether_a_via_can_be_under_a_part()
    {
        await SeedStartersAsync();
        (await AsAsync(Alice, s => s.CopyAsync(PcbMakerStarters.WiresId, Alice.Id!, default)))!.ViasUnderParts.Should().BeFalse();
        (await AsAsync(Alice, s => s.CopyAsync(PcbMakerStarters.JlcpcbId, Alice.Id!, default)))!.ViasUnderParts.Should().BeTrue();
    }

    // ---- the user as a maker (docs/mercator_pcb_capabilities_PRD.md C-D7) --------------------------------------------

    private Task<int?> MyselfAsync(User user, string? vias, bool plates = false, bool under = true, int? quota = null)
        => AsAsync(user, async s => ((IStatusCodeHttpResult)await s.MyselfAsync(user.Id!, new PcbMyselfRequest(vias, plates, under), default)).StatusCode, quota);

    [Fact]
    public async Task Myself_is_one_maker_of_the_users_own_with_the_numbers_of_how_they_make_vias()
    {
        (await MyselfAsync(Alice, "rivets", plates: true)).Should().Be(200);
        var id = PcbMakerService.MyselfId(Alice.Id!);
        id.Should().MatchRegex("^pcbmakers/[0-9a-f-]{36}$");
        PcbMakerService.MyselfId(Bob.Id!).Should().NotBe(id);

        var made = (await StoredAsync(id))!;
        (made.CreatedBy, made.Shared, made.PlatesHoles, made.ViasUnderParts).Should().Be((Alice.Id, false, true, true));
        (made.ViaDrills, made.StartViaDiameter, made.MaxCopperLayers).Should().Be(("0.7 0.9 1.1 1.5 1.7 2", 3, 2));

        // Asked again it is the same one, with the other way's numbers.
        (await MyselfAsync(Alice, "wires", under: false)).Should().Be(200);
        var changed = (await StoredAsync(id))!;
        (changed.ViaDrills, changed.PlatesHoles, changed.ViasUnderParts, changed.MaxCopperLayers).Should().Be((null, false, false, 2));

        (await MyselfAsync(Alice, "none")).Should().Be(200);
        (await StoredAsync(id))!.MaxCopperLayers.Should().Be(1);
        (await AsAsync(Alice, s => s.NewMakerRefusalAsync(Alice.Id!, default), quota: 2)).Should().BeNull("there is one, not three");
    }

    [Fact]
    public async Task Another_answer_of_myself_leaves_the_numbers_that_the_user_typed()
    {
        await MyselfAsync(Alice, "wires");
        var id = PcbMakerService.MyselfId(Alice.Id!);
        using (var session = Store.OpenSession())
        {
            var own = (await session.LoadAsync<PcbMaker>(id))!;
            (own.Name, own.MinClearance) = ("My kitchen", 0.25);
            await session.SaveChangesAsync();
        }

        await MyselfAsync(Alice, "wires", plates: true);
        var kept = (await StoredAsync(id))!;
        (kept.Name, kept.MinClearance, kept.PlatesHoles).Should().Be(("My kitchen", 0.25, true));

        await MyselfAsync(Alice, "rivets", plates: true);
        var other = (await StoredAsync(id))!;
        (other.Name, other.MinClearance).Should().Be(("My kitchen", 0.4));
    }

    [Fact]
    public async Task Myself_is_refused_for_another_way_to_make_vias_and_past_the_quota()
    {
        (await MyselfAsync(Alice, "glue")).Should().Be(400);
        (await MyselfAsync(Alice, null)).Should().Be(400);
        await SeedAsync(Alice, "Kitchen");
        (await MyselfAsync(Alice, "wires", quota: 1)).Should().Be(409);
        (await StoredAsync(PcbMakerService.MyselfId(Alice.Id!))).Should().BeNull();
    }

    [Fact]
    public async Task Sharing_a_users_maker_shares_a_copy_and_the_user_keeps_their_own()
    {
        var hers = await SeedAsync(Alice, "Small fab", clearance: 0.12);
        var shared = (await AsAsync(Administrator, s => s.ShareAsync(hers, Administrator.Id!, default)))!;
        shared.Id.Should().NotBe(hers);
        (shared.Name, shared.Shared, shared.CreatedBy, shared.MinClearance).Should().Be(("Small fab", true, Administrator.Id, 0.12));
        var kept = (await StoredAsync(hers))!;
        (kept.Shared, kept.CreatedBy).Should().Be((false, Alice.Id));
    }

    [Fact]
    public async Task An_administrators_own_maker_becomes_shared_itself_and_can_be_taken_back()
    {
        var own = await SeedAsync(Administrator, "Fab");
        (await AsAsync(Administrator, s => s.ShareAsync(own, Administrator.Id!, default)))!.Id.Should().Be(own);
        (await StoredAsync(own))!.Shared.Should().BeTrue();

        await AsAsync(Administrator, async s =>
        {
            await s.StopSharingAsync(own, Administrator.Id!, default);
            return true;
        });
        (await StoredAsync(own))!.Shared.Should().BeFalse();
    }

    [Fact]
    public async Task The_quota_counts_ones_own_makers_and_not_the_shared_ones()
    {
        await SeedStartersAsync();
        (await AsAsync(Alice, s => s.NewMakerRefusalAsync(Alice.Id!, default), quota: 1)).Should().BeNull();
        await SeedAsync(Alice, "Kitchen");
        (await AsAsync(Alice, s => s.NewMakerRefusalAsync(Alice.Id!, default), quota: 1))!.Code.Should().Be("quota.pcbMakers");
    }

    // ---- the reports ----------------------------------------------------------------------------------------------

    [Fact]
    public async Task A_report_reaches_every_administrator_once()
    {
        using var scope = Container(Alice, administrators: ["users/admin", "users/second"]).CreateScope();
        IBeforeSave<PcbMakerReport> actions = ActivatorUtilities.CreateInstance<PcbMakerReportActions>(scope.ServiceProvider);
        var report = new PcbMakerReport { MakerName = " Small fab ", Remark = " They plate from 0.2 mm. " };
        await actions.OnBeforeSaveAsync(report, Saving(report));

        var sent = bell.Sent.Should().ContainSingle().Which;
        sent.UserIds.Should().Equal("users/admin", "users/second");
        sent.Title.Should().Be("app.pcbMakerReportTitle|Small fab");
        sent.Body.Should().Be("They plate from 0.2 mm.");
        sent.Url.Should().Be("/query/pcb-maker-reports");
    }

    [Fact]
    public async Task Without_an_administrator_a_report_is_stored_and_nobody_is_told()
    {
        using var scope = Container(Alice, administrators: []).CreateScope();
        IBeforeSave<PcbMakerReport> actions = ActivatorUtilities.CreateInstance<PcbMakerReportActions>(scope.ServiceProvider);
        var report = new PcbMakerReport { MakerName = "Small fab" };
        await actions.OnBeforeSaveAsync(report, Saving(report));
        bell.Sent.Should().BeEmpty();
    }

    [Fact]
    public void A_report_is_read_by_who_sent_it_and_by_an_administrator()
    {
        var report = new PcbMakerReport { CreatedBy = Alice.Id };

        bool Allowed(User user, string action) => DeclaredRules.Allows(report, action, user.Id, user == Administrator);

        foreach (var action in new[] { "Read", "Query", "Delete" })
        {
            Allowed(Alice, action).Should().BeTrue();
            Allowed(Administrator, action).Should().BeTrue();
            Allowed(Bob, action).Should().BeFalse();
            Allowed(Visitor, action).Should().BeFalse();
        }
    }
}
