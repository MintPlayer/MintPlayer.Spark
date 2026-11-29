using System.Text.Json;
using Mercator.Entities;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Testing;
using Raven.Client.Documents;
using Raven.Client.Documents.Session;

namespace Mercator.Tests;

/// <summary>
/// The drawing API at the service level (docs/mercator_PRD.md Stage 0, S3): ownership, the content patch script, version
/// conflicts, chunk splitting, quotas and whole-content replacement, against a real RavenDB.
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

    /// <summary>An entity id whose leading hex digits pick its chunk.</summary>
    private static string Id(string prefix, int n) => (prefix + n.ToString("x")).PadRight(16, '0')[..16];

    private static DrawingOp Upsert(string id, string json = """{"type":"point","x":1,"y":2}""") => new("upsert", id, null, Json(json));

    private async Task<string> CreateAsync(ServiceProvider sp)
    {
        var result = await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Plan", null, null, null), default));
        Status(result).Should().Be(200);
        return Body(result).GetProperty("key").GetString()!;
    }

    private static async Task<IResult> ApplyAsync(ServiceProvider sp, string key, long version, params DrawingOp[] ops)
        => await Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(version, [.. ops], null), default));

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

    /// <summary>Every entity of a read drawing, by id, from all its chunks.</summary>
    private static Dictionary<string, JsonElement> Entities(JsonElement drawing)
        => drawing.GetProperty("chunks").EnumerateObject()
            .SelectMany(c => c.Value.EnumerateObject())
            .ToDictionary(e => e.Name, e => e.Value);

    private async Task<DrawingContent> HeadAsync(string key)
    {
        using var session = Store.OpenAsyncSession();
        return (await session.LoadAsync<DrawingContent>($"DrawingContents/{key}"))!;
    }

    /// <summary>The keys of the chunk documents that exist, checked against the head's totals.</summary>
    private async Task<IReadOnlyList<string>> ChunkKeysAsync(string key)
    {
        using var session = Store.OpenAsyncSession();
        var chunks = await session.Advanced.LoadStartingWithAsync<DrawingChunk>($"DrawingChunks/{key}/", pageSize: 4096);
        var head = (await session.LoadAsync<DrawingContent>($"DrawingContents/{key}"))!;
        chunks.Sum(c => c.Count).Should().Be(head.EntityCount);
        (head.Tables.Length + chunks.Sum(c => (long)c.Json.Length)).Should().Be(head.Bytes);
        chunks.Should().AllSatisfy(c => c.Key.Length.Should().Be(head.ChunkDepth));
        return [.. chunks.Select(c => c.Key)];
    }

    [Fact]
    public async Task Create_stores_the_drawing_and_an_empty_content_for_the_owner()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);

        using var session = Store.OpenAsyncSession();
        var drawing = await session.LoadAsync<Drawing>($"Drawings/{key}");
        drawing!.OwnerId.Should().Be("users/1");
        drawing.Crs.Should().Be("EPSG:31370");
        (await HeadAsync(key)).Version.Should().Be(1);

        var read = await ReadAsync(sp, key);
        read.GetProperty("version").GetInt64().Should().Be(1);
        read.GetProperty("complete").GetBoolean().Should().BeTrue();
        Entities(read).Should().BeEmpty();
    }

    [Fact]
    public async Task Anonymous_callers_get_401_and_other_users_404()
    {
        var anonymous = Services(new User(null));
        Status(await Call(anonymous, s => s.CreateAsync(new CreateDrawingRequest(null, null, null, null), default))).Should().Be(401);

        var key = await CreateAsync(Services(new User("users/1")));
        var other = Services(new User("users/2"));
        Status(await Call(other, s => s.GetAsync(key, default))).Should().Be(404);
        Status(await ApplyAsync(other, key, 1, Upsert(Id("a", 1)))).Should().Be(404);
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
    public async Task Operations_upsert_and_delete_entities_across_chunks_and_bump_the_version()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);

        var saved = await ApplyAsync(sp, key, 1, Upsert(Id("a", 1)), Upsert(Id("b", 2)), Upsert(Id("b", 3)));
        Status(saved).Should().Be(200);
        Body(saved).GetProperty("version").GetInt64().Should().Be(2);

        var head = await HeadAsync(key);
        head.ChunkDepth.Should().Be(1);
        (await ChunkKeysAsync(key)).Should().BeEquivalentTo(["a", "b"]);
        head.EntityCount.Should().Be(3);

        Status(await ApplyAsync(sp, key, 2, new DrawingOp("delete", Id("a", 1), null, null), Upsert(Id("b", 2), """{"type":"point","x":5,"y":6}"""))).Should().Be(200);

        var read = await ReadAsync(sp, key);
        read.GetProperty("version").GetInt64().Should().Be(3);
        var entities = Entities(read);
        entities.Keys.Should().BeEquivalentTo([Id("b", 2), Id("b", 3)]);
        entities[Id("b", 2)].GetProperty("x").GetInt32().Should().Be(5);
        (await ChunkKeysAsync(key)).Should().BeEquivalentTo(["b"]);

        using var session = Store.OpenAsyncSession();
        (await session.LoadAsync<DrawingChunk>($"DrawingChunks/{key}/a")).Should().BeNull();
        (await session.LoadAsync<Drawing>($"Drawings/{key}"))!.EntityCount.Should().Be(2);
    }

    [Fact]
    public async Task A_save_from_an_older_version_answers_409_with_the_current_one()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, Upsert(Id("a", 1)))).Should().Be(200);

        var stale = await ApplyAsync(sp, key, 1, Upsert(Id("c", 1)));
        Status(stale).Should().Be(409);
        Body(stale).GetProperty("version").GetInt64().Should().Be(2);
        Entities(await ReadAsync(sp, key)).Keys.Should().BeEquivalentTo([Id("a", 1)]);
    }

    [Fact]
    public async Task Table_operations_set_and_remove_values_by_path()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1,
            new DrawingOp("table", null, ["layers", "0", "color"], Json("7")),
            new DrawingOp("table", null, ["layers", "walls"], Json("""{"color":1}""")))).Should().Be(200);
        Status(await ApplyAsync(sp, key, 2, new DrawingOp("table-remove", null, ["layers", "0"], null))).Should().Be(200);

        var tables = (await ReadAsync(sp, key)).GetProperty("tables");
        tables.GetProperty("layers").EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo(["walls"]);
    }

    [Theory]
    [InlineData("""{"op":"upsert","id":"XYZ","value":{}}""")]
    [InlineData("""{"op":"upsert","id":"0123456789abcdef","value":3}""")]
    [InlineData("""{"op":"table","path":["__proto__","x"],"value":1}""")]
    [InlineData("""{"op":"table","path":[],"value":1}""")]
    [InlineData("""{"op":"move","id":"0123456789abcdef"}""")]
    public async Task Invalid_operations_answer_400(string op)
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        var parsed = JsonSerializer.Deserialize<DrawingOp>(op, JsonSerializerOptions.Web)!;
        Status(await ApplyAsync(sp, key, 1, parsed)).Should().Be(400);
        (await HeadAsync(key)).Version.Should().Be(1);
    }

    [Fact]
    public async Task A_chunk_past_the_split_size_splits_the_drawing_one_level_deeper()
    {
        var sp = Services(new User("users/1"), q => q.ChunkSplitBytes = 400);
        var key = await CreateAsync(sp);
        var first = Enumerable.Range(0, 4).Select(i => Upsert(Id("a" + i, i))).ToArray();
        Status(await ApplyAsync(sp, key, 1, first)).Should().Be(200);
        (await HeadAsync(key)).ChunkDepth.Should().Be(1);

        var more = Enumerable.Range(0, 12).Select(i => Upsert(Id("a" + (i % 4), 100 + i))).ToArray();
        var saved = await ApplyAsync(sp, key, 2, more);
        Status(saved).Should().Be(200);
        Body(saved).GetProperty("version").GetInt64().Should().Be(3);

        var head = await HeadAsync(key);
        head.ChunkDepth.Should().Be(2);
        (await ChunkKeysAsync(key)).Should().BeEquivalentTo(["a0", "a1", "a2", "a3"]);
        head.EntityCount.Should().Be(16);
        var read = await ReadAsync(sp, key);
        read.GetProperty("complete").GetBoolean().Should().BeTrue();
        Entities(read).Count.Should().Be(16);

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
        var big = Upsert("abc0000000000001", $$"""{"type":"text","value":"{{new string('x', 200)}}"}""");
        var result = await ApplyAsync(sp, key, 1, big);
        Status(result).Should().Be(413);
        Body(result).GetProperty("code").GetString().Should().Be("content.chunk");
        (await HeadAsync(key)).EntityCount.Should().Be(0);
    }

    [Fact]
    public async Task The_entity_and_storage_quotas_answer_413()
    {
        var entities = Services(new User("users/1"), q => q.MaxEntities = 2);
        var key = await CreateAsync(entities);
        var result = await ApplyAsync(entities, key, 1, Upsert(Id("a", 1)), Upsert(Id("b", 1)), Upsert(Id("c", 1)));
        Status(result).Should().Be(413);
        Body(result).GetProperty("code").GetString().Should().Be("quota.entities");

        var storage = Services(new User("users/2"), q => q.MaxStorageBytes = 100);
        var other = await CreateAsync(storage);
        result = await ApplyAsync(storage, other, 1, Upsert(Id("a", 1), $$"""{"t":"{{new string('x', 120)}}"}"""));
        Status(result).Should().Be(413);
        Body(result).GetProperty("code").GetString().Should().Be("quota.storage");
        (await HeadAsync(other)).Version.Should().Be(1);
    }

    [Fact]
    public async Task Replace_swaps_the_whole_content_and_removes_the_old_chunks()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, Upsert(Id("a", 1)), Upsert(Id("f", 1)))).Should().Be(200);

        var entities = Json($$$"""{"{{{Id("b", 1)}}}":{"type":"line"},"{{{Id("c", 1)}}}":{"type":"arc"}}""");
        var stale = await Call(sp, s => s.ReplaceAsync(key, new ReplaceContentRequest(1, null, entities), default));
        Status(stale).Should().Be(409);

        var replaced = await Call(sp, s => s.ReplaceAsync(key, new ReplaceContentRequest(2, Json("""{"layers":{"0":{}}}"""), entities), default));
        Status(replaced).Should().Be(200);
        Body(replaced).GetProperty("version").GetInt64().Should().Be(3);

        var read = await ReadAsync(sp, key);
        Entities(read).Keys.Should().BeEquivalentTo([Id("b", 1), Id("c", 1)]);
        read.GetProperty("tables").GetProperty("layers").EnumerateObject().Count().Should().Be(1);
        using var session = Store.OpenAsyncSession();
        (await session.LoadAsync<DrawingChunk>($"DrawingChunks/{key}/a")).Should().BeNull();
        (await session.LoadAsync<DrawingChunk>($"DrawingChunks/{key}/f")).Should().BeNull();
    }

    [Fact]
    public async Task Delete_removes_the_content_and_its_chunks()
    {
        var sp = Services(new User("users/1"));
        var key = await CreateAsync(sp);
        Status(await ApplyAsync(sp, key, 1, Upsert(Id("a", 1)), Upsert(Id("b", 1)))).Should().Be(200);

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
}
