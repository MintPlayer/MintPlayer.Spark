using System.Net;
using System.Text.Json;
using Mintbeats.LookupReferences;
using Mintbeats.Services;
using Mintbeats.Tests._Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Live;

namespace Mintbeats.Tests;

/// <summary>Several people in one song (D7, D36 to D40): who holds a part, what the others hear, and what ends it.</summary>
[Collection(MintbeatsHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class SongTogetherTests(MintbeatsHostFixture host)
{
    private sealed record Band(TestUser Owner, TestUser Editor, TestUser Viewer, TestSong Song);

    /// <summary>A song with the tracks <c>piano</c> and <c>bass</c>, at version 1, saved by a tab that holds nothing.</summary>
    private async Task<Band> BandAsync()
    {
        var owner = await host.UserAsync("ann");
        var editor = await host.UserAsync("ed");
        var viewer = await host.UserAsync("vic");
        var song = await host.CreateSongAsync(owner);
        await host.JoinAsync(song, owner, editor, ESongRole.Editor);
        await host.JoinAsync(song, owner, viewer, ESongRole.Viewer);
        var saved = await host.SaveAsync(song, owner, new
        {
            baseVersion = 0,
            origin = "setup",
            head = new { bars = 4 },
            tracks = new[] { new { id = "piano", value = new { } }, new { id = "bass", value = new { } } },
        });
        saved.Status.Should().Be(HttpStatusCode.OK, saved.Raw);
        return new(owner, editor, viewer, song);
    }

    private Task<Answer> LeaseAsync(Band band, TestUser user, string origin, string[]? parts, string path = "lease", bool force = false, string? recipient = null)
        => host.PostAsync($"/api/songs/{band.Song.Key}/{path}", user, new { origin, parts, force, recipient });

    private Task<Answer> SaveAsync(Band band, TestUser user, string origin, long baseVersion, string track)
        => host.SaveAsync(band.Song, user, new
        {
            baseVersion,
            origin,
            records = new[] { new { kind = "clip", track, id = "c1", value = new { by = origin } } },
        });

    private static string[] Names(Answer answer, string list) => [.. answer.Body.GetProperty(list).EnumerateArray().Select(part => part.GetString()!)];

    [Fact]
    public async Task Two_people_edit_a_track_each_at_the_same_time()
    {
        var band = await BandAsync();

        var ann = await LeaseAsync(band, band.Owner, "ann-tab", ["piano"]);
        var ed = await LeaseAsync(band, band.Editor, "ed-tab", ["bass"]);
        var first = await SaveAsync(band, band.Owner, "ann-tab", 1, "piano");
        var second = await SaveAsync(band, band.Editor, "ed-tab", 2, "bass");

        Names(ann, "held").Should().Equal("piano");
        Names(ed, "held").Should().Equal("bass");
        ann.Body.GetProperty("version").GetInt64().Should().Be(1);
        first.Status.Should().Be(HttpStatusCode.OK, first.Raw);
        second.Status.Should().Be(HttpStatusCode.OK, second.Raw);
    }

    [Fact]
    public async Task A_track_that_somebody_holds_is_theirs_alone_and_says_whose_it_is()
    {
        var band = await BandAsync();
        await LeaseAsync(band, band.Owner, "ann-tab", ["piano"]);

        var asked = await LeaseAsync(band, band.Editor, "ed-tab", ["piano"]);
        var saved = await SaveAsync(band, band.Editor, "ed-tab", 1, "piano");

        Names(asked, "held").Should().BeEmpty();
        asked.Body.GetProperty("elsewhere")[0].GetProperty("name").GetString().Should().Be(band.Owner.Name);
        saved.Status.Should().Be(HttpStatusCode.Locked, saved.Raw);
        saved.Error.Should().Be("lease");
        saved.Body.GetProperty("holders")[0].GetProperty("part").GetString().Should().Be("piano");
        (await host.GetAsync(band.Song.Content, band.Owner)).Body.GetProperty("version").GetInt64().Should().Be(1);
    }

    [Fact]
    public async Task The_name_of_somebody_elses_tab_gives_nothing()
    {
        var band = await BandAsync();
        await LeaseAsync(band, band.Owner, "ann-tab", ["piano"]);

        var taken = await LeaseAsync(band, band.Editor, "ann-tab", ["piano"]);
        var saved = await SaveAsync(band, band.Editor, "ann-tab", 1, "piano");
        await LeaseAsync(band, band.Editor, "ann-tab", ["piano"], "lease/release");
        var still = await SaveAsync(band, band.Editor, "ann-tab", 1, "piano");

        Names(taken, "held").Should().BeEmpty();
        saved.Status.Should().Be(HttpStatusCode.Locked, saved.Raw);
        still.Status.Should().Be(HttpStatusCode.Locked, still.Raw);
    }

    [Fact]
    public async Task Inserting_bars_needs_every_track()
    {
        var band = await BandAsync();
        await LeaseAsync(band, band.Editor, "ed-tab", ["bass"]);
        object Insert() => new { baseVersion = 1, origin = "ann-tab", head = new { bars = 5 }, bars = new { bar = 1, count = 1, at = new[] { 1, 1 }, length = new[] { 1, 1 } } };

        var refused = await host.SaveAsync(band.Song, band.Owner, Insert());
        await LeaseAsync(band, band.Editor, "ed-tab", null, "lease/release");
        var saved = await host.SaveAsync(band.Song, band.Owner, Insert());

        refused.Error.Should().Be("lease", refused.Raw);
        saved.Status.Should().Be(HttpStatusCode.OK, saved.Raw);
    }

    [Fact]
    public async Task A_part_handed_over_is_kept_for_who_asked()
    {
        var band = await BandAsync();
        await LeaseAsync(band, band.Owner, "ann-tab", ["piano"]);

        var asked = await LeaseAsync(band, band.Editor, "ed-tab", ["piano"], "lease/request");
        await LeaseAsync(band, band.Owner, "ann-tab", ["piano"], "lease/release", recipient: "ed-tab");
        var other = await LeaseAsync(band, band.Owner, "ann-tab-2", ["piano"]);
        var got = await LeaseAsync(band, band.Editor, "ed-tab", ["piano"]);

        asked.Status.Should().Be(HttpStatusCode.Accepted, asked.Raw);
        Names(other, "held").Should().BeEmpty();
        Names(got, "held").Should().Equal("piano");
    }

    [Fact]
    public async Task Only_the_owner_takes_a_part_from_somebody()
    {
        var band = await BandAsync();
        await LeaseAsync(band, band.Editor, "ed-tab", ["piano"]);
        await LeaseAsync(band, band.Owner, "ann-tab", ["bass"]);

        var editor = await LeaseAsync(band, band.Editor, "ed-tab", ["bass"], "lease/request", force: true);
        var owner = await LeaseAsync(band, band.Owner, "ann-tab", ["piano"], "lease/request", force: true);
        var late = await SaveAsync(band, band.Editor, "ed-tab", 1, "piano");

        editor.Status.Should().Be(HttpStatusCode.Forbidden, editor.Raw);
        Names(owner, "held").Should().Equal("piano");
        late.Error.Should().Be("lease", late.Raw);
    }

    [Theory]
    [InlineData("""{"parts":["piano"]}""")]
    [InlineData("""{"origin":"a b","parts":["piano"]}""")]
    [InlineData("""{"origin":"t"}""")]
    [InlineData("""{"origin":"t","parts":[]}""")]
    [InlineData("""{"origin":"t","parts":[null]}""")]
    [InlineData("""{"origin":"t","parts":["Piano"]}""")]
    [InlineData("""{"origin":"t","parts":["piano"],"for":"ever"}""")]
    public async Task A_malformed_lease_is_refused(string json)
    {
        var band = await BandAsync();

        var answer = await host.PostAsync($"/api/songs/{band.Song.Key}/lease", band.Owner, JsonDocument.Parse(json).RootElement);

        answer.Status.Should().Be(HttpStatusCode.BadRequest, answer.Raw);
    }

    [Fact]
    public async Task Whoever_has_the_song_open_hears_of_saves_and_leases()
    {
        var band = await BandAsync();
        var tab = Follow(band, band.Viewer, version: 1);

        await LeaseAsync(band, band.Owner, "ann-tab", ["piano"]);
        await SaveAsync(band, band.Owner, "ann-tab", 1, "piano");

        tab.Next("state").GetProperty("version").GetInt64().Should().Be(1);
        var taken = tab.Next("lease");
        taken.GetProperty("lease").GetString().Should().Be("taken");
        taken.GetProperty("name").GetString().Should().Be(band.Owner.Name);
        var saved = tab.Next("saved");
        saved.GetProperty("version").GetInt64().Should().Be(2);
        saved.GetProperty("origin").GetString().Should().Be("ann-tab");
    }

    [Fact]
    public async Task A_save_that_is_refused_tells_nobody_and_keeps_no_part()
    {
        var band = await BandAsync();
        await LeaseAsync(band, band.Owner, "ann-tab", ["bass"]);

        var refused = await SaveAsync(band, band.Owner, "ann-tab", 0, "piano");
        var free = await LeaseAsync(band, band.Editor, "ed-tab", ["piano"]);

        refused.Error.Should().Be("content.version", refused.Raw);
        Names(free, "held").Should().Equal("piano");
    }

    [Fact]
    public async Task A_member_who_is_removed_loses_their_part_and_their_connection()
    {
        var band = await BandAsync();
        await LeaseAsync(band, band.Editor, "ed-tab", ["piano"]);
        var editors = Follow(band, band.Editor, version: 1);
        var viewers = Follow(band, band.Viewer, version: 1);
        var member = global::Mintbeats.Entities.SongMember.IdOf(band.Editor.Id, band.Song.Id);
        var page = await host.PostAsync("/spark/po/load", band.Owner, new { objectTypeId = "SongMember", id = member });

        var removed = await host.PostAsync("/spark/po/delete", band.Owner,
            new { objectTypeId = "SongMember", id = member, etag = page.Body.GetProperty("etag").GetString() });

        removed.Status.Should().Be(HttpStatusCode.NoContent, removed.Raw);
        editors.Next("state");
        editors.Last().GetProperty("type").GetString().Should().Be("access-lost");
        editors.Ended.Should().BeTrue();
        viewers.Next("state");
        viewers.Next("lease").GetProperty("lease").GetString().Should().Be("released");
        viewers.Ended.Should().BeFalse();
        Names(await LeaseAsync(band, band.Owner, "ann-tab", ["piano"]), "held").Should().Equal("piano");
    }

    /// <summary>A song's follower as <see cref="SongChannel"/> makes one; the right to follow is <see cref="SongAccess"/>'s.</summary>
    private Tab Follow(Band band, TestUser user, long version)
    {
        var tab = new Tab();
        host.Factory.Services.GetRequiredService<SongEditing>().Follow(band.Song.Key.ToLowerInvariant(), version, tab, user.Id);
        return tab;
    }

    private sealed class Tab : ISparkLiveChannelWriter
    {
        private readonly Queue<JsonElement> told = new();

        public bool Ended { get; private set; }

        public JsonElement Next(string type)
        {
            var next = told.Dequeue();
            next.GetProperty("type").GetString().Should().Be(type, next.GetRawText());
            return next;
        }

        public JsonElement Last() => told.Last();

        public void Write(ReadOnlyMemory<byte> json) => told.Enqueue(JsonDocument.Parse(json.ToArray()).RootElement.Clone());

        public void End() => Ended = true;
    }
}
