using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Mercator.Entities;
using Mercator.Indexes;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.Testing;
using Raven.Client.Documents;
using Raven.Client.Documents.Session;
using Xunit.Abstractions;

namespace Mercator.Tests;

/// <summary>A benchmark: skipped unless <c>MERCATOR_BENCH=1</c>, so neither CI nor a local sweep runs it.</summary>
public sealed class BenchmarkFactAttribute : FactAttribute
{
    public BenchmarkFactAttribute()
    {
        if (Environment.GetEnvironmentVariable("MERCATOR_BENCH") != "1") Skip = "A benchmark: set MERCATOR_BENCH=1 to run it.";
    }
}

/// <summary>
/// Spike S3 (docs/mercator_PRD.md §5.1): what a drawing costs in storage, to import, to load and to save, at 100,000
/// and 1,000,000 entities, with entities shaped like a survey drawing's (S3's own shapes, smaller than D32's records,
/// whose sizes PRD §5.9 measures on the real-survey corpus). Run it with
/// <c>MERCATOR_BENCH=1 dotnet test --filter FullyQualifiedName~StorageBenchmark --logger "console;verbosity=detailed"</c>.
/// </summary>
public sealed class StorageBenchmark(ITestOutputHelper output) : RavenSparkTestDriver
{
    /// <summary>The storage total every save reads (<see cref="Storage_ByOwner"/>).</summary>
    protected override IEnumerable<Assembly> IndexAssemblies => [typeof(Storage_ByOwner).Assembly];

