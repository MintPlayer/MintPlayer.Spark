using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files;
using MintPlayer.Spark.Files.FileSystem;
using MintPlayer.Spark.Files.Scanning;
using MintPlayer.Spark.Files.Services;
using MintPlayer.Spark.Files.Staging;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Organizations;
using MintPlayer.Spark.Tests._Infrastructure;

namespace MintPlayer.Spark.Tests.Files.Stores;

/// <summary>
/// #536: Spark.Files on the database <c>SPARK_TEST_DATABASE</c> picks, with the file system store. <c>AddFiles()</c>
/// registers the uploads' table (D36); prepare, upload, commit and the claim run on the neutral session; the reconcile
/// reads the entity's file ids through its stored type (a store with a schema) or raw (RavenDB); the deferred scan's sweep
/// streams the staging collection. A store without attachments refuses the default store, naming the packages to use.
/// </summary>
public class NeutralFilesStoreTests : SparkTestDriver
{
    private const string Alice = "users/alice";
    private readonly string root = Path.Combine(Path.GetTempPath(), "spark-fs-neutral-" + Guid.NewGuid().ToString("N"));
    private SparkEndpointFactory<FiContext>? factory;

    public override async Task DisposeAsync()
    {
        if (factory is not null)
            await factory.DisposeAsync();
        await base.DisposeAsync();
        if (Directory.Exists(root))
            Directory.Delete(root, recursive: true);
    }

    private SparkEndpointFactory<FiContext> Host(Action<FilesBuilder>? configure = null) => factory ??= new SparkEndpointFactory<FiContext>(
        Database,
        [FilesTestHost.CarModel(), FilesTestHost.ServiceModel()],
        configureServices: services => services.AddSingleton<IStartupFilter, OgPrincipalStartupFilter>(),
        configureSpark: spark => spark.AddFiles(files =>
        {
            files.ConfigureOptions(o => o.MaxFileBytes = 1024 * 1024);
            (configure ?? (f => f.UseFileSystem(root)))(files);
        }),
        security: SparkTestSecurity.Permissive,
        environment: "Development");

    private ObjectFileStore FileStore => (ObjectFileStore)Host().GetService<IFileStore>();

    [Fact]
    public async Task A_claimed_file_is_stored_and_the_reconcile_keeps_it_but_removes_an_orphan()
    {
        var token = await StageAsync("scan.pdf");
        var (status, body) = await PostJsonAsync("/spark/po/create", Wire.Typed(FilesTestHost.CarTypeId, new
        {
            persistentObject = new
            {
                name = "FiCar",
                objectTypeId = FilesTestHost.CarTypeId.ToString(),
                attributes = new object[]
                {
                    new { name = "Name", value = "Golf", isValueChanged = true },
                    new { name = "Document", value = new { uploadToken = token }, isValueChanged = true },
                },
            },
        }, null));
        status.Should().Be(HttpStatusCode.Created, body.ToString());
        var id = body.GetProperty("result").GetProperty("id").GetString()!;

        FiCar? car;
        using (var session = Host().GetService<ISparkStore>().OpenSession())
            car = await session.LoadAsync<FiCar>(id);
        var held = FileStore.EntityKey(id, car!.Document!.FileId);
        // An attribute's file the car no longer holds (a replaced upload): its id is minted as an upload's is.
        var orphan = FileStore.EntityKey(id, Guid.NewGuid().ToString("N"));
        await FileStore.WriteAsync(orphan, new MemoryStream([7]), null, CancellationToken.None);
        foreach (var key in new[] { held, orphan })
            Backdate(key);

        var deleted = await Host().GetService<FilesReconciler>().ReconcileAsync(CancellationToken.None);

        deleted.Should().Equal(orphan);
        await using var stream = await FileStore.OpenReadAsync(held, CancellationToken.None);
        (stream is not null).Should().BeTrue("the car holds the file");
    }

