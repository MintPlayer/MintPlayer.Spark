using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Mercator.Actions;
using Mercator.CustomActions;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Retry;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.EditorHosting;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.Queries;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;
using Raven.Client.Documents.Operations.Indexes;

namespace Mercator.Tests;

/// <summary>
/// The drawing API at the service level (docs/mercator_PRD.md Stage 0, S3, D32, D33, D34): ownership, saves of records by
/// handle into head chunks and cells, version conflicts, chunk splitting, the storage quota, and the import as an upload
/// session (its handler: parts under a generation, the commit's swap, the abort), on the store SPARK_TEST_DATABASE names (#756 M7).
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class DrawingServiceTests : MercatorTest
{
    private sealed class User(string? id) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>([]);
    }

    private sealed class Disk(long free) : ITileDisk
    {
        public long FreeBytes(string path) => free;
    }

    private ServiceProvider Container(User user, Action<MercatorQuotas>? quotas = null, HeldRights? rights = null, ITileDisk? disk = null)
    {
        var services = new ServiceCollection();
        AddAppStore(services);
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
        AddTiles(services, disk: disk);
        services.AddScoped<FolderService>();
        services.AddScoped<DrawingUploadHandler>();
        // DrawingActions' base takes a mapper; the quota hook never uses it.
        services.AddScoped(_ => DispatchProxy.Create<IEntityMapper, Unused>());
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

    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement.Clone();

    /// <summary>The <paramref name="n"/>th handle (from 0) whose chunk is <paramref name="chunk"/>, at its depth.</summary>
    private static string Handle(string chunk, int n)
    {
        for (var handle = 1L; ; handle++)
        {
            var text = handle.ToString("X");
            if (DrawingService.ChunkKeyOf(text, chunk.Length) == chunk && n-- == 0) return text;
        }
    }

    private const string PointJson = """{"$t":"Point","location":{"$t":"XYZ","x":1,"y":2,"z":0}}""";

    private static DrawingOp Upsert(string handle, string json = PointJson) => new("upsert", handle, null, Json(json));

    /// <summary>An upsert of an entity into the cell <paramref name="cell"/>.</summary>
    private static DrawingOp UpsertIn(string cell, string handle, string json = PointJson) => new("upsert", handle, cell, Json(json));

    private async Task<string> CreateAsync(ServiceProvider sp)
    {
        var result = await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Plan", null, null, null), default));
        Status(result).Should().Be(200);
        return Body(result).GetProperty("key").GetString()!;
    }

    private static async Task<IResult> ApplyAsync(ServiceProvider sp, string key, long version, params DrawingOp[] ops)
        => await Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(version, [.. ops], null, null, null), default));

    // ---- the import as an upload session (D34): the handler, called as the library calls it -------------------

    private static async Task<T> Upload<T>(ServiceProvider sp, Func<DrawingUploadHandler, Task<T>> call)
    {
        using var scope = sp.CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<DrawingUploadHandler>());
    }

    private static SparkUploadSessionInfo Session(string user, string key, string? generation = null)
        => new("t", DrawingUploadHandler.DrawingKind, key, user, generation, DateTime.UtcNow);

    private static Task<SparkUploadResult> OpenImportAsync(ServiceProvider sp, string user, string key, long baseVersion)
        => Upload(sp, h => h.OpenAsync(Session(user, key), Json($$"""{"baseVersion":{{baseVersion}}}"""), default));

    /// <summary>An open import, its generation in its state.</summary>
    private static async Task<SparkUploadSessionInfo> ImportAsync(ServiceProvider sp, string user, string key, long baseVersion)
    {
        var opened = await OpenImportAsync(sp, user, key, baseVersion);
        opened.Succeeded.Should().BeTrue(opened.Error);
        return Session(user, key, opened.State);
    }

    /// <summary>One batch: each part, then the flush; the first refusal, or the flush's answer.</summary>
    private static Task<SparkUploadResult?> SendAsync(ServiceProvider sp, SparkUploadSessionInfo import, params SparkUploadPart[] parts)
        => Upload(sp, async h =>
        {
            foreach (var part in parts)
            {
                if (await h.ReceivePartAsync(import, part, default) is { Succeeded: false } refused) return refused;
            }
            return await h.FlushAsync(import, default);
        });

    private static Task<SparkUploadResult> CommitImportAsync(ServiceProvider sp, SparkUploadSessionInfo import, string head = """{"schema":1}""")
        => Upload(sp, h => h.CommitAsync(import, Json($$"""{"head":{{head}}}"""), default));

    /// <summary>Records as a cell stores them: one <c>[handle, record]</c> per line, gzip'd.</summary>
    private static byte[] Gzip(params (string Handle, string Json)[] records)
    {
        using var buffer = new MemoryStream();
        using (var gzip = new GZipStream(buffer, CompressionLevel.Fastest, leaveOpen: true))
        {
            foreach (var (handle, json) in records) gzip.Write(Encoding.UTF8.GetBytes($"[\"{handle}\",{json}]\n"));
        }
        return buffer.ToArray();
    }

    /// <summary>A cell part; its primitives (§5.16) are three per entity, so a test can tell them from the entities.</summary>
    private static SparkUploadPart CellPart(string cell, long entities, double[]? box, params (string Handle, string Json)[] records)
        => Part($"cell:{cell}", Gzip(records), JsonSerializer.SerializeToElement(new { entities, primitives = 3 * entities, box }, JsonSerializerOptions.Web));

    private static SparkUploadPart ChunkPart(string chunk, params (string Handle, string Json)[] records)
        => Part($"chunk:{chunk}", Encoding.UTF8.GetBytes("{" + string.Join(",", records.Select(r => $"\"{r.Handle}\":{r.Json}")) + "}"), null);

    private static SparkUploadPart Part(string name, byte[] bytes, JsonElement? meta) => new(name, bytes.Length, meta, new MemoryStream(bytes));

    /// <summary>The start of a WebP file (RIFF, its size, WEBP), then a byte to tell images apart: the server reads no further.</summary>
    private static byte[] Webp(byte tag) => [.. "RIFF"u8, 6, 0, 0, 0, .. "WEBP"u8, tag, tag];

    private static byte[] Png(byte tag) => [0x89, .. "PNG"u8, 0x0D, 0x0A, 0x1A, 0x0A, tag, tag];

    /// <summary>A raster as an import sends it (§5.16): its colour image, then its layer image, back to back.</summary>
    private static SparkUploadPart RasterPart(string raster, long count, byte[] colour, byte[] layer, string type = "image/webp")
        => Part($"raster:{raster}", [.. colour, .. layer], JsonSerializer.SerializeToElement(new { count, colourBytes = colour.Length, type }, JsonSerializerOptions.Web));

    /// <summary>One of a raster's images as the viewer fetches it: its bytes and its type.</summary>
    private static async Task<(byte[] Bytes, string? Type)> RasterImageAsync(ServiceProvider sp, string key, string generation, string raster, string image)
    {
        using var scope = sp.CreateScope();
        var result = await scope.ServiceProvider.GetRequiredService<DrawingService>().GetRasterAsync(key, generation, raster, image, default);
        Status(result).Should().Be(200);
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        using var body = new AsyncOnlyStream();
        context.Response.Body = body;
        await result.ExecuteAsync(context);
        return (body.ToArray(), context.Response.ContentType);
    }

    /// <summary>
    /// A cell's records as the editor fetches them: the cell result's gzip'd body, inflated, by handle. With
    /// <paramref name="asStored"/>, as the viewer's cache asks for them (§5.17): the gzip'd bytes as the body, not as an
    /// encoding the browser takes off.
    /// </summary>
    private static async Task<Dictionary<string, JsonElement>> CellRecordsAsync(ServiceProvider sp, string key, string generation, string cell, bool asStored = false)
    {
        using var scope = sp.CreateScope();
        var result = await scope.ServiceProvider.GetRequiredService<DrawingService>().GetCellAsync(key, generation, cell, default);
        Status(result).Should().Be(200);
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        if (asStored) context.Request.Headers.Accept = "application/gzip";
        using var body = new AsyncOnlyStream();
        context.Response.Body = body;
        await result.ExecuteAsync(context);
        context.Response.Headers.Vary.ToString().Should().Be("Accept");
        if (asStored)
        {
            context.Response.ContentType.Should().Be("application/gzip");
            context.Response.Headers.ContentEncoding.ToString().Should().BeEmpty();
        }
        else context.Response.Headers.ContentEncoding.ToString().Should().Be("gzip");
        body.Position = 0;
        using var reader = new StreamReader(new GZipStream(body, CompressionMode.Decompress));
        var records = new Dictionary<string, JsonElement>();
        while (await reader.ReadLineAsync() is { } line)
        {
            var record = Json(line);
            records.Add(record[0].GetString()!, record[1]);
        }
        return records;
    }

    /// <summary>How a cell is answered to a browser that accepts <paramref name="accept"/> and has the one with <paramref name="etag"/>.</summary>
    private static async Task<(int Status, string ETag)> CellAnswerAsync(ServiceProvider sp, string key, string generation, string cell, string accept, string? etag = null)
    {
        using var scope = sp.CreateScope();
        var result = await scope.ServiceProvider.GetRequiredService<DrawingService>().GetCellAsync(key, generation, cell, default);
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        context.Request.Headers.Accept = accept;
        if (etag is not null) context.Request.Headers.IfNoneMatch = etag;
        using var body = new AsyncOnlyStream();
        context.Response.Body = body;
        await result.ExecuteAsync(context);
        return (context.Response.StatusCode, context.Response.Headers.ETag.ToString());
    }

    /// <summary>The drawing as the editor receives it: the content result written into a response body.</summary>
    private static async Task<JsonElement> ReadAsync(ServiceProvider sp, string key)
    {
        using var scope = sp.CreateScope();
        var result = await scope.ServiceProvider.GetRequiredService<DrawingService>().GetAsync(key, default);
        Status(result).Should().Be(200);
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        using var body = new AsyncOnlyStream();
        context.Response.Body = body;
        await result.ExecuteAsync(context);
        return JsonDocument.Parse(body.ToArray()).RootElement.Clone();
    }

    /// <summary>
    /// A response body that refuses synchronous writes, as Kestrel does: a result that wrote synchronously passed with a
    /// plain <see cref="MemoryStream"/> and failed in the browser (<c>ERR_CONTENT_DECODING_FAILED</c>, 2026-12-02).
    /// </summary>
    private sealed class AsyncOnlyStream : MemoryStream
    {
        private const string Refusal = "Synchronous operations are disallowed.";
        public override void Write(byte[] buffer, int offset, int count) => throw new InvalidOperationException(Refusal);
        public override void Write(ReadOnlySpan<byte> buffer) => throw new InvalidOperationException(Refusal);
        public override void WriteByte(byte value) => throw new InvalidOperationException(Refusal);
        public override void Flush() => throw new InvalidOperationException(Refusal);
        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
            => WriteAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            // MemoryStream's span overload calls back into the array overload for a subclass, so the array one, directly.
            var bytes = buffer.ToArray();
            base.Write(bytes, 0, bytes.Length);
            return ValueTask.CompletedTask;
        }
        public override Task FlushAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    }

    /// <summary>Every record of a read drawing, by handle, from all its chunks.</summary>
    private static Dictionary<string, JsonElement> Records(JsonElement drawing)
        => drawing.GetProperty("chunks").EnumerateObject()
            .SelectMany(c => c.Value.EnumerateObject())
            .ToDictionary(e => e.Name, e => e.Value);

    private async Task<DrawingContent> HeadAsync(string key) => (await StoredHeadAsync(key))!;

    /// <summary>The content head as stored: none until the drawing's first save.</summary>
    private async Task<DrawingContent?> StoredHeadAsync(string key)
    {
        using var session = Store.OpenSession();
        return await session.LoadAsync<DrawingContent>($"DrawingContents/{key}");
    }

    /// <summary>The content's version: 1 while nothing has stored it.</summary>
    private async Task<long> VersionAsync(string key) => (await StoredHeadAsync(key))?.Version ?? 1;

    /// <summary>
    /// The keys of the content generation's chunk documents, checked against the head's totals (its bytes with its cells'
    /// gzip) and each record's chunk. No other generation is left.
    /// </summary>
    private async Task<IReadOnlyList<string>> ChunkKeysAsync(string key)
    {
        using var session = Store.OpenSession();
        var head = (await session.LoadAsync<DrawingContent>($"DrawingContents/{key}"))!;
        var chunks = await session.LoadStartingWithAsync<DrawingChunk>($"DrawingChunks/{key}/", pageSize: 4096);
        var cells = await session.LoadStartingWithAsync<DrawingCell>($"DrawingCells/{key}/", pageSize: 4096);
        var rasters = await session.LoadStartingWithAsync<DrawingRaster>($"DrawingRasters/{key}/", pageSize: 4096);
        chunks.Concat<object>(cells).Should().AllSatisfy(d => (d is DrawingChunk c ? c.Generation : ((DrawingCell)d).Generation).Should().Be(head.Generation));
        rasters.Should().AllSatisfy(r => r.Generation.Should().Be(head.Generation));
        chunks.Sum(c => c.Count).Should().Be(head.HeadRecords);
        cells.LongCount().Should().Be(head.Cells);
        rasters.LongCount().Should().Be(head.Rasters);
        (head.Head.Length + chunks.Sum(c => (long)c.Json.Length) + cells.Sum(c => c.GzipBytes) + rasters.Sum(r => r.ColourBytes + r.LayerBytes)).Should().Be(head.Bytes);
        chunks.Should().AllSatisfy(c => c.Key.Length.Should().Be(head.ChunkDepth));
        foreach (var chunk in chunks)
        {
            using var records = JsonDocument.Parse(chunk.Json);
            records.RootElement.EnumerateObject().Should().AllSatisfy(r => DrawingService.ChunkKeyOf(r.Name, head.ChunkDepth).Should().Be(chunk.Key));
        }
        return [.. chunks.Select(c => c.Key)];
    }

    [Fact]
    public async Task Create_stores_the_drawing_for_its_creator_and_no_content_until_the_first_save()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);

        using var session = Store.OpenSession();
        var drawing = await session.LoadAsync<Drawing>($"Drawings/{key}");
        drawing!.CreatedBy.Should().Be("users/1");
        drawing.Crs.Should().Be("EPSG:31370");
        key.Should().MatchRegex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
        (await StoredHeadAsync(key)).Should().BeNull();

        var read = await ReadAsync(sp, key);
        read.GetProperty("version").GetInt64().Should().Be(1);
        read.GetProperty("complete").GetBoolean().Should().BeTrue();
        Records(read).Should().BeEmpty();
    }

    [Fact]
    public async Task A_drawing_Sparks_New_stored_reads_empty_and_its_first_save_stores_the_content()
    {
        // Spark's New stores the drawing alone: the name the form posted, History's CreatedBy, RavenDB's id.
        var sp = Container(new User("users/1"));
        string key;
        using (var session = Store.OpenSession())
        {
            var drawing = new Drawing { Name = "Plan", CreatedBy = "users/1" };
            await session.StoreAsync(drawing);
            await session.SaveChangesAsync();
            key = drawing.Id!["Drawings/".Length..];
        }

        var read = await ReadAsync(sp, key);
        read.GetProperty("version").GetInt64().Should().Be(1);
        read.GetProperty("complete").GetBoolean().Should().BeTrue();
        Records(read).Should().BeEmpty();
        Status(await ApplyAsync(sp, key, 2, Upsert("1F"))).Should().Be(409);
        (await StoredHeadAsync(key)).Should().BeNull();

        Status(await ApplyAsync(sp, key, 1, Upsert("1F"))).Should().Be(200);
        (await HeadAsync(key)).Version.Should().Be(2);
        Records(await ReadAsync(sp, key)).Keys.Should().BeEquivalentTo(["1F"]);
        (await ChunkKeysAsync(key)).Should().HaveCount(1);
        (await OpenImportAsync(Container(new User("users/2")), "users/2", key, 2)).Status.Should().Be(404);
    }

    [Fact]
    public async Task The_drawing_quota_refuses_past_its_limit()
    {
        var sp = Container(new User("users/1"), q => q.MaxDrawings = 1);
        (await DrawingQuotaRefusalAsync(sp)).Should().BeNull();
        await CreateAsync(sp);

        var refusal = await DrawingQuotaRefusalAsync(sp);
        refusal!.English.Should().Be("You have 1 drawings, the most allowed is 1. Delete one first.");
        var result = await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Second", null, null, null), default));
        Status(result).Should().Be(409);
        Body(result).GetProperty("code").GetString().Should().Be("quota.drawings");
        // D19: the numbers go with the code, and the page has the text.
        Body(result).GetProperty("args").EnumerateArray().Select(a => a.GetInt32()).Should().Equal(1, 1);

        using var session = Store.OpenSession();
        (await session.CountAsync(session.Query<Drawing>())).Should().Be(1);
        (await session.CountAsync(session.Query<DrawingContent>())).Should().Be(0);
    }

    private static Task<MercatorRefusal?> DrawingQuotaRefusalAsync(ServiceProvider sp)
        => Call(sp, s => s.DrawingQuotaRefusalAsync("users/1", default));

    /// <summary>A dependency the code under test must not call.</summary>
    public class Unused : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
            => throw new NotSupportedException($"{targetMethod?.Name} was not expected to be called.");
    }

    /// <summary>What <c>OnDisableActionsAsync</c> withheld and said, as the query result or object would carry it.</summary>
    internal sealed class Target : IDisablable
    {
        public List<string> Disabled { get; } = [];
        public List<PageNotification> Notifications { get; } = [];
        public void DisableActions(params string[] actionNames) => Disabled.AddRange(actionNames);
        public void AddNotification(TranslatedString message, NotificationKind kind = NotificationKind.Info) => Notifications.Add(new(message, kind));
        public void AddNotification(string message, NotificationKind kind = NotificationKind.Info) => AddNotification(TranslatedString.Create(message), kind);
    }

    private static async Task<Target> AskAsync(ServiceProvider sp, DisableActionsPhase phase, DisableActionsTargetKind kind, string? actionName, string? id = null, string? query = null)
    {
        using var scope = sp.CreateScope();
        var actions = ActivatorUtilities.CreateInstance<DrawingActions>(scope.ServiceProvider);
        var target = new Target();
        await actions.OnDisableActionsAsync(target, new DisableActionsContext
        {
            Phase = phase,
            TargetKind = kind,
            ActionName = actionName,
            Id = id,
            Query = query is null ? null : new SparkQueryInfo { Id = Guid.NewGuid(), Name = query, Source = $"Custom.{query}", SortColumns = [] },
        });
        return target;
    }

    /// <summary>The actions that make a PCB design, symbol or footprint (PCB PRD D1, D25).</summary>
    private static readonly string[] PcbMakers = [PcbKinds.NewPcbDesign, PcbKinds.NewPcbSymbol, PcbKinds.NewPcbFootprint];

    [Fact]
    public async Task Past_the_drawing_quota_the_list_withholds_New_and_says_why_and_a_create_is_refused()
    {
        var sp = Container(new User("users/1"), q => q.MaxDrawings = 1);
        var list = await AskAsync(sp, DisableActionsPhase.Load, DisableActionsTargetKind.Query, null);
        // A list of drawings never offers the PCB kinds' actions: they have lists of their own (PCB PRD D1).
        list.Disabled.Should().BeEquivalentTo(PcbMakers);
        list.Notifications.Should().BeEmpty();

        await CreateAsync(sp);

        list = await AskAsync(sp, DisableActionsPhase.Load, DisableActionsTargetKind.Query, null);
        // A new style drawing is a drawing too (styles PRD D23). The file manager's Upload follows New (folders PRD D16).
        list.Disabled.Should().BeEquivalentTo(["New", "NewStyleDrawing", .. PcbMakers]);
        var notice = list.Notifications.Should().ContainSingle().Which;
        notice.Kind.Should().Be(NotificationKind.Warning);
        notice.Message.GetValue("en").Should().Be("You have 1 drawings, the most allowed is 1. Delete one first.");

        var create = await AskAsync(sp, DisableActionsPhase.Submit, DisableActionsTargetKind.PersistentObject, "New");
        create.Disabled.Should().BeEquivalentTo(["New", "NewStyleDrawing"]);

        // The quota is about making drawings alone: a drawing's own page and its other actions are not asked about it.
        (await AskAsync(sp, DisableActionsPhase.Load, DisableActionsTargetKind.PersistentObject, null, id: "drawings/1")).Disabled.Should().BeEmpty();
        (await AskAsync(sp, DisableActionsPhase.Submit, DisableActionsTargetKind.PersistentObject, "Delete")).Disabled.Should().BeEmpty();

        // The create page's new object (no id) is asked too, and says why once (#734).
        var page = await AskAsync(sp, DisableActionsPhase.Load, DisableActionsTargetKind.PersistentObject, null);
        page.Disabled.Should().BeEquivalentTo(["New", "NewStyleDrawing"]);
        page.Notifications.Should().ContainSingle().Which.Message.GetValue("en")
            .Should().Be("You have 1 drawings, the most allowed is 1. Delete one first.");
    }

    [Fact]
    public async Task Past_the_storage_quota_the_list_withholds_New_and_Upload_and_says_why()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, Upsert(Handle("a", 0)))).Should().Be(200);
        (await AskAsync(sp, DisableActionsPhase.Load, DisableActionsTargetKind.Query, null)).Disabled.Should().BeEquivalentTo(PcbMakers);

        // A save over the quota is refused, so storage stands past it only once the quota is lowered (or batches in
        // flight overshoot it, §5.15).
        var lowered = Container(new User("users/1"), q => q.MaxStorageBytes = 1);
        var list = await AskAsync(lowered, DisableActionsPhase.Load, DisableActionsTargetKind.Query, null);
        list.Disabled.Should().BeEquivalentTo(["New", "NewStyleDrawing", .. PcbMakers]);
        var notice = list.Notifications.Should().ContainSingle().Which;
        notice.Kind.Should().Be(NotificationKind.Warning);
        notice.Message.GetValue("en").Should().StartWith("Your drawings may use at most");
        (await AskAsync(lowered, DisableActionsPhase.Submit, DisableActionsTargetKind.PersistentObject, "New")).Disabled.Should().BeEquivalentTo(["New", "NewStyleDrawing"]);

        // The API's create refuses as well: it is what refuses an upload.
        Status(await Call(lowered, s => s.CreateAsync(new CreateDrawingRequest("x", null, null, null), default))).Should().Be(413);
    }

    [Fact]
    public async Task An_account_the_settings_name_has_no_storage_limit_and_the_disk_floor_holds_for_every_account()
    {
        // docs/mercator_field_notes_PRD.md D54: named by its id, the account stores past the limit, and its meter shows the room on the disk.
        var named = Container(new User("users/1"), q =>
        {
            q.MaxStorageBytes = 1;
            q.UnlimitedStorageAccounts = ["users/1"];
            q.MinFreeDiskBytes = 1000;
        }, disk: new Disk(5000));
        var key = await CreateAsync(named);
        Status(await ApplyAsync(named, key, 1, Upsert(Handle("a", 0)))).Should().Be(200);
        var stored = await Call(named, s => s.StorageBytesAsync("users/1", default, fresh: true));
        (await Call(named, s => s.ShownMaxStorageBytesAsync("users/1", stored, default))).Should().Be(stored + 4000);

        // Another account keeps the limit.
        var other = Container(new User("users/2"), q =>
        {
            q.MaxStorageBytes = 1;
            q.UnlimitedStorageAccounts = ["users/1"];
        });
        Status(await ApplyAsync(other, await CreateAsync(other), 1, Upsert(Handle("a", 0)))).Should().Be(413);

        // Below the disk's floor nothing new is taken, also from the named account; a save that adds nothing to the disk still goes.
        var low = Container(new User("users/1"), q =>
        {
            q.UnlimitedStorageAccounts = ["users/1"];
            q.MinFreeDiskBytes = 1000;
        }, disk: new Disk(1000));
        Status(await Call(low, s => s.CreateAsync(new CreateDrawingRequest("x", null, null, null), default))).Should().Be(507);
        (await Call(low, s => s.RoomRefusalAsync("users/1", 10, 0, default))).Should().BeNull();
        (await Call(low, s => s.RoomRefusalAsync("users/1", 10, 1, default)))!.Code.Should().Be("storage.disk");
    }

    private static CreateDrawingRequest Made(EMercatorDrawingKind kind, string name) => new(name, null, null, null, Kind: kind);

    private static IEnumerable<string?> Listed(IResult list, string property)
        => Body(list).GetProperty("drawings").EnumerateArray().Select(d => d.GetProperty(property).GetString());

    [Fact]
    public async Task A_PCB_kind_is_made_and_listed_only_with_its_own_right()
    {
        // PCB PRD D25: the menu hides the PCB lists from a caller without the right, and the server refuses too, as it refuses a
        // kind it does not know.
        var without = Container(new User("users/1"));
        var refused = await Call(without, s => s.CreateAsync(Made(EMercatorDrawingKind.PcbDesign, "Board"), default));
        Status(refused).Should().Be(400);
        Body(refused).GetProperty("code").GetString().Should().Be("drawing.kind");
        Status(await Call(without, s => s.ListAsync(nameof(EMercatorDrawingKind.PcbDesign), default))).Should().Be(400);

        var sp = Container(new User("users/1"), rights: new HeldRights($"{PcbKinds.NewPcbDesign}/Drawing"));
        var board = await Call(sp, s => s.CreateAsync(Made(EMercatorDrawingKind.PcbDesign, "Board"), default));
        Status(board).Should().Be(200);
        // One right makes one kind: a schematic symbol needs its own.
        Status(await Call(sp, s => s.CreateAsync(Made(EMercatorDrawingKind.PcbSymbol, "Resistor"), default))).Should().Be(400);
        await CreateAsync(sp);

        // Each list lists its own kind (D1): the board is not among the drawings, nor the plan among the PCB designs.
        Listed(await Call(sp, s => s.ListAsync(nameof(EMercatorDrawingKind.PcbDesign), default)), "key")
            .Should().Equal(Body(board).GetProperty("key").GetString());
        Listed(await Call(sp, s => s.ListAsync(null, default)), "kind").Should().Equal(nameof(EMercatorDrawingKind.Drawing));

        using var session = Store.OpenSession();
        (await session.ToListAsync(session.Query<Drawing>())).Select(d => d.Kind)
            .Should().BeEquivalentTo([EMercatorDrawingKind.PcbDesign, EMercatorDrawingKind.Drawing]);
    }

    [Fact]
    public async Task A_copy_remembers_the_version_of_its_origin_and_an_update_moves_it()
    {
        // #903, D28: the pack build's hash of the part, stored beside Upstream; a copy made before has none ("version unknown").
        var sp = Container(new User("users/1"), rights: new HeldRights($"{PcbKinds.NewPcbSymbol}/Drawing"));
        const string v1 = "0123456789abcdef0123456789abcdef";
        const string v2 = "fedcba9876543210fedcba9876543210";
        var made = await Call(sp, s => s.CreateAsync(Made(EMercatorDrawingKind.PcbSymbol, "R") with { Upstream = "kicad/Device:R", UpstreamVersion = v1 }, default));
        Status(made).Should().Be(200);
        var key = Body(made).GetProperty("key").GetString()!;
        var old = await Call(sp, s => s.CreateAsync(Made(EMercatorDrawingKind.PcbSymbol, "C") with { Upstream = "kicad/Device:C" }, default));
        Status(old).Should().Be(200);
        Task<IResult> Symbols() => Call(sp, s => s.ListAsync(nameof(EMercatorDrawingKind.PcbSymbol), default));
        Listed(await Symbols(), "upstreamVersion").Should().BeEquivalentTo([v1, (string?)null]);

        Status(await Call(sp, s => s.UpdateAsync(key, new UpdateDrawingRequest(null, null, null, null, null, v2), default))).Should().Be(200);
        Listed(await Symbols(), "upstreamVersion").Should().BeEquivalentTo([v2, (string?)null]);

        async Task<string?> Refused(Func<DrawingService, Task<IResult>> call)
        {
            var result = await Call(sp, call);
            Status(result).Should().Be(400);
            return Body(result).GetProperty("code").GetString();
        }
        (await Refused(s => s.CreateAsync(Made(EMercatorDrawingKind.PcbSymbol, "X") with { Upstream = "kicad/Device:X", UpstreamVersion = "nope" }, default))).Should().Be("drawing.upstreamVersion");
        (await Refused(s => s.CreateAsync(Made(EMercatorDrawingKind.PcbSymbol, "Y") with { UpstreamVersion = v1 }, default))).Should().Be("drawing.upstreamVersion");
        (await Refused(s => s.UpdateAsync(key, new UpdateDrawingRequest(null, null, null, null, null, "nope"), default))).Should().Be("drawing.upstreamVersion");
    }

    [Fact]
    public async Task A_symbol_or_footprint_keeps_its_library_and_the_part_it_copies_and_a_drawing_has_neither()
    {
        // PCB PRD D6, D8, §5.4 L8: the parts page groups a user's own parts by library, and marks the built-in parts copied.
        var sp = Container(new User("users/1"), rights: new HeldRights($"{PcbKinds.NewPcbSymbol}/Drawing", $"{PcbKinds.NewPcbDesign}/Drawing"));
        var made = await Call(sp, s => s.CreateAsync(Made(EMercatorDrawingKind.PcbSymbol, "R") with { Library = "  Device  ", Upstream = "kicad/Device:R" }, default));
        Status(made).Should().Be(200);
        var key = Body(made).GetProperty("key").GetString()!;
        Task<IResult> Symbols() => Call(sp, s => s.ListAsync(nameof(EMercatorDrawingKind.PcbSymbol), default));
        Listed(await Symbols(), "library").Should().Equal("Device");
        Listed(await Symbols(), "upstream").Should().Equal("kicad/Device:R");

        // Renamed on the parts page; empty takes it out of every library. The part it copies stays.
        Status(await Call(sp, s => s.UpdateAsync(key, new UpdateDrawingRequest(null, null, null, null, "Passives"), default))).Should().Be(200);
        Listed(await Symbols(), "library").Should().Equal("Passives");
        Status(await Call(sp, s => s.UpdateAsync(key, new UpdateDrawingRequest(null, null, null, null, "  "), default))).Should().Be(200);
        Listed(await Symbols(), "library").Should().Equal((string?)null);
        Listed(await Symbols(), "upstream").Should().Equal("kicad/Device:R");

        // Only a symbol or a footprint has them; a library is at most 200 characters, and an upstream part is source/library:name.
        async Task<string?> Refused(Func<DrawingService, Task<IResult>> call)
        {
            var result = await Call(sp, call);
            Status(result).Should().Be(400);
            return Body(result).GetProperty("code").GetString();
        }
        (await Refused(s => s.CreateAsync(new CreateDrawingRequest("Plan", null, null, null, Library: "Device"), default))).Should().Be("drawing.notPart");
        (await Refused(s => s.CreateAsync(Made(EMercatorDrawingKind.PcbDesign, "Board") with { Upstream = "kicad/Device:R" }, default))).Should().Be("drawing.notPart");
        (await Refused(s => s.CreateAsync(Made(EMercatorDrawingKind.PcbSymbol, "C") with { Library = new string('x', 201) }, default))).Should().Be("drawing.library");
        (await Refused(s => s.CreateAsync(Made(EMercatorDrawingKind.PcbSymbol, "C") with { Upstream = "Device:C" }, default))).Should().Be("drawing.upstream");
        var plan = await CreateAsync(sp);
        (await Refused(s => s.UpdateAsync(plan, new UpdateDrawingRequest(null, null, null, null, "Device"), default))).Should().Be("drawing.notPart");
        Listed(await Symbols(), "key").Should().Equal(key);
    }

    [Fact]
    public async Task A_PCB_kind_counts_against_its_own_quota_and_not_the_drawings()
    {
        var sp = Container(new User("users/1"), q =>
        {
            q.MaxDrawings = 1;
            q.MaxPcbDesigns = 1;
        }, new HeldRights($"{PcbKinds.NewPcbDesign}/Drawing"));
        await CreateAsync(sp);
        (await DrawingQuotaRefusalAsync(sp)).Should().NotBeNull();

        // The drawings' quota is reached, and a PCB design is still made: it has a quota of its own (PCB PRD F2).
        Status(await Call(sp, s => s.CreateAsync(Made(EMercatorDrawingKind.PcbDesign, "Board"), default))).Should().Be(200);
        var second = await Call(sp, s => s.CreateAsync(Made(EMercatorDrawingKind.PcbDesign, "Second board"), default));
        Status(second).Should().Be(409);
        Body(second).GetProperty("code").GetString().Should().Be("quota.pcbDesigns");
        Body(second).GetProperty("args").EnumerateArray().Select(a => a.GetInt32()).Should().Equal(1, 1);

        // The PCB designs' list never offers what makes other kinds, and past its quota withholds its own action and says why.
        var list = await AskAsync(sp, DisableActionsPhase.Load, DisableActionsTargetKind.Query, null, query: "My_PcbDesigns");
        list.Disabled.Should().BeEquivalentTo(["New", "NewStyleDrawing", .. PcbMakers]);
        list.Notifications.Should().ContainSingle().Which.Message.GetValue("en")
            .Should().Be("You have 1 PCB designs, the most allowed is 1. Delete one first.");
    }

    [Fact]
    public void The_viewer_path_is_the_drawing_types_route()
    {
        // New style drawing navigates to the path Spark's links give a drawing (PRD §5.26): the model's route, without a slug.
        using var model = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "App_Data", "Model", "Drawing.json")));
        var type = model.RootElement.GetProperty("persistentObject");
        type.GetProperty("route").GetString().Should().Be("d/{id}");
        type.GetProperty("slug").GetBoolean().Should().BeFalse();
        DrawingService.ViewerPath("0d9f7c4e-1a2b-4c3d-8e9f-001122334455").Should().Be("/d/Drawings%2F0d9f7c4e-1a2b-4c3d-8e9f-001122334455");
    }

    /// <summary>The manager's retry and client, the only parts an action asks for here.</summary>
    public class ManagerProxy : DispatchProxy
    {
        private IRetryAccessor? retry;
        private IClientAccessor? client;

        public void Use(IRetryAccessor? retry, IClientAccessor client)
        {
            this.retry = retry;
            this.client = client;
        }

        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args) => targetMethod?.Name switch
        {
            "get_Retry" => retry,
            "get_Client" => client,
            "GetTranslatedMessage" => args?[0],
            _ => throw new NotSupportedException($"{targetMethod?.Name} was not expected to be called."),
        };
    }

    internal sealed class RecordingClient : IClientAccessor
    {
        private readonly List<ClientOperation> operations = [];
        public IReadOnlyList<ClientOperation> Operations => operations;
        public void Navigate(PersistentObject po) => throw new NotSupportedException();
        public void Navigate(Guid objectTypeId, string id) => operations.Add(new NavigateOperation { ObjectTypeId = objectTypeId, Id = id });
        public void Navigate(string routeName) => operations.Add(new NavigateOperation { RouteName = routeName });
        public void Notify(string message, NotificationKind kind = NotificationKind.Info, TimeSpan? duration = null)
            => operations.Add(new NotifyOperation { Message = message, Kind = kind });
        public void Notify(TranslatedString message, NotificationKind kind = NotificationKind.Info, TimeSpan? duration = null)
            => operations.Add(new NotifyOperation { Message = message.GetValue("en") ?? "", TranslatedMessage = message, Kind = kind });
        public void RefreshAttribute(PersistentObject po, string attributeName) => throw new NotSupportedException();
        public void RefreshAttribute(Guid objectTypeId, string id, string attributeName, object? value) => throw new NotSupportedException();
        public void RefreshQuery(string queryId) => throw new NotSupportedException();
        public void ShowSecret(string title, string message, string value) => throw new NotSupportedException();
    }

    private sealed record Account(string Id) : ISparkAccount
    {
        public string? UserName => null;
        public string? Email => null;
        public bool EmailConfirmed => false;
        public string? PreferredCulture => null;
    }

    [Fact]
    public async Task Deleting_an_account_deletes_its_drawings_with_their_content_and_no_one_elses()
    {
        var mine = Container(new User("users/1"));
        var first = await CreateAsync(mine);
        Status(await ApplyAsync(mine, first, 1, Upsert(Handle("a", 0)))).Should().Be(200);
        var second = await CreateAsync(mine);
        var theirs = Container(new User("users/2"));
        var other = await CreateAsync(theirs);
        Status(await ApplyAsync(theirs, other, 1, Upsert(Handle("a", 0)))).Should().Be(200);

        using (var scope = mine.CreateScope())
            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider).OnDeletingAccountAsync(new Account("users/1"), default);

        using (var session = Store.OpenSession())
        {
            foreach (var key in new[] { first, second })
            {
                (await session.LoadAsync<Drawing>(DrawingService.DrawingId(key))).Should().BeNull();
                (await session.LoadAsync<DrawingContent>(DrawingService.ContentId(key))).Should().BeNull();
                (await session.LoadStartingWithAsync<DrawingChunk>($"DrawingChunks/{key}/")).Should().BeEmpty();
                (await session.LoadStartingWithAsync<DrawingCell>($"DrawingCells/{key}/")).Should().BeEmpty();
            }
            (await session.LoadAsync<Drawing>(DrawingService.DrawingId(other))).Should().NotBeNull();
            (await session.LoadAsync<DrawingContent>(DrawingService.ContentId(other))).Should().NotBeNull();
        }

        // Spark runs the handlers again when a deletion is retried: a second run finds nothing and does nothing.
        using (var scope = mine.CreateScope())
            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider).OnDeletingAccountAsync(new Account("users/1"), default);
        using (var session = Store.OpenSession())
            (await session.LoadAsync<Drawing>(DrawingService.DrawingId(other))).Should().NotBeNull();
    }

    [Fact]
    public async Task The_personal_data_export_lists_the_users_drawings_without_their_content()
    {
        var mine = Container(new User("users/1"));
        var key = await CreateAsync(mine);
        await CreateAsync(Container(new User("users/2")));

        using var scope = mine.CreateScope();
        var contributor = ActivatorUtilities.CreateInstance<MercatorPersonalData>(scope.ServiceProvider);
        contributor.Name.Should().Be("drawings");
        var export = JsonSerializer.SerializeToElement(await contributor.GetPersonalDataAsync(new Account("users/1"), default), JsonSerializerOptions.Web);

        var drawing = export.EnumerateArray().Should().ContainSingle().Which;
        drawing.GetProperty("name").GetString().Should().Be("Plan");
        drawing.GetProperty("crs").GetString().Should().Be("EPSG:31370");
        drawing.GetProperty("link").GetString().Should().Be(DrawingService.ViewerPath(key));
        drawing.TryGetProperty("content", out _).Should().BeFalse();
    }

    [Fact]
    public async Task Anonymous_callers_get_401_and_other_users_404()
    {
        var anonymous = Container(new User(null));
        Status(await Call(anonymous, s => s.CreateAsync(new CreateDrawingRequest(null, null, null, null), default))).Should().Be(401);

        var key = await CreateAsync(Container(new User("users/1")));
        var other = Container(new User("users/2"));
        Status(await Call(other, s => s.GetAsync(key, default))).Should().Be(404);
        Status(await ApplyAsync(other, key, 1, Upsert("1F"))).Should().Be(404);
        Status(await Call(other, s => s.GetCellAsync(key, "0", "pack:0", default))).Should().Be(404);
        Status(await Call(other, s => s.DeleteAsync(key, default))).Should().Be(404);
        Status(await Call(other, s => s.GetAsync("not-a-key", default))).Should().Be(404);
        Status(await Call(other, s => s.TakeLeaseAsync(key, new LeaseRequest("tab"), default))).Should().Be(404);
        Status(await Call(other, s => s.ReleaseLeaseAsync(key, new LeaseRequest("tab"), default))).Should().Be(404);
        Status(await Call(other, s => s.RequestLeaseAsync(key, new LeaseRequest("tab"), default))).Should().Be(404);
    }

    private static async Task<IResult> ApplyFromAsync(ServiceProvider sp, string key, long version, string origin, params DrawingOp[] ops)
        => await Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(version, [.. ops], null, null, origin), default));

    [Fact]
    public async Task A_save_is_refused_while_another_tab_holds_the_lease()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);

        // With the lease free, a save goes through, guarded by the version alone.
        Status(await ApplyFromAsync(sp, key, 1, "tab-b", Upsert("1F"))).Should().Be(200);

        var taken = await Call(sp, s => s.TakeLeaseAsync(key, new LeaseRequest("tab-a"), default));
        Status(taken).Should().Be(200);
        Strings(Body(taken).GetProperty("held")).Should().Equal("");
        Body(taken).GetProperty("version").GetInt64().Should().Be(2, "the tab has to be at this version before it changes anything");

        var refused = await Call(sp, s => s.TakeLeaseAsync(key, new LeaseRequest("tab-b"), default));
        Status(refused).Should().Be(200);
        Strings(Body(refused).GetProperty("held")).Should().BeEmpty();
        Body(refused).GetProperty("version").ValueKind.Should().Be(JsonValueKind.Null);
        var elsewhere = Body(refused).GetProperty("elsewhere").EnumerateArray().Single();
        elsewhere.GetProperty("part").GetString().Should().Be("");
        elsewhere.GetProperty("expires").GetDateTimeOffset().Should().Be(Body(taken).GetProperty("expires").GetDateTimeOffset());

        var save = await ApplyFromAsync(sp, key, 2, "tab-b", Upsert("20"));
        Status(save).Should().Be(409);
        Body(save).GetProperty("code").GetString().Should().Be("lease");
        Status(await ApplyFromAsync(sp, key, 2, "tab-a", Upsert("20"))).Should().Be(200);

        // Asking while it is held: accepted, and the holder is told on the live channel.
        Status(await Call(sp, s => s.RequestLeaseAsync(key, new LeaseRequest("tab-b"), default))).Should().Be(202);

        // Released, the other tab takes it; asking for a free lease takes it at once.
        Status(await Call(sp, s => s.ReleaseLeaseAsync(key, new LeaseRequest("tab-a"), default))).Should().Be(204);
        Status(await Call(sp, s => s.RequestLeaseAsync(key, new LeaseRequest("tab-b"), default))).Should().Be(200);
        Status(await ApplyFromAsync(sp, key, 3, "tab-b", Upsert("21"))).Should().Be(200);
    }

    private static List<string?> Strings(JsonElement array) => [.. array.EnumerateArray().Select(item => item.GetString())];

    [Fact]
    public async Task Two_tabs_save_different_parts_of_one_drawing()
    {
        // docs/mercator_multi_board_PRD.md §8.2: each part of a design has one writer, and a save names the parts it changes.
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        Task<IResult> Save(string origin, long version, string part, string handle)
            => Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(version, [Upsert(handle)], null, null, origin, Parts: [part]), default));

        Strings(Body(await Call(sp, s => s.TakeLeaseAsync(key, new LeaseRequest("tab-a", ["s", "b1"], Next: 100, Seed: 100), default))).GetProperty("held")).Should().Equal("s", "b1");
        var second = Body(await Call(sp, s => s.TakeLeaseAsync(key, new LeaseRequest("tab-b", ["s", "b1", "b2"], Next: 100, Seed: 100), default)));
        Strings(second.GetProperty("held")).Should().Equal("b2");
        second.GetProperty("handles").GetProperty("from").GetInt64().Should().Be(100 + DrawingLeases.Room, "its handles are its own");

        Status(await Save("tab-a", 1, "s", "1F")).Should().Be(200);
        Status(await Save("tab-b", 2, "b2", "20")).Should().Be(200);
        var notItsOwn = await Save("tab-b", 3, "s", "21");
        Status(notItsOwn).Should().Be(409);
        Body(notItsOwn).GetProperty("code").GetString().Should().Be("lease");
        // Both are right about their part, and the second is late: it is made again on the version it did not have.
        var late = await Save("tab-a", 2, "b1", "22");
        Status(late).Should().Be(409);
        Body(late).GetProperty("code").GetString().Should().Be("content.version");
        Status(await Save("tab-a", 3, "b1", "22")).Should().Be(200);
        // A save that names no part is of the whole drawing.
        Status(await ApplyFromAsync(sp, key, 4, "tab-a", Upsert("23"))).Should().Be(409);
    }

    [Fact]
    public async Task A_save_takes_the_board_it_makes_and_lets_go_of_the_one_it_deletes()
    {
        // docs/mercator_multi_board_PRD.md §8.2: what another tab asks for meanwhile never comes between a save and its leases.
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        Task<IResult> Save(string origin, long version, string[] parts, string[]? gone = null)
            => Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(version, [Upsert("1F")], null, null, origin, Parts: [.. parts], Gone: gone is null ? null : [.. gone]), default));
        async Task<JsonElement> Take(string origin, params string[] parts) => Body(await Call(sp, s => s.TakeLeaseAsync(key, new LeaseRequest(origin, [.. parts]), default)));
        await Take("tab-a", "s");
        await Take("tab-b", "b1");
        using var other = await FollowAsync(sp, key);

        Strings(Body(await Save("tab-a", 1, ["s", "b2"])).GetProperty("gained")).Should().Equal("b2");
        Strings((await Take("tab-b", "b1", "b2")).GetProperty("held")).Should().Equal("b1");
        Strings(Body(await Save("tab-a", 2, ["s", "b2"], ["b2"])).GetProperty("gained")).Should().BeEmpty();
        var gone = await Take("tab-b", "b1", "b2");
        Strings(gone.GetProperty("held")).Should().Equal("b1");
        gone.GetProperty("elsewhere").GetArrayLength().Should().Be(0);

        // A save that is refused leaves nothing behind.
        Status(await Save("tab-a", 1, ["s", "b3"])).Should().Be(409);
        Strings((await Take("tab-b", "b3")).GetProperty("held")).Should().Equal("b3");
        Status(await Save("tab-a", 3, ["s"], ["no/part"])).Should().Be(400);

        // The save itself is heard before whose the new board is.
        foreach (var expected in new[] { "saved", "lease taken b2", "saved", "lease released b3", "lease taken b3" })
        {
            var message = other.Next();
            var type = message.GetProperty("type").GetString();
            (type == "lease" ? $"lease {message.GetProperty("lease").GetString()} {string.Join(',', Strings(message.GetProperty("parts")))}" : type).Should().Be(expected);
        }
    }

    [Fact]
    public async Task The_tabs_of_a_drawing_hear_which_part_is_taken_asked_for_and_let_go()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        using var tab = await FollowAsync(sp, key);

        Status(await Call(sp, s => s.TakeLeaseAsync(key, new LeaseRequest("tab-a", ["s", "b1"]), default))).Should().Be(200);
        // Renewing says nothing.
        Status(await Call(sp, s => s.TakeLeaseAsync(key, new LeaseRequest("tab-a", ["s", "b1"]), default))).Should().Be(200);
        Status(await Call(sp, s => s.RequestLeaseAsync(key, new LeaseRequest("tab-b", ["s", "b2"], For: "command"), default))).Should().Be(202);
        Status(await Call(sp, s => s.ReleaseLeaseAsync(key, new LeaseRequest("tab-a", ["s"], For: "command", Recipient: "tab-b"), default))).Should().Be(204);

        void Hears(string lease, string origin, string[] parts, string? purpose, string? recipient)
        {
            var message = tab.Next();
            message.GetProperty("type").GetString().Should().Be("lease");
            message.GetProperty("lease").GetString().Should().Be(lease);
            message.GetProperty("origin").GetString().Should().Be(origin);
            Strings(message.GetProperty("parts")).Should().Equal(parts);
            message.GetProperty("for").GetString().Should().Be(purpose);
            message.GetProperty("recipient").GetString().Should().Be(recipient);
        }

        Hears("taken", "tab-a", ["s", "b1"], null, null);
        Hears("taken", "tab-b", ["b2"], null, null);
        Hears("request", "tab-b", ["s"], "command", null);
        Hears("released", "tab-a", ["s"], "command", "tab-b");
        tab.HasMessage.Should().BeFalse();
    }

    /// <summary>A tab that follows the drawing, as the live socket asks for it, and what it was told first: how the drawing stands.</summary>
    private static async Task<(Follower Tab, JsonElement State)> FollowStateAsync(ServiceProvider sp, string key)
    {
        using var scope = sp.CreateScope();
        var channel = ActivatorUtilities.CreateInstance<DrawingChannel>(scope.ServiceProvider);
        (await channel.MayFollowAsync(key, default)).Should().BeTrue();
        var tab = new Follower();
        tab.Following = channel.Follow(key, tab);
        var state = tab.Next();
        state.GetProperty("type").GetString().Should().Be("state");
        return (tab, state);
    }

    private static async Task<Follower> FollowAsync(ServiceProvider sp, string key) => (await FollowStateAsync(sp, key)).Tab;

    [Fact]
    public async Task A_tab_fetches_the_saves_after_the_version_it_has()
    {
        // docs/spark_live_channels_PRD.md D8, §6.4.
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        using var tab = await FollowAsync(sp, key);
        Status(await ApplyAsync(sp, key, 1, UpsertIn("pack:0", "B1"))).Should().Be(200);
        Status(await Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(2, [Upsert("1F")], null, 9, "tab-a"), default))).Should().Be(200);

        // A change of the head alone draws nothing.
        foreach (var (version, entities) in new[] { (2, true), (3, false) })
        {
            var news = tab.Next();
            news.GetProperty("type").GetString().Should().Be("saved");
            news.GetProperty("version").GetInt64().Should().Be(version);
            news.GetProperty("entities").GetBoolean().Should().Be(entities);
        }
        var saves = await SavesAsync(sp, key, 1);
        saves.Select(save => save.GetProperty("version").GetInt64()).Should().Equal(2, 3);
        saves[0].GetProperty("ops")[0].GetProperty("cell").GetString().Should().Be("pack:0");
        saves[1].GetProperty("origin").GetString().Should().Be("tab-a");
        saves[1].GetProperty("entityCount").GetInt64().Should().Be(9);
        (await SavesAsync(sp, key, 3)).Should().BeEmpty();

        Status(await Call(sp, s => s.SavesAsync(key, null, default))).Should().Be(400);
        // Saved before this server was started: it remembers none of them.
        Status(await Call(Container(new User("users/1")), s => s.SavesAsync(key, 2, default))).Should().Be(409);
        Status(await Call(Container(new User("users/2")), s => s.SavesAsync(key, 2, default))).Should().Be(404);
    }

    private static async Task<List<JsonElement>> SavesAsync(ServiceProvider sp, string key, long since)
    {
        var result = await Call(sp, s => s.SavesAsync(key, since, default));
        Status(result).Should().Be(200);
        var context = new DefaultHttpContext { RequestServices = sp };
        using var body = new AsyncOnlyStream();
        context.Response.Body = body;
        await result.ExecuteAsync(context);
        return [.. JsonDocument.Parse(body.ToArray()).RootElement.GetProperty("saves").EnumerateArray()];
    }

    [Fact]
    public async Task Only_its_owner_follows_a_drawing_until_it_is_deleted()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        using var tab = await FollowAsync(sp, key);

        foreach (var (user, asked) in new[] { ("users/2", key), ("users/1", "00000000000000000000000000000000"), ("users/1", "no/key") })
        {
            using var scope = Container(new User(user)).CreateScope();
            (await ActivatorUtilities.CreateInstance<DrawingChannel>(scope.ServiceProvider).MayFollowAsync(asked, default)).Should().BeFalse();
        }
        using (var scope = Container(new User(null)).CreateScope())
            (await ActivatorUtilities.CreateInstance<DrawingChannel>(scope.ServiceProvider).MayFollowAsync(key, default)).Should().BeFalse();

        Status(await Call(sp, s => s.DeleteAsync(key, default))).Should().Be(204);
        tab.Ended.Should().BeTrue();
    }

    /// <summary>A redrawn raster (§5.36): its images joined, colour first, and drawn at the content version <paramref name="version"/>.</summary>
    private static async Task<IResult> PutRasterAsync(ServiceProvider sp, string key, string raster, long version, byte[] colour, byte[] layer, string type = "image/webp", string generation = "0")
    {
        using var body = new MemoryStream([.. colour, .. layer]);
        return await Call(sp, s => s.PutRasterAsync(key, generation, raster, new RasterPut(version, 5000, colour.Length, type), body, default));
    }

    [Fact]
    public async Task A_redrawn_raster_is_taken_at_the_version_it_was_drawn_at_and_never_over_a_newer_one()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        const string raster = "1F:12:134217728:134217728";
        Status(await ApplyAsync(sp, key, 1, UpsertIn(raster, "20"))).Should().Be(200);
        var bytes = (await HeadAsync(key)).Bytes;

        // Drawn at version 2, the content's.
        Status(await PutRasterAsync(sp, key, raster, 2, Webp(1), Webp(2))).Should().Be(200);
        (await RasterImageAsync(sp, key, "0", raster, "colour")).Bytes.Should().Equal(Webp(1));
        (await RasterImageAsync(sp, key, "0", raster, "layer")).Bytes.Should().Equal(Webp(2));
        var content = await HeadAsync(key);
        content.Rasters.Should().Be(1);
        content.Bytes.Should().Be(bytes + Webp(1).Length + Webp(2).Length);
        var index = await ReadAsync(sp, key);
        index.GetProperty("rasters")[0].GetProperty("version").GetInt64().Should().Be(2);

        // A version the content hasn't reached is refused.
        Status(await PutRasterAsync(sp, key, raster, 3, Webp(3), Webp(4))).Should().Be(409);

        // After the next save, one drawn at it replaces the raster, and one drawn before it is refused.
        Status(await ApplyAsync(sp, key, 2, UpsertIn(raster, "21"))).Should().Be(200);
        // The cell's bytes after the save, without the raster's.
        bytes = (await HeadAsync(key)).Bytes - Webp(1).Length - Webp(2).Length;
        Status(await PutRasterAsync(sp, key, raster, 3, Png(5), Png(6), "image/png")).Should().Be(200);
        Status(await PutRasterAsync(sp, key, raster, 2, Webp(1), Webp(2))).Should().Be(409);
        (await RasterImageAsync(sp, key, "0", raster, "colour")).Bytes.Should().Equal(Png(5));
        (await HeadAsync(key)).Bytes.Should().Be(bytes + Png(5).Length + Png(6).Length);
        (await HeadAsync(key)).Rasters.Should().Be(1);

        // What is not a raster is refused: a wrong name, an image not of its type, another generation.
        Status(await PutRasterAsync(sp, key, "pack:1", 3, Webp(1), Webp(2))).Should().Be(400);
        Status(await PutRasterAsync(sp, key, raster, 3, Png(1), Webp(2))).Should().Be(400);
        Status(await PutRasterAsync(sp, key, raster, 3, Webp(1), Webp(2), generation: "00000000000000aa")).Should().Be(404);

        // A raster that fell under T goes, but not by a redraw older than it.
        Status(await Call(sp, s => s.DeleteRasterAsync(key, "0", raster, 2, default))).Should().Be(409);
        Status(await Call(sp, s => s.DeleteRasterAsync(key, "0", raster, 3, default))).Should().Be(204);
        content = await HeadAsync(key);
        content.Rasters.Should().Be(0);
        content.Bytes.Should().Be(bytes);
        Status(await Call(sp, s => s.DeleteRasterAsync(key, "0", raster, 3, default))).Should().Be(204);

        Status(await PutRasterAsync(Container(new User("users/2")), key, raster, 3, Webp(1), Webp(2))).Should().Be(404);
    }

    [Fact]
    public async Task A_stored_raster_is_published_on_the_drawings_live_channel()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        const string raster = "1F:12:134217728:134217728";
        Status(await ApplyAsync(sp, key, 1, UpsertIn(raster, "20"))).Should().Be(200);
        using var tab = await FollowAsync(sp, key);

        // Another tab that shows the raster fetches it again at this version (§5.45).
        Status(await PutRasterAsync(sp, key, raster, 2, Webp(1), Webp(2))).Should().Be(200);
        var message = tab.Next();
        message.GetProperty("type").GetString().Should().Be("raster");
        message.GetProperty("name").GetString().Should().Be(raster);
        message.GetProperty("version").GetInt64().Should().Be(2);
        message.GetProperty("imageType").GetString().Should().Be("image/webp");

        // A refused put stores nothing, so it says nothing.
        Status(await PutRasterAsync(sp, key, raster, 3, Webp(3), Webp(4))).Should().Be(409);
        tab.HasMessage.Should().BeFalse();
    }

    [Fact]
    public async Task Another_coordinate_system_has_every_tab_open_the_drawing_again()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, UpsertIn("pack:0", "B1"))).Should().Be(200);
        using var tab = await FollowAsync(sp, key);

        Status(await Call(sp, s => s.UpdateAsync(key, new UpdateDrawingRequest(null, "EPSG:3812", null, null), default))).Should().Be(200);
        var message = tab.Next();
        message.GetProperty("type").GetString().Should().Be("restored");
        message.GetProperty("version").GetInt64().Should().Be(2, "the shapes did not change");
        // One that was away hears of it when it is back: its system is another one.
        (await FollowStateAsync(sp, key)).State.GetProperty("crs").GetString().Should().Be("EPSG:3812");

        // The same system again, or another name, changes nothing that a tab shows of the drawing itself.
        Status(await Call(sp, s => s.UpdateAsync(key, new UpdateDrawingRequest("Renamed", "EPSG:3812", null, null), default))).Should().Be(200);
        tab.HasMessage.Should().BeFalse();
    }

    [Fact]
    public async Task A_lease_needs_a_tab_name_of_at_most_64_characters()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);

        Status(await Call(sp, s => s.TakeLeaseAsync(key, new LeaseRequest(null), default))).Should().Be(400);
        Status(await Call(sp, s => s.TakeLeaseAsync(key, new LeaseRequest(new string('a', 65)), default))).Should().Be(400);
        Status(await Call(sp, s => s.TakeLeaseAsync(key, new LeaseRequest(new string('a', 64)), default))).Should().Be(200);
    }

    [Fact]
    public async Task A_lease_names_its_parts_shortly_and_its_handles_in_range()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);

        foreach (var refused in new LeaseRequest[]
        {
            new("tab", []),
            new("tab", ["S"]),
            new("tab", [new string('b', 17)]),
            new("tab", [.. Enumerable.Range(0, DrawingLeases.MaxParts + 1).Select(n => $"b{n}")]),
            new("tab", For: "ever"),
            new("tab", Recipient: new string('a', 65)),
            new("tab", Next: -1),
            new("tab", Seed: 1L << 53),
        })
            Status(await Call(sp, s => s.TakeLeaseAsync(key, refused, default))).Should().Be(400);
        Status(await Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(1, [Upsert("1F")], null, null, "tab", Parts: ["no/part"]), default))).Should().Be(400);
    }

    [Fact]
    public async Task A_coordinate_system_must_be_an_epsg_code()
    {
        var sp = Container(new User("users/1"));
        Status(await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("x", "+proj=lcc", null, null), default))).Should().Be(400);
        Status(await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("x", "EPSG:3812", "EPSG:5710", LineworkMode.Free), default))).Should().Be(200);
    }

    [Fact]
    public async Task Operations_upsert_and_delete_records_across_chunks_and_bump_the_version()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        string a1 = Handle("a", 0), b2 = Handle("b", 0), b3 = Handle("b", 1);

        var saved = await Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(1, [Upsert(a1), Upsert(b2), Upsert(b3)], null, 3, null), default));
        Status(saved).Should().Be(200);
        Body(saved).GetProperty("version").GetInt64().Should().Be(2);

        var head = await HeadAsync(key);
        head.ChunkDepth.Should().Be(1);
        (await ChunkKeysAsync(key)).Should().BeEquivalentTo(["a", "b"]);
        head.HeadRecords.Should().Be(3);

        var deleted = new ApplyOpsRequest(2, [new DrawingOp("delete", a1, null, null), Upsert(b2, """{"$t":"Point","thickness":5}""")], null, 2, null);
        Status(await Call(sp, s => s.ApplyAsync(key, deleted, default))).Should().Be(200);

        var read = await ReadAsync(sp, key);
        read.GetProperty("version").GetInt64().Should().Be(3);
        var records = Records(read);
        records.Keys.Should().BeEquivalentTo([b2, b3]);
        records[b2].GetProperty("thickness").GetInt32().Should().Be(5);
        (await ChunkKeysAsync(key)).Should().BeEquivalentTo(["b"]);

        using var session = Store.OpenSession();
        (await session.LoadAsync<DrawingChunk>($"DrawingChunks/{key}/0/a")).Should().BeNull();
        // The entity count is the editor's, for the drawing list.
        (await session.LoadAsync<Drawing>($"Drawings/{key}"))!.EntityCount.Should().Be(2);
        read.GetProperty("headRecords").GetInt64().Should().Be(2);
    }

    [Fact]
    public async Task A_save_from_an_older_version_answers_409_with_the_current_one()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, Upsert("1"))).Should().Be(200);

        var stale = await ApplyAsync(sp, key, 1, Upsert("2"));
        Status(stale).Should().Be(409);
        Body(stale).GetProperty("version").GetInt64().Should().Be(2);
        Records(await ReadAsync(sp, key)).Keys.Should().BeEquivalentTo(["1"]);
    }

    [Fact]
    public async Task Only_a_save_that_changes_an_entity_moves_when_the_entities_last_changed()
    {
        // docs/mercator_pcb_PRD.md §5.8, the settle rule: a link compares this time, so a save of head records only (a link's own
        // bookkeeping) never makes the drawing look changed to a drawing that links it.
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, UpsertIn("1F:0:0:0", "20"))).Should().Be(200);
        DateTimeOffset? entities;
        using (var session = Store.OpenSession())
        {
            var drawing = (await session.LoadAsync<Drawing>($"Drawings/{key}"))!;
            drawing.EntitiesModifiedAt.HasValue.Should().BeTrue("a save with an entity sets it");
            (drawing.EntitiesModifiedAt == drawing.ModifiedAt).Should().BeTrue("a save with an entity moves both");
            entities = drawing.EntitiesModifiedAt;
        }

        Status(await ApplyAsync(sp, key, 2, new DrawingOp("head", null, null, Json("""{"schema":1,"document":{"$t":"CadDocument"}}""")))).Should().Be(200);
        using (var session = Store.OpenSession())
        {
            var drawing = (await session.LoadAsync<Drawing>($"Drawings/{key}"))!;
            (drawing.EntitiesModifiedAt == entities).Should().BeTrue("a save of head records only leaves it");
            (drawing.ModifiedAt > entities).Should().BeTrue("the head save is a save");
        }

        // The list states it, so a link's page compares it.
        var list = Body(await Call(sp, s => s.ListAsync(null, default)));
        list.GetProperty("drawings")[0].GetProperty("entitiesModifiedAt").GetDateTimeOffset().Should().Be(entities!.Value);
    }

    [Fact]
    public async Task The_head_operation_replaces_the_head()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, new DrawingOp("head", null, null, Json("""{"schema":1,"document":{"$t":"CadDocument","layers":{"$h":"2"}}}""")))).Should().Be(200);

        var read = await ReadAsync(sp, key);
        read.GetProperty("head").GetProperty("document").GetProperty("layers").GetProperty("$h").GetString().Should().Be("2");
        (await ChunkKeysAsync(key)).Should().BeEmpty();
    }

    [Theory]
    [InlineData("""{"op":"upsert","handle":"1f","value":{}}""")]
    [InlineData("""{"op":"upsert","handle":"01F","value":{}}""")]
    [InlineData("""{"op":"upsert","handle":"0","value":{}}""")]
    [InlineData("""{"op":"upsert","handle":"123456789ABCDEF01","value":{}}""")]
    [InlineData("""{"op":"upsert","handle":"1F","value":3}""")]
    [InlineData("""{"op":"delete"}""")]
    [InlineData("""{"op":"head","value":[1]}""")]
    [InlineData("""{"op":"move","handle":"1F"}""")]
    [InlineData("""{"op":"upsert","handle":"1F","cell":"nowhere","value":{}}""")]
    [InlineData("""{"op":"upsert","handle":"1F","cell":"1F:0:0","value":{}}""")]
    public async Task Invalid_operations_answer_400(string op)
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        var parsed = JsonSerializer.Deserialize<DrawingOp>(op, JsonSerializerOptions.Web)!;
        Status(await ApplyAsync(sp, key, 1, parsed)).Should().Be(400);
        (await VersionAsync(key)).Should().Be(1);
    }

    [Fact]
    public async Task A_chunk_past_the_split_size_splits_the_drawing_one_level_deeper()
    {
        var sp = Container(new User("users/1"), q => q.ChunkSplitBytes = 600);
        var key = await CreateAsync(sp);
        var first = Enumerable.Range(0, 4).Select(i => Upsert(Handle("a" + i, 0))).ToArray();
        Status(await ApplyAsync(sp, key, 1, first)).Should().Be(200);
        (await HeadAsync(key)).ChunkDepth.Should().Be(1);

        var more = Enumerable.Range(0, 12).Select(i => Upsert(Handle("a" + (i % 4), 1 + i / 4))).ToArray();
        var saved = await ApplyAsync(sp, key, 2, more);
        Status(saved).Should().Be(200);
        Body(saved).GetProperty("version").GetInt64().Should().Be(3);

        var head = await HeadAsync(key);
        head.ChunkDepth.Should().Be(2);
        (await ChunkKeysAsync(key)).Should().BeEquivalentTo(["a0", "a1", "a2", "a3"]);
        head.HeadRecords.Should().Be(16);
        var read = await ReadAsync(sp, key);
        read.GetProperty("complete").GetBoolean().Should().BeTrue();
        Records(read).Count.Should().Be(16);

        using var session = Store.OpenSession();
        (await session.LoadAsync<DrawingChunk>($"DrawingChunks/{key}/0/a")).Should().BeNull();
    }

    [Fact]
    public async Task A_head_chunk_has_no_cap_at_the_deepest_level()
    {
        // D33: no part of a drawing is capped; the split size only spreads the head over more chunks.
        var sp = Container(new User("users/1"), q => q.ChunkSplitBytes = 100);
        var key = await CreateAsync(sp);
        var big = Upsert("1F", $$"""{"$t":"TextEntity","value":"{{new string('x', 2_000)}}"}""");

        Status(await ApplyAsync(sp, key, 1, big)).Should().Be(200);

        (await HeadAsync(key)).ChunkDepth.Should().Be(DrawingService.MaxChunkDepth);
        Records(await ReadAsync(sp, key))["1F"].GetProperty("value").GetString().Should().HaveLength(2_000);
    }

    [Fact]
    public async Task The_storage_quota_answers_413()
    {
        var storage = Container(new User("users/2"), q => q.MaxStorageBytes = 100);
        var key = await CreateAsync(storage);
        var result = await ApplyAsync(storage, key, 1, Upsert("1", $$"""{"t":"{{new string('x', 120)}}"}"""));
        Status(result).Should().Be(413);
        Body(result).GetProperty("code").GetString().Should().Be("quota.storage");
        (await VersionAsync(key)).Should().Be(1);
    }

    [Fact]
    public async Task A_save_by_cell_merges_the_cells_records_and_states_its_count_and_box()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        const string cell = "1F:0:0:0";

        var first = new ApplyOpsRequest(1, [UpsertIn(cell, "A1"), UpsertIn(cell, "A2"), Upsert("2")], [new DrawingCellState(cell, 2, [0, 0, 10, 5])], 2, null);
        Status(await Call(sp, s => s.ApplyAsync(key, first, default))).Should().Be(200);

        var read = await ReadAsync(sp, key);
        var index = read.GetProperty("cells").EnumerateArray().Should().ContainSingle().Which;
        index.GetProperty("cell").GetString().Should().Be(cell);
        index.GetProperty("entities").GetInt64().Should().Be(2);
        index.GetProperty("records").GetInt64().Should().Be(2);
        index.GetProperty("version").GetInt64().Should().Be(2);
        index.GetProperty("box").EnumerateArray().Select(v => v.GetDouble()).Should().Equal(0, 0, 10, 5);
        Records(read).Keys.Should().BeEquivalentTo(["2"]);
        (await CellRecordsAsync(sp, key, "0", cell)).Keys.Should().BeEquivalentTo(["A1", "A2"]);

        // A record the save leaves alone is copied as stored; a change replaces its line; a delete drops it.
        var second = new ApplyOpsRequest(2, [UpsertIn(cell, "A2", """{"$t":"Point","thickness":5}"""), new DrawingOp("delete", "A1", cell, null)], [new DrawingCellState(cell, 1, [1, 1, 2, 2])], 2, null);
        Status(await Call(sp, s => s.ApplyAsync(key, second, default))).Should().Be(200);
        var records = await CellRecordsAsync(sp, key, "0", cell);
        records.Keys.Should().BeEquivalentTo(["A2"]);
        records["A2"].GetProperty("thickness").GetInt32().Should().Be(5);
        (await ChunkKeysAsync(key)).Should().HaveCount(1);

        // A cell left without records goes.
        Status(await ApplyAsync(sp, key, 3, new DrawingOp("delete", "A2", cell, null))).Should().Be(200);
        (await ReadAsync(sp, key)).GetProperty("cells").GetArrayLength().Should().Be(0);
        Status(await Call(sp, s => s.GetCellAsync(key, "0", cell, default))).Should().Be(404);
        (await ChunkKeysAsync(key)).Should().HaveCount(1);
    }

    [Fact]
    public async Task A_save_states_only_cells_that_exist()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        var request = new ApplyOpsRequest(1, [Upsert("2")], [new DrawingCellState("1F:0:0:0", 3, null)], 1, null);
        var result = await Call(sp, s => s.ApplyAsync(key, request, default));
        Status(result).Should().Be(400);
        Body(result).GetProperty("code").GetString().Should().Be("cells.unknown");
        (await VersionAsync(key)).Should().Be(1);
    }

    [Fact]
    public async Task An_import_stores_its_parts_apart_until_the_commit_swaps_them_in()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        string a = Handle("a", 0), f = Handle("f", 0), b = Handle("b", 0), c = Handle("c", 0);
        Status(await ApplyAsync(sp, key, 1, Upsert(a), Upsert(f))).Should().Be(200);

        (await OpenImportAsync(sp, "users/1", key, 1)).Status.Should().Be(409);
        var import = await ImportAsync(sp, "users/1", key, 2);
        import.State.Should().MatchRegex("^[0-9a-f]{16}$");

        (await SendAsync(sp, import, ChunkPart("b", (b, """{"$t":"Layer"}""")), CellPart("1F:0:0:0", 2, [0, 0, 4, 4], ("A1", """{"$t":"Line"}"""), ("A2", """{"$t":"Arc"}""")))).Should().BeNull();
        // A retried batch stores the same parts again, and counts them once.
        (await SendAsync(sp, import, ChunkPart("b", (b, """{"$t":"Layer"}""")))).Should().BeNull();
        (await SendAsync(sp, import, ChunkPart("c", (c, """{"$t":"Layer"}""")), CellPart("pack:0", 1, null, ("B1", """{"$t":"Point"}""")))).Should().BeNull();

        // Before the commit, a load still reads the content the import replaces.
        Records(await ReadAsync(sp, key)).Keys.Should().BeEquivalentTo([a, f]);

        var committed = await CommitImportAsync(sp, import, """{"schema":1,"document":{"$t":"CadDocument"}}""");
        committed.Succeeded.Should().BeTrue(committed.Error);
        var answer = JsonSerializer.SerializeToElement(committed.Body, JsonSerializerOptions.Web);
        answer.GetProperty("version").GetInt64().Should().Be(3);
        answer.GetProperty("generation").GetString().Should().Be(import.State);

        var read = await ReadAsync(sp, key);
        read.GetProperty("complete").GetBoolean().Should().BeTrue();
        read.GetProperty("generation").GetString().Should().Be(import.State);
        Records(read).Keys.Should().BeEquivalentTo([b, c]);
        read.GetProperty("head").GetProperty("schema").GetInt32().Should().Be(1);
        read.GetProperty("entityCount").GetInt64().Should().Be(3);
        read.GetProperty("cells").EnumerateArray().Select(x => x.GetProperty("cell").GetString()).Should().BeEquivalentTo(["1F:0:0:0", "pack:0"]);
        (await CellRecordsAsync(sp, key, import.State!, "1F:0:0:0")).Keys.Should().BeEquivalentTo(["A1", "A2"]);
        // The viewer's cache takes the bytes as stored, and inflates them itself (§5.17).
        (await CellRecordsAsync(sp, key, import.State!, "1F:0:0:0", asStored: true)).Keys.Should().BeEquivalentTo(["A1", "A2"]);
        // Each form has its own ETag: a 304 for the other one would make the browser use the form it has.
        var (_, inflated) = await CellAnswerAsync(sp, key, import.State!, "1F:0:0:0", "*/*");
        var (_, stored) = await CellAnswerAsync(sp, key, import.State!, "1F:0:0:0", "application/gzip");
        stored.Should().NotBe(inflated);
        (await CellAnswerAsync(sp, key, import.State!, "1F:0:0:0", "application/gzip", inflated)).Should().Be((200, stored));
        (await CellAnswerAsync(sp, key, import.State!, "1F:0:0:0", "*/*", stored)).Should().Be((200, inflated));
        (await CellAnswerAsync(sp, key, import.State!, "1F:0:0:0", "application/gzip", stored)).Should().Be((304, stored));
        (await CellAnswerAsync(sp, key, import.State!, "1F:0:0:0", "*/*", inflated)).Should().Be((304, inflated));
        // The old generation is gone, and the totals match what is stored.
        (await ChunkKeysAsync(key)).Should().BeEquivalentTo(["b", "c"]);
        using (var session = Store.OpenSession())
            (await session.LoadStartingWithAsync<DrawingImport>($"DrawingImports/{key}/")).Should().BeEmpty();

        // A commit whose answer was lost answers the same; a save goes on from the import's version.
        var again = await CommitImportAsync(sp, import);
        JsonSerializer.SerializeToElement(again.Body, JsonSerializerOptions.Web).GetProperty("version").GetInt64().Should().Be(3);
        Status(await ApplyAsync(sp, key, 3, UpsertIn("pack:0", "B2"))).Should().Be(200);
        (await CellRecordsAsync(sp, key, import.State!, "pack:0")).Keys.Should().BeEquivalentTo(["B1", "B2"]);
    }

    [Fact]
    public async Task A_converted_drawing_is_committed_with_its_new_system()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);

        var import = await ImportAsync(sp, "users/1", key, 1);
        var refused = await Upload(sp, h => h.CommitAsync(import, Json("""{"head":{"schema":1},"crs":"Lambert"}"""), default));
        refused.Status.Should().Be(400);

        var committed = await Upload(sp, h => h.CommitAsync(import, Json("""{"head":{"schema":1},"crs":"EPSG:3812"}"""), default));
        committed.Succeeded.Should().BeTrue();
        using var session = Store.OpenSession();
        (await session.LoadAsync<Drawing>(DrawingService.DrawingId(key)))!.Crs.Should().Be("EPSG:3812");
        (await session.LoadAsync<DrawingContent>(DrawingService.ContentId(key)))!.Version.Should().Be(2);
    }

    [Fact]
    public async Task A_replaced_drawing_has_every_tab_open_it_again()
    {
        // docs/mercator_library_update_PRD.md S5: a tab that kept the old records would save them into the new content.
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, UpsertIn("pack:0", "B1"))).Should().Be(200);
        using var tab = await FollowAsync(sp, key);

        (await CommitImportAsync(sp, await ImportAsync(sp, "users/1", key, 2))).Succeeded.Should().BeTrue();
        var message = tab.Next();
        message.GetProperty("type").GetString().Should().Be("restored");
        message.GetProperty("version").GetInt64().Should().Be(3);
        Status(await Call(sp, s => s.SavesAsync(key, 2, default))).Should().Be(409, "no save leads from the old content to this one");
    }

    [Fact]
    public async Task The_list_names_the_folder_each_drawing_is_in()
    {
        // docs/mercator_library_update_PRD.md D9: two libraries of one name are told apart by their folders.
        var sp = Container(new User("users/1"));
        using (var session = Store.OpenSession())
        {
            await session.StoreAsync(new Folder { Id = "folders/symbols", Name = "Symbols", CreatedBy = "users/1" });
            await session.SaveChangesAsync();
        }
        Status(await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Trees", null, null, null, EMercatorDrawingKind.StyleDrawing, "folders/symbols"), default))).Should().Be(200);
        Status(await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Wells", null, null, null, EMercatorDrawingKind.StyleDrawing), default))).Should().Be(200);

        var listed = Body(await Call(sp, s => s.ListAsync("StyleDrawing", default))).GetProperty("drawings").EnumerateArray()
            .ToDictionary(d => d.GetProperty("name").GetString()!, d => d.GetProperty("folder").GetString());
        listed["Trees"].Should().Be("Symbols");
        listed["Wells"].Should().BeNull();
    }

    [SkippableFact]
    public async Task The_list_has_a_library_made_just_before_also_while_the_index_lags_behind()
    {
        Skip.IfNot(Store.ProviderName == SparkStoreProviders.RavenDb, "An index that lags behind a write is RavenDB's.");
        // docs/mercator_library_update_PRD.md D21: an open drawing asks for the list once, so a library missing from that
        // answer is taken for gone, and no message says that its symbols have changed.
        var sp = Container(new User("users/1"));
        async Task MakeAsync(string name)
            => Status(await Call(sp, s => s.CreateAsync(new CreateDrawingRequest(name, null, null, null, EMercatorDrawingKind.StyleDrawing), default))).Should().Be(200);
        async Task<List<string?>> NamesAsync()
            => [.. Body(await Call(sp, s => s.ListAsync("StyleDrawing", default))).GetProperty("drawings").EnumerateArray().Select(d => d.GetProperty("name").GetString())];

        await MakeAsync("Trees");
        (await NamesAsync()).Should().BeEquivalentTo(["Trees"]);

        var maintenance = Store.AsRavenStore().Maintenance;
        await maintenance.SendAsync(new StopIndexingOperation());
        await MakeAsync("Wells");
        var names = NamesAsync();
        await Task.WhenAny(names, Task.Delay(TimeSpan.FromSeconds(1)));
        await maintenance.SendAsync(new StartIndexingOperation());
        (await names).Should().BeEquivalentTo(["Trees", "Wells"]);
    }

    [Fact]
    public async Task An_import_stores_its_rasters_and_cell_counts_and_the_drawing_lists_them()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        var import = await ImportAsync(sp, "users/1", key, 1);
        const string low = "1F:12:134217728:134217728", high = "1F:13:67108864:67108864";

        (await SendAsync(sp, import,
            CellPart(low, 2, [0, 0, 4, 4], ("A1", """{"$t":"Line"}"""), ("A2", """{"$t":"Arc"}""")),
            RasterPart(low, 5000, Webp(1), Webp(2)),
            RasterPart(high, 20_000, Png(3), Png(4), "image/png"))).Should().BeNull();
        // A retried batch stores the same raster again, and counts it once.
        (await SendAsync(sp, import, RasterPart(low, 5000, Webp(1), Webp(2)))).Should().BeNull();
        (await CommitImportAsync(sp, import)).Succeeded.Should().BeTrue();

        var read = await ReadAsync(sp, key);
        read.GetProperty("complete").GetBoolean().Should().BeTrue();
        read.GetProperty("cells")[0].GetProperty("primitives").GetInt64().Should().Be(6);
        var rasters = read.GetProperty("rasters").EnumerateArray().ToDictionary(r => r.GetProperty("raster").GetString()!);
        rasters.Keys.Should().BeEquivalentTo([low, high]);
        rasters[low].GetProperty("count").GetInt64().Should().Be(5000);
        rasters[low].GetProperty("type").GetString().Should().Be("image/webp");
        rasters[high].GetProperty("type").GetString().Should().Be("image/png");

        var colour = await RasterImageAsync(sp, key, import.State!, low, "colour");
        colour.Bytes.Should().Equal(Webp(1));
        colour.Type.Should().Be("image/webp");
        (await RasterImageAsync(sp, key, import.State!, low, "layer")).Bytes.Should().Equal(Webp(2));
        (await RasterImageAsync(sp, key, import.State!, high, "layer")).Bytes.Should().Equal(Png(4));
        Status(await Call(sp, s => s.GetRasterAsync(key, import.State!, low, "depth", default))).Should().Be(404);
        Status(await Call(sp, s => s.GetRasterAsync(key, import.State!, "pack:0", "colour", default))).Should().Be(404);
        // The totals count the rasters' bytes, and nothing of another generation is left.
        await ChunkKeysAsync(key);
    }

    [Fact]
    public async Task An_import_refuses_parts_that_are_not_what_they_say()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        var import = await ImportAsync(sp, "users/1", key, 1);
        string a = Handle("a", 0), b = Handle("b", 0);

        async Task<string?> Refusal(params SparkUploadPart[] parts) => (await SendAsync(sp, import, parts))?.Code;

        (await Refusal(ChunkPart("a", (b, "{}")))).Should().Be("import.part");
        (await Refusal(ChunkPart("ab", (Handle("ab", 0), "{}")), ChunkPart("c", (Handle("c", 0), "{}")))).Should().Be("import.part");
        (await Refusal(ChunkPart("a", (a, "3")))).Should().Be("import.part");
        (await Refusal(Part("cell:1F:0:0:0", Encoding.UTF8.GetBytes("[\"1\",{}]\n"), JsonSerializer.SerializeToElement(new { entities = 1, primitives = 1 })))).Should().Be("import.part");
        (await Refusal(CellPart("1F:0:0:0", 2, null, ("1", "{}"), ("1", "{}")))).Should().Be("import.cell");
        (await Refusal(CellPart("1F:0:0:0", 1, null, ("1f", "{}")))).Should().Be("import.cell");
        (await Refusal(CellPart("1F:0:0:0", 1, [5, 0, 1, 1], ("1", "{}")))).Should().Be("import.part");
        (await Refusal(CellPart("nowhere", 1, null, ("1", "{}")))).Should().Be("import.part");
        (await Refusal(Part("rasters:0", [1, 2, 3], null))).Should().Be("import.part");
        // A cell states its primitives (§5.16).
        (await Refusal(Part("cell:1F:0:0:0", Gzip(("1", "{}")), JsonSerializer.SerializeToElement(new { entities = 1 })))).Should().Be("import.part");
        // A raster is a tree node's, states its count, where its colour image ends and its type, and its images are that type.
        (await Refusal(RasterPart("pack:0", 1, Webp(1), Webp(2)))).Should().Be("import.part");
        (await Refusal(Part("raster:1F:0:0:0", [.. Webp(1), .. Webp(2)], null))).Should().Be("import.part");
        (await Refusal(RasterPart("1F:0:0:0", -1, Webp(1), Webp(2)))).Should().Be("import.part");
        (await Refusal(RasterPart("1F:0:0:0", 1, Webp(1), Webp(2), "image/gif"))).Should().Be("import.part");
        (await Refusal(RasterPart("1F:0:0:0", 1, Png(1), Png(2)))).Should().Be("import.part");
        (await Refusal(RasterPart("1F:0:0:0", 1, Webp(1), [1, 2, 3]))).Should().Be("import.part");
        (await Refusal(Part("raster:1F:0:0:0", Webp(1), JsonSerializer.SerializeToElement(new { count = 1, colourBytes = 100, type = "image/webp" })))).Should().Be("import.part");

        // Chunks of another depth than the import's first are refused at its flush.
        (await Refusal(ChunkPart("a", (a, "{}")))).Should().BeNull();
        (await Refusal(ChunkPart("ab", (Handle("ab", 0), "{}")))).Should().Be("import.part");
    }

    [Fact]
    public async Task An_abort_drops_the_generation_but_never_the_committed_one()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        var import = await ImportAsync(sp, "users/1", key, 1);
        (await SendAsync(sp, import, CellPart("pack:0", 1, null, ("1", "{}")), RasterPart("1F:12:0:0", 5000, Webp(1), Webp(2)))).Should().BeNull();

        await Upload(sp, async h =>
        {
            await h.AbortAsync(import, default);
            return 0;
        });
        using (var session = Store.OpenSession())
        {
            (await session.LoadStartingWithAsync<DrawingCell>($"DrawingCells/{key}/")).Should().BeEmpty();
            (await session.LoadStartingWithAsync<DrawingRaster>($"DrawingRasters/{key}/")).Should().BeEmpty();
            (await session.LoadStartingWithAsync<DrawingImport>($"DrawingImports/{key}/")).Should().BeEmpty();
        }

        // A commit that succeeded before its session recorded it: a later abort of that session leaves it.
        var second = await ImportAsync(sp, "users/1", key, 1);
        (await SendAsync(sp, second, CellPart("pack:0", 1, null, ("1", "{}")))).Should().BeNull();
        (await CommitImportAsync(sp, second)).Succeeded.Should().BeTrue();
        await Upload(sp, async h =>
        {
            await h.AbortAsync(second, default);
            return 0;
        });
        (await CellRecordsAsync(sp, key, second.State!, "pack:0")).Keys.Should().BeEquivalentTo(["1"]);
    }

    [Fact]
    public async Task The_storage_quota_refuses_an_import_batch_and_its_commit()
    {
        var sp = Container(new User("users/1"), q => q.MaxStorageBytes = 400);
        var key = await CreateAsync(sp);
        var import = await ImportAsync(sp, "users/1", key, 1);
        var big = Enumerable.Range(1, 40).Select(i => (i.ToString("X"), $$"""{"v":"{{Guid.NewGuid():N}}"}""")).ToArray();

        var refused = await SendAsync(sp, import, CellPart("pack:0", 40, null, big));

        refused!.Status.Should().Be(413);
        refused.Code.Should().Be("quota.storage");
        var commit = await CommitImportAsync(sp, import, $$"""{"t":"{{new string('x', 500)}}"}""");
        commit.Code.Should().Be("quota.storage");
        (await VersionAsync(key)).Should().Be(1);
    }

    [Fact]
    public async Task The_storage_total_is_the_owners_drawings_and_snapshots()
    {
        // One row per owner (Storage_ByOwner): the drawings' content and the snapshots' frozen content (§5.44), and
        // nobody else's.
        using (var s = Store.OpenSession())
        {
            await s.StoreAsync(new Drawing
            {
                Name = "a",
                CreatedBy = "users/1",
                ContentBytes = 100,
            });
            await s.StoreAsync(new Drawing
            {
                Name = "b",
                CreatedBy = "users/1",
                ContentBytes = 250,
            });
            await s.StoreAsync(new Drawing
            {
                Name = "c",
                CreatedBy = "users/2",
                ContentBytes = 999,
            });
            await s.StoreAsync(new EditorSnapshot
            {
                Id = "EditorSnapshots/a/00000000000000000000000000000001",
                DocumentKey = "a",
                OwnerId = "users/1",
                Bytes = 40,
            });
            await s.StoreAsync(new EditorSnapshot
            {
                Id = "EditorSnapshots/c/00000000000000000000000000000002",
                DocumentKey = "c",
                OwnerId = "users/2",
                Bytes = 7,
            });
            await s.SaveChangesAsync();
        }

        var sp = Container(new User("users/1"));
        (await Call(sp, s => s.StorageBytesAsync("users/1", default, fresh: true))).Should().Be(390);
        (await Call(sp, s => s.StorageBytesAsync("users/2", default, fresh: true))).Should().Be(1006);
        (await Call(sp, s => s.StorageBytesAsync("users/3", default, fresh: true))).Should().Be(0);
    }

    [Fact]
    public void The_head_chunk_hash_matches_the_browsers_golden()
    {
        // The same handles and hashes are asserted in libs/mercator/render/src/chunks.test.ts: an import's head chunks are
        // made in the browser, and the server checks every record against them (§5.14).
        string[][] golden =
        [
            ["1", "551f758f"],
            ["1F", "65b502e3"],
            ["2A0", "8d9763b8"],
            ["FFFF", "59a7b0a3"],
            ["7FFFFFFFFFFFFFFF", "369d24a0"],
            ["10000000", "fea5dd4d"],
        ];
        foreach (var pair in golden)
            DrawingService.HashOf(pair[0]).Should().Be(pair[1]);
    }

    [Fact]
    public async Task Delete_removes_the_content_its_chunks_cells_and_imports()
    {
        var sp = Container(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, Upsert(Handle("a", 0)), Upsert(Handle("b", 0)), UpsertIn("pack:0", "C1"))).Should().Be(200);
        var open = await ImportAsync(sp, "users/1", key, 2);
        (await SendAsync(sp, open, CellPart("pack:1", 1, null, ("D1", "{}")), RasterPart("1F:12:0:0", 5000, Webp(1), Webp(2)))).Should().BeNull();

        Status(await Call(sp, s => s.DeleteAsync(key, default))).Should().Be(204);

        using var session = Store.OpenSession();
        (await session.LoadAsync<DrawingContent>($"DrawingContents/{key}")).Should().BeNull();
        (await session.LoadStartingWithAsync<DrawingChunk>($"DrawingChunks/{key}/")).Should().BeEmpty();
        (await session.LoadStartingWithAsync<DrawingCell>($"DrawingCells/{key}/")).Should().BeEmpty();
        (await session.LoadStartingWithAsync<DrawingRaster>($"DrawingRasters/{key}/")).Should().BeEmpty();
        (await session.LoadStartingWithAsync<DrawingImport>($"DrawingImports/{key}/")).Should().BeEmpty();
    }

    [Theory]
    [InlineData(0, 1)]
    [InlineData(1_000_000, 1)]
    [InlineData(1_100_000, 2)]
    [InlineData(16_000_000, 2)]
    [InlineData(17_000_000, 3)]
    [InlineData(500_000_000, 3)]
    public void The_depth_aims_at_chunks_of_64_KB(long bytes, int depth)
        => DrawingService.DepthFor(bytes).Should().Be(depth);

    [Fact]
    public void Handles_counting_up_spread_evenly_over_the_chunks()
    {
        // Handles count up from 1, so the hash, not their own digits, has to spread them (D32). FNV-1a alone gave 1,142 in
        // one chunk here, and χ²/df 10; with its finalizer 1,047 and 1.04 (ChunkKeyOf).
        var counts = Enumerable.Range(1, 16_000).GroupBy(i => DrawingService.ChunkKeyOf(i.ToString("X"), 1)).Select(g => g.Count()).ToList();
        counts.Should().HaveCount(16);
        counts.Should().AllSatisfy(c => c.Should().BeInRange(900, 1_100));
        var chiSquarePerDegree = counts.Sum(c => (c - 1_000.0) * (c - 1_000.0) / 1_000.0) / 15;
        chiSquarePerDegree.Should().BeLessThan(2);
    }
}
