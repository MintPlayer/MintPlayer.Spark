using Mercator.Tests._Infrastructure;
using System.Reflection;
using System.Text.Json;
using Mercator.Actions;
using Mercator.Entities;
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
    private static readonly User Anonymous = new(null);

    private ServiceProvider Container(User user, Action<MercatorQuotas>? quotas = null, string? packs = null, HeldRights? rights = null)
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.Configure<MercatorPcbPacks>(p => p.Folder = packs);
        services.AddSingleton<PcbPackIndex>();
        services.AddSingleton<ISparkCurrentPrincipal>(user);
        services.AddSingleton<IGroupMembershipProvider>(user);
        services.AddSingleton<IPermissionService>(rights ?? new HeldRights());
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

        DeclaredRules.Allows(new PcbComponent { CreatedBy = Alice.Id }, "Read", Alice.Id).Should().BeTrue();
        DeclaredRules.Allows(new PcbComponent { CreatedBy = Bob.Id }, "Read", Alice.Id).Should().BeFalse();
        // An administrator reads every user's, and changes none of them.
        DeclaredRules.Allows(new PcbComponent { CreatedBy = Bob.Id }, "Query", Admin.Id, administrator: true).Should().BeTrue();
        DeclaredRules.Allows(new PcbComponent { CreatedBy = Bob.Id }, "Edit", Admin.Id, administrator: true).Should().BeFalse();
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
    public async Task A_copy_takes_its_source_and_licence_from_the_servers_index_and_keeps_the_part_it_copies()
    {
        // §5.4 L8, D8: the copy names the built-in part; the server, not the browser, says where it comes from and under which licence.
        var packs = System.IO.Directory.CreateTempSubdirectory("mercator-packs-");
        try
        {
            await using (var file = File.Create(Path.Combine(packs.FullName, "index.json.gz")))
            await using (var zipped = new System.IO.Compression.GZipStream(file, System.IO.Compression.CompressionLevel.Fastest))
                await JsonSerializer.SerializeAsync(zipped, new
                {
                    files = new[]
                    {
                        new { source = "kicad", library = "Device", licence = "CC-BY-SA-4.0", version = "10.0.9", path = "kicad/Device.json.gz", parts = 2, url = "https://gitlab.com/kicad/libraries/kicad-symbols" },
                        new { source = "librepcb", library = "LibrePCB Base", licence = "CC0-1.0", version = "abc", path = "librepcb/LibrePCB_Base.json.gz", parts = 1, url = "https://github.com/LibrePCB-Libraries/LibrePCB_Base.lplib" },
                    },
                    entries = new[]
                    {
                        new { kind = "component", source = "kicad", library = "Device", name = "R", description = "Resistor", keywords = "" },
                        new { kind = "symbol", source = "kicad", library = "Device", name = "C", description = "", keywords = "" },
                        new { kind = "component", source = "librepcb", library = "LibrePCB Base", name = "Op-Amp: Dual", description = "", keywords = "" },
                    },
                });

            using var scope = Container(Alice, packs: packs.FullName).CreateScope();
            IBeforeSave<PcbComponent> actions = ActivatorUtilities.CreateInstance<PcbComponentActions>(scope.ServiceProvider);
            SaveContext Save(PcbComponent component, PersistentObjectOperation operation, PcbComponent? before = null) => new()
            {
                EntityType = typeof(PcbComponent),
                Operation = operation,
                PersistentObject = new PersistentObject { Name = nameof(PcbComponent), ObjectTypeId = Guid.NewGuid() },
                Entity = component,
                Before = before,
            };

            var resistor = new PcbComponent { Name = "R", Upstream = "kicad/Device:R" };
            await actions.OnBeforeSaveAsync(resistor, Save(resistor, PersistentObjectOperation.New));
            (resistor.Source, resistor.Licence).Should().Be(("kicad", "CC-BY-SA-4.0"));

            // The first colon splits the library from the name, so a name keeps its own colons.
            var opAmp = new PcbComponent { Name = "Op-Amp", Upstream = "librepcb/LibrePCB Base:Op-Amp: Dual" };
            await actions.OnBeforeSaveAsync(opAmp, Save(opAmp, PersistentObjectOperation.New));
            (opAmp.Source, opAmp.Licence).Should().Be(("librepcb", "CC0-1.0"));

            // A part the index lacks, a symbol named as a component, and a name that is no upstream name are all refused.
            foreach (var upstream in new[] { "kicad/Device:Q", "kicad/Device:C", "kicad-Device-R", "KiCad/Device:R", "kicad/Device:" })
            {
                var unknown = new PcbComponent { Name = "X", Upstream = upstream, Source = "own" };
                var save = () => actions.OnBeforeSaveAsync(unknown, Save(unknown, PersistentObjectOperation.New)).AsTask();
                (await save.Should().ThrowAsync<SparkValidationException>(upstream)).Which.AttributeName.Should().Be(nameof(PcbComponent.Upstream));
            }

            // An edit keeps the part it copies: changing or dropping it is refused, keeping it is not.
            var stored = new PcbComponent { Name = "R", Upstream = "kicad/Device:R", Source = "kicad", Licence = "CC-BY-SA-4.0" };
            var kept = new PcbComponent { Name = "R 1%", Upstream = "kicad/Device:R", Source = "kicad", Licence = "CC-BY-SA-4.0" };
            await actions.OnBeforeSaveAsync(kept, Save(kept, PersistentObjectOperation.Save, stored));
            foreach (var upstream in new[] { null, "kicad/Device:C" })
            {
                var moved = new PcbComponent { Name = "R", Upstream = upstream, Source = "kicad", Licence = "CC-BY-SA-4.0" };
                var save = () => actions.OnBeforeSaveAsync(moved, Save(moved, PersistentObjectOperation.Save, stored)).AsTask();
                (await save.Should().ThrowAsync<SparkValidationException>()).Which.AttributeName.Should().Be(nameof(PcbComponent.Upstream));
            }

            // The origin's version (#903, D28): a pack hash on a copy, kept by the copy and moved by an update from the pack;
            // empty is "version unknown"; a malformed one, or one on a part that is no copy, is refused.
            var stamp = "0123456789abcdef0123456789abcdef";
            var stamped = new PcbComponent { Name = "R", Upstream = "kicad/Device:R", UpstreamVersion = stamp };
            await actions.OnBeforeSaveAsync(stamped, Save(stamped, PersistentObjectOperation.New));
            stamped.UpstreamVersion.Should().Be(stamp);
            var updated = new PcbComponent { Name = "R", Upstream = "kicad/Device:R", Source = "kicad", Licence = "CC-BY-SA-4.0", UpstreamVersion = "fedcba9876543210fedcba9876543210" };
            await actions.OnBeforeSaveAsync(updated, Save(updated, PersistentObjectOperation.Save, stamped));
            var unknownVersion = new PcbComponent { Name = "R", Upstream = "kicad/Device:R", UpstreamVersion = "" };
            await actions.OnBeforeSaveAsync(unknownVersion, Save(unknownVersion, PersistentObjectOperation.New));
            unknownVersion.UpstreamVersion.Should().BeNull();
            foreach (var bad in new[] { new PcbComponent { Name = "R", Upstream = "kicad/Device:R", UpstreamVersion = "ABC" }, new PcbComponent { Name = "Own", UpstreamVersion = stamp } })
            {
                var save = () => actions.OnBeforeSaveAsync(bad, Save(bad, PersistentObjectOperation.New)).AsTask();
                (await save.Should().ThrowAsync<SparkValidationException>()).Which.AttributeName.Should().Be(nameof(PcbComponent.UpstreamVersion));
            }

            // Its simulation model (simulation PRD D20): what the window writes, or none.
            var simulated = new PcbComponent { Name = "R", Simulation = """{"kind":1,"part":"","settings":[],"pins":[]}""" };
            await actions.OnBeforeSaveAsync(simulated, Save(simulated, PersistentObjectOperation.New));
            simulated.Simulation.Should().NotBeNull();
            var plain = new PcbComponent { Name = "R", Simulation = "" };
            await actions.OnBeforeSaveAsync(plain, Save(plain, PersistentObjectOperation.New));
            plain.Simulation.Should().BeNull();
            var broken = new PcbComponent { Name = "R", Simulation = "{}" };
            var saveBroken = () => actions.OnBeforeSaveAsync(broken, Save(broken, PersistentObjectOperation.New)).AsTask();
            (await saveBroken.Should().ThrowAsync<SparkValidationException>()).Which.AttributeName.Should().Be(nameof(PcbComponent.Simulation));
        }
        finally
        {
            packs.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task The_usage_counts_the_callers_own_parts_against_each_kinds_limit()
    {
        // §5.4 L8: the parts page asks before a copy or an import, so one that does not fit never stops halfway (D24).
        await SeedAsync(Alice.Id!, 2);
        await SeedAsync(Bob.Id!, 1);
        using (var session = Store.OpenSession())
        {
            await session.StoreAsync(new Drawing { Name = "R", CreatedBy = Alice.Id, Kind = LookupReferences.EMercatorDrawingKind.PcbSymbol }, "drawings/alice-r");
            await session.StoreAsync(new Drawing { Name = "C", CreatedBy = Alice.Id, Kind = LookupReferences.EMercatorDrawingKind.PcbSymbol }, "drawings/alice-c");
            await session.StoreAsync(new Drawing { Name = "Plan", CreatedBy = Alice.Id }, "drawings/alice-plan");
            await session.StoreAsync(new Drawing { Name = "0603", CreatedBy = Bob.Id, Kind = LookupReferences.EMercatorDrawingKind.PcbFootprint }, "drawings/bob-0603");
            await session.SaveChangesAsync();
        }

        async Task<IResult> UsageAsync(User user, HeldRights rights)
        {
            using var scope = Container(user, q => q.MaxPcbSymbols = 7, rights: rights).CreateScope();
            return await scope.ServiceProvider.GetRequiredService<PcbComponentService>().UsageAsync(default);
        }

        var pcb = new HeldRights($"{PcbKinds.NewPcbSymbol}/Drawing");
        var usage = JsonSerializer.SerializeToElement(((IValueHttpResult)await UsageAsync(Alice, pcb)).Value, JsonSerializerOptions.Web);
        usage.GetProperty("symbols").GetProperty("count").GetInt32().Should().Be(2);
        usage.GetProperty("symbols").GetProperty("max").GetInt32().Should().Be(7);
        usage.GetProperty("footprints").GetProperty("count").GetInt32().Should().Be(0);
        usage.GetProperty("components").GetProperty("count").GetInt32().Should().Be(2);
        usage.GetProperty("components").GetProperty("max").GetInt32().Should().Be(new MercatorQuotas().MaxPcbComponents);

        // Without a PCB right (D25) the address is not there; signed out, it asks for a sign-in.
        (await UsageAsync(Alice, new HeldRights())).Should().BeOfType<NotFound>();
        (await UsageAsync(Anonymous, pcb)).Should().BeOfType<UnauthorizedHttpResult>();
    }

    [Fact]
    public async Task The_versions_name_the_callers_own_stamped_copies()
    {
        // #903, D28: the parts page compares each copy's stamp with the packs. Its query can't send one: no column draws it.
        await SeedAsync(Alice.Id!, 2);
        using (var session = Store.OpenSession())
        {
            await session.StoreAsync(Copy(Alice, "0123456789abcdef0123456789abcdef"), "pcbcomponents/alice-stamped");
            await session.StoreAsync(Copy(Alice, null), "pcbcomponents/alice-unknown");
            await session.StoreAsync(Copy(Bob, "fedcba9876543210fedcba9876543210"), "pcbcomponents/bob-stamped");
            await session.SaveChangesAsync();
        }

        async Task<IResult> VersionsAsync(User user, HeldRights rights)
        {
            using var scope = Container(user, rights: rights).CreateScope();
            return await scope.ServiceProvider.GetRequiredService<PcbComponentService>().VersionsAsync(default);
        }

        var pcb = new HeldRights($"{PcbKinds.NewPcbSymbol}/Drawing");
        var answer = JsonSerializer.SerializeToElement(((IValueHttpResult)await VersionsAsync(Alice, pcb)).Value, JsonSerializerOptions.Web);
        var only = answer.GetProperty("versions").EnumerateArray().ToList().Should().ContainSingle().Which;
        only.GetProperty("id").GetString().Should().Be("pcbcomponents/alice-stamped");
        only.GetProperty("version").GetString().Should().Be("0123456789abcdef0123456789abcdef");

        (await VersionsAsync(Alice, new HeldRights())).Should().BeOfType<NotFound>();
        (await VersionsAsync(Anonymous, pcb)).Should().BeOfType<UnauthorizedHttpResult>();

        static PcbComponent Copy(User owner, string? version)
            => new() { Name = "R", CreatedBy = owner.Id, Upstream = "kicad/Device:R", UpstreamVersion = version };
    }

    [Fact]
    public void Without_the_packs_there_is_no_built_in_component()
    {
        // A development checkout before `Mercator.Pcb.Packs:packs`, or a folder that is not there: every copy is refused.
        using var provider = Container(Alice, packs: Path.Combine(Path.GetTempPath(), $"mercator-no-packs-{Guid.NewGuid():N}"));
        var index = provider.GetRequiredService<PcbPackIndex>();
        index.Files.Should().BeEmpty();
        index.ComponentFile("kicad", "Device", "R").Should().BeNull();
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
