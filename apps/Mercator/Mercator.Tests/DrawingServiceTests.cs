using System.Reflection;
using System.Text;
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
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;
using Raven.Client.Documents;
using Raven.Client.Documents.Session;

namespace Mercator.Tests;

/// <summary>
/// The drawing API at the service level (docs/mercator_PRD.md Stage 0, S3, D32): ownership, saves of records by handle,
/// version conflicts, chunk splitting, quotas and the streamed import, against a real RavenDB.
/// </summary>
public sealed class DrawingServiceTests : RavenSparkTestDriver
{
    private sealed class User(string? id) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>([]);
    }

    private ServiceProvider Services(User user, Action<MercatorQuotas>? quotas = null)
    {
        var services = new ServiceCollection();
        services.AddSingleton(Store);
        services.AddScoped(_ => Store.OpenAsyncSession());
        services.AddSingleton<ISparkCurrentPrincipal>(user);
        services.AddSingleton<IGroupMembershipProvider>(user);
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(q => quotas?.Invoke(q));
        services.AddSingleton<DrawingChannels>();
        services.AddScoped<MercatorAccess>();
        services.AddScoped<DrawingService>();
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

    private static DrawingOp Upsert(string handle, string json = """{"$t":"Point","location":{"$t":"XYZ","x":1,"y":2,"z":0}}""")
        => new("upsert", handle, Json(json));

    private async Task<string> CreateAsync(ServiceProvider sp)
    {
        var result = await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Plan", null, null, null), default));
        Status(result).Should().Be(200);
        return Body(result).GetProperty("key").GetString()!;
    }

    private static async Task<IResult> ApplyAsync(ServiceProvider sp, string key, long version, params DrawingOp[] ops)
        => await Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(version, [.. ops], null, null), default));

    /// <summary>An import's body: the header, then each record as [handle, record], one value per line as the editor writes it.</summary>
    private static MemoryStream Import(long version, long entityCount, string head, params (string Handle, string Json)[] records)
    {
        var body = new StringBuilder($$"""{"version":{{version}},"entityCount":{{entityCount}},"head":{{head}}}""").Append('\n');
        foreach (var (handle, json) in records) body.Append($"[\"{handle}\",{json}]\n");
        return new MemoryStream(Encoding.UTF8.GetBytes(body.ToString()));
    }

    private static async Task<IResult> ReplaceAsync(ServiceProvider sp, string key, Stream body)
        => await Call(sp, s => s.ReplaceAsync(key, body, default));

    /// <summary>The drawing as the editor receives it: the content result written into a response body.</summary>
    private static async Task<JsonElement> ReadAsync(ServiceProvider sp, string key)
    {
        using var scope = sp.CreateScope();
        var result = await scope.ServiceProvider.GetRequiredService<DrawingService>().GetAsync(key, default);
        Status(result).Should().Be(200);
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        using var body = new MemoryStream();
        context.Response.Body = body;
        await result.ExecuteAsync(context);
        return JsonDocument.Parse(body.ToArray()).RootElement.Clone();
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
        using var session = Store.OpenAsyncSession();
        return await session.LoadAsync<DrawingContent>($"DrawingContents/{key}");
    }

    /// <summary>The content's version: 1 while nothing has stored it.</summary>
    private async Task<long> VersionAsync(string key) => (await StoredHeadAsync(key))?.Version ?? 1;

    /// <summary>The keys of the chunk documents that exist, checked against the head's totals and each record's chunk.</summary>
    private async Task<IReadOnlyList<string>> ChunkKeysAsync(string key)
    {
        using var session = Store.OpenAsyncSession();
        var chunks = await session.Advanced.LoadStartingWithAsync<DrawingChunk>($"DrawingChunks/{key}/", pageSize: 4096);
        var head = (await session.LoadAsync<DrawingContent>($"DrawingContents/{key}"))!;
        chunks.Sum(c => c.Count).Should().Be(head.RecordCount);
        (head.Head.Length + chunks.Sum(c => (long)c.Json.Length)).Should().Be(head.Bytes);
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
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);

        using var session = Store.OpenAsyncSession();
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
        var sp = Services(new User("users/1"));
        string key;
        using (var session = Store.OpenAsyncSession())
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
        Status(await ReplaceAsync(Services(new User("users/2")), key, Import(2, 0, "{}"))).Should().Be(404);
    }

    [Fact]
    public async Task The_drawing_quota_refuses_past_its_limit()
    {
        var sp = Services(new User("users/1"), q => q.MaxDrawings = 1);
        (await DrawingQuotaRefusalAsync(sp)).Should().BeNull();
        await CreateAsync(sp);

        var refusal = await DrawingQuotaRefusalAsync(sp);
        refusal.Should().Be("You have 1 drawings, the most allowed is 1. Delete one first.");
        var result = await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Second", null, null, null), default));
        Status(result).Should().Be(409);
        Body(result).GetProperty("code").GetString().Should().Be("quota.drawings");

        using var session = Store.OpenAsyncSession();
        (await session.Query<Drawing>().CountAsync()).Should().Be(1);
        (await session.Query<DrawingContent>().CountAsync()).Should().Be(0);
    }

    private static Task<string?> DrawingQuotaRefusalAsync(ServiceProvider sp)
        => Call(sp, s => s.DrawingQuotaRefusalAsync("users/1", default));

    /// <summary>A dependency the code under test must not call.</summary>
    public class Unused : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
            => throw new NotSupportedException($"{targetMethod?.Name} was not expected to be called.");
    }

    /// <summary>What <c>OnDisableActionsAsync</c> withheld and said, as the query result or object would carry it.</summary>
    private sealed class Target : IDisablable
    {
        public List<string> Disabled { get; } = [];
        public List<PageNotification> Notifications { get; } = [];
        public void DisableActions(params string[] actionNames) => Disabled.AddRange(actionNames);
        public void AddNotification(TranslatedString message, NotificationKind kind = NotificationKind.Info) => Notifications.Add(new(message, kind));
        public void AddNotification(string message, NotificationKind kind = NotificationKind.Info) => AddNotification(TranslatedString.Create(message), kind);
    }

    private static async Task<Target> AskAsync(ServiceProvider sp, DisableActionsPhase phase, DisableActionsTargetKind kind, string? actionName)
    {
        using var scope = sp.CreateScope();
        var actions = ActivatorUtilities.CreateInstance<DrawingActions>(scope.ServiceProvider);
        var target = new Target();
        await actions.OnDisableActionsAsync(target, new DisableActionsContext
        {
            Phase = phase,
            TargetKind = kind,
            ActionName = actionName,
        });
        return target;
    }

    [Fact]
    public async Task Past_the_drawing_quota_the_list_withholds_New_and_says_why_and_a_create_is_refused()
    {
        var sp = Services(new User("users/1"), q => q.MaxDrawings = 1);
        var list = await AskAsync(sp, DisableActionsPhase.Load, DisableActionsTargetKind.Query, null);
        list.Disabled.Should().BeEmpty();
        list.Notifications.Should().BeEmpty();

        await CreateAsync(sp);

        list = await AskAsync(sp, DisableActionsPhase.Load, DisableActionsTargetKind.Query, null);
        list.Disabled.Should().BeEquivalentTo(["New"]);
        var notice = list.Notifications.Should().ContainSingle().Which;
        notice.Kind.Should().Be(NotificationKind.Warning);
        notice.Message.GetValue("en").Should().Be("You have 1 drawings, the most allowed is 1. Delete one first.");

        var create = await AskAsync(sp, DisableActionsPhase.Submit, DisableActionsTargetKind.PersistentObject, "New");
        create.Disabled.Should().BeEquivalentTo(["New"]);

        // The quota is about New alone: a drawing's own page and its other actions are not asked about it.
        (await AskAsync(sp, DisableActionsPhase.Load, DisableActionsTargetKind.PersistentObject, null)).Disabled.Should().BeEmpty();
        (await AskAsync(sp, DisableActionsPhase.Submit, DisableActionsTargetKind.PersistentObject, "Delete")).Disabled.Should().BeEmpty();
    }

    [Fact]
    public async Task Anonymous_callers_get_401_and_other_users_404()
    {
        var anonymous = Services(new User(null));
        Status(await Call(anonymous, s => s.CreateAsync(new CreateDrawingRequest(null, null, null, null), default))).Should().Be(401);

        var key = await CreateAsync(Services(new User("users/1")));
        var other = Services(new User("users/2"));
        Status(await Call(other, s => s.GetAsync(key, default))).Should().Be(404);
        Status(await ApplyAsync(other, key, 1, Upsert("1F"))).Should().Be(404);
        Status(await ReplaceAsync(other, key, Import(1, 0, "{}"))).Should().Be(404);
        Status(await Call(other, s => s.DeleteAsync(key, default))).Should().Be(404);
        Status(await Call(other, s => s.GetAsync("not-a-key", default))).Should().Be(404);
    }

    [Fact]
    public async Task A_coordinate_system_must_be_an_epsg_code()
    {
        var sp = Services(new User("users/1"));
        Status(await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("x", "+proj=lcc", null, null), default))).Should().Be(400);
        Status(await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("x", "EPSG:3812", "EPSG:5710", LineworkMode.Free), default))).Should().Be(200);
    }

    [Fact]
    public async Task Operations_upsert_and_delete_records_across_chunks_and_bump_the_version()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        string a1 = Handle("a", 0), b2 = Handle("b", 0), b3 = Handle("b", 1);

        var saved = await Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(1, [Upsert(a1), Upsert(b2), Upsert(b3)], 3, null), default));
        Status(saved).Should().Be(200);
        Body(saved).GetProperty("version").GetInt64().Should().Be(2);

        var head = await HeadAsync(key);
        head.ChunkDepth.Should().Be(1);
        (await ChunkKeysAsync(key)).Should().BeEquivalentTo(["a", "b"]);
        head.RecordCount.Should().Be(3);

        var deleted = new ApplyOpsRequest(2, [new DrawingOp("delete", a1, null), Upsert(b2, """{"$t":"Point","thickness":5}""")], 2, null);
        Status(await Call(sp, s => s.ApplyAsync(key, deleted, default))).Should().Be(200);

        var read = await ReadAsync(sp, key);
        read.GetProperty("version").GetInt64().Should().Be(3);
        var records = Records(read);
        records.Keys.Should().BeEquivalentTo([b2, b3]);
        records[b2].GetProperty("thickness").GetInt32().Should().Be(5);
        (await ChunkKeysAsync(key)).Should().BeEquivalentTo(["b"]);

        using var session = Store.OpenAsyncSession();
        (await session.LoadAsync<DrawingChunk>($"DrawingChunks/{key}/a")).Should().BeNull();
        // The entity count is the editor's, for the drawing list; the quota counts records.
        (await session.LoadAsync<Drawing>($"Drawings/{key}"))!.EntityCount.Should().Be(2);
        read.GetProperty("recordCount").GetInt64().Should().Be(2);
    }

    [Fact]
    public async Task A_save_from_an_older_version_answers_409_with_the_current_one()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, Upsert("1"))).Should().Be(200);

        var stale = await ApplyAsync(sp, key, 1, Upsert("2"));
        Status(stale).Should().Be(409);
        Body(stale).GetProperty("version").GetInt64().Should().Be(2);
        Records(await ReadAsync(sp, key)).Keys.Should().BeEquivalentTo(["1"]);
    }

    [Fact]
    public async Task The_head_operation_replaces_the_head()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, new DrawingOp("head", null, Json("""{"schema":1,"document":{"$t":"CadDocument","layers":{"$h":"2"}}}""")))).Should().Be(200);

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
    public async Task Invalid_operations_answer_400(string op)
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        var parsed = JsonSerializer.Deserialize<DrawingOp>(op, JsonSerializerOptions.Web)!;
        Status(await ApplyAsync(sp, key, 1, parsed)).Should().Be(400);
        (await VersionAsync(key)).Should().Be(1);
    }

    [Fact]
    public async Task A_chunk_past_the_split_size_splits_the_drawing_one_level_deeper()
    {
        var sp = Services(new User("users/1"), q => q.ChunkSplitBytes = 600);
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
        head.RecordCount.Should().Be(16);
        var read = await ReadAsync(sp, key);
        read.GetProperty("complete").GetBoolean().Should().BeTrue();
        Records(read).Count.Should().Be(16);

        using var session = Store.OpenAsyncSession();
        (await session.LoadAsync<DrawingChunk>($"DrawingChunks/{key}/a")).Should().BeNull();
    }

    [Fact]
    public async Task A_chunk_too_big_at_the_deepest_level_answers_413()
    {
        var sp = Services(new User("users/1"), q =>
        {
            q.ChunkSplitBytes = 100;
            q.MaxChunkBytes = 150;
        });
        var key = await CreateAsync(sp);
        var big = Upsert("1F", $$"""{"$t":"TextEntity","value":"{{new string('x', 200)}}"}""");
        var result = await ApplyAsync(sp, key, 1, big);
        Status(result).Should().Be(413);
        Body(result).GetProperty("code").GetString().Should().Be("content.chunk");
        (await StoredHeadAsync(key)).Should().BeNull();
    }

    [Fact]
    public async Task The_record_and_storage_quotas_answer_413()
    {
        var records = Services(new User("users/1"), q => q.MaxRecords = 2);
        var key = await CreateAsync(records);
        var result = await ApplyAsync(records, key, 1, Upsert("1"), Upsert("2"), Upsert("3"));
        Status(result).Should().Be(413);
        Body(result).GetProperty("code").GetString().Should().Be("quota.records");
        result = await ReplaceAsync(records, key, Import(1, 3, "{}", ("1", "{}"), ("2", "{}"), ("3", "{}")));
        Status(result).Should().Be(413);
        Body(result).GetProperty("code").GetString().Should().Be("quota.records");

        var storage = Services(new User("users/2"), q => q.MaxStorageBytes = 100);
        var other = await CreateAsync(storage);
        result = await ApplyAsync(storage, other, 1, Upsert("1", $$"""{"t":"{{new string('x', 120)}}"}"""));
        Status(result).Should().Be(413);
        Body(result).GetProperty("code").GetString().Should().Be("quota.storage");
        (await VersionAsync(other)).Should().Be(1);
    }

    [Fact]
    public async Task An_import_replaces_the_whole_content_and_removes_the_old_chunks()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        string a = Handle("a", 0), f = Handle("f", 0), b = Handle("b", 0), c = Handle("c", 0);
        Status(await ApplyAsync(sp, key, 1, Upsert(a), Upsert(f))).Should().Be(200);

        var records = new[] { (b, """{"$t":"Line"}"""), (c, """{"$t":"Arc"}""") };
        Status(await ReplaceAsync(sp, key, Import(1, 2, "{}", records))).Should().Be(409);

        var replaced = await ReplaceAsync(sp, key, Import(2, 2, """{"schema":1,"document":{"$t":"CadDocument"}}""", records));
        Status(replaced).Should().Be(200);
        Body(replaced).GetProperty("version").GetInt64().Should().Be(3);

        var read = await ReadAsync(sp, key);
        Records(read).Keys.Should().BeEquivalentTo([b, c]);
        Records(read)[c].GetProperty("$t").GetString().Should().Be("Arc");
        read.GetProperty("head").GetProperty("schema").GetInt32().Should().Be(1);
        read.GetProperty("entityCount").GetInt64().Should().Be(2);
        (await ChunkKeysAsync(key)).Should().BeEquivalentTo(["b", "c"]);
        using var session = Store.OpenAsyncSession();
        (await session.LoadAsync<DrawingChunk>($"DrawingChunks/{key}/a")).Should().BeNull();
        (await session.LoadAsync<DrawingChunk>($"DrawingChunks/{key}/f")).Should().BeNull();
    }

    [Fact]
    public async Task A_large_import_chooses_its_depth_from_its_size()
    {
        var sp = Services(new User("users/1"), q => q.ChunkSplitBytes = 2_000);
        var key = await CreateAsync(sp);
        var records = Enumerable.Range(1, 600).Select(i => (i.ToString("X"), $$"""{"$t":"Point","value":"{{new string('x', 40)}}"}""")).ToArray();
        Status(await ReplaceAsync(sp, key, Import(1, 600, "{}", records))).Should().Be(200);

        // 600 records of ~70 characters: 16 chunks of ~2,600 pass the split size, 256 of ~160 do not.
        (await HeadAsync(key)).ChunkDepth.Should().Be(2);
        (await ChunkKeysAsync(key)).Count.Should().BeGreaterThan(200);
        Records(await ReadAsync(sp, key)).Count.Should().Be(600);
    }

    [Theory]
    [InlineData("""["1F",{}]""")]
    [InlineData("""{"version":1,"head":[]}""")]
    [InlineData("""{"version":1,"head":{}} ["1f",{}]""")]
    [InlineData("""{"version":1,"head":{}} ["1F",{}] ["1F",{}]""")]
    [InlineData("""{"version":1,"head":{}} ["1F",3]""")]
    [InlineData("""{"version":1,"head":{}} ["1F",{}""")]
    [InlineData("")]
    public async Task An_invalid_import_answers_400(string body)
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ReplaceAsync(sp, key, new MemoryStream(Encoding.UTF8.GetBytes(body)))).Should().Be(400);
        (await VersionAsync(key)).Should().Be(1);
    }

    /// <summary>A body that stops as the request decompression does past the endpoint's size limit.</summary>
    private sealed class TooLarge(Stream inner, long limit) : Stream
    {
        private long read;
        public override int Read(byte[] buffer, int offset, int count) => Check(inner.Read(buffer, offset, count));
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
            => Check(await inner.ReadAsync(buffer, cancellationToken));
        private int Check(int count)
        {
            read += count;
            if (read > limit) throw new BadHttpRequestException("The decompressed request body is larger than the request body size limit.", StatusCodes.Status413PayloadTooLarge);
            return count;
        }
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => read; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    [Fact]
    public async Task An_import_past_the_size_limit_answers_413_and_changes_nothing()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        var records = Enumerable.Range(1, 2_000).Select(i => (i.ToString("X"), """{"$t":"Point"}""")).ToArray();
        var result = await ReplaceAsync(sp, key, new TooLarge(Import(1, 2_000, "{}", records), 10_000));
        Status(result).Should().Be(413);
        Body(result).GetProperty("code").GetString().Should().Be("content.size");
        (await VersionAsync(key)).Should().Be(1);
    }

    [Fact]
    public async Task Delete_removes_the_content_and_its_chunks()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, Upsert(Handle("a", 0)), Upsert(Handle("b", 0)))).Should().Be(200);

        Status(await Call(sp, s => s.DeleteAsync(key, default))).Should().Be(204);

        using var session = Store.OpenAsyncSession();
        (await session.LoadAsync<DrawingContent>($"DrawingContents/{key}")).Should().BeNull();
        (await session.Advanced.LoadStartingWithAsync<DrawingChunk>($"DrawingChunks/{key}/")).Should().BeEmpty();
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
