using System.Net.WebSockets;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Live;
using MintPlayer.Spark.Extensions;
using MintPlayer.Spark.Live;
using MintPlayer.Spark.Tests.Organizations;

namespace MintPlayer.Spark.Tests.Live;

/// <summary>
/// Channels of the application's own over the live socket (<c>docs/spark_live_channels_PRD.md</c>), with a notice board as the application: each
/// key has a text, whoever may read it, and those who follow it.
/// </summary>
public class LiveChannelTests : OrganizationsTestHost
{
    private static readonly Uri Server = new("http://localhost/");

    private readonly Board board = new();

    public LiveChannelTests()
    {
        ExtraServices = services => services.AddSingleton(board);
        ExtraSpark = spark => spark.AddLiveChannel<BoardChannel>();
    }

    private async Task<LiveTestClient> ConnectAsync(string? userId)
        => await LiveTestClient.ConnectAsync(Factory.CreateWebSocketClient(), Server, request =>
        {
            if (userId is not null)
                request.Headers[OgPrincipalStartupFilter.Header] = userId;
        });

    private async Task<(string Id, LiveTestClient Client)> ReaderAsync(string key)
    {
        var id = (await SeedUserAsync("ann")).Id!;
        board.Allow(key, id);
        return (id, await ConnectAsync(id));
    }

    private static Task FollowAsync(LiveTestClient client, string sub, string key, string kind = "board")
        => client.SendAsync(new { op = "subscribe", sub, channel = new { kind, key } });

    private static string Text(JsonElement frame) => frame.GetProperty("message").GetProperty("text").GetString()!;

    private static string Type(JsonElement frame) => frame.GetProperty("type").GetString()!;

    private async Task NobodyFollowsAsync(string key)
    {
        for (var i = 0; i < 100 && board.Followers(key) > 0; i++)
            await Task.Delay(50);
        board.Followers(key).Should().Be(0);
    }

    [Fact]
    public async Task A_channel_begins_with_how_things_stand_and_then_tells_what_comes_in_order()
    {
        board.Say("hall", "first");
        var (_, client) = await ReaderAsync("hall");
        await using var _ = client;

        await FollowAsync(client, "a", "hall");

        Type(await client.NextAsync()).Should().Be("open");
        Text(await client.NextAsync()).Should().Be("first");
        for (var i = 0; i < 50; i++)
            board.Say("hall", $"{i}");
        for (var i = 0; i < 50; i++)
        {
            var frame = await client.NextAsync();
            frame.GetProperty("sub").GetString().Should().Be("a");
            Text(frame).Should().Be($"{i}");
        }
    }

    [Fact]
    public async Task Objects_and_channels_share_the_socket()
    {
        var ann = await SeedUserAsync("ann");
        var note = await SeedNoteAsync("v1", (await SeedOrganizationAsync("Acme", ann)).Id.Value);
        board.Allow("hall", ann.Id!);
        await using var client = await ConnectAsync(ann.Id);

        await client.SubscribePoAsync("n", NoteTypeId.ToString(), note.Id!);
        await FollowAsync(client, "a", "hall");

        // In either order: the list's worker and the channels' pump each send for themselves.
        var types = new[] { Type(await client.NextAsync()), Type(await client.NextAsync()), Type(await client.NextAsync()) };
        types.Should().BeEquivalentTo(["po", "open", "message"]);
    }

    [Theory]
    [InlineData("board", "cellar")]
    [InlineData("board", "no such key")]
    [InlineData("no such kind", "hall")]
    public async Task What_the_caller_may_not_follow_and_what_is_unknown_are_one_answer(string kind, string key)
    {
        board.Say("cellar", "secret");
        var (_, client) = await ReaderAsync("hall");
        await using var _ = client;

        await FollowAsync(client, "a", key, kind);

        var error = await client.NextAsync();
        Type(error).Should().Be("error");
        error.GetProperty("code").GetString().Should().Be(LiveCodes.Unavailable);
        error.GetProperty("message").GetString().Should().Be(LiveCodes.UnavailableMessage);
        board.Followers(key).Should().Be(0);
        // The socket goes on, and the name is free as soon as the answer is there.
        await FollowAsync(client, "a", "hall");
        Type(await client.NextAsync()).Should().Be("open");
    }

    [Fact]
    public async Task An_anonymous_caller_is_asked_about_as_nobody()
    {
        board.Allow("hall", Board.Anyone);
        await using var client = await ConnectAsync(null);

        await FollowAsync(client, "a", "hall");
        Type(await client.NextAsync()).Should().Be("open");
        await FollowAsync(client, "b", "cellar");
        (await client.NextAsync("error", "b")).GetProperty("code").GetString().Should().Be(LiveCodes.Unavailable);
    }

