using System.IO.Compression;
using System.Text;
using System.Text.Json;
using Mercator.Entities;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// A point cloud's tiles on the server (docs/mercator_field_notes_PRD.md D55): slabs sent as the parts of an upload session, the index last, the
/// commit that checks them, what counts in the storage, who may read a slab, and what goes with the cloud.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class PointCloudUploadTests : MercatorTest
{
    private ServiceProvider Container(string? user, Action<MercatorQuotas>? quotas = null)
    {
        var principal = new DrawingFileFlowTests.User(user);
        var services = new ServiceCollection();
        services.AddLogging();
        AddAppStore(services);
        services.AddSingleton<ISparkCurrentPrincipal>(principal);
        services.AddSingleton<IGroupMembershipProvider>(principal);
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
        services.AddScoped<PointCloudService>();
        services.AddScoped<PointCloudUploadHandler>();
        return services.BuildServiceProvider();
    }

    private static PointCloudRequest Street() => new(
        "Street", 1000, "EPSG:31370", 1, new(0, 0, 0, 10, 10, 10), [new("Scan.las", 1000)], "3-f00d");

    private static async Task<(string Key, string Id)> CreateAsync(ServiceProvider sp)
    {
        var answer = DrawingFileFlowTests.Body(await DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudService>().CreateAsync(Street(), default)));
        return (answer.GetProperty("key").GetString()!, answer.GetProperty("id").GetString()!);
    }

    private static SparkUploadSessionInfo Session(string user, string key, string? state = null)
        => new("t", PointCloudUploadHandler.CloudKind, key, user, state, DateTime.UtcNow);

    private static byte[] Gzip(string json)
    {
        using var output = new MemoryStream();
        using (var gzip = new GZipStream(output, CompressionLevel.Fastest, leaveOpen: true)) gzip.Write(Encoding.UTF8.GetBytes(json));
        return output.ToArray();
    }

    /// <summary>The index of a kept cloud with one tile in each slab, as long as the slab.</summary>
    private static byte[] IndexOf(params int[] slabSizes)
    {
        var tiles = slabSizes.Select((size, i) => $$"""{"level":{{i}},"x":0,"y":0,"z":0,"count":1,"file":"{{PointCloudSlabs.Name(i + 1)}}","at":0,"bytes":{{size}}}""");
        return Gzip($$"""{"index":{"version":1,"tiles":[{{string.Join(',', tiles)}}]},"names":["Scan.las"],"files":[]}""");
    }

    private static byte[] Slab(int size, byte fill) => Enumerable.Repeat(fill, size).ToArray();

    private static async Task<SparkUploadResult> OpenAsync(ServiceProvider sp, string user, string key, long bytes)
        => await DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudUploadHandler>().OpenAsync(Session(user, key), JsonDocument.Parse($$"""{"bytes":{{bytes}}}""").RootElement.Clone(), default));

    private static Task<SparkUploadResult?> SendAsync(ServiceProvider sp, SparkUploadSessionInfo session, string name, byte[] bytes)
        => DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudUploadHandler>().ReceivePartAsync(session, new SparkUploadPart(name, bytes.Length, null, new MemoryStream(bytes)), default));

    private static Task<SparkUploadResult> CommitAsync(ServiceProvider sp, SparkUploadSessionInfo session, int slabs, long bytes)
        => DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudUploadHandler>().CommitAsync(session, JsonDocument.Parse($$"""{"slabs":{{slabs}},"bytes":{{bytes}}}""").RootElement.Clone(), default));

    /// <summary>A whole upload of the slabs, the index last; the commit's answer and the session.</summary>
    private static async Task<(SparkUploadResult Result, SparkUploadSessionInfo Session)> UploadAsync(ServiceProvider sp, string user, string key, IReadOnlyList<byte[]> slabs, byte[]? index = null)
    {
        var total = slabs.Sum(s => (long)s.Length);
        var opened = await OpenAsync(sp, user, key, total);
        if (!opened.Succeeded) return (opened, Session(user, key));
        var session = Session(user, key, opened.State);
        for (var i = 0; i < slabs.Count; i++) await SendAsync(sp, session, (i + 1).ToString(), slabs[i]);
        await SendAsync(sp, session, PointCloudSlabs.IndexPart, index ?? IndexOf([.. slabs.Select(s => s.Length)]));
        return (await CommitAsync(sp, session, slabs.Count, total), session);
    }

    private async Task<PointCloud> LoadAsync(string id)
    {
        using var session = Store.OpenSession();
        return (await session.LoadAsync<PointCloud>(id))!;
    }

    private static Task<long> StorageAsync(ServiceProvider sp, string user)
        => DrawingFileFlowTests.In(sp, s => s.GetRequiredService<DrawingService>().StorageBytesAsync(user, default, fresh: true));

    [Fact]
    public async Task Slabs_and_an_index_make_a_stored_cloud_that_counts_in_the_storage_only_from_the_commit()
    {
        var sp = Container("users/1");
        var (key, id) = await CreateAsync(sp);
        var slabs = new[] { Slab(1000, 1), Slab(500, 2) };
        var before = await StorageAsync(sp, "users/1");

        var opened = await OpenAsync(sp, "users/1", key, 1500);
        opened.Succeeded.Should().BeTrue(opened.Error);
        var session = Session("users/1", key, opened.State);
        await SendAsync(sp, session, "1", slabs[0]);
        await SendAsync(sp, session, "2", slabs[1]);
        await SendAsync(sp, session, PointCloudSlabs.IndexPart, IndexOf(1000, 500));
        // Not counted, and not served, while it is being sent.
        (await StorageAsync(sp, "users/1")).Should().Be(before);
        (await LoadAsync(id)).Stored.Should().BeFalse();
        DrawingFileFlowTests.Status(await DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudService>().SlabAsync(key, 1, default))).Should().Be(404);

        var committed = await CommitAsync(sp, session, 2, 1500);
        committed.Succeeded.Should().BeTrue(committed.Error);
        var cloud = await LoadAsync(id);
        (cloud.Stored, cloud.TileBytes, cloud.Slabs).Should().Be((true, 1500L, 2));
        (await StorageAsync(sp, "users/1")).Should().Be(before + 1500);
        // A commit that is asked twice is the same answer.
        (await CommitAsync(sp, session, 2, 1500)).Succeeded.Should().BeTrue();
        (await StorageAsync(sp, "users/1")).Should().Be(before + 1500);

        var listed = DrawingFileFlowTests.Body(await DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudService>().ListAsync(default))).GetProperty("clouds")[0];
        listed.GetProperty("stored").GetBoolean().Should().BeTrue();
        listed.GetProperty("tileBytes").GetInt64().Should().Be(1500);
        listed.GetProperty("slabs").GetInt32().Should().Be(2);
    }

    [Fact]
    public async Task A_slab_is_served_whole_or_by_range_and_never_changes()
    {
        var sp = Container("users/1");
        var (key, _) = await CreateAsync(sp);
        var first = Enumerable.Range(0, 1000).Select(i => (byte)(i % 251)).ToArray();
        (await UploadAsync(sp, "users/1", key, [first, Slab(10, 9)])).Result.Succeeded.Should().BeTrue();

        var whole = await DrawingFileFlowTests.RunAsync(await DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudService>().SlabAsync(key, 1, default)));
        whole.Status.Should().Be(200);
        whole.Bytes.Should().Equal(first);
        whole.Headers.CacheControl.ToString().Should().Be("private, max-age=31536000, immutable");
        var range = await DrawingFileFlowTests.RunAsync(await DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudService>().SlabAsync(key, 1, default)), "bytes=100-199");
        range.Status.Should().Be(206);
        range.Bytes.Should().Equal(first.AsSpan(100, 100).ToArray());

        DrawingFileFlowTests.Status(await DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudService>().SlabAsync(key, 3, default))).Should().Be(404);
        var index = await DrawingFileFlowTests.RunAsync(await DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudService>().IndexAsync(key, default)));
        index.Status.Should().Be(200);
        index.Bytes.Should().Equal(IndexOf(1000, 10));
    }

    [Fact]
    public async Task Only_the_owner_opens_uploads_or_reads()
    {
        var sp = Container("users/1");
        var (key, _) = await CreateAsync(sp);
        (await UploadAsync(sp, "users/1", key, [Slab(100, 1)])).Result.Succeeded.Should().BeTrue();

        var other = Container("users/2");
        var refused = await OpenAsync(other, "users/2", key, 10);
        refused.Succeeded.Should().BeFalse();
        refused.Status.Should().Be(404);
        DrawingFileFlowTests.Status(await DrawingFileFlowTests.In(other, s => s.GetRequiredService<PointCloudService>().SlabAsync(key, 1, default))).Should().Be(404);
        DrawingFileFlowTests.Status(await DrawingFileFlowTests.In(other, s => s.GetRequiredService<PointCloudService>().IndexAsync(key, default))).Should().Be(404);
        var visitor = Container(null);
        DrawingFileFlowTests.Status(await DrawingFileFlowTests.In(visitor, s => s.GetRequiredService<PointCloudService>().SlabAsync(key, 1, default))).Should().Be(401);
    }

    [Fact]
    public async Task A_commit_that_does_not_add_up_is_refused_and_stores_nothing()
    {
        var sp = Container("users/1");
        var (key, id) = await CreateAsync(sp);

        // A slab that is missing.
        var opened = await OpenAsync(sp, "users/1", key, 200);
        var session = Session("users/1", key, opened.State);
        await SendAsync(sp, session, "1", Slab(100, 1));
        await SendAsync(sp, session, PointCloudSlabs.IndexPart, IndexOf(100, 100));
        (await CommitAsync(sp, session, 2, 200)).Code.Should().Be("cloud.slabs");
        // The bytes are not what is declared.
        await SendAsync(sp, session, "2", Slab(100, 2));
        (await CommitAsync(sp, session, 2, 999)).Code.Should().Be("cloud.bytes");
        // A tile outside its slab.
        await SendAsync(sp, session, PointCloudSlabs.IndexPart, IndexOf(100, 101));
        (await CommitAsync(sp, session, 2, 200)).Code.Should().Be("cloud.index");
        // An index that is no gzip.
        await SendAsync(sp, session, PointCloudSlabs.IndexPart, Encoding.UTF8.GetBytes("{}"));
        (await CommitAsync(sp, session, 2, 200)).Code.Should().Be("cloud.index");
        // A part that is no slab.
        (await SendAsync(sp, session, "x", Slab(1, 0)))!.Code.Should().Be("cloud.invalid");
        // A slab larger than a tile can be.
        (await SendAsync(sp, session, "3", Slab((int)PointCloudSlabs.MaxSlabBytes + 1, 0)))!.Code.Should().Be("cloud.invalid");

        (await LoadAsync(id)).Stored.Should().BeFalse();
        // And given up, nothing stays on the server.
        await DrawingFileFlowTests.In(sp, async s =>
        {
            await s.GetRequiredService<PointCloudUploadHandler>().AbortAsync(session, default);
            return 0;
        });
        var left = new List<string>();
        await foreach (var item in Files.ListAsync(Files.EntityPrefix(id), default)) left.Add(item.Key);
        left.Should().BeEmpty();
    }

    [Fact]
    public async Task A_cloud_that_does_not_fit_is_refused_at_the_open_and_the_estimate_asks_before_the_tiles_are_made()
    {
        var sp = Container("users/1", q => q.MaxStorageBytes = 1000);
        var (key, _) = await CreateAsync(sp);

        var open = await OpenAsync(sp, "users/1", key, 2000);
        open.Succeeded.Should().BeFalse();
        open.Code.Should().StartWith("quota.");

        // 1000 points make at most 7,800 bytes of tiles: more than the account may store.
        var room = await DrawingFileFlowTests.In(sp, s => s.GetRequiredService<PointCloudService>().RoomAsync(new PointCloudRoomRequest(1000), default));
        DrawingFileFlowTests.Status(room).Should().Be(413);
        DrawingFileFlowTests.Code(room).Should().StartWith("quota.");

        var roomy = Container("users/2", q => q.MaxStorageBytes = 1_000_000);
        var fits = await DrawingFileFlowTests.In(roomy, s => s.GetRequiredService<PointCloudService>().RoomAsync(new PointCloudRoomRequest(1000), default));
        DrawingFileFlowTests.Status(fits).Should().Be(200);
        DrawingFileFlowTests.Body(fits).GetProperty("bytes").GetInt64().Should().Be(7800);
    }

    [Fact]
    public async Task Deleting_a_cloud_deletes_its_slabs_and_gives_the_storage_back()
    {
        var sp = Container("users/1");
        var (key, id) = await CreateAsync(sp);
        var before = await StorageAsync(sp, "users/1");
        (await UploadAsync(sp, "users/1", key, [Slab(300, 1)])).Result.Succeeded.Should().BeTrue();

        using (var session = Store.OpenSession())
        {
            session.Delete((await session.LoadAsync<PointCloud>(id))!);
            await session.SaveChangesAsync();
        }
        await PointCloudService.DeleteStoredAsync(Files, id, default);

        var left = new List<string>();
        await foreach (var item in Files.ListAsync(Files.EntityPrefix(id), default)) left.Add(item.Key);
        left.Should().BeEmpty();
        (await StorageAsync(sp, "users/1")).Should().Be(before);
    }

    [Fact]
    public void The_index_names_its_slabs_and_nothing_else_is_taken_for_one()
    {
        PointCloudSlabs.Name(7).Should().Be("slab-000007");
        PointCloudSlabs.NumberOf("slab-000007").Should().Be(7);
        PointCloudSlabs.NumberOf("tiles-1.bin").Should().Be(0);
        PointCloudSlabs.NumberOf("slab-7").Should().Be(0);
        PointCloudSlabs.TilesOf(Encoding.UTF8.GetBytes("""{"index":{"tiles":[{"file":"tiles-1.bin","at":0,"bytes":5}]}}""")).Should().BeNull();
        PointCloudSlabs.TilesOf(Encoding.UTF8.GetBytes("""{"index":{"tiles":[{"file":"slab-000002","at":4,"bytes":5}]}}""")).Should().Equal((2, 4L, 5L));
    }
}
