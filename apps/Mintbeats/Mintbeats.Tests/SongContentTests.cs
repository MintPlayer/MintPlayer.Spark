using System.Net;
using System.Text.Json;
using Mintbeats.Services;
using Mintbeats.Tests._Infrastructure;

namespace Mintbeats.Tests;

/// <summary>The content of a song: load, delta saves, versions, the saves since a version, copies, shapes and quotas.</summary>
[Collection(MintbeatsHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class SongContentTests(MintbeatsHostFixture host)
{
    private static object Track(string id, string name = "Piano") => new { id, value = new { name } };

    private static object Clip(string track, string id, object? value = null) => new { kind = "clip", track, id, value = value ?? new { bars = 4 } };

    private async Task<(TestUser Owner, TestSong Song)> SongAsync()
    {
        var owner = await host.UserAsync("ann");
        return (owner, await host.CreateSongAsync(owner));
    }

    [Fact]
    public async Task A_new_song_is_empty_at_version_zero()
    {
        var (owner, song) = await SongAsync();

        var loaded = await host.GetAsync(song.Content, owner);

        loaded.Status.Should().Be(HttpStatusCode.OK, loaded.Raw);
        loaded.Body.GetProperty("version").GetInt64().Should().Be(0);
        loaded.Body.GetProperty("role").GetString().Should().Be("Owner");
        loaded.Body.GetProperty("head").ValueKind.Should().Be(JsonValueKind.Null);
        loaded.Body.GetProperty("tracks").GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task A_delta_is_applied_and_read_back()
    {
        var (owner, song) = await SongAsync();

        var first = await host.SaveAsync(song, owner, new
        {
            baseVersion = 0,
            origin = "tab1",
            saveId = "s1",
            head = new { bars = 8 },
            tracks = new[] { Track("piano") },
            records = new object[] { Clip("piano", "c1"), new { kind = "event", track = "piano", clip = "c1", id = "n1", value = new { pitch = 60 } } },
        });
        var second = await host.SaveAsync(song, owner, new
        {
            baseVersion = 1,
            origin = "tab1",
            saveId = "s2",
            records = new object[] { new { kind = "event", track = "piano", clip = "c1", id = "n1", value = (object?)null } },
        });

        first.Status.Should().Be(HttpStatusCode.OK, first.Raw);
        second.Status.Should().Be(HttpStatusCode.OK, second.Raw);
        var loaded = await host.GetAsync(song.Content, owner);
        loaded.Body.GetProperty("version").GetInt64().Should().Be(2);
        loaded.Body.GetProperty("head").GetProperty("bars").GetInt32().Should().Be(8);
        var track = loaded.Body.GetProperty("tracks")[0];
        track.GetProperty("track").GetProperty("name").GetString().Should().Be("Piano");
        track.GetProperty("records").GetArrayLength().Should().Be(1);
        track.GetProperty("records")[0].GetProperty("id").GetString().Should().Be("c1");
    }

    [Fact]
    public async Task A_removed_track_goes_with_its_records()
    {
        var (owner, song) = await SongAsync();
        await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "t", tracks = new[] { Track("piano") }, records = new[] { Clip("piano", "c1") } });

        var removed = await host.SaveAsync(song, owner, new { baseVersion = 1, origin = "t", tracks = new[] { new { id = "piano", value = (object?)null } } });

        removed.Status.Should().Be(HttpStatusCode.OK, removed.Raw);
        (await host.GetAsync(song.Content, owner)).Body.GetProperty("tracks").GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task A_save_on_an_old_version_is_refused_with_the_current_one()
    {
        var (owner, song) = await SongAsync();
        await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "t", head = new { bars = 4 } });

        var late = await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "other", head = new { bars = 5 } });

        late.Status.Should().Be(HttpStatusCode.Conflict, late.Raw);
        late.Error.Should().Be("content.version");
        late.Body.GetProperty("version").GetInt64().Should().Be(1);
    }

    [Fact]
    public async Task A_page_that_knows_less_than_the_one_that_saved_a_song_cannot_save_it()
    {
        var (owner, song) = await SongAsync();
        var before = await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "old", head = new { bars = 4 } });
        var newer = await host.SaveAsync(song, owner, new { baseVersion = 1, origin = "new", format = 2, head = new { bars = 5 } });

        var old = await host.SaveAsync(song, owner, new { baseVersion = 2, origin = "old", head = new { bars = 6 } });

        before.Status.Should().Be(HttpStatusCode.OK, before.Raw);
        newer.Status.Should().Be(HttpStatusCode.OK, newer.Raw);
        old.Status.Should().Be(HttpStatusCode.Conflict, old.Raw);
        old.Error.Should().Be("outdated");
        (await host.GetAsync(song.Content, owner)).Body.GetProperty("head").GetProperty("bars").GetInt32().Should().Be(5);
    }

    [Fact]
    public async Task A_copy_keeps_out_the_same_old_pages()
    {
        var (owner, song) = await SongAsync();
        await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "new", format = 2, head = new { bars = 5 } });
        var copied = await host.PostAsync($"/api/songs/{song.Key}/copy", owner, new { title = "Mine" });
        var key = copied.Body.GetProperty("key").GetString()!;

        var old = await host.SaveAsync(new TestSong($"songs/{key}", key), owner, new { baseVersion = 1, origin = "old", head = new { bars = 6 } });

        old.Error.Should().Be("outdated");
    }

    [Fact]
    public async Task A_form_that_no_page_can_know_is_refused()
    {
        var (owner, song) = await SongAsync();

        var save = await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "t", format = MintbeatsLimits.SongFormat + 1, head = new { bars = 5 } });

        save.Status.Should().Be(HttpStatusCode.BadRequest, save.Raw);
    }

    [Fact]
    public async Task The_saves_since_a_version_carry_what_each_changed()
    {
        var (owner, song) = await SongAsync();
        await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "t1", saveId = "a", tracks = new[] { Track("piano") } });
        await host.SaveAsync(song, owner, new { baseVersion = 1, origin = "t2", saveId = "b", head = new { bars = 9 }, bars = new { bar = 1, count = 1, at = new[] { 1, 1 }, length = new[] { 1, 1 } } });

        var saves = await host.GetAsync($"{song.Content}/saves?since=1", owner);

        saves.Status.Should().Be(HttpStatusCode.OK, saves.Raw);
        saves.Body.GetProperty("version").GetInt64().Should().Be(2);
        var save = saves.Body.GetProperty("saves")[0];
        saves.Body.GetProperty("saves").GetArrayLength().Should().Be(1);
        save.GetProperty("origin").GetString().Should().Be("t2");
        save.GetProperty("saveId").GetString().Should().Be("b");
        save.GetProperty("userName").GetString().Should().Be(owner.Name);
        save.GetProperty("changes").GetProperty("bars").GetProperty("count").GetInt32().Should().Be(1);
    }

    [Theory]
    [InlineData("?since=5")]
    [InlineData("?since=-1")]
    [InlineData("?since=x")]
    [InlineData("")]
    public async Task A_version_that_is_not_one_is_refused(string query)
    {
        var (owner, song) = await SongAsync();

        var answer = await host.GetAsync($"{song.Content}/saves{query}", owner);

        answer.Status.Should().Be(HttpStatusCode.BadRequest, answer.Raw);
    }

    [Theory]
    [InlineData("""{"baseVersion":0,"origin":"t"}""", "emptySave")]
    [InlineData("""{"baseVersion":0,"head":{}}""", "invalid")]
    [InlineData("""{"baseVersion":-1,"origin":"t","head":{}}""", "invalid")]
    [InlineData("""{"baseVersion":0,"origin":"t","head":[1]}""", "invalid")]
    [InlineData("""{"baseVersion":0,"origin":"t","head":{"bars":"many"}}""", "invalid")]
    [InlineData("""{"baseVersion":0,"origin":"t","tracks":[{"id":"Upper","value":{}}]}""", "invalid")]
    [InlineData("""{"baseVersion":0,"origin":"t","tracks":[{"id":"song","value":{}}]}""", "invalid")]
    [InlineData("""{"baseVersion":0,"origin":"t","tracks":[{"id":"a/b","value":{}}]}""", "invalid")]
    [InlineData("""{"baseVersion":0,"origin":"t","tracks":[{"id":"a","value":7}]}""", "invalid")]
    [InlineData("""{"baseVersion":0,"origin":"t","records":[{"kind":"other","track":"a","id":"1","value":{}}]}""", "invalid")]
    [InlineData("""{"baseVersion":0,"origin":"t","records":[{"kind":"event","track":"a","id":"1","value":{}}]}""", "invalid")]
    [InlineData("""{"baseVersion":0,"origin":"t","records":[{"kind":"clip","track":"a","id":"1","value":{}}]}""", "unknownTrack")]
    [InlineData("""{"baseVersion":0,"origin":"t","bars":{"bar":0,"count":0,"at":[0,1],"length":[1,1]}}""", "invalid")]
    public async Task Malformed_content_is_refused_and_nothing_is_stored(string json, string error)
    {
        var (owner, song) = await SongAsync();

        var answer = await host.SaveAsync(song, owner, JsonDocument.Parse(json).RootElement);

        answer.Status.Should().Be(HttpStatusCode.BadRequest, answer.Raw);
        answer.Error.Should().Be(error);
        (await host.GetAsync(song.Content, owner)).Body.GetProperty("version").GetInt64().Should().Be(0);
    }

    [Fact]
    public async Task The_limits_of_a_song_hold()
    {
        var (owner, song) = await SongAsync();

        var tracks = await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "t", tracks = new[] { Track("a"), Track("b"), Track("c"), Track("d") } });
        var records = await host.SaveAsync(song, owner, new
        {
            baseVersion = 0,
            origin = "t",
            tracks = new[] { Track("a") },
            records = Enumerable.Range(0, MintbeatsWebAppFactory.MaxRecordsPerTrack + 1).Select(i => Clip("a", $"c{i}")).ToArray(),
        });
        var bars = await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "t", head = new { bars = MintbeatsWebAppFactory.MaxBars + 1 } });
        var large = await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "t", head = new { text = new string('x', MintbeatsWebAppFactory.MaxSongBytes) } });

        tracks.Error.Should().Be("tooManyTracks", tracks.Raw);
        records.Error.Should().Be("tooManyRecords", records.Raw);
        bars.Error.Should().Be("tooManyBars", bars.Raw);
        large.Error.Should().Be("songTooLarge", large.Raw);
        large.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
    }

    [Fact]
    public async Task The_owners_storage_holds_all_their_songs_together()
    {
        var owner = await host.UserAsync("ann");
        var first = await host.CreateSongAsync(owner);
        var second = await host.CreateSongAsync(owner);
        var text = new string('x', 3500);
        var saved = await host.SaveAsync(first, owner, new { baseVersion = 0, origin = "t", head = new { text } });
        saved.Status.Should().Be(HttpStatusCode.OK, saved.Raw);
        await host.WaitForIndexesAsync();

        var full = await host.SaveAsync(second, owner, new { baseVersion = 0, origin = "t", head = new { text } });

        full.Error.Should().Be("storageFull", full.Raw);
    }

    [Fact]
    public async Task An_account_holds_a_limited_number_of_songs()
    {
        var owner = await host.UserAsync("ann");
        for (var i = 0; i < MintbeatsWebAppFactory.MaxSongs; i++)
            await host.CreateSongAsync(owner);

        var refused = await host.CreateSongAnswerAsync(owner, "One too many");

        // Refused by the disabled New, or by the save: either way no song is made.
        refused.Status.Should().NotBe(HttpStatusCode.Created, refused.Raw);
    }

    [Fact]
    public async Task A_copy_is_the_callers_own_with_the_same_content()
    {
        var (owner, song) = await SongAsync();
        var viewer = await host.UserAsync("vic");
        await host.JoinAsync(song, owner, viewer, global::Mintbeats.LookupReferences.ESongRole.Viewer);
        await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "t", tracks = new[] { Track("piano") }, records = new[] { Clip("piano", "c1") } });

        var copied = await host.PostAsync($"/api/songs/{song.Key}/copy", viewer, new { title = "Mine" });

        copied.Status.Should().Be(HttpStatusCode.OK, copied.Raw);
        var copy = await host.GetAsync($"/api/songs/{copied.Body.GetProperty("key").GetString()}/content", viewer);
        copy.Body.GetProperty("role").GetString().Should().Be("Owner");
        copy.Body.GetProperty("title").GetString().Should().Be("Mine");
        copy.Body.GetProperty("tracks")[0].GetProperty("records").GetArrayLength().Should().Be(1);
    }
}