    [Theory]
    [InlineData("""{ "op": "subscribe", "sub": "a", "channel": { "kind": "board" } }""")]
    [InlineData("""{ "op": "subscribe", "sub": "a", "channel": { "kind": "board", "key": "" } }""")]
    [InlineData("""{ "op": "subscribe", "sub": "a", "channel": { "kind": 1, "key": "hall" } }""")]
    public async Task A_malformed_channel_is_invalid(string operation)
    {
        var (_, client) = await ReaderAsync("hall");
        await using var _ = client;

        await client.SendAsync(JsonSerializer.Deserialize<JsonElement>(operation));

        (await client.NextAsync("error", "a")).GetProperty("code").GetString().Should().Be(LiveCodes.Invalid);
    }

    [Fact]
    public async Task A_channel_ends_once_the_caller_may_not_follow_it_any_more()
    {
        LiveOptions = options => options.Revalidate = TimeSpan.FromMilliseconds(600);
        var (_, client) = await ReaderAsync("hall");
        await using var _ = client;
        await FollowAsync(client, "a", "hall");
        await client.NextAsync("message", "a");

        board.Allow("hall");

        Type(await client.NextAsync()).Should().Be("gone");
        await NobodyFollowsAsync("hall");
        board.Say("hall", "later");
        (await client.TryNextAsync(TimeSpan.FromMilliseconds(500))).Should().BeNull();
    }

    [Fact]
    public async Task A_channel_that_the_application_ends_is_gone_after_what_it_said_before()
    {
        var (_, client) = await ReaderAsync("hall");
        await using var _ = client;
        await FollowAsync(client, "a", "hall");
        await client.NextAsync("message", "a");

        board.Say("hall", "goodbye");
        board.Close("hall");

        Text(await client.NextAsync()).Should().Be("goodbye");
        Type(await client.NextAsync()).Should().Be("gone");
        await NobodyFollowsAsync("hall");
        // The name is free again.
        await FollowAsync(client, "a", "hall");
        Type(await client.NextAsync()).Should().Be("open");
    }

    [Fact]
    public async Task Unsubscribing_stops_one_channel_and_closing_the_socket_stops_all()
    {
        var (id, client) = await ReaderAsync("hall");
        board.Allow("cellar", id);
        await using (client)
        {
            await FollowAsync(client, "a", "hall");
            await client.NextAsync("message", "a");
            await FollowAsync(client, "b", "cellar");
            await client.NextAsync("message", "b");

            await client.UnsubscribeAsync("a");
            await NobodyFollowsAsync("hall");
            board.Followers("cellar").Should().Be(1);
            board.Say("cellar", "still here");
            Text(await client.NextAsync("message", "b")).Should().Be("still here");
        }
        await NobodyFollowsAsync("cellar");
    }

    [Fact]
    public async Task A_slow_read_holds_up_no_message_of_a_channel()
    {
        // The worker waits for the answer about "slow" for as long as this test likes; what "hall" says passes it.
        var (id, client) = await ReaderAsync("hall");
        board.Allow("slow", id);
        await using var _ = client;
        await FollowAsync(client, "a", "hall");
        await client.NextAsync("message", "a");
        await FollowAsync(client, "s", "slow");
        await board.SlowAsked.Task.WaitAsync(TimeSpan.FromSeconds(10));

        board.Say("hall", "meanwhile");

        Text(await client.NextAsync()).Should().Be("meanwhile");
        board.SlowAnswer.SetResult();
        Type(await client.NextAsync("open", "s")).Should().Be("open");
    }

    [Fact]
    public async Task A_tab_that_falls_behind_is_told_how_things_stand_instead_of_what_it_missed()
    {
        LiveOptions = options => options.MaxWaitingMessages = 5;
        var (_, client) = await ReaderAsync("hall");
        await using var _ = client;
        // Said while Follow still runs, so nothing of it can be sent yet: more than may wait.
        board.DuringFirstFollow = () =>
        {
            for (var i = 1; i <= 20; i++)
                board.Say("hall", $"{i}");
        };

        await FollowAsync(client, "a", "hall");

        Type(await client.NextAsync()).Should().Be("open");
        Text(await client.NextAsync()).Should().Be("20");
        board.Say("hall", "21");
        Text(await client.NextAsync()).Should().Be("21");
        board.Followed("hall").Should().Be(2, "the application is asked again for how things stand");
        board.Followers("hall").Should().Be(1, "and only the last one is kept");
    }

    [Fact]
    public async Task However_much_is_said_at_once_the_last_word_arrives()
    {
        LiveOptions = options => options.MaxWaitingMessages = 8;
        var (_, client) = await ReaderAsync("hall");
        await using var _ = client;
        await FollowAsync(client, "a", "hall");
        await client.NextAsync("message", "a");

        Parallel.For(0, 4, _ =>
        {
            for (var i = 0; i < 500; i++)
                board.Say("hall", "noise");
        });
        board.Say("hall", "the last word");

        string last;
        do
            last = Text(await client.NextAsync("message", "a"));
        while (last != "the last word");
        board.Followers("hall").Should().Be(1);
    }

