using System.Diagnostics;
using System.Text.Json;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Files.Images.Tiles;
using MintPlayer.Spark.Testing;
using static Mercator.Tests.DrawingFileFlowTests;

namespace Mercator.Tests;

/// <summary>
/// The tiles of large pictures (annotation PRD D27): the job's queue, progress and ending, a restart in the middle, a low disk, the
/// sweep of drawings not opened for 30 days, a file deleted while its job runs, a PDF page that is one picture, G4 and progressive
/// pictures, headers with hostile sizes, and who may ask. The pictures are made here.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class TileFlowTests : MercatorTest
{
    private sealed class FakeDisk : ITileDisk
    {
        public long Free { get; set; } = long.MaxValue / 2;
        public int Calls { get; private set; }
        public Action<int>? OnCall { get; set; }

        public long FreeBytes(string path)
        {
            Calls++;
            OnCall?.Invoke(Calls);
            return Free;
        }
    }

    private ServiceProvider Container(string user, FakeDisk? disk = null, Action<MercatorTileOptions>? tileOptions = null)
    {
        var principal = new User(user);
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
        AddTiles(services, tileOptions, disk ?? new FakeDisk());
        services.AddScoped<FolderService>();
        services.AddScoped<DrawingFileService>();
        services.AddScoped<DrawingFileUploadHandler>();
        services.AddScoped<TileService>();
        services.AddSingleton<TileJobs>();
        services.AddSingleton<TileWorker>();
        return services.BuildServiceProvider();
    }

    private static async Task<(string Drawing, string File)> UploadedAsync(ServiceProvider sp, string user, byte[] bytes, string name)
    {
        var drawing = await CreateAsync(sp);
        var (committed, _) = await UploadAsync(sp, user, drawing, bytes, name);
        committed.Succeeded.Should().BeTrue(committed.Error);
        return (drawing, FileId(committed));
    }

    private static Task<IResult> Ensure(ServiceProvider sp, string drawing, string file, int page = 1)
        => In(sp, s => s.GetRequiredService<TileService>().EnsureAsync(drawing, file, page, default));

    private static async Task<JsonElement> Manifest(ServiceProvider sp, string drawing, string file, int page = 1)
    {
        var result = await In(sp, s => s.GetRequiredService<TileService>().GetManifestAsync(drawing, file, page, default));
        Status(result).Should().Be(200);
        return Body(result);
    }

    /// <summary>Runs the queued job as the worker would, and takes it off the queue.</summary>
    private static async Task RunAsync(ServiceProvider sp, string drawing, string file, int page = 1)
    {
        var job = new TileJob(drawing, file, page);
        await sp.GetRequiredService<TileWorker>().RunAsync(job, sp, default);
        sp.GetRequiredService<TileJobs>().Done(job);
    }

    private static async Task<(int Status, byte[] Body, IHeaderDictionary Headers)> TileAsync(ServiceProvider sp, string drawing, string file, int level, int x, int y, int page = 1)
    {
        using var scope = sp.CreateScope();
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        context.Response.Body = new MemoryStream();
        var result = await scope.ServiceProvider.GetRequiredService<TileService>().GetTileAsync(drawing, file, page, level, x, y, context);
        await result.ExecuteAsync(context);
        return (context.Response.StatusCode, ((MemoryStream)context.Response.Body).ToArray(), context.Response.Headers);
    }

    [Fact]
    public async Task A_jpeg_is_queued_made_by_rows_served_and_made_again_when_a_tile_is_gone()
    {
        var sp = Container("users/1");
        var (drawing, file) = await UploadedAsync(sp, "users/1", TestPictures.Jpeg(1300, 700), "scan.jpg");

        (await Manifest(sp, drawing, file)).GetProperty("state").GetString().Should().Be("none");
        var queued = Body(await Ensure(sp, drawing, file));
        queued.GetProperty("state").GetString().Should().Be("queued");
        sp.GetRequiredService<TileJobs>().IsActive(new TileJob(drawing, file, 1)).Should().BeTrue();

        await RunAsync(sp, drawing, file);
        var ready = await Manifest(sp, drawing, file);
        ready.GetProperty("state").GetString().Should().Be("ready");
        ready.GetProperty("progress").GetDouble().Should().Be(1);
        ready.GetProperty("rows").GetInt32().Should().Be(700);
        ready.GetProperty("width").GetInt32().Should().Be(1300);
        ready.GetProperty("tilesWritten").GetInt32().Should().Be(ready.GetProperty("tilesTotal").GetInt32());
        ready.GetProperty("levels").GetArrayLength().Should().BeGreaterThan(2);
        ready.GetProperty("orientation").GetInt32().Should().Be(1);

        var tile = await TileAsync(sp, drawing, file, 0, 0, 0);
        tile.Status.Should().Be(200);
        tile.Headers.ContentType.ToString().Should().Be("image/webp");
        System.Text.Encoding.ASCII.GetString(tile.Body, 0, 4).Should().Be("RIFF");
        (await TileAsync(sp, drawing, file, 0, 9, 9)).Status.Should().Be(404);

        // "Asking for a gone tile makes them again."
        File.Delete(sp.GetRequiredService<TileStore>().TilePath(drawing, file, 1, 0, 0, 0));
        var again = await TileAsync(sp, drawing, file, 0, 0, 0);
        again.Status.Should().Be(202);
        again.Headers["Retry-After"].ToString().Should().Be("2");
        sp.GetRequiredService<TileJobs>().IsActive(new TileJob(drawing, file, 1)).Should().BeTrue();
        sp.GetRequiredService<TileJobs>().Done(new TileJob(drawing, file, 1));
        await RunAsync(sp, drawing, file);
        (await TileAsync(sp, drawing, file, 0, 0, 0)).Status.Should().Be(200);
    }

    [Fact]
    public async Task The_manifest_says_it_is_running_with_its_size_while_the_job_writes()
    {
        var disk = new FakeDisk();
        var sp = Container("users/1", disk);
        var (drawing, file) = await UploadedAsync(sp, "users/1", TestPictures.Jpeg(1300, 700), "scan.jpg");
        JsonElement? during = null;
        // The disk is asked as the first tile is written (the third time: the request's room, the job's room, the tile): the job is in the middle of its work.
        disk.OnCall = n =>
        {
            if (n == 3) during = Manifest(sp, drawing, file).GetAwaiter().GetResult();
        };
        await Ensure(sp, drawing, file);
        await RunAsync(sp, drawing, file);

        during.Should().NotBeNull();
        during!.Value.GetProperty("state").GetString().Should().Be("running");
        during.Value.GetProperty("rows").GetInt32().Should().Be(700);
        during.Value.GetProperty("tilesTotal").GetInt32().Should().BeGreaterThan(0);
    }

    [Fact]
    public async Task A_job_cut_off_by_a_restart_starts_again_from_its_manifest()
    {
        var sp = Container("users/1");
        var (drawing, file) = await UploadedAsync(sp, "users/1", TestPictures.Jpeg(1300, 700), "scan.jpg");
        var tiles = sp.GetRequiredService<TileStore>();
        // What a stopped process left: a running manifest, a part of the rows read, a stray tile.
        tiles.WriteManifest(drawing, file, new TileManifest { State = TileStates.Running, Page = 1, Rows = 700, RowsRead = 300, Width = 1300, Height = 700 });
        await tiles.WriteTileAsync(drawing, file, 1, new TileId(0, 0, 0), new byte[] { 1, 2, 3 }, default);
        tiles.Interrupted().Should().ContainSingle().Which.Should().Be((drawing, file, 1));

        var worker = sp.GetRequiredService<TileWorker>();
        await worker.StartAsync(default);
        try
        {
            var watch = Stopwatch.StartNew();
            while (tiles.ReadManifest(drawing, file, 1)?.State != TileStates.Ready)
            {
                watch.Elapsed.Should().BeLessThan(TimeSpan.FromSeconds(60), "the restarted job finishes");
                await Task.Delay(100);
            }
        }
        finally
        {
            await worker.StopAsync(default);
        }
        (await TileAsync(sp, drawing, file, 0, 0, 0)).Body.Length.Should().BeGreaterThan(3, "the stray tile was replaced");
    }

    [Fact]
    public async Task A_low_disk_starts_nothing_and_says_so_and_a_disk_that_fills_up_ends_the_job_cleanly()
    {
        var low = new FakeDisk { Free = 100 };
        var sp = Container("users/1", low, o => o.MinFreeBytes = 1000);
        var (drawing, file) = await UploadedAsync(sp, "users/1", TestPictures.Jpeg(1300, 700), "scan.jpg");
        var refused = await Ensure(sp, drawing, file);
        Status(refused).Should().Be(503);
        Code(refused).Should().Be("tiles.disk");
        sp.GetRequiredService<TileStore>().ReadManifest(drawing, file, 1).Should().BeNull();
        (await TileAsync(sp, drawing, file, 0, 0, 0)).Status.Should().Be(503);

        // Room at the start, none by the first tile.
        var fills = new FakeDisk();
        fills.OnCall = n => fills.Free = n >= 2 ? 0 : long.MaxValue / 2;
        var filling = Container("users/1", fills, o => o.MinFreeBytes = 10);
        var (drawing2, file2) = await UploadedAsync(filling, "users/1", TestPictures.Jpeg(1300, 700), "scan.jpg");
        await RunAsync(filling, drawing2, file2);
        var manifest = filling.GetRequiredService<TileStore>().ReadManifest(drawing2, file2, 1)!;
        manifest.State.Should().Be(TileStates.NoSpace);
        System.IO.Directory.Exists(Path.Combine(filling.GetRequiredService<TileStore>().PageDir(drawing2, file2, 1), "0")).Should().BeFalse("its tiles went");
    }

    [Fact]
    public async Task Tiles_of_a_drawing_not_opened_for_thirty_days_are_deleted_and_opening_it_keeps_them()
    {
        var sp = Container("users/1");
        var tiles = sp.GetRequiredService<TileStore>();
        string Fresh() => Guid.NewGuid().ToString();
        var file = Guid.NewGuid().ToString("N");
        var (old, recent, reopened) = (Fresh(), Fresh(), Fresh());
        foreach (var key in new[] { old, recent, reopened })
            await tiles.WriteTileAsync(key, file, 1, new TileId(0, 0, 0), new byte[] { 1 }, default);
        void Mark(string key, int daysAgo)
        {
            var marker = Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(tiles.PageDir(key, file, 1)))!, ".opened");
            File.WriteAllBytes(marker, []);
            File.SetLastWriteTimeUtc(marker, DateTime.UtcNow.AddDays(-daysAgo));
        }
        Mark(old, 31);
        Mark(recent, 29);
        Mark(reopened, 40);
        tiles.Touch(reopened);

        tiles.Sweep(DateTime.UtcNow, workIdle: false).Should().Be(1);
        System.IO.Directory.Exists(tiles.PageDir(old, file, 1)).Should().BeFalse();
        System.IO.Directory.Exists(tiles.PageDir(recent, file, 1)).Should().BeTrue();
        System.IO.Directory.Exists(tiles.PageDir(reopened, file, 1)).Should().BeTrue();
    }

    [Fact]
    public async Task A_file_deleted_while_its_job_runs_or_waits_leaves_no_tiles_and_no_manifest()
    {
        var disk = new FakeDisk();
        var sp = Container("users/1", disk);
        var tiles = sp.GetRequiredService<TileStore>();
        var (drawing, file) = await UploadedAsync(sp, "users/1", TestPictures.Jpeg(1300, 700), "scan.jpg");
        await Ensure(sp, drawing, file);
        // Deleted as the first tile is written (the disk is asked the third time: the request, the job, the tile).
        disk.OnCall = n =>
        {
            if (n == 3) tiles.DeleteFile(drawing, file);
        };
        await RunAsync(sp, drawing, file);
        tiles.ReadManifest(drawing, file, 1).Should().BeNull();
        System.IO.Directory.Exists(Path.Combine(tiles.PageDir(drawing, file, 1), "0")).Should().BeFalse();

        // Deleted while it waited.
        disk.OnCall = null;
        var (drawing2, file2) = await UploadedAsync(sp, "users/1", TestPictures.Jpeg(1300, 700), "scan.jpg");
        await Ensure(sp, drawing2, file2);
        Status(await In(sp, s => s.GetRequiredService<DrawingFileService>().DeleteAsync(drawing2, file2, default))).Should().Be(204);
        await RunAsync(sp, drawing2, file2);
        tiles.ReadManifest(drawing2, file2, 1).Should().BeNull();
    }

    [Fact]
    public async Task A_pdf_page_that_is_one_jpeg_or_one_g4_picture_is_tiled_and_another_page_is_not_there()
    {
        var sp = Container("users/1");
        var (drawing, jpegPdf) = await UploadedAsync(sp, "users/1", TestPictures.PdfOfJpeg(1300, 700), "scan.pdf");
        await Ensure(sp, drawing, jpegPdf);
        await RunAsync(sp, drawing, jpegPdf);
        var jpeg = await Manifest(sp, drawing, jpegPdf);
        jpeg.GetProperty("state").GetString().Should().Be("ready", jpeg.ToString());
        jpeg.GetProperty("width").GetInt32().Should().Be(1300);
        jpeg.GetProperty("placement").ValueKind.Should().Be(JsonValueKind.Object);
        jpeg.GetProperty("pages").GetInt32().Should().Be(1);
        (await TileAsync(sp, drawing, jpegPdf, 0, 0, 0)).Status.Should().Be(200);

        var (committed, _) = await UploadAsync(sp, "users/1", drawing, TestPictures.PdfOfG4(1100, 900), "g4.pdf");
        var g4Pdf = FileId(committed);
        await Ensure(sp, drawing, g4Pdf);
        await RunAsync(sp, drawing, g4Pdf);
        var g4 = await Manifest(sp, drawing, g4Pdf);
        g4.GetProperty("state").GetString().Should().Be("ready", g4.ToString());
        g4.GetProperty("height").GetInt32().Should().Be(900);
        (await TileAsync(sp, drawing, g4Pdf, 0, 0, 0)).Status.Should().Be(200);

        await Ensure(sp, drawing, jpegPdf, page: 2);
        await RunAsync(sp, drawing, jpegPdf, page: 2);
        (await Manifest(sp, drawing, jpegPdf, page: 2)).GetProperty("state").GetString().Should().Be("nosuchpage");
    }

    [Fact]
    public async Task A_g4_tiff_is_tiled_by_rows()
    {
        var sp = Container("users/1");
        var (drawing, file) = await UploadedAsync(sp, "users/1", TestPictures.G4(1200, 800).Tiff, "scan.tif");
        await Ensure(sp, drawing, file);
        await RunAsync(sp, drawing, file);
        var manifest = await Manifest(sp, drawing, file);
        manifest.GetProperty("state").GetString().Should().Be("ready", manifest.ToString());
        manifest.GetProperty("rows").GetInt32().Should().Be(800);
        (await TileAsync(sp, drawing, file, 0, 1, 1)).Status.Should().Be(200);
    }

    [Fact]
    public async Task A_progressive_jpeg_is_read_within_the_coefficient_cap_and_refused_above_it()
    {
        var sp = Container("users/1");
        var (drawing, file) = await UploadedAsync(sp, "users/1", TestPictures.ProgressiveJpeg(1300, 700), "phone.jpg");
        await Ensure(sp, drawing, file);
        await RunAsync(sp, drawing, file);
        (await Manifest(sp, drawing, file)).GetProperty("state").GetString().Should().Be("ready");

        var big = TestPictures.ProgressiveJpeg(2000, 1500);
        var thrown = () => JpegRowSource.Open(new MemoryStream(big), 100_000_000, maxProgressiveBytes: 1_000_000);
        thrown.Should().Throw<TileSourceException>().Which.Unsupported.Should().BeTrue();

        // What it costs: 3000 x 2000 pixels in 4:2:0 is 18 MB of coefficients (3 bytes a pixel), and the whole open and read stays under 48 MB.
        var six = TestPictures.ProgressiveJpeg(3000, 2000);
        var before = GC.GetAllocatedBytesForCurrentThread();
        using (var source = JpegRowSource.Open(new MemoryStream(six), 100_000_000))
        {
            var row = new byte[source.Width * source.Channels];
            while (source.ReadRow(row))
            {
            }
        }
        (GC.GetAllocatedBytesForCurrentThread() - before).Should().BeLessThan(48L * 1024 * 1024);
    }

    [Fact]
    public async Task The_orientation_a_camera_wrote_is_in_the_manifest_and_the_tiles_stay_as_stored()
    {
        var jpeg = TestPictures.WithOrientation(TestPictures.Jpeg(1300, 700), 6);
        ImageHeader.Read(new MemoryStream(jpeg))!.Orientation.Should().Be(6);
        ImageHeader.Read(new MemoryStream(TestPictures.Jpeg(100, 50)))!.Orientation.Should().Be(1);

        var sp = Container("users/1");
        var (drawing, file) = await UploadedAsync(sp, "users/1", jpeg, "phone.jpg");
        await Ensure(sp, drawing, file);
        await RunAsync(sp, drawing, file);
        var manifest = await Manifest(sp, drawing, file);
        manifest.GetProperty("orientation").GetInt32().Should().Be(6);
        manifest.GetProperty("width").GetInt32().Should().Be(1300, "the size is as stored");
    }

    [Fact]
    public async Task Headers_with_hostile_sizes_are_refused_before_any_row_is_read()
    {
        // A JPEG whose header claims 900 megapixels: over the tile job's cap (700 MP), under the upload's (1000 MP).
        var sp = Container("users/1");
        var (drawing, file) = await UploadedAsync(sp, "users/1", TestPictures.JpegClaiming(TestPictures.Jpeg(100, 100), 30000, 30000), "bomb.jpg");
        await Ensure(sp, drawing, file);
        var watch = Stopwatch.StartNew();
        await RunAsync(sp, drawing, file);
        watch.Elapsed.Should().BeLessThan(TimeSpan.FromSeconds(10));
        (await Manifest(sp, drawing, file)).GetProperty("state").GetString().Should().Be("toolarge");
        System.IO.Directory.Exists(Path.Combine(sp.GetRequiredService<TileStore>().PageDir(drawing, file, 1), "0")).Should().BeFalse();

        // A PNG that claims 10 billion pixels; and one whose data chunk claims 4 GB and holds a few bytes.
        var png = () => ImageRowSources.Open(new MemoryStream(TestPictures.HostilePng(100_000, 100_000, 5)), 700_000_000);
        png.Should().Throw<TileSourceException>();
        var chunk = () =>
        {
            using var source = ImageRowSources.Open(new MemoryStream(TestPictures.HostilePng(100, 100, 4_000_000_000)), 700_000_000);
            var row = new byte[source.Width * source.Channels];
            while (source.ReadRow(row))
            {
            }
        };
        var error = chunk.Should().Throw<Exception>().Which;
        (error is TileSourceException or InvalidDataException or EndOfStreamException or IOException).Should().BeTrue(error.GetType().Name);

        // A PDF whose picture stream claims 99 GB: the job ends in a state, and does not try to read it.
        var (pdfDrawing, pdf) = await UploadedAsync(sp, "users/1", TestPictures.PdfOfJpeg(1300, 700, "99999999999"), "bomb.pdf");
        await Ensure(sp, pdfDrawing, pdf);
        await RunAsync(sp, pdfDrawing, pdf);
        var ended = (await Manifest(sp, pdfDrawing, pdf)).GetProperty("state").GetString();
        new[] { "ready", "failed", "unsupported", "notapicture", "toolarge" }.Should().Contain(ended);
    }

    [Fact]
    public async Task A_second_account_cannot_ask_for_a_file_its_tiles_or_make_them()
    {
        var owner = Container("users/1");
        var other = Container("users/2");
        var (drawing, file) = await UploadedAsync(owner, "users/1", TestPictures.Jpeg(1300, 700), "scan.jpg");
        await Ensure(owner, drawing, file);
        await RunAsync(owner, drawing, file);

        Status(await In(other, s => s.GetRequiredService<TileService>().GetManifestAsync(drawing, file, 1, default))).Should().Be(404);
        Status(await Ensure(other, drawing, file)).Should().Be(404);
        (await TileAsync(other, drawing, file, 0, 0, 0)).Status.Should().Be(404);
        Status(await In(other, s => s.GetRequiredService<DrawingFileService>().DownloadAsync(drawing, file, default))).Should().Be(404);
        (await TileAsync(owner, drawing, file, 0, 0, 0)).Status.Should().Be(200);
    }

    [Fact]
    public void Without_a_configured_folder_the_tiles_go_to_a_temporary_one()
    {
        var store = new TileStore(Microsoft.Extensions.Options.Options.Create(new MercatorTileOptions { Root = null }), new FakeDisk());
        store.Root.Should().StartWith(Path.GetFullPath(Path.GetTempPath()));
        store.Root.Should().EndWith("mercator-tiles");
    }
}