    /// <summary>
    /// #756 M7: an object server code writes with <see cref="ISparkEntityFiles"/> (a report's PDF, a drawing cell's
    /// records) is named by the app, and no attribute holds it. The reconcile keeps it while its entity exists, and removes
    /// it once the entity is gone: what a delete, or a save that failed after the write, leaves behind.
    /// </summary>
    [Fact]
    public async Task The_reconcile_keeps_an_entitys_own_objects_while_it_exists_and_removes_a_gone_entitys()
    {
        var car = new FiCar { Name = "Golf" };
        using (var session = Host().GetService<ISparkStore>().OpenSession())
        {
            await session.StoreAsync(car);
            await session.SaveChangesAsync();
        }
        using (var session = Host().GetService<ISparkStore>().OpenSession())
        {
            await Host().GetService<ISparkEntityFiles>().StoreAsync(session, car.Id!, "report.pdf", new MemoryStream([1, 2, 3]), "application/pdf", CancellationToken.None);
            await session.SaveChangesAsync();
        }
        var own = FileStore.EntityKey(car.Id!, "report.pdf");
        var gone = FileStore.EntityKey(car.Id! + "-gone", "report.pdf");
        await FileStore.WriteAsync(gone, new MemoryStream([7]), null, CancellationToken.None);
        foreach (var key in new[] { own, gone })
            Backdate(key);

        var deleted = await Host().GetService<FilesReconciler>().ReconcileAsync(CancellationToken.None);

        deleted.Should().Equal(gone);
        await using var stream = await FileStore.OpenReadAsync(own, CancellationToken.None);
        (stream is not null).Should().BeTrue("the car exists, and the object is its own");
    }

    /// <summary>
    /// #756 M7: on a store that does not join the save, an entity's object changes only when the save commits. Its new
    /// bytes wait under a pending name and move after the commit (<see cref="ISparkSession.AfterSaveChanges"/>), so a save
    /// that loses to another leaves the object as readers saw it, and the reconcile removes the pending bytes after its
    /// grace. A delete runs after the commit too.
    /// </summary>
    [Fact]
    public async Task An_entitys_object_changes_only_when_its_save_commits()
    {
        var store = Host().GetService<ISparkStore>();
        var files = Host().GetService<ISparkEntityFiles>();
        var car = new FiCar { Name = "Golf" };
        using (var session = store.OpenSession())
        {
            await session.StoreAsync(car);
            await session.SaveChangesAsync();
        }
        var key = FileStore.EntityKey(car.Id!, "report.pdf");
        using (var session = store.OpenSession())
        {
            await files.StoreAsync(session, car.Id!, "report.pdf", new MemoryStream([1]), "application/pdf", CancellationToken.None);
            (await ReadAsync(key)).Should().BeNull();
            await session.SaveChangesAsync();
        }
        (await ReadAsync(key)).Should().Equal(new byte[] { 1 });

        using (var loser = store.OpenSession())
        {
            loser.OptimisticConcurrency = true;
            var mine = await loser.LoadAsync<FiCar>(car.Id!);
            using (var winner = store.OpenSession())
            {
                (await winner.LoadAsync<FiCar>(car.Id!))!.Name = "Polo";
                await winner.SaveChangesAsync();
            }
            mine!.Name = "Passat";
            await files.StoreAsync(loser, car.Id!, "report.pdf", new MemoryStream([2]), "application/pdf", CancellationToken.None);
            var save = () => loser.SaveChangesAsync();
            await save.Should().ThrowAsync<SparkStoreConcurrencyException>();
        }
        (await ReadAsync(key)).Should().Equal(new byte[] { 1 });

        var objects = await KeysAsync(FileStore.EntityPrefix(car.Id!));
        objects.Should().HaveCount(2);
        foreach (var o in objects)
            Backdate(o);
        var deleted = await Host().GetService<FilesReconciler>().ReconcileAsync(CancellationToken.None);
        deleted.Should().Equal(objects.Single(o => o != key));

        using (var session = store.OpenSession())
        {
            await files.DeleteAsync(session, car.Id!, "report.pdf", CancellationToken.None);
            (await ReadAsync(key)).Should().Equal(new byte[] { 1 });
            await session.SaveChangesAsync();
        }
        (await ReadAsync(key)).Should().BeNull();
    }

    private void Backdate(string key)
        => File.SetLastWriteTimeUtc(Path.Combine(root, key.Replace('/', Path.DirectorySeparatorChar)), DateTime.UtcNow.AddDays(-1));

