using System.Reflection;
using System.Text.Json;
using Mercator.Actions;
using Mercator.Entities;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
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
/// A drawing's and a project's image zones, cameras and named exports (docs/mercator_image_icon_export_PRD.md D3, D4, D12,
/// docs/mercator_3d_views_PRD.md D6–D9): the save and the reload, the owner check, the validation, and the removal with the drawing, the
/// project and the account and the account export.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class DrawingImageSetupTests : MercatorTest
{
    private sealed record Account(string Id) : ISparkAccount
    {
        public string? UserName => null;
        public string? Email => null;
        public bool EmailConfirmed => false;
        public string? PreferredCulture => null;
    }

    private ServiceProvider Container(string user)
    {
        var principal = new DrawingFileFlowTests.User(user);
        var services = new ServiceCollection();
        services.AddLogging();
        AddAppStore(services);
        services.AddSingleton<ISparkCurrentPrincipal>(principal);
        services.AddSingleton<IGroupMembershipProvider>(principal);
        services.AddSingleton<IPermissionService>(new HeldRights());
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(_ => { });
        services.AddSingleton<DrawingChannels>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<DrawingLeases>();
        services.AddScoped<MercatorAccess>();
        services.AddScoped<DrawingService>();
        AddTiles(services);
        services.AddScoped<FolderService>();
        services.AddScoped<ProjectService>();
        services.AddScoped<DrawingImageSetupService>();
        // The actions' base takes a mapper; the hook under test never uses it.
        services.AddScoped(_ => DispatchProxy.Create<IEntityMapper, DrawingServiceTests.Unused>());
        return services.BuildServiceProvider();
    }

    private static Task<IResult> Get(ServiceProvider sp, string key)
        => DrawingFileFlowTests.In(sp, s => s.GetRequiredService<DrawingImageSetupService>().GetAsync(key, default));

    private static Task<IResult> Put(ServiceProvider sp, string key, ImageSetupRequest request)
        => DrawingFileFlowTests.In(sp, s => s.GetRequiredService<DrawingImageSetupService>().SetAsync(key, request, default));

    private static Task<IResult> GetOfProject(ServiceProvider sp, string key)
        => DrawingFileFlowTests.In(sp, s => s.GetRequiredService<DrawingImageSetupService>().GetOfProjectAsync(key, default));

    private static Task<IResult> PutOfProject(ServiceProvider sp, string key, ImageSetupRequest request)
        => DrawingFileFlowTests.In(sp, s => s.GetRequiredService<DrawingImageSetupService>().SetOfProjectAsync(key, request, default));

    private async Task<string> SeedProjectAsync(string owner)
    {
        var key = Guid.NewGuid().ToString("D");
        using var session = Store.OpenSession();
        await session.StoreAsync(new Project { Id = $"projects/{key}", Name = "Amplifier", CreatedBy = owner }, $"projects/{key}");
        await session.SaveChangesAsync();
        await Store.WaitForConsistencyAsync(null, [Store.GetCollectionName(typeof(Project))], DrawingService.IndexWait, null, default);
        return key;
    }

    private static int Status(IResult result) => DrawingFileFlowTests.Status(result);

    private static ImageZoneRequest Zone(string id = "z1", string name = "Logo")
        => new(id, name, new ImagePointRequest(10, 20), 100, 80, 0.5);

    private static ImageExportRequest Export(string format = "ico", params ImageExportRowRequest[] rows)
        => new("e1", "app", format, [.. rows], Hotspot: null);

    private static ImageSetupRequest Setup(ImageExportRequest export, params ImageZoneRequest[] zones)
        => new([.. (zones.Length == 0 ? [Zone()] : zones)], [], [export]);

    private static ImageExportRowRequest Row(int size, string zone = "z1", string? imageFormat = null) => new(size, size, new ImageSourceRequest("zone", zone), imageFormat);

    private static ImageExportRowRequest Shot(int width, int height, string camera = "c1") => new(width, height, new ImageSourceRequest("camera", camera));

    private static ImageCameraRequest Camera(string id = "c1", string name = "Hero")
        => new(id, name, new ScenePointRequest(120.5, -200, 90), new ScenePointRequest(10, 20, 5), new ScenePointRequest(0, 0, 1), 50, 1280, 640, "#101820",
            new CameraSceneRequest(null, "clear", false, 0.25, [new SceneRefRequest("board", "Drawings/1/3/", ["silk", "parts"])], [new SceneImplementationRequest("k1", 2)]));

    private static ImageSetupRequest With(ImageCameraRequest camera) => new([], [camera], []);

    private static ImageSetupRequest WithCuts(params SceneCutRequest[] cuts) => With(Camera() with { Scene = new CameraSceneRequest(null, "clear", true, 0, Cuts: [.. cuts]) });
    private static ImageViewRequest View(string id = "v1", string name = "Front")
        => new(id, name, new ScenePointRequest(0, 1, 0), new ScenePointRequest(0, 0, 1), 10, null, new CameraSceneRequest(1, "off", true, 0, Cuts: [Block]));
    private static ImageSetupRequest WithViews(params ImageViewRequest[] views) => new([], [], [], Views: [.. views]);
    private static ImageSetupRequest WithSections(params SceneSectionRequest[] sections) => new([], [], [], Sections: [.. sections]);
    private static readonly ScenePointRequest Up = new(0, 0, 1);
    private static readonly ScenePointRequest Middle = new(25, 20, 0.8);
    private static readonly SceneCutRequest Block = new("box", Middle, Size: new ScenePointRequest(50, 40, 10), Turn: 0.5);

    [Fact]
    public async Task A_setup_is_saved_and_read_again()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);

        Status(await Get(sp, key)).Should().Be(200);
        DrawingFileFlowTests.Body(await Get(sp, key)).GetProperty("zones").GetArrayLength().Should().Be(0);

        var export = new ImageExportRequest("e1", " app ", "cur", [Row(32, "z1", "bmp"), Row(48, "gone", "png")], Hotspot: new ImagePointRequest(0.25, 0.5));
        Status(await Put(sp, key, Setup(export))).Should().Be(200);

        var body = DrawingFileFlowTests.Body(await Get(sp, key));
        var zone = body.GetProperty("zones").EnumerateArray().Should().ContainSingle().Which;
        zone.GetProperty("name").GetString().Should().Be("Logo");
        zone.GetProperty("centre").GetProperty("y").GetDouble().Should().Be(20);
        zone.GetProperty("angle").GetDouble().Should().Be(0.5);
        var stored = body.GetProperty("exports").EnumerateArray().Should().ContainSingle().Which;
        stored.GetProperty("name").GetString().Should().Be("app");
        stored.GetProperty("format").GetString().Should().Be("cur");
        stored.GetProperty("hotspot").GetProperty("x").GetDouble().Should().Be(0.25);
        var rows = stored.GetProperty("rows").EnumerateArray().ToList();
        rows.Should().HaveCount(2);
        rows[1].GetProperty("source").GetProperty("id").GetString().Should().Be("gone", "a row whose zone is gone is kept, and reported as missing by the client");
        rows[0].GetProperty("imageFormat").GetString().Should().Be("bmp");

        // A second save replaces both lists whole.
        Status(await Put(sp, key, new ImageSetupRequest([], [], []))).Should().Be(200);
        DrawingFileFlowTests.Body(await Get(sp, key)).GetProperty("exports").GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task A_save_from_an_older_copy_is_refused_with_what_is_stored()
    {
        var sp = Container("users/1");
        var key = await SeedProjectAsync("users/1");
        DrawingFileFlowTests.Body(await GetOfProject(sp, key)).GetProperty("revision").GetInt32().Should().Be(0);
        var first = await PutOfProject(sp, key, With(Camera()) with { Revision = 0 });
        Status(first).Should().Be(200);
        DrawingFileFlowTests.Body(first).GetProperty("revision").GetInt32().Should().Be(1);

        // A tab that was opened before that camera was placed.
        var late = await PutOfProject(sp, key, With(Camera("c2", "Side")) with { Revision = 0 });
        Status(late).Should().Be(409);
        DrawingFileFlowTests.Body(late).GetProperty("cameras")[0].GetProperty("id").GetString().Should().Be("c1", "the page puts its own changes on top of what is stored");
        DrawingFileFlowTests.Body(late).GetProperty("revision").GetInt32().Should().Be(1);
        DrawingFileFlowTests.Body(await GetOfProject(sp, key)).GetProperty("cameras").GetArrayLength().Should().Be(1, "a refused save changes nothing");

        Status(await PutOfProject(sp, key, new ImageSetupRequest([], [Camera(), Camera("c2", "Side")], [], 1))).Should().Be(200);
        DrawingFileFlowTests.Body(await GetOfProject(sp, key)).GetProperty("cameras").GetArrayLength().Should().Be(2);
    }

    [Fact]
    public async Task Another_account_gets_a_404_to_read_and_to_save()
    {
        var owner = Container("users/1");
        var other = Container("users/2");
        var key = await DrawingFileFlowTests.CreateAsync(owner);
        Status(await Put(owner, key, Setup(Export("png", Row(16))))).Should().Be(200);

        Status(await Get(other, key)).Should().Be(404);
        Status(await Put(other, key, Setup(Export("png", Row(32))))).Should().Be(404);
        DrawingFileFlowTests.Body(await Get(owner, key)).GetProperty("exports")[0].GetProperty("rows")[0].GetProperty("width").GetInt32().Should().Be(16);
    }

    [Fact]
    public async Task A_camera_and_the_pictures_from_it_are_saved_and_read_again()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);
        // The same size twice is no mistake when each is another picture.
        var export = new ImageExportRequest("e1", "readme", "jpeg", [Shot(1280, 640), Shot(1280, 640, "c2"), Shot(8192, 1)], Matte: "#ffffff");

        Status(await Put(sp, key, new ImageSetupRequest([Zone()], [Camera(), Camera("c2") with { Background = null }], [export]))).Should().Be(200);

        var body = DrawingFileFlowTests.Body(await Get(sp, key));
        var cameras = body.GetProperty("cameras").EnumerateArray().ToList();
        cameras.Should().HaveCount(2);
        cameras[0].GetProperty("position").GetProperty("x").GetDouble().Should().Be(120.5);
        cameras[0].GetProperty("aim").GetProperty("y").GetDouble().Should().Be(20);
        cameras[0].GetProperty("up").GetProperty("z").GetDouble().Should().Be(1);
        (cameras[0].GetProperty("lens").GetDouble(), cameras[0].GetProperty("width").GetInt32(), cameras[0].GetProperty("height").GetInt32()).Should().Be((50d, 1280, 640));
        cameras[0].GetProperty("background").GetString().Should().Be("#101820");
        cameras[1].GetProperty("background").ValueKind.Should().Be(JsonValueKind.Null);
        var scene = cameras[0].GetProperty("scene");
        (scene.GetProperty("cases").GetString(), scene.GetProperty("lids").GetBoolean(), scene.GetProperty("apart").GetDouble()).Should().Be(("clear", false, 0.25));
        scene.GetProperty("hidden")[0].GetProperty("id").GetString().Should().Be("Drawings/1/3/");
        scene.GetProperty("hidden")[0].GetProperty("layers")[1].GetString().Should().Be("parts");
        scene.GetProperty("implementations")[0].GetProperty("implementation").GetInt32().Should().Be(2);
        var rows = body.GetProperty("exports")[0].GetProperty("rows");
        rows.GetArrayLength().Should().Be(3);
        rows[1].GetProperty("source").GetProperty("kind").GetString().Should().Be("camera");
        (rows[2].GetProperty("width").GetInt32(), rows[2].GetProperty("height").GetInt32()).Should().Be((8192, 1));
    }

    [Fact]
    public async Task A_project_has_cameras_of_its_own_for_its_owner_and_they_go_with_it()
    {
        var owner = Container("users/1");
        var key = await SeedProjectAsync("users/1");
        DrawingFileFlowTests.Body(await GetOfProject(owner, key)).GetProperty("cameras").GetArrayLength().Should().Be(0);

        Status(await PutOfProject(owner, key, new ImageSetupRequest([], [Camera()], [Export("png", Shot(1280, 640))]))).Should().Be(200);
        DrawingFileFlowTests.Body(await GetOfProject(owner, key)).GetProperty("cameras")[0].GetProperty("name").GetString().Should().Be("Hero");
        Status(await PutOfProject(owner, key, new ImageSetupRequest([Zone()], [], []))).Should().Be(400, "a project has no drawing to lay a zone on");

        var other = Container("users/2");
        Status(await GetOfProject(other, key)).Should().Be(404);
        Status(await PutOfProject(other, key, With(Camera()))).Should().Be(404);
        Status(await GetOfProject(owner, "no-key")).Should().Be(404);

        using (var scope = owner.CreateScope())
        {
            var actions = ActivatorUtilities.CreateInstance<ProjectActions>(scope.ServiceProvider);
            var project = new Project { Id = $"projects/{key}" };
            await actions.OnAfterDeleteAsync(project, new DeleteContext { EntityType = typeof(Project), Operation = PersistentObjectOperation.Delete, Entity = project, Id = project.Id });
        }
        using var session = Store.OpenSession();
        (await session.LoadAsync<ProjectImageSetup>(ProjectImageSetup.IdOf(key))).Should().BeNull();
    }

    public static IEnumerable<object[]> Refusals() =>
    [
        [new ImageSetupRequest(null, [], [])],
        [new ImageSetupRequest([], null, [])],
        [WithViews(View("V 1"))],
        [WithViews(View(), View())],
        [WithViews(View(name: " "))],
        [WithViews(View() with { Direction = new ScenePointRequest(0, 0, 0) })],
        [WithViews(View() with { Up = null })],
        [WithViews(View() with { Scale = 0 })],
        [WithViews(View() with { Background = "white" })],
        [WithViews(View() with { Scene = null })],
        [WithSections(new SceneSectionRequest("S 1", "A", Block))],
        [WithSections(new SceneSectionRequest("s1", "A", Block), new SceneSectionRequest("s1", "B", Block))],
        [WithSections(new SceneSectionRequest("s1", " ", Block))],
        [WithSections(new SceneSectionRequest("s1", "A", null))],
        [WithSections(new SceneSectionRequest("s1", "A", new SceneCutRequest("plane", Middle)))],
        [WithSections(new SceneSectionRequest("s1", "A", Block, Board: -1))],
        [WithSections(new SceneSectionRequest("s1", "A", Block, Board: 0, Drawing: true))],
        [WithSections(new SceneSectionRequest("s1", "A", Block, Made: new("drawings/x", Block)))],
        [WithSections(new SceneSectionRequest("s1", "A", Block, Made: new("d1", null)))],
        [WithSections(new SceneSectionRequest("s1", "A", Block, Made: new("d1", new SceneCutRequest("plane", Middle))))],
        [WithSections([.. Enumerable.Range(0, 201).Select(i => new SceneSectionRequest($"s{i}", "A", Block))])],
        [Setup(Export("jpg", Row(16)))],
        [Setup(Export("png", Row(0)))],
        [Setup(Export("png", Row(8193)))],
        [Setup(Export("png", Shot(1280, 0)))],
        [Setup(Export("ico", Row(257)))],
        [Setup(Export("ico", Shot(32, 16)))],
        [Setup(Export("webset", Shot(1280, 640)))],
        [Setup(Export("ico", Row(16), Shot(16, 16)))],
        [Setup(Export("png", Shot(1280, 640), Shot(1280, 640)))],
        [Setup(Export("png", new ImageExportRowRequest(16, 16, null)))],
        [Setup(Export("png", new ImageExportRowRequest(16, 16, new ImageSourceRequest("cloud", "c1"))))],
        [With(Camera("C 1"))],
        [With(Camera(name: ""))],
        [new ImageSetupRequest([], [Camera(), Camera()], [])],
        [new ImageSetupRequest([], [.. Enumerable.Range(0, 201).Select(i => Camera($"c{i}"))], [])],
        [With(Camera() with { Position = new ScenePointRequest(1, 2, null) })],
        [With(Camera() with { Position = new ScenePointRequest(1, double.NaN, 3) })],
        [With(Camera() with { Position = new ScenePointRequest(10, 20, 5) })],
        [With(Camera() with { Up = new ScenePointRequest(0, 0, 0) })],
        [With(Camera() with { Lens = 7 })],
        [With(Camera() with { Lens = double.NaN })],
        [With(Camera() with { Width = 8193 })],
        [With(Camera() with { Background = "white" })],
        [With(Camera() with { Scene = null })],
        [With(Camera() with { Scene = new CameraSceneRequest(-1, "clear", true, 0) })],
        [With(Camera() with { Scene = new CameraSceneRequest(null, "glass", true, 0) })],
        [With(Camera() with { Scene = new CameraSceneRequest(null, "clear", true, 1.5) })],
        [With(Camera() with { Scene = new CameraSceneRequest(null, "clear", true, 0, [new SceneRefRequest("ghost", "1")]) })],
        [With(Camera() with { Scene = new CameraSceneRequest(null, "clear", true, 0, [new SceneRefRequest("board", "1", ["Silk Screen"])]) })],
        [With(Camera() with { Scene = new CameraSceneRequest(null, "clear", true, 0, null, [new SceneImplementationRequest("k1", null)]) })],
        [With(Camera() with { Scene = new CameraSceneRequest(null, "off", true, 0, Drawing: new CameraDrawingRequest(null, true)) })],
        [With(Camera() with { Scene = new CameraSceneRequest(null, "off", true, 0, Drawing: new CameraDrawingRequest(0.5, false)) })],
        [With(Camera() with { Scene = new CameraSceneRequest(null, "off", true, 0, Drawing: new CameraDrawingRequest(double.NaN, false)) })],
        [With(Camera() with { Scene = new CameraSceneRequest(null, "off", true, 0, [new SceneRefRequest("drawing", "k1", ["Trees\n"])], Drawing: new CameraDrawingRequest(1, false)) })],
        [WithCuts(new SceneCutRequest("cone", Middle, Up))],
        [WithCuts(new SceneCutRequest("plane", null, Up))],
        [WithCuts(new SceneCutRequest("plane", Middle))],
        [WithCuts(new SceneCutRequest("plane", Middle, new ScenePointRequest(0, 0, 0)))],
        [WithCuts(new SceneCutRequest("slice", Middle, Up))],
        [WithCuts(new SceneCutRequest("slice", Middle, Up, 0))],
        [WithCuts(new SceneCutRequest("slice", Middle, Up, double.NaN))],
        [WithCuts(new SceneCutRequest("box", Middle))],
        [WithCuts(Block with { Size = new ScenePointRequest(50, 0, 10) })],
        [WithCuts(Block with { Turn = double.NaN })],
        [WithCuts(Block, Block, new SceneCutRequest("plane", Middle, Up))],
        [WithCuts([null!])],
        [Setup(Export("ani", Row(512)))],
        [Setup(Export("png", Row(16), Row(16)))],
        [Setup(Export("png", Row(16, "Z1")))],
        [Setup(Export("png", Row(16, "z1", "png")))],
        [Setup(Export("ico", Row(16, "z1", "jpg")))],
        [Setup(Export("png", Row(16)) with { Clip = "spin" })],
        [Setup(Export("gif", Row(16)) with { Fps = 0 })],
        [Setup(Export("png", Row(16)) with { Loop = true })],
        [Setup(Export("png", Row(16)) with { Matte = "red" })],
        [Setup(Export("ico", Row(16)) with { Hotspot = new ImagePointRequest(0, 0) })],
        [Setup(Export("cur", Row(16)) with { Hotspot = new ImagePointRequest(1.5, 0) })],
        [Setup(Export("png", Row(16)) with { Name = " " })],
        [Setup(Export("png", Row(16)) with { Name = new string('n', 81) })],
        [Setup(Export("png", Row(16)) with { Id = "E 1" })],
        [Setup(Export("png", Row(16)), Zone("z1"), Zone("z1"))],
        [Setup(Export("png", Row(16)), new ImageZoneRequest("z1", "a", new ImagePointRequest(0, 0), 0, 5, 0))],
        [Setup(Export("png", Row(16)), new ImageZoneRequest("z1", "a", null, 5, 5, 0))],
        [new ImageSetupRequest([], [], [.. Enumerable.Range(0, 101).Select(i => Export("png") with { Id = $"e{i}" })])],
        [new ImageSetupRequest([.. Enumerable.Range(0, 201).Select(i => Zone($"z{i}"))], [], [])],
    ];

    [Theory]
    [MemberData(nameof(Refusals))]
    public async Task A_setup_that_breaks_the_rules_is_refused_and_nothing_is_stored(ImageSetupRequest request)
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);

        var result = await Put(sp, key, request);

        Status(result).Should().Be(400);
        DrawingFileFlowTests.Code(result).Should().StartWith("imageSetup.");
        using var session = Store.OpenSession();
        (await session.LoadAsync<DrawingImageSetup>(DrawingImageSetup.IdOf(key))).Should().BeNull();
    }

    [Fact]
    public async Task A_camera_of_the_drawing_itself_keeps_its_heights_and_its_layers()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);
        // Where a survey is, in millimetres, with a layer named as a surveyor names it.
        var scene = new CameraSceneRequest(null, "off", true, 0, [new SceneRefRequest("drawing", key, ["Bâtiment existant (toit)", "0"])], Drawing: new CameraDrawingRequest(5, true));
        var field = Camera() with { Position = new ScenePointRequest(152_345_678.5, 171_234_567.25, 90_000), Scene = scene };

        Status(await Put(sp, key, new ImageSetupRequest([], [field, Camera("c2")], []))).Should().Be(200);

        var cameras = DrawingFileFlowTests.Body(await Get(sp, key)).GetProperty("cameras");
        cameras[0].GetProperty("position").GetProperty("x").GetDouble().Should().Be(152_345_678.5);
        var kept = cameras[0].GetProperty("scene");
        (kept.GetProperty("drawing").GetProperty("stretch").GetDouble(), kept.GetProperty("drawing").GetProperty("byHeight").GetBoolean()).Should().Be((5d, true));
        kept.GetProperty("hidden")[0].GetProperty("layers")[0].GetString().Should().Be("Bâtiment existant (toit)");
        cameras[1].GetProperty("scene").GetProperty("drawing").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task A_camera_keeps_the_colours_of_point_clouds_and_the_parts_that_it_leaves_out()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);
        CameraSceneRequest Scene(string? colors, params string[] parts) =>
            new(null, "off", true, 0, [new SceneRefRequest("cloud", "pointclouds/1", [.. parts])], Drawing: new CameraDrawingRequest(1, false, colors));
        ImageSetupRequest Of(CameraSceneRequest scene) => new([], [Camera() with { Scene = scene }], []);

        Status(await Put(sp, key, Of(Scene("kind", "0", "12")))).Should().Be(200);

        var kept = DrawingFileFlowTests.Body(await Get(sp, key)).GetProperty("cameras")[0].GetProperty("scene");
        kept.GetProperty("drawing").GetProperty("cloudColors").GetString().Should().Be("kind");
        kept.GetProperty("hidden")[0].GetProperty("layers").EnumerateArray().Select(part => part.GetString()).Should().Equal("0", "12");
        foreach (var wrong in new[] { Scene("rainbow"), Scene("own", "Scan 1"), Scene(null, "-1") })
        {
            var refused = await Put(sp, key, Of(wrong));
            Status(refused).Should().Be(400);
            DrawingFileFlowTests.Code(refused).Should().Be("imageSetup.camera.scene");
        }
    }

    [Fact]
    public async Task Sections_are_saved_and_read_again_and_a_page_that_knows_none_leaves_them()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);
        var plane = new SceneCutRequest("plane", Middle, Up, Thickness: 3);
        Status(await Put(sp, key, WithSections(new("s1", " A ", plane, Board: 2), new("s2", "B", Block, Drawing: true, Made: new("d1", Block))))).Should().Be(200);

        var sections = DrawingFileFlowTests.Body(await Get(sp, key)).GetProperty("sections");
        sections.GetArrayLength().Should().Be(2);
        (sections[0].GetProperty("name").GetString(), sections[0].GetProperty("board").GetInt32(), sections[0].GetProperty("drawing").GetBoolean()).Should().Be(("A", 2, false));
        (sections[0].GetProperty("cut").GetProperty("kind").GetString(), sections[0].GetProperty("cut").GetProperty("thickness").ValueKind).Should().Be(("plane", JsonValueKind.Null));
        (sections[1].GetProperty("board").ValueKind, sections[1].GetProperty("drawing").GetBoolean(), sections[1].GetProperty("cut").GetProperty("turn").GetDouble()).Should().Be((JsonValueKind.Null, true, 0.5));

        // The drawing that was made of a strip (3D views PRD D44).
        sections[0].GetProperty("made").ValueKind.Should().Be(JsonValueKind.Null);
        (sections[1].GetProperty("made").GetProperty("drawing").GetString(), sections[1].GetProperty("made").GetProperty("cut").GetProperty("kind").GetString()).Should().Be(("d1", "box"));

        // A tab from before there were sections sends no list of them.
        Status(await Put(sp, key, With(Camera()))).Should().Be(200);
        var after = DrawingFileFlowTests.Body(await Get(sp, key));
        (after.GetProperty("sections").GetArrayLength(), after.GetProperty("cameras").GetArrayLength()).Should().Be((2, 1));

        // An empty list removes them.
        Status(await Put(sp, key, WithSections())).Should().Be(200);
        DrawingFileFlowTests.Body(await Get(sp, key)).GetProperty("sections").GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task Views_and_the_pictures_of_them_are_saved_and_read_again()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);
        var export = Export("png", new ImageExportRowRequest(300, 200, new ImageSourceRequest("view", "v1")));
        Status(await Put(sp, key, WithViews(View(), View("v2", "Iso") with { Scale = null, Background = "#ffffff" }) with { Exports = [export] })).Should().Be(200);
        // A page that doesn't know of views leaves them.
        Status(await Put(sp, key, new ImageSetupRequest([], [], [export]))).Should().Be(200);

        var body = DrawingFileFlowTests.Body(await Get(sp, key));
        var views = body.GetProperty("views");
        views.GetArrayLength().Should().Be(2);
        (views[0].GetProperty("name").GetString(), views[0].GetProperty("direction").GetProperty("y").GetDouble(), views[0].GetProperty("scale").GetDouble()).Should().Be(("Front", 1d, 10d));
        (views[0].GetProperty("scene").GetProperty("board").GetInt32(), views[0].GetProperty("scene").GetProperty("cuts").GetArrayLength()).Should().Be((1, 1));
        (views[1].GetProperty("scale").ValueKind, views[1].GetProperty("background").GetString()).Should().Be((JsonValueKind.Null, "#ffffff"));
        body.GetProperty("exports")[0].GetProperty("rows")[0].GetProperty("source").GetProperty("kind").GetString().Should().Be("view");
    }

    [Fact]
    public async Task A_camera_keeps_what_its_picture_is_cut_open_by()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);
        // Six planes of a box, two of a slice and four of their own: as many as a picture takes. What a kind has no use for isn't kept.
        var plane = new SceneCutRequest("plane", new ScenePointRequest(152_345_678.5, 171_234_567.25, 40_000), Up, Thickness: 3, Turn: 1, Level: true);
        Status(await Put(sp, key, WithCuts(plane, new SceneCutRequest("slice", Middle, new ScenePointRequest(0.6, 0.8, 0), 2.5), Block with { Level = false }, plane, plane, plane))).Should().Be(200);

        var cuts = DrawingFileFlowTests.Body(await Get(sp, key)).GetProperty("cameras")[0].GetProperty("scene").GetProperty("cuts");
        cuts.GetArrayLength().Should().Be(6);
        (cuts[0].GetProperty("kind").GetString(), cuts[0].GetProperty("at").GetProperty("x").GetDouble(), cuts[0].GetProperty("normal").GetProperty("z").GetDouble()).Should().Be(("plane", 152_345_678.5, 1d));
        new[] { "thickness", "size", "turn", "level" }.Select(name => cuts[0].GetProperty(name).ValueKind).Should().OnlyContain(kind => kind == JsonValueKind.Null);
        (cuts[1].GetProperty("thickness").GetDouble(), cuts[1].GetProperty("normal").GetProperty("y").GetDouble()).Should().Be((2.5, 0.8));
        (cuts[2].GetProperty("size").GetProperty("x").GetDouble(), cuts[2].GetProperty("turn").GetDouble(), cuts[2].GetProperty("normal").ValueKind).Should().Be((50d, 0.5, JsonValueKind.Null));
        cuts[2].GetProperty("level").GetBoolean().Should().BeFalse();

        // One without any, as from before there were cuts.
        Status(await Put(sp, key, With(Camera()))).Should().Be(200);
        DrawingFileFlowTests.Body(await Get(sp, key)).GetProperty("cameras")[0].GetProperty("scene").GetProperty("cuts").GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task A_valid_boundary_setup_is_accepted()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);
        var export = new ImageExportRequest("e1", "anim", "ani", [Row(256, "z1", "png"), Row(16, "z1", "bmp")], "spin", 60, true, "#ffffff", new ImagePointRequest(1, 0));
        var web = new ImageExportRequest("e2", "web", "webp", [Row(8192)], "blink", 12.5, false);

        Status(await Put(sp, key, new ImageSetupRequest([Zone()], [Camera() with { Lens = 600, Width = 8192, Height = 1 }], [export, web]))).Should().Be(200);
    }

    [Fact]
    public async Task The_setup_goes_with_its_drawing()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);
        Status(await Put(sp, key, Setup(Export("png", Row(16))))).Should().Be(200);

        Status(await DrawingFileFlowTests.In(sp, s => s.GetRequiredService<DrawingService>().DeleteAsync(key, default))).Should().Be(204);

        using var session = Store.OpenSession();
        (await session.LoadAsync<DrawingImageSetup>(DrawingImageSetup.IdOf(key))).Should().BeNull();
    }

    [Fact]
    public async Task The_account_export_lists_the_setup_and_deleting_the_account_removes_it()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);
        var bare = await DrawingFileFlowTests.CreateAsync(sp);
        var cut = await SeedProjectAsync("users/1");
        Status(await PutOfProject(sp, cut, WithSections(new SceneSectionRequest("s1", "A", Block)))).Should().Be(200);
        var project = await SeedProjectAsync("users/1");
        Status(await Put(sp, key, Setup(Export("png", Row(16))))).Should().Be(200);
        Status(await PutOfProject(sp, project, With(Camera()))).Should().Be(200);

        using (var scope = sp.CreateScope())
        {
            var exported = JsonSerializer.SerializeToElement(
                await ActivatorUtilities.CreateInstance<MercatorImageSetupPersonalData>(scope.ServiceProvider).GetPersonalDataAsync(new Account("users/1"), default),
                JsonSerializerOptions.Web);
            var items = exported.EnumerateArray().ToList();
            items.Should().HaveCount(3, "a drawing without a setup is not listed, and one with nothing but a section is");
            items[0].GetProperty("setup").GetProperty("exports").GetArrayLength().Should().Be(1);
            items[0].GetProperty("link").GetString().Should().Contain(key);
            var setups = items.Skip(1).Select(item => item.GetProperty("setup")).ToList();
            items.Skip(1).Select(item => item.GetProperty("project").GetString()).Should().OnlyContain(name => name == "Amplifier");
            setups.Sum(setup => setup.GetProperty("cameras").GetArrayLength()).Should().Be(1);
            setups.Sum(setup => setup.GetProperty("sections").GetArrayLength()).Should().Be(1);

            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider).OnDeletingAccountAsync(new Account("users/1"), default);
        }

        using var session = Store.OpenSession();
        (await session.LoadAsync<DrawingImageSetup>(DrawingImageSetup.IdOf(key))).Should().BeNull();
        (await session.LoadAsync<ProjectImageSetup>(ProjectImageSetup.IdOf(project))).Should().BeNull();
        bare.Should().NotBeNullOrEmpty();
    }
}
