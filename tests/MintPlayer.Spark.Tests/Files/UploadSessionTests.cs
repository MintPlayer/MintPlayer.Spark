using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Organizations;

namespace MintPlayer.Spark.Tests.Files;

/// <summary>
/// Upload sessions (D34 of docs/mercator_PRD.md, §5.15) over HTTP, on a host with <c>AddUploadSessions</c> and no
/// <c>AddFiles</c>: open, batches of parts streamed to the handler, commit, abort, and the idle sweep.
/// </summary>
public class UploadSessionTests : RavenSparkTestDriver
{
    private const string Alice = "users/alice";
    private const string Bob = "users/bob";

    private readonly UsLedger ledger = new();
    private readonly UsClock clock = new();
    private SparkEndpointFactory<FiContext>? factory;

    public override async Task DisposeAsync()
    {
        if (factory is not null)
            await factory.DisposeAsync();
        await base.DisposeAsync();
    }

    private SparkEndpointFactory<FiContext> Factory => factory ??= new SparkEndpointFactory<FiContext>(
        Store.AsSparkTestDatabase(),
        [],
        configureServices: services =>
        {
            services.AddSingleton<IStartupFilter, OgPrincipalStartupFilter>();
            services.AddSingleton(ledger);
            services.AddSingleton<TimeProvider>(clock);
        },
        configureSpark: spark => spark.AddUploadSessions(sessions => sessions
            .AddHandler<UsHandler>()
            .ConfigureOptions(o =>
            {
                o.MaxBatchBytes = 4096;
                o.MaxOpenSessionsPerUser = 2;
                o.IdleTimeout = TimeSpan.FromHours(1);
                o.SweepInterval = TimeSpan.FromDays(1);
            })),
        security: SparkTestSecurity.Permissive,
        environment: "Development");

