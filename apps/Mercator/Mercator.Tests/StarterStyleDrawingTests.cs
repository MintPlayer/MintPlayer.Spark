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
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// Style drawings and the starter (docs/mercator_styles_symbols_PRD.md D23, D29, D46, S10): a drawing's kind, the starter's
/// seeding, its read-only sharing against D26's owner-only rule, and "Copy to my style drawings". Store-neutral.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class StarterStyleDrawingTests : MercatorTest
{
    private sealed class User(string? id, params string[] groups) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>(groups);
    }

    private ServiceProvider Container(User user, Action<MercatorQuotas>? quotas = null)
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.AddLogging();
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
        services.AddScoped(_ => DispatchProxy.Create<IEntityMapper, DrawingServiceTests.Unused>());
        return services.BuildServiceProvider();
    }

    private static async Task<T> Call<T>(ServiceProvider sp, Func<DrawingService, Task<T>> call)
    {
        using var scope = sp.CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<DrawingService>());
    }

    private static int Status(IResult result) => result switch
    {
        IStatusCodeHttpResult { StatusCode: { } code } => code,
        _ => 200,
    };

    private static JsonElement Body(IResult result)
        => JsonSerializer.SerializeToElement(((IValueHttpResult)result).Value, JsonSerializerOptions.Web);

    /// <summary>The starter's seeding, as the host runs it after it has started.</summary>
    private async Task SeedAsync()
    {
        var sp = Container(new User(null));
        using var scope = sp.CreateScope();
        var seeder = ActivatorUtilities.CreateInstance<MercatorStarterSeeder>(scope.ServiceProvider);
        (await seeder.SeedAsync(default)).Should().BeTrue();
    }

    // ---- the DXF source ---------------------------------------------------------------------------------------

    private sealed record Group(int Code, string Value);

    private static List<Group> Groups(string dxf)
    {
        var lines = dxf.Replace("\r\n", "\n").Split('\n');
        var groups = new List<Group>();
        for (var i = 0; i + 1 < lines.Length; i += 2)
            groups.Add(new Group(int.Parse(lines[i].Trim()), lines[i + 1]));
        return groups;
    }

    /// <summary>Each LAYER record of the TABLES section: its name and its MERCATOR_STYLE pairs.</summary>
    private static Dictionary<string, Dictionary<string, string>> LayerSettings(List<Group> groups)
    {
        var layers = new Dictionary<string, Dictionary<string, string>>();
        for (var i = 0; i < groups.Count; i++)
        {
            if (groups[i] is not { Code: 0, Value: "LAYER" }) continue;
            var end = groups.FindIndex(i + 1, g => g.Code == 0);
            var record = groups.GetRange(i, end - i);
            var name = record.First(g => g.Code == 2).Value;
            var settings = new Dictionary<string, string>();
            var xdata = record.FindIndex(g => g is { Code: 1001, Value: "MERCATOR_STYLE" });
            if (xdata >= 0)
            {
                for (var k = xdata + 1; k + 1 < record.Count; k += 2)
                    settings[record[k].Value] = record[k + 1].Value;
            }
            layers[name] = settings;
        }
        return layers;
    }

    /// <summary>The ENTITIES section's entities: type, layer, handle and its MERCATOR_STYLE role when it has one.</summary>
    private static List<(string Type, string Layer, string Handle, string? Role)> Entities(List<Group> groups)
    {
        var start = groups.FindIndex(g => g is { Code: 2, Value: "ENTITIES" });
        var end = groups.FindIndex(start, g => g is { Code: 0, Value: "ENDSEC" });
        var entities = new List<(string, string, string, string?)>();
        for (var i = start + 1; i < end; i++)
        {
            if (groups[i].Code != 0) continue;
            var next = groups.FindIndex(i + 1, g => g.Code == 0);
            var record = groups.GetRange(i, (next < 0 || next > end ? end : next) - i);
            var xdata = record.FindIndex(g => g is { Code: 1001, Value: "MERCATOR_STYLE" });
            string? role = xdata >= 0 && record[xdata + 1].Value == "role" ? record[xdata + 2].Value : null;
            entities.Add((groups[i].Value, record.First(g => g.Code == 8).Value, record.First(g => g.Code == 5).Value, role));
        }
        return entities;
    }

    [Fact]
    public void The_source_has_a_layer_per_item_with_its_settings_and_the_hotspots_D3_asks_for()
    {
        var groups = Groups(System.Text.Encoding.UTF8.GetString(MercatorStarter.Source));
        var layers = LayerSettings(groups);
        var entities = Entities(groups);

        foreach (var item in StarterCatalogue.Items)
        {
            layers.ContainsKey(item.Name).Should().BeTrue();
            var settings = layers[item.Name];
            settings["kind"].Should().Be(item.Kind);
            settings["size"].Should().Be(item.Size);
            settings["display"].Should().Be(item.Display);
            settings["rotatable"].Should().Be(item.Rotatable ? "1" : "0");
            settings["north"].Should().Be(item.North ? "1" : "0");

            var hotspots = entities.Count(e => e.Layer == item.Name && e.Type == "POINT" && e.Role == "hotspot");
            hotspots.Should().Be(item.Kind == "symbol" ? 1 : 2, $"{item.Name} is a {item.Kind}");
            (entities.Count(e => e.Layer == item.Name && e.Role is null) > 0).Should().BeTrue($"{item.Name} draws something");
        }
    }

    [Fact]
    public void The_source_covers_the_items_D46_names_and_every_handle_is_new()
    {
        var names = StarterCatalogue.Items.Select(i => i.Name).ToHashSet();
        foreach (var expected in new[] { "Tree", "Pole", "Manhole", "Hydrant", "Lamp post", "Boundary stone", "Fence", "Hedge", "Railway", "Slope", "Wall", "Horizontal", "Diagonal 45", "Diagonal minus 45", "Cross", "Brick", "Grass", "Water", "Concrete" })
            names.Should().Contain(expected);
        StarterCatalogue.Items.Select(i => i.Name).Should().OnlyHaveUniqueItems();

        var groups = Groups(System.Text.Encoding.UTF8.GetString(MercatorStarter.Source));
        var handles = groups.Where(g => g.Code == 5).Select(g => g.Value).ToList();
        // $HANDSEED's own group 5 is in the header, and a table's handle is its own.
        var seed = long.Parse(groups[groups.FindIndex(g => g is { Code: 9, Value: "$HANDSEED" }) + 1].Value, System.Globalization.NumberStyles.HexNumber);
        handles.Where(h => h != groups[groups.FindIndex(g => g is { Code: 9, Value: "$HANDSEED" }) + 1].Value).Should().OnlyHaveUniqueItems();
        (handles.Select(h => long.Parse(h, System.Globalization.NumberStyles.HexNumber)).Where(h => h != seed).Max() < seed).Should().BeTrue();
    }

    [Fact]
    public void The_source_is_the_same_on_every_build_and_its_version_follows_it()
    {
        var again = StarterDxf.Build(StarterDxf.Template(), StarterCatalogue.Items);
        System.Text.Encoding.UTF8.GetString(MercatorStarter.Source).Should().Be(again);
        MercatorStarter.Version.Should().MatchRegex("^[0-9a-f]{16}$");
    }

    // ---- the seeder ---------------------------------------------------------------------------------------------

    [Fact]
    public async Task The_seeder_makes_the_system_owned_starter_once_and_refreshes_it_when_it_is_stale()
    {
        await SeedAsync();

        using (var session = Store.OpenSession())
        {
            var starter = await session.LoadAsync<Drawing>(MercatorStarter.DrawingId);
            starter!.Kind.Should().Be(EMercatorDrawingKind.StyleDrawing);
            starter.CreatedBy.Should().Be(MercatorStarter.SystemOwner);
            starter.Name.Should().Be(StarterCatalogue.GroupName);
            starter.EntityCount.Should().Be(StarterCatalogue.Items.Count);
            starter.ContentBytes.Should().Be(MercatorStarter.Source.Length);
        }

        using (var scope = Container(new User(null)).CreateScope())
        {
            var seeder = ActivatorUtilities.CreateInstance<MercatorStarterSeeder>(scope.ServiceProvider);
            (await seeder.SeedAsync(default)).Should().BeFalse();
        }

        // A deploy that changed the items leaves a document that counts the old ones.
        using (var session = Store.OpenSession())
        {
            var starter = await session.LoadAsync<Drawing>(MercatorStarter.DrawingId);
            starter!.EntityCount = 1;
            await session.SaveChangesAsync();
        }
        using (var scope = Container(new User(null)).CreateScope())
        {
            var seeder = ActivatorUtilities.CreateInstance<MercatorStarterSeeder>(scope.ServiceProvider);
            (await seeder.SeedAsync(default)).Should().BeTrue();
        }
        using (var session = Store.OpenSession())
            (await session.LoadAsync<Drawing>(MercatorStarter.DrawingId))!.EntityCount.Should().Be(StarterCatalogue.Items.Count);
    }

    // ---- who reads and who writes the starter (D46 against D26) --------------------------------------------------

    [Fact]
    public async Task Everyone_reads_the_starter_anonymous_visitors_included_and_it_says_it_is_read_only()
    {
        await SeedAsync();
        foreach (var user in new[] { new User(null), new User("users/1"), new User("users/2") })
        {
            var sp = Container(user);
            using var scope = sp.CreateScope();
            var result = await scope.ServiceProvider.GetRequiredService<DrawingService>().GetAsync(MercatorStarter.Key, default);
            Status(result).Should().Be(200);
            var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
            using var body = new MemoryStream();
            context.Response.Body = body;
            await result.ExecuteAsync(context);
            var read = JsonDocument.Parse(body.ToArray()).RootElement;
            read.GetProperty("readOnly").GetBoolean().Should().BeTrue();
            read.GetProperty("kind").GetString().Should().Be("StyleDrawing");
            read.GetProperty("source").GetString().Should().Be(MercatorStarter.SourcePath);
            read.GetProperty("sourceVersion").GetString().Should().Be(MercatorStarter.Version);
        }

        // The cells and rasters it has none of answer 404 for anyone, never 401.
        Status(await Call(Container(new User(null)), s => s.GetCellAsync(MercatorStarter.Key, "0", "pack:0", default))).Should().Be(404);
        Status(await Call(Container(new User(null)), s => s.GetRasterAsync(MercatorStarter.Key, "0", "1:0:0:0", "colour", default))).Should().Be(404);
    }

    [Fact]
    public async Task Nobody_writes_the_starter()
    {
        await SeedAsync();
        // An administrator is no exception: the owner check never passes for the system's id.
        foreach (var user in new[] { new User("users/1"), new User("users/2", MercatorAccess.AdministratorGroup) })
        {
            var sp = Container(user);
            Status(await Call(sp, s => s.UpdateAsync(MercatorStarter.Key, new UpdateDrawingRequest("Mine", null, null, null), default))).Should().Be(404);
            Status(await Call(sp, s => s.DeleteAsync(MercatorStarter.Key, default))).Should().Be(404);
            Status(await Call(sp, s => s.ApplyAsync(MercatorStarter.Key, new ApplyOpsRequest(1, [new DrawingOp("upsert", "1F", null, JsonDocument.Parse("""{"$t":"Point"}""").RootElement.Clone())], null, null, null), default))).Should().Be(404);
            Status(await Call(sp, s => s.TakeLeaseAsync(MercatorStarter.Key, new LeaseRequest("tab"), default))).Should().Be(404);
            Status(await Call(sp, s => s.RequestLeaseAsync(MercatorStarter.Key, new LeaseRequest("tab"), default))).Should().Be(404);
            (await Call(sp, s => s.IsOwnedAsync(MercatorStarter.Key, default))).Should().BeFalse();
        }
        Status(await Call(Container(new User(null)), s => s.ApplyAsync(MercatorStarter.Key, new ApplyOpsRequest(1, [], null, null, null), default))).Should().Be(401);

        using var session = Store.OpenSession();
        (await session.LoadAsync<Drawing>(MercatorStarter.DrawingId))!.Name.Should().Be(StarterCatalogue.GroupName);
    }

    [Fact]
    public async Task A_users_own_style_drawing_stays_owner_only()
    {
        await SeedAsync();
        var owner = Container(new User("users/1"));
        var made = await Call(owner, s => s.CreateAsync(new CreateDrawingRequest("Mine", null, null, null, EMercatorDrawingKind.StyleDrawing), default));
        Status(made).Should().Be(200);
        var key = Body(made).GetProperty("key").GetString()!;
        Body(made).GetProperty("kind").GetString().Should().Be("StyleDrawing");

        Status(await Call(owner, s => s.GetAsync(key, default))).Should().Be(200);
        foreach (var other in new[] { new User("users/2"), new User(null) })
        {
            var sp = Container(other);
            Status(await Call(sp, s => s.GetAsync(key, default))).Should().Be(other.IsAuthenticated ? 404 : 401);
            Status(await Call(sp, s => s.GetCellAsync(key, "0", "pack:0", default))).Should().Be(other.IsAuthenticated ? 404 : 401);
        }
    }

    [Fact]
    public async Task The_row_filter_lets_everyone_read_the_starter_and_nobody_change_it()
    {
        static async Task<(bool Reads, bool Edits)> FilterAsync(ServiceProvider sp, string reading, string writing)
        {
            using var scope = sp.CreateScope();
            var actions = ActivatorUtilities.CreateInstance<DrawingActions>(scope.ServiceProvider);
            var starter = new Drawing { Id = MercatorStarter.DrawingId, CreatedBy = MercatorStarter.SystemOwner };
            var read = await actions.GetRowFilterAsync(reading);
            var write = await actions.GetRowFilterAsync(writing);
            return (read is null || read.Compile()(starter), write is null || write.Compile()(starter));
        }

        foreach (var (user, reading, writing) in new[]
        {
            (new User(null), "Read", "Edit"),
            (new User("users/1"), "Query", "Delete"),
            (new User("users/1", MercatorAccess.AdministratorGroup), "Read", "Edit"),
        })
        {
            var (reads, edits) = await FilterAsync(Container(user), reading, writing);
            reads.Should().BeTrue();
            edits.Should().BeFalse();
        }

        // Someone else's drawing is still invisible to a user, and an administrator still sees it.
        var theirs = new Drawing { Id = "Drawings/x", CreatedBy = "users/2" };
        using var scope = Container(new User("users/1")).CreateScope();
        var filter = await ActivatorUtilities.CreateInstance<DrawingActions>(scope.ServiceProvider).GetRowFilterAsync("Read");
        filter!.Compile()(theirs).Should().BeFalse();
    }

    // ---- the kind, the list and the quota ------------------------------------------------------------------------

    [Fact]
    public async Task A_style_drawing_counts_against_the_drawing_quota_and_the_list_filters_by_kind()
    {
        var sp = Container(new User("users/1"), q => q.MaxDrawings = 2);
        Status(await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Plan", null, null, null), default))).Should().Be(200);
        Status(await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Styles", null, null, null, EMercatorDrawingKind.StyleDrawing), default))).Should().Be(200);
        // Two of two: another of either kind is refused.
        Status(await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("More", null, null, null, EMercatorDrawingKind.StyleDrawing), default))).Should().Be(409);

        var all = Body(await Call(sp, s => s.ListAsync(null, default)));
        all.GetProperty("drawings").GetArrayLength().Should().Be(2);
        var styles = Body(await Call(sp, s => s.ListAsync("StyleDrawing", default)));
        var onlyStyles = styles.GetProperty("drawings").EnumerateArray().ToList();
        onlyStyles.Count.Should().Be(1);
        var only = onlyStyles[0];
        only.GetProperty("name").GetString().Should().Be("Styles");
        only.GetProperty("kind").GetString().Should().Be("StyleDrawing");
        var plans = Body(await Call(sp, s => s.ListAsync("Drawing", default))).GetProperty("drawings").EnumerateArray().ToList();
        plans.Count.Should().Be(1);
        plans[0].GetProperty("name").GetString().Should().Be("Plan");
        styles.GetProperty("starter").GetProperty("key").GetString().Should().Be(MercatorStarter.Key);
        Status(await Call(sp, s => s.ListAsync("Nonsense", default))).Should().Be(400);
    }

    [Fact]
    public async Task A_drawing_without_a_kind_is_a_drawing()
    {
        var sp = Container(new User("users/1"));
        var made = await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Plan", null, null, null), default));
        Body(made).GetProperty("kind").GetString().Should().Be("Drawing");
        using var session = Store.OpenSession();
        (await session.LoadAsync<Drawing>(Body(made).GetProperty("id").GetString()!))!.Kind.Should().Be(EMercatorDrawingKind.Drawing);
    }

    // ---- "Copy to my style drawings" -----------------------------------------------------------------------------

    [Fact]
    public async Task Copying_the_starter_makes_the_users_own_style_drawing_and_names_the_source()
    {
        await SeedAsync();
        var sp = Container(new User("users/1"));
        var copied = await Call(sp, s => s.CopyStarterAsync(default));
        Status(copied).Should().Be(200);
        var body = Body(copied);
        var key = body.GetProperty("key").GetString()!;
        (key == MercatorStarter.Key).Should().BeFalse();
        body.GetProperty("kind").GetString().Should().Be("StyleDrawing");
        body.GetProperty("source").GetString().Should().Be(MercatorStarter.SourcePath);
        body.GetProperty("sourceVersion").GetString().Should().Be(MercatorStarter.Version);

        using (var session = Store.OpenSession())
        {
            var copy = await session.LoadAsync<Drawing>($"Drawings/{key}");
            copy!.CreatedBy.Should().Be("users/1");
            copy.Kind.Should().Be(EMercatorDrawingKind.StyleDrawing);
            copy.Name.Should().Be(StarterCatalogue.GroupName);
        }

        // The copy is the user's: they open and save it, and another user does not.
        (await Call(sp, s => s.IsOwnedAsync(key, default))).Should().BeTrue();
        (await Call(Container(new User("users/2")), s => s.IsOwnedAsync(key, default))).Should().BeFalse();
    }

    [Fact]
    public async Task Copying_the_starter_needs_an_account_and_counts_against_the_quota()
    {
        await SeedAsync();
        Status(await Call(Container(new User(null)), s => s.CopyStarterAsync(default))).Should().Be(401);

        var sp = Container(new User("users/1"), q => q.MaxDrawings = 1);
        Status(await Call(sp, s => s.CopyStarterAsync(default))).Should().Be(200);
        Status(await Call(sp, s => s.CopyStarterAsync(default))).Should().Be(409);
    }

    [Fact]
    public void The_source_endpoint_answers_the_dxf_with_its_version_as_the_etag()
    {
        var result = DrawingService.StarterSource();
        (result is Microsoft.AspNetCore.Http.HttpResults.FileContentHttpResult).Should().BeTrue();
        var file = (Microsoft.AspNetCore.Http.HttpResults.FileContentHttpResult)result;
        file.ContentType.Should().Be("image/vnd.dxf");
        file.EntityTag!.Tag.Value.Should().Be($"\"{MercatorStarter.Version}\"");
    }

    [Fact]
    public async Task New_style_drawing_makes_a_style_drawing_for_the_caller()
    {
        var sp = Container(new User("users/1"), q => q.MaxDrawings = 1);
        using var scope = sp.CreateScope();
        var (drawing, refusal) = await scope.ServiceProvider.GetRequiredService<DrawingService>()
            .MakeAsync(new CreateDrawingRequest(NewStyleDrawingAction.DefaultName, null, null, null, EMercatorDrawingKind.StyleDrawing), default);
        refusal.Should().BeNull();
        drawing!.Kind.Should().Be(EMercatorDrawingKind.StyleDrawing);
        drawing.CreatedBy.Should().Be("users/1");

        // The list withholds the action past the quota, with New.
        var withheld = await scope.ServiceProvider.GetRequiredService<DrawingService>().NewDrawingRefusalAsync("users/1", default);
        (withheld is not null).Should().BeTrue();
    }

    [Fact]
    public void The_layer_modes_are_the_four_of_D14_in_three_languages()
    {
        MercatorLayerMode.Items.Select(i => i.Key).ToList().Should().Equal([EMercatorLayerMode.Edit, EMercatorLayerMode.Snap, EMercatorLayerMode.Frozen, EMercatorLayerMode.Hidden]);
        foreach (var item in MercatorLayerMode.Items)
        {
            string.IsNullOrEmpty(item.Values.GetValue("en")).Should().BeFalse();
            string.IsNullOrEmpty(item.Values.GetValue("fr")).Should().BeFalse();
            string.IsNullOrEmpty(item.Values.GetValue("nl")).Should().BeFalse();
        }
        MercatorDrawingKind.Items.Select(i => i.Key).ToList().Should().Equal(
        [
            EMercatorDrawingKind.Drawing,
            EMercatorDrawingKind.StyleDrawing,
            EMercatorDrawingKind.PcbDesign,
            EMercatorDrawingKind.PcbSymbol,
            EMercatorDrawingKind.PcbFootprint,
        ]);
    }
}
