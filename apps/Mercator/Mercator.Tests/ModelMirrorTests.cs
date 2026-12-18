using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using Mercator.Endpoints;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Mercator.Tests;

/// <summary>
/// The 3D-model mirror (#876, D29): the first boot's fetch of LibrePCB's and KiCad's standard families' models, a KiCad model's fetch on
/// first use, the check of every file, a full disk, and a folder that cannot be used. The "downloads" are made here.
/// </summary>
public sealed class ModelMirrorTests : IDisposable
{
    private const string ArchiveUrl = "https://example.invalid/base.zip";
    private const string KicadRaw = "https://example.invalid/kicad/{path}";

    private sealed class FakeDownloader : IModelDownloader
    {
        public Dictionary<string, byte[]> Files { get; } = [];
        public List<string> Requests { get; } = [];

        public Task DownloadAsync(string url, string file, CancellationToken cancellationToken)
        {
            Requests.Add(url);
            if (!Files.TryGetValue(url, out var bytes)) throw new HttpRequestException("404 " + url);
            File.WriteAllBytes(file, bytes);
            return Task.CompletedTask;
        }
    }

    private sealed class FakeDisk : ITileDisk
    {
        public long Free { get; set; } = long.MaxValue / 2;
        public long FreeBytes(string path) => Free;
    }

    private readonly string folder = Path.Combine(Path.GetTempPath(), "mercator-model-tests-" + Guid.NewGuid().ToString("N"));
    private readonly byte[] libreModel = "ISO-10303-21; librepcb model"u8.ToArray();
    private readonly byte[] kicadEager = "ISO-10303-21; kicad eager model"u8.ToArray();
    private readonly byte[] kicadLazy = "ISO-10303-21; kicad lazy model"u8.ToArray();
    private readonly FakeDownloader downloader = new();
    private readonly FakeDisk disk = new();

    public void Dispose()
    {
        try { Directory.Delete(folder, recursive: true); } catch (IOException) { }
    }