    private sealed class User(string id) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => true;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>([]);
    }

    private ServiceProvider Services()
    {
        var services = new ServiceCollection();
        services.AddSingleton(Store);
        services.AddScoped(_ => Store.OpenAsyncSession());
        var user = new User("users/bench");
        services.AddSingleton<ISparkCurrentPrincipal>(user);
        services.AddSingleton<IGroupMembershipProvider>(user);
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(q => q.MaxStorageBytes = long.MaxValue);
        services.AddSingleton<DrawingChannels>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<DrawingLeases>();
        services.AddScoped<MercatorAccess>();
        services.AddScoped<DrawingService>();
        services.AddScoped<DrawingUploadHandler>();
        return services.BuildServiceProvider();
    }

    private static async Task<IResult> Call(ServiceProvider sp, Func<DrawingService, Task<IResult>> call)
    {
        using var scope = sp.CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<DrawingService>());
    }

    /// <summary>
    /// A survey drawing's mix: half points with a number, code and height; lines; polylines of 2–12 vertices with bulges;
    /// arcs; and labels. Coordinates are Lambert 72 metres at millimetre precision.
    /// </summary>
    private static string Entity(Random random, string layer)
    {
        string C(double v) => v.ToString("0.###", CultureInfo.InvariantCulture);
        var x = 150_000 + random.NextDouble() * 2_000;
        var y = 170_000 + random.NextDouble() * 2_000;
        var roll = random.Next(100);
        if (roll < 50)
            return $$"""{"t":"point","l":"{{layer}}","x":{{C(x)}},"y":{{C(y)}},"z":{{C(10 + random.NextDouble() * 5)}},"n":"{{random.Next(1, 99_999)}}","c":"GR"}""";
        if (roll < 75)
            return $$"""{"t":"line","l":"{{layer}}","a":[{{C(x)}},{{C(y)}}],"b":[{{C(x + random.NextDouble() * 20)}},{{C(y + random.NextDouble() * 20)}}]}""";
        if (roll < 88)
        {
            var sb = new StringBuilder($$"""{"t":"pline","l":"{{layer}}","v":[""");
            var n = random.Next(2, 13);
            for (var i = 0; i < n; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append('[').Append(C(x + i * 3.1)).Append(',').Append(C(y + random.NextDouble() * 4)).Append(",0]");
            }
            return sb.Append("]}").ToString();
        }
        if (roll < 95)
            return $$"""{"t":"arc","l":"{{layer}}","c":[{{C(x)}},{{C(y)}}],"r":{{C(1 + random.NextDouble() * 30)}},"s":{{C(random.NextDouble() * 6.28)}},"e":{{C(random.NextDouble() * 6.28)}}}""";
        return $$"""{"t":"text","l":"{{layer}}","p":[{{C(x)}},{{C(y)}}],"h":0.25,"r":0,"s":"Perceel {{random.Next(1, 999)}}/{{random.Next(1, 99)}}"}""";
    }

    /// <summary>A handle, as the library numbers objects (D32): counting up, the chunks spread by its hash.</summary>
    private static string NewHandle(ref long next) => (next++).ToString("X");

    private static int Status(IResult result) => ((IStatusCodeHttpResult)result).StatusCode ?? 200;

    /// <summary>The records as head chunks at <paramref name="depth"/>, through the import's handler: open, batches, commit.</summary>
    private static async Task ImportAsChunksAsync(ServiceProvider sp, string key, List<(string Id, string Json)> records, int depth)
    {
        async Task<T> Upload<T>(Func<DrawingUploadHandler, Task<T>> call)
        {
            using var scope = sp.CreateScope();
            return await call(scope.ServiceProvider.GetRequiredService<DrawingUploadHandler>());
        }

        var session = new SparkUploadSessionInfo("bench", DrawingUploadHandler.DrawingKind, key, "users/bench", null, DateTime.UtcNow);
        var opened = await Upload(h => h.OpenAsync(session, JsonDocument.Parse("""{"baseVersion":1}""").RootElement, default));
        opened.Succeeded.Should().BeTrue(opened.Error);
        session = session with { State = opened.State };

        var chunks = records.GroupBy(r => DrawingService.ChunkKeyOf(r.Id, depth))
            .Select(g => (Key: g.Key, Bytes: Encoding.UTF8.GetBytes("{" + string.Join(",", g.Select(r => $"\"{r.Id}\":{r.Json}")) + "}")))
            .ToList();
        var batch = new List<(string Key, byte[] Bytes)>();
        async Task SendAsync()
        {
            var refused = await Upload(async h =>
            {
                foreach (var (chunk, bytes) in batch)
                    (await h.ReceivePartAsync(session, new SparkUploadPart($"chunk:{chunk}", bytes.Length, null, new MemoryStream(bytes)), default)).Should().BeNull();
                return await h.FlushAsync(session, default);
            });
            refused.Should().BeNull();
            batch.Clear();
        }
        foreach (var chunk in chunks)
        {
            if (batch.Count > 0 && batch.Sum(b => b.Bytes.Length) + chunk.Bytes.Length > 8 * 1024 * 1024) await SendAsync();
            batch.Add(chunk);
        }
        if (batch.Count > 0) await SendAsync();
        var committed = await Upload(h => h.CommitAsync(session, JsonDocument.Parse("""{"head":{}}""").RootElement, default));
        committed.Succeeded.Should().BeTrue(committed.Error);
    }

    [BenchmarkFact]
    public Task At_100_000_entities() => RunAsync(100_000);

    [BenchmarkFact]
    public Task At_1_000_000_entities() => RunAsync(1_000_000);

    private async Task RunAsync(int count)
    {
        var random = new Random(31370);
        var layers = new[] { "PUNTEN", "GEBOUW", "PERCEEL", "WEG", "TEKST" };
        var ids = new List<string>(count);
        var next = 1L;
        var records = new List<(string Id, string Json)>(count);
        for (var i = 0; i < count; i++)
        {
            var id = NewHandle(ref next);
            ids.Add(id);
            records.Add((id, Entity(random, layers[i % layers.Length])));
        }
        var characters = records.Sum(r => (long)r.Id.Length + r.Json.Length + 4);
        output.WriteLine($"{count:N0} entities: {characters:N0} characters of JSON, {characters / (double)count:0} per entity");

        var sp = Services();
        var created = await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Bench", null, null, null), default));
        var key = JsonSerializer.SerializeToElement(((IValueHttpResult)created).Value, JsonSerializerOptions.Web).GetProperty("key").GetString()!;

        // Import: S3 keeps every record in the head's chunks, sent as an upload session (D34) in batches of about 8 MB.
        var clock = Stopwatch.StartNew();
        await ImportAsChunksAsync(sp, key, records, DrawingService.DepthFor(characters));
        output.WriteLine($"import: {clock.ElapsedMilliseconds:N0} ms");
        records.Clear();

        DrawingContent head;
        using (var session = Store.OpenAsyncSession()) head = (await session.LoadAsync<DrawingContent>($"DrawingContents/{key}"))!;
        List<long> sizes;
        using (var session = Store.OpenAsyncSession())
            sizes = (await session.Advanced.LoadStartingWithAsync<DrawingChunk>($"DrawingChunks/{key}/", pageSize: 4096)).Select(c => (long)c.Json.Length).Order().ToList();
        output.WriteLine($"depth {head.ChunkDepth}, {sizes.Count:N0} chunks, median {sizes[sizes.Count / 2] / 1024.0:0.0} KB, largest {sizes[^1] / 1024.0:0.0} KB, total {head.Bytes / 1048576.0:0.0} MB");

        // Load: three times, the stream written to a counting sink.
        for (var run = 0; run < 3; run++)
        {
            clock.Restart();
            using var scope = sp.CreateScope();
            var result = await scope.ServiceProvider.GetRequiredService<DrawingService>().GetAsync(key, default);
            var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
            var sink = new CountingStream();
            context.Response.Body = sink;
            await result.ExecuteAsync(context);
            output.WriteLine($"load {run + 1}: {clock.ElapsedMilliseconds:N0} ms, {sink.Length / 1048576.0:0.0} MB written");
        }

        // Saves: edits of 1, 10, 100 and 1,000 existing entities (moved points), 20 saves each, ids drawn at random.
        var version = head.Version;
        foreach (var size in new[] { 1, 10, 100, 1_000 })
        {
            var times = new List<double>();
            for (var save = 0; save < 20; save++)
            {
                var ops = Enumerable.Range(0, size)
                    .Select(_ => new DrawingOp("upsert", ids[random.Next(ids.Count)], null, JsonDocument.Parse(Entity(random, "PUNTEN")).RootElement))
                    .ToList();
                clock.Restart();
                var result = await Call(sp, s => s.ApplyAsync(key, new ApplyOpsRequest(version, ops, null, null, null), default));
                times.Add(clock.Elapsed.TotalMilliseconds);
                Status(result).Should().Be(200);
                version++;
            }
            times.Sort();
            output.WriteLine($"save of {size,5:N0} entities: p50 {times[times.Count / 2]:0} ms, p95 {times[(int)(times.Count * 0.95)]:0} ms, max {times[^1]:0} ms");
        }

        // A drawing that grows by saves alone: 10,000 points in saves of 500, from an empty drawing.
        var grown = await Call(sp, s => s.CreateAsync(new CreateDrawingRequest("Grown", null, null, null), default));
        var grownKey = JsonSerializer.SerializeToElement(((IValueHttpResult)grown).Value, JsonSerializerOptions.Web).GetProperty("key").GetString()!;
        clock.Restart();
        for (var save = 0; save < 20; save++)
        {
            var ops = Enumerable.Range(0, 500).Select(_ => new DrawingOp("upsert", NewHandle(ref next), null, JsonDocument.Parse(Entity(random, "PUNTEN")).RootElement)).ToList();
            var result = await Call(sp, s => s.ApplyAsync(grownKey, new ApplyOpsRequest(save + 1, ops, null, null, null), default));
            Status(result).Should().Be(200);
        }
        using (var session = Store.OpenAsyncSession())
        {
            var grownHead = (await session.LoadAsync<DrawingContent>($"DrawingContents/{grownKey}"))!;
            output.WriteLine($"grown by 20 saves of 500: {clock.ElapsedMilliseconds:N0} ms, depth {grownHead.ChunkDepth}, {grownHead.HeadRecords:N0} records");
        }
    }

    /// <summary>A response body that only counts.</summary>
    private sealed class CountingStream : Stream
    {
        private long length;
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => length;
        public override long Position { get => length; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => length += count;
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            length += buffer.Length;
            return ValueTask.CompletedTask;
        }
    }
}