    private async Task<byte[]?> ReadAsync(string key)
    {
        await using var stream = await FileStore.OpenReadAsync(key, CancellationToken.None);
        if (stream is null)
            return null;
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer);
        return buffer.ToArray();
    }

    private async Task<string[]> KeysAsync(string prefix)
    {
        var keys = new List<string>();
        await foreach (var item in FileStore.ListAsync(prefix, CancellationToken.None))
            keys.Add(item.Key);
        return [.. keys];
    }

    [Fact]
    public async Task The_deferred_sweep_queues_a_committed_upload_that_waits_for_its_scan()
    {
        var token = Guid.NewGuid().ToString("N");
        using (var session = Host().GetService<ISparkStore>().OpenSession())
        {
            await session.StoreAsync(new SparkFileUpload
            {
                Id = SparkFileUpload.IdFor(token),
                Token = token,
                UserId = Alice,
                EntityTypeId = FilesTestHost.CarTypeId,
                Attribute = "Document",
                State = SparkFileUploadState.Committed,
                ScanStatus = SparkFileScanStatus.Pending,
                FileName = "scan.pdf",
                ExpiresAtUtc = DateTime.UtcNow.AddHours(1),
            }, SparkFileUpload.IdFor(token).Value);
            await session.SaveChangesAsync();
        }

        (await Host().GetService<DeferredFileScanner>().SweepAsync(CancellationToken.None)).Should().Be(1);
    }

    [Fact]
    public void Without_a_file_store_only_RavenDB_has_a_default()
    {
        if (Database.ProviderName == SparkStoreProviders.RavenDb)
        {
            Host(_ => { }).GetService<IFileStore>().Should().BeOfType<RavenAttachmentFileStore>();
            return;
        }
        // The host refuses to start: its startup check resolves the store.
        var act = () => Host(_ => { });
        act.Should().Throw<InvalidOperationException>().WithMessage("*has none: choose a file store*UseFileSystem*");
    }

    private async Task<string> StageAsync(string fixture)
    {
        var bytes = FileSnifferTests.Fixture(fixture);
        var (status, body) = await PostJsonAsync("/spark/files/prepare", new
        {
            objectTypeId = FilesTestHost.CarTypeId,
            attribute = "Document",
            id = (string?)null,
            files = new[] { new { fileName = fixture, length = (long)bytes.Length } },
        });
        status.Should().Be(HttpStatusCode.OK, body.ToString());
        var token = body.GetProperty("files")[0].GetProperty("token").GetString()!;

        using (var client = Host().CreateClient())
        {
            var (cookie, xsrf) = await OrganizationsTestHost.MintAsync(client, Alice);
            var file = new ByteArrayContent(bytes);
            file.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/octet-stream");
            var form = new MultipartFormDataContent { { new StringContent(token), "token" }, { file, "file", fixture } };
            var request = new HttpRequestMessage(HttpMethod.Post, "/spark/files/upload") { Content = form };
            request.Headers.Add("Cookie", cookie);
            request.Headers.Add("X-XSRF-TOKEN", xsrf);
            request.Headers.Add(OgPrincipalStartupFilter.Header, Alice);
            using var upload = await client.SendAsync(request);
            upload.StatusCode.Should().Be(HttpStatusCode.NoContent, await upload.Content.ReadAsStringAsync());
        }

        (status, body) = await PostJsonAsync("/spark/files/commit", new { tokens = new[] { token } });
        status.Should().Be(HttpStatusCode.OK, body.ToString());
        return token;
    }

    private async Task<(HttpStatusCode Status, JsonElement Body)> PostJsonAsync(string url, object payload)
    {
        using var client = Host().CreateClient();
        var (cookie, xsrf) = await OrganizationsTestHost.MintAsync(client, Alice);
        var request = new HttpRequestMessage(HttpMethod.Post, url) { Content = JsonContent.Create(payload) };
        request.Headers.Add("Cookie", cookie);
        request.Headers.Add("X-XSRF-TOKEN", xsrf);
        request.Headers.Add(OgPrincipalStartupFilter.Header, Alice);
        var response = await client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, string.IsNullOrWhiteSpace(text) ? default : JsonDocument.Parse(text).RootElement.Clone());
    }
}