    private static string Sha256(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    private static string Blob(byte[] bytes) => Convert.ToHexStringLower(SHA1.HashData(System.Text.Encoding.ASCII.GetBytes($"blob {bytes.Length}\0").Concat(bytes).ToArray()));

    private (ModelStore Store, ModelMirror Mirror, string Libre, string Eager, string Lazy) Build(string? root = null, Action<MercatorModelOptions>? configure = null)
    {
        var packs = Path.Combine(folder, "packs");
        Directory.CreateDirectory(packs);

        // LibrePCB's archive, zipped with GitHub's one top folder, and its content hash as the pack build computes it.
        var archive = Path.Combine(folder, "base.zip");
        using (var zip = ZipFile.Open(archive, ZipArchiveMode.Create))
        {
            foreach (var (name, bytes) in new[] { ("top/pkg/p1/m1.step", libreModel), ("top/library.lp", "(librepcb_library x)"u8.ToArray()) })
            {
                using var stream = zip.CreateEntry(name).Open();
                stream.Write(bytes);
            }
        }

        downloader.Files[ArchiveUrl] = File.ReadAllBytes(archive);
        downloader.Files["https://example.invalid/kicad/Test_SMD.3dshapes/E.step"] = kicadEager;
        downloader.Files["https://example.invalid/kicad/Test_SMD.3dshapes/L.step"] = kicadLazy;

        var libre = Sha256(libreModel);
        var eager = Blob(kicadEager);
        var lazy = Blob(kicadLazy);
        var manifest = new MirrorManifest
        {
            KicadCommit = "c",
            KicadRaw = KicadRaw,
            Archives = [new MirrorArchive("Base", ArchiveUrl, ModelMirror.ContentHash(archive))],
            Models =
            [
                new MirrorModel(libre, "librepcb", "Base", "pkg/p1/m1.step", libreModel.Length, true),
                new MirrorModel(eager, "kicad", "", "Test_SMD.3dshapes/E.step", 0, true),
                new MirrorModel(lazy, "kicad", "", "Test_SMD.3dshapes/L.step", 0, false),
            ],
        };
        using (var file = File.Create(Path.Combine(packs, "models.json.gz")))
        using (var gzip = new GZipStream(file, CompressionLevel.Fastest))
            JsonSerializer.Serialize(gzip, manifest, new JsonSerializerOptions(JsonSerializerDefaults.Web));

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<ITileDisk>(disk);
        services.AddSingleton<IModelDownloader>(downloader);
        services.Configure<MercatorPcbPacks>(options => options.Folder = packs);
        services.Configure<MercatorModelOptions>(options =>
        {
            options.Root = root ?? Path.Combine(folder, "models");
            options.MinFreeBytes = 1000;
            configure?.Invoke(options);
        });
        services.AddSingleton<ModelCatalogue>();
        services.AddSingleton<ModelStore>();
        services.AddSingleton<ModelMirror>();
        var provider = services.BuildServiceProvider();
        return (provider.GetRequiredService<ModelStore>(), provider.GetRequiredService<ModelMirror>(), libre, eager, lazy);
    }

    [Fact]
    public async Task The_first_boot_fetches_librepcbs_models_and_kicads_standard_ones_and_leaves_the_rest_for_first_use()
    {
        var (store, mirror, libre, eager, lazy) = Build();
        store.Prepare().Should().BeTrue();
        store.StateOf(libre).Should().Be(ModelState.Downloading, "the first boot has not run yet");
        store.StateOf(eager).Should().Be(ModelState.Downloading);

        await mirror.RunEagerAsync(default);
        store.EagerFinished();

        store.StateOf(libre).Should().Be(ModelState.Ready);
        store.StateOf(eager).Should().Be(ModelState.Ready);
        File.ReadAllBytes(store.PathOf(libre)!).Should().Equal(libreModel);
        File.ReadAllBytes(store.PathOf(eager)!).Should().Equal(kicadEager);
        File.Exists(store.PathOf(lazy)!).Should().BeFalse("a KiCad model outside the standard families waits for its first request");
        downloader.Requests.Should().NotContain(url => url.EndsWith("L.step"));
    }

    [Fact]
    public async Task A_kicad_model_is_queued_by_its_first_request_and_stored_once_fetched()
    {
        var (store, mirror, _, _, lazy) = Build();
        store.Prepare();
        await mirror.RunEagerAsync(default);
        store.EagerFinished();

        store.StateOf(lazy).Should().Be(ModelState.Downloading);
        store.LazyReader.TryRead(out var queued).Should().BeTrue();
        queued.Should().Be(lazy);

        await mirror.FetchOneAsync(queued!, default);

        store.StateOf(lazy).Should().Be(ModelState.Ready);
        File.ReadAllBytes(store.PathOf(lazy)!).Should().Equal(kicadLazy);
    }

    // Asking is what fetches a KiCad model, so a caller without a sign-in is refused before the mirror is asked.
    [Fact]
    public async Task An_anonymous_request_gets_401_and_fetches_nothing()
    {
        var (store, mirror, libre, _, lazy) = Build();
        store.Prepare();
        await mirror.RunEagerAsync(default);
        store.EagerFinished();

        Task<IResult> Ask(string? user, string id) =>
            new GetModelEndpoint(store, new DrawingFileFlowTests.User(user)) { Id = id }.HandleAsync(new DefaultHttpContext());

        (await Ask(null, lazy)).Should().BeOfType<UnauthorizedHttpResult>();
        (await Ask(null, libre)).Should().BeOfType<UnauthorizedHttpResult>();
        store.LazyReader.TryRead(out _).Should().BeFalse("nobody signed in asked for it");

        (await Ask("users/alice", libre)).Should().BeOfType<PhysicalFileHttpResult>();
        (await Ask("users/alice", lazy)).Should().BeAssignableTo<IStatusCodeHttpResult>().Which.StatusCode.Should().Be(202);
        store.LazyReader.TryRead(out var queued).Should().BeTrue();
        queued.Should().Be(lazy);
    }

    [Fact]
    public async Task A_file_that_is_not_what_the_pin_says_is_never_stored_and_is_unavailable_until_the_retry()
    {
        var (store, mirror, _, eager, _) = Build();
        downloader.Files["https://example.invalid/kicad/Test_SMD.3dshapes/E.step"] = "tampered"u8.ToArray();
        store.Prepare();

        await mirror.RunEagerAsync(default);
        store.EagerFinished();

        File.Exists(store.PathOf(eager)!).Should().BeFalse();
        store.StateOf(eager).Should().Be(ModelState.Unavailable);
        Directory.EnumerateFiles(store.WorkRoot).Should().BeEmpty("the scratch files are deleted");
    }

    [Fact]
    public async Task A_full_disk_stops_the_downloads_and_says_so()
    {
        var (store, mirror, libre, eager, _) = Build();
        store.Prepare();
        disk.Free = 10;

        await mirror.RunEagerAsync(default);
        store.EagerFinished();

        store.StoppedReason.Should().Be("nospace");
        store.StateOf(libre).Should().Be(ModelState.Unavailable);
        store.StateOf(eager).Should().Be(ModelState.Unavailable);
        downloader.Requests.Should().BeEmpty("nothing is downloaded below the floor");
    }

    [Fact]
    public void An_id_the_packs_do_not_name_is_not_found_and_a_malformed_one_never_reaches_the_disk()
    {
        var (store, _, _, _, _) = Build();
        store.Prepare();

        store.StateOf(new string('a', 64)).Should().Be(ModelState.NotFound);
        store.StateOf("../../etc/passwd").Should().Be(ModelState.NotFound);
        store.PathOf("../x").Should().BeNull();
    }

    [Fact]
    public void A_folder_that_cannot_be_made_leaves_the_mirror_unavailable_without_throwing()
    {
        Directory.CreateDirectory(folder);
        var blocker = Path.Combine(folder, "blocker");
        File.WriteAllText(blocker, "a file where the folder should go");
        var (store, _, libre, _, _) = Build(root: Path.Combine(blocker, "models"));

        store.Prepare().Should().BeFalse();
        store.LastPrepareError.Should().NotBeNullOrEmpty();
        store.StateOf(libre).Should().Be(ModelState.Unavailable);
    }

    [Fact]
    public void Without_a_configured_folder_there_is_no_mirror()
    {
        var (store, _, libre, _, _) = Build(configure: options => options.Root = null);

        store.Root.Should().BeNull();
        store.Prepare().Should().BeFalse();
        store.StateOf(libre).Should().Be(ModelState.Unavailable);
    }
}
