using System.Text;
using Mercator.Entities;
using Mercator.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.EditorHosting;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// A drawing's snapshots (docs/mercator_PRD.md D35, §5.44): the content as a frozen generation. Capture copies a
/// generation's chunks, cells and rasters, attachments included; restore makes the copy current under a new
/// generation, raises the version and drops the old one; delete removes the frozen one; an import's cleanup leaves it.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class MercatorSnapshotContentTests : MercatorTest
{
    private const string Live = "00000000000000aa";

    private sealed class User(string id) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => true;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>([]);
    }

    private ServiceProvider Container()
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.AddSingleton<ISparkCurrentPrincipal>(new User("users/1"));
        services.AddSingleton<IGroupMembershipProvider>(new User("users/1"));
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
        services.AddScoped<MercatorSnapshotContent>();
        services.AddScoped<MercatorSnapshotAccess>();
        return services.BuildServiceProvider();
    }

    private static async Task<T> Call<T>(ServiceProvider sp, Func<IServiceProvider, Task<T>> call)
    {
        using var scope = sp.CreateScope();
        return await call(scope.ServiceProvider);
    }

    /// <summary>A drawing whose live generation holds a chunk, a cell and a raster, each with its attachments.</summary>
    private async Task<string> SeedAsync()
    {
        const string key = "11111111-2222-3333-4444-555555555555";
        using var s = Store.OpenSession();
        await s.StoreAsync(new Drawing { Name = "Plan", CreatedBy = "users/1", EntityCount = 7, ContentBytes = 500 }, DrawingService.DrawingId(key));
        await s.StoreAsync(new DrawingContent
        {
            Id = DrawingService.ContentId(key),
            DrawingId = DrawingService.DrawingId(key),
            Version = 3,
            Generation = Live,
            Head = """{"schema":1}""",
            HeadRecords = 1,
            Cells = 1,
            Rasters = 1,
            Bytes = 500,
        }, DrawingService.ContentId(key));
        await s.StoreAsync(new DrawingChunk { Id = DrawingService.ChunkId(key, Live, "a"), DrawingId = DrawingService.DrawingId(key), Generation = Live, Key = "a", Count = 1, Json = """{"A":{}}""" }, DrawingService.ChunkId(key, Live, "a"));
        var cell = DrawingService.CellId(key, Live, "pack:0");
        await s.StoreAsync(new DrawingCell { Id = cell, DrawingId = DrawingService.DrawingId(key), Generation = Live, Cell = "pack:0", Entities = 7, Records = 7, Version = 3 }, cell);
        var raster = DrawingService.RasterId(key, Live, "1:0:0:0");
        await s.StoreAsync(new DrawingRaster { Id = raster, DrawingId = DrawingService.DrawingId(key), Generation = Live, Raster = "1:0:0:0", Count = 9, Type = "image/webp", ColourBytes = 3, LayerBytes = 2, Version = 3 }, raster);
        await s.SaveChangesAsync();
        await Files.WriteAsync(Files.EntityKey(cell, DrawingCell.RecordsAttachment), new MemoryStream("cell-bytes"u8.ToArray()), "application/gzip", default);
        await Files.WriteAsync(Files.EntityKey(raster, DrawingRaster.ColourAttachment), new MemoryStream("col"u8.ToArray()), "image/webp", default);
        await Files.WriteAsync(Files.EntityKey(raster, DrawingRaster.LayerAttachment), new MemoryStream("ly"u8.ToArray()), "image/webp", default);
        return key;
    }

    /// <summary>An entity's object in Files' store, as text: RavenDB's attachment, or the folder's file.</summary>
    private async Task<string?> AttachmentAsync(string id, string name)
    {
        await using var stream = await Files.OpenReadAsync(Files.EntityKey(id, name), default);
        if (stream is null) return null;
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return await reader.ReadToEndAsync();
    }

    private async Task<bool> ExistsAsync<T>(string id) where T : class
    {
        using var s = Store.OpenSession();
        return await s.ExistsAsync(typeof(T), id);
    }

    [Fact]
    public async Task Capture_freezes_the_generation_with_its_attachments_and_its_head()
    {
        var sp = Container();
        var key = await SeedAsync();

        var capture = await Call(sp, p => p.GetRequiredService<MercatorSnapshotContent>().CaptureAsync(key, default));

        capture.Bytes.Should().Be(500);
        capture.Reference.Should().StartWith(DrawingContent.FrozenPrefix);
        (await AttachmentAsync(DrawingService.CellId(key, capture.Reference, "pack:0"), DrawingCell.RecordsAttachment)).Should().Be("cell-bytes");
        (await AttachmentAsync(DrawingService.RasterId(key, capture.Reference, "1:0:0:0"), DrawingRaster.ColourAttachment)).Should().Be("col");
        (await AttachmentAsync(DrawingService.RasterId(key, capture.Reference, "1:0:0:0"), DrawingRaster.LayerAttachment)).Should().Be("ly");
        (await ExistsAsync<DrawingChunk>(DrawingService.ChunkId(key, capture.Reference, "a"))).Should().BeTrue();
        using var s = Store.OpenSession();
        var head = await s.LoadAsync<DrawingContent>(MercatorSnapshotContent.FrozenId(key, capture.Reference));
        head!.Head.Should().Be("""{"schema":1}""");
        head.Version.Should().Be(3);
        (await s.LoadAsync<DrawingContent>(DrawingService.ContentId(key)))!.Generation.Should().Be(Live, "capturing changes nothing live");
    }

    [Fact]
    public async Task Restore_makes_the_frozen_content_current_under_a_new_generation_and_drops_the_old_one()
    {
        var sp = Container();
        var key = await SeedAsync();
        var capture = await Call(sp, p => p.GetRequiredService<MercatorSnapshotContent>().CaptureAsync(key, default));
        using (var s = Store.OpenSession())
        {
            // The drawing moves on: another head, another version, another size.
            var content = (await s.LoadAsync<DrawingContent>(DrawingService.ContentId(key)))!;
            content.Head = """{"edited":true}""";
            content.Version = 6;
            content.Bytes = 900;
            await s.SaveChangesAsync();
        }

        await Call(sp, async p =>
        {
            await p.GetRequiredService<MercatorSnapshotContent>().RestoreAsync(key, capture.Reference, default);
            return 0;
        });

        using var check = Store.OpenSession();
        var restored = (await check.LoadAsync<DrawingContent>(DrawingService.ContentId(key)))!;
        restored.Version.Should().Be(7, "a restore raises the version");
        restored.Generation.Should().NotBe(Live);
        restored.Generation.Should().NotStartWith(DrawingContent.FrozenPrefix);
        restored.Head.Should().Be("""{"schema":1}""");
        restored.Bytes.Should().Be(500);
        (await AttachmentAsync(DrawingService.CellId(key, restored.Generation, "pack:0"), DrawingCell.RecordsAttachment)).Should().Be("cell-bytes");
        (await ExistsAsync<DrawingCell>(DrawingService.CellId(key, Live, "pack:0"))).Should().BeFalse("the old generation is deleted");
        (await ExistsAsync<DrawingChunk>(DrawingService.ChunkId(key, Live, "a"))).Should().BeFalse();
        (await ExistsAsync<DrawingCell>(DrawingService.CellId(key, capture.Reference, "pack:0"))).Should().BeTrue("the snapshot can be restored again");
        var drawing = (await check.LoadAsync<Drawing>(DrawingService.DrawingId(key)))!;
        drawing.EntityCount.Should().Be(7);
        drawing.ContentBytes.Should().Be(500);
    }

    [Fact]
    public async Task Restore_gives_back_the_coordinate_system_the_snapshot_was_taken_in()
    {
        var sp = Container();
        var key = await SeedAsync();
        var capture = await Call(sp, p => p.GetRequiredService<MercatorSnapshotContent>().CaptureAsync(key, default));
        using (var s = Store.OpenSession())
        {
            (await s.LoadAsync<Drawing>(DrawingService.DrawingId(key)))!.Crs = "EPSG:3812";
            await s.SaveChangesAsync();
        }

        await Call(sp, async p => { await p.GetRequiredService<MercatorSnapshotContent>().RestoreAsync(key, capture.Reference, default); return 0; });

        using var after = Store.OpenSession();
        (await after.LoadAsync<Drawing>(DrawingService.DrawingId(key)))!.Crs.Should().Be("EPSG:31370");
    }

    [Fact]
    public async Task Delete_removes_the_frozen_generation_and_its_head()
    {
        var sp = Container();
        var key = await SeedAsync();
        var capture = await Call(sp, p => p.GetRequiredService<MercatorSnapshotContent>().CaptureAsync(key, default));

        await Call(sp, async p =>
        {
            await p.GetRequiredService<MercatorSnapshotContent>().DeleteAsync(key, capture.Reference, default);
            return 0;
        });

        (await ExistsAsync<DrawingCell>(DrawingService.CellId(key, capture.Reference, "pack:0"))).Should().BeFalse();
        (await ExistsAsync<DrawingChunk>(DrawingService.ChunkId(key, capture.Reference, "a"))).Should().BeFalse();
        (await ExistsAsync<DrawingContent>(MercatorSnapshotContent.FrozenId(key, capture.Reference))).Should().BeFalse();
        (await ExistsAsync<DrawingCell>(DrawingService.CellId(key, Live, "pack:0"))).Should().BeTrue("the live content is untouched");
    }

    [Fact]
    public async Task An_imports_cleanup_of_stale_generations_leaves_frozen_ones()
    {
        var sp = Container();
        var key = await SeedAsync();
        var capture = await Call(sp, p => p.GetRequiredService<MercatorSnapshotContent>().CaptureAsync(key, default));

        await Call(sp, async p =>
        {
            await p.GetRequiredService<DrawingService>().DeleteOtherGenerationsAsync(key, Live, null, default);
            return 0;
        });

        (await ExistsAsync<DrawingCell>(DrawingService.CellId(key, capture.Reference, "pack:0"))).Should().BeTrue();
    }

    [Fact]
    public async Task Deleting_a_drawings_content_deletes_its_snapshots_too()
    {
        var sp = Container();
        var key = await SeedAsync();
        var capture = await Call(sp, p => p.GetRequiredService<MercatorSnapshotContent>().CaptureAsync(key, default));
        using (var s = Store.OpenSession())
        {
            await s.StoreAsync(new EditorSnapshot { DocumentKey = key, OwnerId = "users/1", Reference = capture.Reference }, $"EditorSnapshots/{key}/{new string('a', 32)}");
            await s.SaveChangesAsync();
        }

        await Call(sp, async p =>
        {
            await p.GetRequiredService<DrawingService>().DeleteContentAsync(DrawingService.DrawingId(key), default);
            return 0;
        });

        (await ExistsAsync<DrawingCell>(DrawingService.CellId(key, capture.Reference, "pack:0"))).Should().BeFalse();
        (await ExistsAsync<DrawingContent>(MercatorSnapshotContent.FrozenId(key, capture.Reference))).Should().BeFalse();
        (await ExistsAsync<EditorSnapshot>($"EditorSnapshots/{key}/{new string('a', 32)}")).Should().BeFalse();
    }

    [Fact]
    public async Task Only_the_owner_may_use_snapshots_and_a_lease_held_elsewhere_refuses_a_take()
    {
        var sp = Container();
        var key = await SeedAsync();
        var leases = sp.GetRequiredService<DrawingLeases>();
        leases.Take(key, "tab-a");

        var mine = await Call(sp, p => p.GetRequiredService<MercatorSnapshotAccess>().AuthorizeAsync(key, EditorSnapshotOperation.Take, "tab-a", default));
        var other = await Call(sp, p => p.GetRequiredService<MercatorSnapshotAccess>().AuthorizeAsync(key, EditorSnapshotOperation.Take, "tab-b", default));
        var list = await Call(sp, p => p.GetRequiredService<MercatorSnapshotAccess>().AuthorizeAsync(key, EditorSnapshotOperation.List, "tab-b", default));
        var missing = await Call(sp, p => p.GetRequiredService<MercatorSnapshotAccess>().AuthorizeAsync("66666666-2222-3333-4444-555555555555", EditorSnapshotOperation.List, null, default));

        mine.Outcome.Should().Be(EditorSnapshotAccessOutcome.Allowed);
        mine.OwnerId.Should().Be("users/1");
        other.Outcome.Should().Be(EditorSnapshotAccessOutcome.Locked);
        list.Outcome.Should().Be(EditorSnapshotAccessOutcome.Allowed, "reading the list needs no lease");
        missing.Outcome.Should().Be(EditorSnapshotAccessOutcome.NotFound);
    }
}