    [Fact]
    public async Task A_session_takes_batches_of_parts_and_commits_them_once()
    {
        var id = await OpenAsync(Alice, "a");

        (await SendAsync(Alice, id, ("one", "11"u8.ToArray(), null), ("two", "2222"u8.ToArray(), new { n = 2 }))).Status.Should().Be(HttpStatusCode.OK);
        var (status, body) = await SendAsync(Alice, id, ("empty", [], null));
        status.Should().Be(HttpStatusCode.OK, body.ToString());
        body.GetProperty("parts").GetInt32().Should().Be(1);

        ledger.Parts[id].Keys.Order(StringComparer.Ordinal).Should().Equal("empty", "one", "two");
        Encoding.ASCII.GetString(ledger.Parts[id]["two"].Bytes).Should().Be("2222");
        ledger.Parts[id]["two"].Meta.Should().Be("{\"n\":2}");

        var (commit, answer) = await PostJsonAsync($"/spark/files/sessions/{id}/commit", new { data = new { note = "done" } }, Alice);
        commit.Should().Be(HttpStatusCode.OK, answer.ToString());
        answer.GetProperty("parts").GetInt32().Should().Be(3);
        answer.GetProperty("note").GetString().Should().Be("done");

        // A retried commit whose answer was lost gets the same answer, and the handler commits once.
        var (again, repeated) = await PostJsonAsync($"/spark/files/sessions/{id}/commit", new { data = new { note = "twice" } }, Alice);
        again.Should().Be(HttpStatusCode.OK);
        repeated.GetProperty("note").GetString().Should().Be("done");
        ledger.Commits.Should().Equal(id);

        // A committed session takes no more parts.
        (await SendAsync(Alice, id, ("late", "x"u8.ToArray(), null))).Status.Should().Be(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task A_part_whose_length_differs_from_its_declaration_fails_the_batch_unflushed()
    {
        var id = await OpenAsync(Alice, "a");

        (await SendAsync(Alice, id, [("short", "12"u8.ToArray(), null)], declaredSizes: [3])).Status.Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(Alice, id, [("long", "1234"u8.ToArray(), null)], declaredSizes: [3])).Status.Should().Be(HttpStatusCode.BadRequest);

        ledger.Parts.GetValueOrDefault(id).Should().BeNull();
    }

    [Fact]
    public async Task A_refused_part_answers_with_the_handlers_status_and_code()
    {
        var id = await OpenAsync(Alice, "a");

        var (status, body) = await SendAsync(Alice, id, ("fine", "1"u8.ToArray(), null), ("refuse", "2"u8.ToArray(), null));

        status.Should().Be(HttpStatusCode.UnprocessableEntity);
        body.GetProperty("code").GetString().Should().Be("test.refused");
        ledger.Parts.GetValueOrDefault(id).Should().BeNull();
    }

    [Fact]
    public async Task A_batch_over_the_limit_is_refused_before_any_part_is_read()
    {
        var id = await OpenAsync(Alice, "a");

        (await SendAsync(Alice, id, ("big", new byte[5000], null))).Status.Should().Be(HttpStatusCode.RequestEntityTooLarge);
    }

    [Fact]
    public async Task A_session_is_its_users_alone()
    {
        var id = await OpenAsync(Alice, "a");

        (await SendAsync(Bob, id, ("one", "1"u8.ToArray(), null))).Status.Should().Be(HttpStatusCode.NotFound);
        (await PostJsonAsync($"/spark/files/sessions/{id}/commit", new { }, Bob)).Status.Should().Be(HttpStatusCode.NotFound);
        (await DeleteAsync(Bob, id)).Should().Be(HttpStatusCode.NotFound);
        (await PostJsonAsync("/spark/files/sessions", new { kind = UsHandler.TestKind, target = "a" }, null)).Status.Should().Be(HttpStatusCode.Unauthorized);
        ledger.Aborts.Should().BeEmpty();
    }

    [Fact]
    public async Task Opening_the_same_target_again_aborts_the_earlier_session_and_the_user_has_a_limit()
    {
        var first = await OpenAsync(Alice, "a");
        await OpenAsync(Alice, "b");

        var again = await OpenAsync(Alice, "a");

        ledger.Aborts.Should().Equal(first);
        (await SendAsync(Alice, first, ("one", "1"u8.ToArray(), null))).Status.Should().Be(HttpStatusCode.NotFound);
        (await SendAsync(Alice, again, ("one", "1"u8.ToArray(), null))).Status.Should().Be(HttpStatusCode.OK);
        var (limit, body) = await PostJsonAsync("/spark/files/sessions", new { kind = UsHandler.TestKind, target = "c" }, Alice);
        limit.Should().Be(HttpStatusCode.TooManyRequests);
        body.GetProperty("code").GetString().Should().Be("session.limit");
    }

    [Fact]
    public async Task An_abort_goes_through_the_handler()
    {
        var id = await OpenAsync(Alice, "a");

        (await DeleteAsync(Alice, id)).Should().Be(HttpStatusCode.NoContent);

        ledger.Aborts.Should().Equal(id);
        (await DeleteAsync(Alice, id)).Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task The_sweep_aborts_an_idle_session_through_its_handler_and_leaves_a_busy_one()
    {
        var idle = await OpenAsync(Alice, "a");
        clock.Advance(TimeSpan.FromMinutes(40));
        var busy = await OpenAsync(Alice, "b");
        clock.Advance(TimeSpan.FromMinutes(30));

        using var scope = Factory.CreateScope();
        var sweeper = scope.ServiceProvider.GetServices<IHostedService>().OfType<UploadSessionSweeper>().Single();
        (await sweeper.SweepOnceAsync(CancellationToken.None)).Should().Be(1);

        ledger.Aborts.Should().Equal(idle);
        (await SendAsync(Alice, busy, ("one", "1"u8.ToArray(), null))).Status.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Sessions_alone_map_no_file_attribute_routes()
    {
        (await PostJsonAsync("/spark/files/prepare", new { }, Alice)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task An_unknown_kind_is_refused()
    {
        var (status, body) = await PostJsonAsync("/spark/files/sessions", new { kind = "nobody", target = "a" }, Alice);

        status.Should().Be(HttpStatusCode.BadRequest);
        body.GetProperty("code").GetString().Should().Be("session.kind");
    }

    // ---- helpers -------------------------------------------------------------------------------------

    private async Task<string> OpenAsync(string userId, string target)
    {
        var (status, body) = await PostJsonAsync("/spark/files/sessions", new { kind = UsHandler.TestKind, target, data = new { } }, userId);
        status.Should().Be(HttpStatusCode.OK, body.ToString());
        body.GetProperty("data").GetProperty("opened").GetBoolean().Should().BeTrue();
        return body.GetProperty("id").GetString()!;
    }

    private Task<(HttpStatusCode Status, JsonElement Body)> SendAsync(string userId, string id, params (string Name, byte[] Bytes, object? Meta)[] parts)
        => SendAsync(userId, id, parts, null);

    private async Task<(HttpStatusCode Status, JsonElement Body)> SendAsync(string userId, string id, (string Name, byte[] Bytes, object? Meta)[] parts, long[]? declaredSizes)
    {
        var form = new MultipartFormDataContent
        {
            { new StringContent(JsonSerializer.Serialize(parts.Select((p, i) => new { name = p.Name, size = declaredSizes?[i] ?? p.Bytes.Length, meta = p.Meta }), JsonSerializerOptions.Web)), "parts" },
        };
        foreach (var part in parts)
        {
            var content = new ByteArrayContent(part.Bytes);
            content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            form.Add(content, "part", part.Name);
        }
        return await SendAsync(HttpMethod.Post, $"/spark/files/sessions/{id}/parts", form, userId);
    }

    private async Task<HttpStatusCode> DeleteAsync(string userId, string id)
        => (await SendAsync(HttpMethod.Delete, $"/spark/files/sessions/{id}", null, userId)).Status;

    private Task<(HttpStatusCode Status, JsonElement Body)> PostJsonAsync(string url, object payload, string? userId)
        => SendAsync(HttpMethod.Post, url, JsonContent.Create(payload), userId);

    private async Task<(HttpStatusCode Status, JsonElement Body)> SendAsync(HttpMethod method, string url, HttpContent? content, string? userId)
    {
        using var client = Factory.CreateClient();
        var (cookie, xsrf) = await OrganizationsTestHost.MintAsync(client, userId);
        var request = new HttpRequestMessage(method, url) { Content = content };
        request.Headers.Add("Cookie", cookie);
        request.Headers.Add("X-XSRF-TOKEN", xsrf);
        if (userId is not null)
            request.Headers.Add(OgPrincipalStartupFilter.Header, userId);
        var response = await client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, string.IsNullOrWhiteSpace(text) ? default : JsonDocument.Parse(text).RootElement.Clone());
    }
}

/// <summary>What the test handler saw: parts once flushed, commits and aborts.</summary>
public sealed class UsLedger
{
    public ConcurrentDictionary<string, ConcurrentDictionary<string, (byte[] Bytes, string? Meta)>> Parts { get; } = new();
    public ConcurrentQueue<string> CommitQueue { get; } = new();
    public ConcurrentQueue<string> AbortQueue { get; } = new();
    public string[] Commits => [.. CommitQueue];
    public string[] Aborts => [.. AbortQueue];
}

/// <summary>A clock the test moves.</summary>
public sealed class UsClock : TimeProvider
{
    private DateTimeOffset now = new(2026, 12, 2, 12, 0, 0, TimeSpan.Zero);

    public override DateTimeOffset GetUtcNow() => now;

    public void Advance(TimeSpan by) => now += by;
}

/// <summary>Keeps each batch's parts until its flush; refuses a part named <c>refuse</c>.</summary>
public sealed class UsHandler(UsLedger ledger) : ISparkUploadSessionHandler
{
    public const string TestKind = "test.parts";

    private readonly Dictionary<string, (byte[] Bytes, string? Meta)> pending = [];

    public string Kind => TestKind;

    public Task<SparkUploadResult> OpenAsync(SparkUploadSessionInfo session, JsonElement data, CancellationToken cancellationToken)
        => Task.FromResult(SparkUploadResult.Success(new { opened = true }, state: "s1"));

    public async Task<SparkUploadResult?> ReceivePartAsync(SparkUploadSessionInfo session, SparkUploadPart part, CancellationToken cancellationToken)
    {
        session.State.Should().Be("s1");
        if (part.Name == "refuse") return SparkUploadResult.Refused(422, "test.refused", "This part is refused.");
        using var buffer = new MemoryStream();
        await part.Content.CopyToAsync(buffer, cancellationToken);
        pending[part.Name] = (buffer.ToArray(), part.Meta?.GetRawText());
        return null;
    }

    public Task<SparkUploadResult?> FlushAsync(SparkUploadSessionInfo session, CancellationToken cancellationToken)
    {
        var parts = ledger.Parts.GetOrAdd(session.Id, _ => new());
        foreach (var (name, part) in pending) parts[name] = part;
        return Task.FromResult<SparkUploadResult?>(null);
    }

    public Task<SparkUploadResult> CommitAsync(SparkUploadSessionInfo session, JsonElement data, CancellationToken cancellationToken)
    {
        ledger.CommitQueue.Enqueue(session.Id);
        return Task.FromResult(SparkUploadResult.Success(new
        {
            parts = ledger.Parts.GetValueOrDefault(session.Id)?.Count ?? 0,
            note = data.GetProperty("note").GetString(),
        }));
    }

    public Task AbortAsync(SparkUploadSessionInfo session, CancellationToken cancellationToken)
    {
        ledger.AbortQueue.Enqueue(session.Id);
        return Task.CompletedTask;
    }
}
