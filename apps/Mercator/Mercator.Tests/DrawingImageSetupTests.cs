using System.Text.Json;
using Mercator.Entities;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// A drawing's image zones and named exports (docs/mercator_image_icon_export_PRD.md D3, D4, D12): the save and the reload, the
/// owner check, the validation, and the removal with the drawing and the account and the account export.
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
        services.AddScoped<DrawingImageSetupService>();
        return services.BuildServiceProvider();
    }

    private static Task<IResult> Get(ServiceProvider sp, string key)
        => DrawingFileFlowTests.In(sp, s => s.GetRequiredService<DrawingImageSetupService>().GetAsync(key, default));

    private static Task<IResult> Put(ServiceProvider sp, string key, ImageSetupRequest request)
        => DrawingFileFlowTests.In(sp, s => s.GetRequiredService<DrawingImageSetupService>().SetAsync(key, request, default));

    private static int Status(IResult result) => DrawingFileFlowTests.Status(result);

    private static ImageZoneRequest Zone(string id = "z1", string name = "Logo")
        => new(id, name, new ImagePointRequest(10, 20), 100, 80, 0.5);

    private static ImageExportRequest Export(string format = "ico", params ImageExportRowRequest[] rows)
        => new("e1", "app", format, [.. rows], Hotspot: null);

    private static ImageSetupRequest Setup(ImageExportRequest export, params ImageZoneRequest[] zones)
        => new([.. (zones.Length == 0 ? [Zone()] : zones)], [export]);

    private static ImageExportRowRequest Row(int size, string zone = "z1", string? imageFormat = null) => new(size, zone, imageFormat);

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
        rows[1].GetProperty("zone").GetString().Should().Be("gone", "a row whose zone is gone is kept, and reported as missing by the client");
        rows[0].GetProperty("imageFormat").GetString().Should().Be("bmp");

        // A second save replaces both lists whole.
        Status(await Put(sp, key, new ImageSetupRequest([], []))).Should().Be(200);
        DrawingFileFlowTests.Body(await Get(sp, key)).GetProperty("exports").GetArrayLength().Should().Be(0);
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
        DrawingFileFlowTests.Body(await Get(owner, key)).GetProperty("exports")[0].GetProperty("rows")[0].GetProperty("size").GetInt32().Should().Be(16);
    }

    public static IEnumerable<object[]> Refusals() =>
    [
        [new ImageSetupRequest(null, [])],
        [Setup(Export("jpg", Row(16)))],
        [Setup(Export("png", Row(0)))],
        [Setup(Export("png", Row(1025)))],
        [Setup(Export("ico", Row(257)))],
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
        [new ImageSetupRequest([], [.. Enumerable.Range(0, 101).Select(i => Export("png") with { Id = $"e{i}" })])],
        [new ImageSetupRequest([.. Enumerable.Range(0, 201).Select(i => Zone($"z{i}"))], [])],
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
    public async Task A_valid_boundary_setup_is_accepted()
    {
        var sp = Container("users/1");
        var key = await DrawingFileFlowTests.CreateAsync(sp);
        var export = new ImageExportRequest("e1", "anim", "ani", [Row(256, "z1", "png"), Row(16, "z1", "bmp")], "spin", 60, true, "#ffffff", new ImagePointRequest(1, 0));
        var web = new ImageExportRequest("e2", "web", "webp", [Row(1024)], "blink", 12.5, false);

        Status(await Put(sp, key, new ImageSetupRequest([Zone()], [export, web]))).Should().Be(200);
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
        Status(await Put(sp, key, Setup(Export("png", Row(16))))).Should().Be(200);

        using (var scope = sp.CreateScope())
        {
            var exported = JsonSerializer.SerializeToElement(
                await ActivatorUtilities.CreateInstance<MercatorImageSetupPersonalData>(scope.ServiceProvider).GetPersonalDataAsync(new Account("users/1"), default),
                JsonSerializerOptions.Web);
            var item = exported.EnumerateArray().Should().ContainSingle("a drawing without a setup is not listed").Which;
            item.GetProperty("setup").GetProperty("exports").GetArrayLength().Should().Be(1);
            item.GetProperty("link").GetString().Should().Contain(key);

            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider).OnDeletingAccountAsync(new Account("users/1"), default);
        }

        using var session = Store.OpenSession();
        (await session.LoadAsync<DrawingImageSetup>(DrawingImageSetup.IdOf(key))).Should().BeNull();
        bare.Should().NotBeNullOrEmpty();
    }
}