    [Fact]
    public async Task A_message_is_small_and_JSON_or_the_application_hears_so()
    {
        LiveOptions = options => options.MaxMessageBytes = 1024;
        var (_, client) = await ReaderAsync("hall");
        await using var _ = client;
        await FollowAsync(client, "a", "hall");
        await client.NextAsync("message", "a");
        var writer = board.Writers("hall").Single();

        var large = () => writer.Write(JsonSerializer.SerializeToUtf8Bytes(new string('x', 2000)));
        var broken = () => writer.Write(Encoding.UTF8.GetBytes("""{ "text": """));
        var empty = () => writer.Write(default);

        large.Should().Throw<ArgumentException>();
        broken.Should().Throw<ArgumentException>();
        empty.Should().Throw<ArgumentException>();
        board.Say("hall", "fine");
        Text(await client.NextAsync()).Should().Be("fine");
    }

    [Fact]
    public async Task A_question_that_fails_ends_the_channel_and_not_the_socket()
    {
        var (_, client) = await ReaderAsync("hall");
        await using var _ = client;

        await FollowAsync(client, "a", "broken");

        var error = await client.NextAsync("error", "a");
        error.GetProperty("code").GetString().Should().Be(LiveCodes.Failed);
        error.GetProperty("message").GetString().Should().NotContain("boom");
        client.State.Should().Be(WebSocketState.Open);
    }

    [Fact]
    public void A_kind_is_one_channel()
    {
        var services = new ServiceCollection();
        var spark = NSubstitute.Substitute.For<ISparkBuilder>();
        NSubstitute.SubstituteExtensions.Returns(spark.Services, services);

        spark.AddLiveChannel<BoardChannel>();
        spark.AddLiveChannel<BoardChannel>();
        var other = () => { spark.AddLiveChannel<OtherChannel>(); };

        services.Count(service => service.ServiceType == typeof(LiveChannelKind)).Should().Be(1, "registered twice is registered once");
        other.Should().Throw<InvalidOperationException>();
    }

    /// <summary>The application: what hangs on each board, who may read it and who follows it, under one lock.</summary>
    private sealed class Board
    {
        public const string Anyone = "";

        private readonly Lock gate = new();
        private readonly Dictionary<string, string> texts = [];
        private readonly Dictionary<string, string[]> readers = [];
        private readonly Dictionary<string, List<ISparkLiveChannelWriter>> following = [];
        private readonly Dictionary<string, int> followed = [];

        public TaskCompletionSource SlowAsked { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public TaskCompletionSource SlowAnswer { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Action? DuringFirstFollow { get; set; }

        public void Allow(string key, params string[] who)
        {
            lock (gate)
                readers[key] = who;
        }

        public bool MayRead(string key, string who)
        {
            lock (gate)
                return readers.TryGetValue(key, out var allowed) && allowed.Contains(who);
        }

        public void Say(string key, string text)
        {
            lock (gate)
            {
                texts[key] = text;
                foreach (var writer in following.GetValueOrDefault(key) ?? [])
                    writer.Write(Message(text));
            }
        }

        public void Close(string key)
        {
            lock (gate)
                foreach (var writer in following.GetValueOrDefault(key) ?? [])
                    writer.End();
        }

        public IDisposable Follow(string key, ISparkLiveChannelWriter writer)
        {
            Action? during;
            lock (gate)
            {
                writer.Write(Message(texts.GetValueOrDefault(key) ?? "nothing yet"));
                if (!following.TryGetValue(key, out var writers))
                    following[key] = writers = [];
                writers.Add(writer);
                followed[key] = followed.GetValueOrDefault(key) + 1;
                (during, DuringFirstFollow) = (DuringFirstFollow, null);
            }
            during?.Invoke();
            return new Following(this, key, writer);
        }

        public int Followers(string key) => Writers(key).Count;

        public int Followed(string key)
        {
            lock (gate)
                return followed.GetValueOrDefault(key);
        }

        public List<ISparkLiveChannelWriter> Writers(string key)
        {
            lock (gate)
                return [.. following.GetValueOrDefault(key) ?? []];
        }

        private static byte[] Message(string text) => JsonSerializer.SerializeToUtf8Bytes(new { text });

        private sealed class Following(Board board, string key, ISparkLiveChannelWriter writer) : IDisposable
        {
            public void Dispose()
            {
                lock (board.gate)
                    board.following[key].Remove(writer);
            }
        }
    }

    private sealed class BoardChannel(Board board, IHttpContextAccessor http) : ISparkLiveChannel
    {
        public static string Kind => "board";

        public async Task<bool> MayFollowAsync(string key, CancellationToken cancellationToken)
        {
            if (key == "broken")
                throw new InvalidOperationException("boom");
            if (key == "slow")
            {
                board.SlowAsked.TrySetResult();
                await board.SlowAnswer.Task.WaitAsync(cancellationToken);
            }
            // The caller of the socket, in the scope of this question.
            return board.MayRead(key, http.HttpContext!.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? Board.Anyone);
        }

        public IDisposable Follow(string key, ISparkLiveChannelWriter writer) => board.Follow(key, writer);
    }

    private sealed class OtherChannel : ISparkLiveChannel
    {
        public static string Kind => "board";

        public Task<bool> MayFollowAsync(string key, CancellationToken cancellationToken) => Task.FromResult(true);

        public IDisposable Follow(string key, ISparkLiveChannelWriter writer) => throw new NotSupportedException();
    }
}
