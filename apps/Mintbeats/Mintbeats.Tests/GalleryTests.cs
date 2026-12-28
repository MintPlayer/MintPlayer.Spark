using System.Net;
using System.Text.Json;
using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using Mintbeats.Tests._Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Mintbeats.Tests;

/// <summary>
/// The gallery (docs/mintbeats_PRD.md §8.1) through the real endpoints: publish by the action's form, a fixed copy, who sees it,
/// remixes, withdrawing, removal by a moderator with the author's objection, a visitor's report, and what goes with an account.
/// </summary>
[Collection(MintbeatsHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class GalleryTests(MintbeatsHostFixture host)
{
    private const string Publications = "Publication";

    private static string Page(TestSong song) => "/api/gallery/" + song.Key;

    private static object Save(int baseVersion, string note) => new
    {
        baseVersion,
        origin = "tab",
        head = new { bars = 4 },
        tracks = new[] { new { id = "piano", value = new { name = "Piano" } } },
        records = new object[]
        {
            new { kind = "clip", track = "piano", id = "c1", value = new { bars = 4 } },
            new { kind = "event", track = "piano", clip = "c1", id = note, value = new { pitch = 60 } },
        },
    };

    private async Task<(TestUser Owner, TestSong Song)> SongAsync(string title = "Scale")
    {
        var owner = await host.UserAsync("ann");
        var song = await host.CreateSongAsync(owner, title);
        (await host.SaveAsync(song, owner, Save(0, "n1"))).Status.Should().Be(HttpStatusCode.OK);
        return (owner, song);
    }

    /// <summary>Answers the PublishSong form.</summary>
    private Task<Answer> PublishAsync(TestSong song, TestUser user, string licence = "CcBy", bool allowRemix = false, string name = "Ann the Composer", bool declares = true, string title = "Scale")
        => host.PostAsync("/spark/actions/execute", user, new
        {
            objectTypeId = "Song",
            actionName = "PublishSong",
            parent = new { id = song.Id, name = "Song", objectTypeId = "a497f1c2-7219-4ced-908f-f3d82068e490", attributes = Array.Empty<object>() },
            retryResults = new[]
            {
                new
                {
                    step = 0,
                    option = "Publish",
                    persistentObject = new
                    {
                        name = "SongPublish",
                        objectTypeId = "ca0e0c0d-0000-4000-8000-000000000020",
                        attributes = new object[]
                        {
                            new { name = "Title", value = title },
                            new { name = "AuthorName", value = name },
                            new { name = "Genre", value = "Folk" },
                            new { name = "Origin", value = "Own" },
                            new { name = "Licence", value = licence },
                            new { name = "AllowRemix", value = allowRemix },
                            new { name = "Declaration", value = declares },
                        },
                    },
                },
            },
        });

    private async Task<(TestUser Owner, TestSong Song)> PublishedAsync(string licence = "CcBy", bool allowRemix = false)
    {
        var (owner, song) = await SongAsync();
        var published = await PublishAsync(song, owner, licence, allowRemix);
        published.Status.Should().Be(HttpStatusCode.OK, published.Raw);
        await host.WaitForIndexesAsync();
        return (owner, song);
    }

    private static int Notes(Answer answer)
        => answer.Body.GetProperty("tracks")[0].GetProperty("records").EnumerateArray().Count(r => r.GetProperty("kind").GetString() == "event");

    [Fact]
    public async Task A_published_song_is_everybodys_and_names_no_account()
    {
        var (owner, song) = await PublishedAsync();

        var seen = await host.GetAsync(Page(song), null);

        seen.Status.Should().Be(HttpStatusCode.OK, seen.Raw);
        seen.Body.GetProperty("title").GetString().Should().Be("Scale");
        seen.Body.GetProperty("author").GetProperty("name").GetString().Should().Be("Ann the Composer");
        seen.Body.GetProperty("mine").GetBoolean().Should().BeFalse();
        Notes(seen).Should().Be(1);
        seen.Raw.Should().NotContain(owner.Name);
        seen.Raw.Should().NotContain(owner.Email);
        // The song itself stays its owner's.
        (await host.GetAsync(song.Content, null)).Status.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task What_is_changed_later_appears_when_it_is_published_again()
    {
        var (owner, song) = await PublishedAsync();
        (await host.SaveAsync(song, owner, Save(1, "n2"))).Status.Should().Be(HttpStatusCode.OK);

        Notes(await host.GetAsync(Page(song), null)).Should().Be(1);
        var again = await PublishAsync(song, owner, title: "Longer scale");

        again.Status.Should().Be(HttpStatusCode.OK, again.Raw);
        var seen = await host.GetAsync(Page(song), null);
        Notes(seen).Should().Be(2);
        seen.Body.GetProperty("title").GetString().Should().Be("Longer scale");
    }

    [Fact]
    public async Task A_form_without_the_statement_comes_back_and_publishes_nothing()
    {
        var (owner, song) = await SongAsync();

        var answer = await PublishAsync(song, owner, declares: false);

        ((int)answer.Status).Should().Be(449, answer.Raw);
        (await host.GetAsync(Page(song), owner)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Only_the_owner_publishes()
    {
        var (owner, song) = await SongAsync();
        var editor = await host.UserAsync("ed");
        await host.JoinAsync(song, owner, editor, ESongRole.Editor);

        (await PublishAsync(song, editor)).Status.Should().NotBe(HttpStatusCode.OK);
        (await PublishAsync(song, await host.UserAsync("eve"))).Status.Should().NotBe(HttpStatusCode.OK);

        (await host.GetAsync(Page(song), owner)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_withdrawn_song_is_gone_and_its_remix_still_names_it()
    {
        var (owner, song) = await PublishedAsync();
        var fan = await host.UserAsync("fred");
        var remix = await host.PostAsync(Page(song) + "/remix", fan);
        remix.Status.Should().Be(HttpStatusCode.OK, remix.Raw);
        var remixed = new TestSong("songs/" + remix.Body.GetProperty("key").GetString(), remix.Body.GetProperty("key").GetString()!);
        Notes(await host.GetAsync(remixed.Content, fan)).Should().Be(1);
        (await PublishAsync(remixed, fan, name: "Fred")).Status.Should().Be(HttpStatusCode.OK);

        (await host.SendAsync(HttpMethod.Delete, Page(song), fan)).Status.Should().Be(HttpStatusCode.NotFound);
        var withdrawn = await host.SendAsync(HttpMethod.Delete, Page(song), owner);

        withdrawn.Status.Should().Be(HttpStatusCode.NoContent, withdrawn.Raw);
        (await host.GetAsync(Page(song), null)).Status.Should().Be(HttpStatusCode.NotFound);
        var original = (await host.GetAsync(Page(remixed), null)).Body.GetProperty("remixOf");
        original.GetProperty("title").GetString().Should().Be("Scale");
        original.GetProperty("author").GetString().Should().Be("Ann the Composer");
        original.GetProperty("key").ValueKind.Should().Be(JsonValueKind.Null);
        (await host.GetAsync(song.Content, owner)).Status.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_remix_needs_the_authors_leave()
    {
        var (_, closed) = await PublishedAsync("AllRightsReserved");
        var (_, open) = await PublishedAsync("AllRightsReserved", allowRemix: true);
        var fan = await host.UserAsync("fred");

        (await host.PostAsync(Page(closed) + "/remix", fan)).Error.Should().Be("remixNotAllowed");
        (await host.PostAsync(Page(open) + "/remix", fan)).Status.Should().Be(HttpStatusCode.OK);
        (await host.PostAsync(Page(open) + "/remix", null)).Status.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task A_member_likes_a_song_once_and_its_author_never()
    {
        var (owner, song) = await PublishedAsync();
        var fan = await host.UserAsync("fred");
        var vote = new { objectTypeId = Publications, id = Publication.IdOf(song.Key), direction = 1 };

        var liked = await host.PostAsync("/spark/moderation/vote", fan, vote);
        await host.PostAsync("/spark/moderation/vote", fan, vote);

        liked.Status.Should().Be(HttpStatusCode.OK, liked.Raw);
        var state = (await host.PostAsync("/spark/moderation/votes", null, new { objectTypeId = Publications, ids = new[] { Publication.IdOf(song.Key) } })).Raw;
        state.Should().Contain("\"up\":1");
        (await host.PostAsync("/spark/moderation/vote", owner, vote)).Status.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task A_removed_song_is_hidden_and_its_author_reads_why_and_objects()
    {
        var (owner, song) = await PublishedAsync();
        var moderator = (await host.UserAsync("mo")) with { Group = "Moderators" };
        var target = new { objectTypeId = Publications, id = Publication.IdOf(song.Key) };
        var remove = new { target.objectTypeId, target.id, ground = "copyright", reason = "This melody is somebody else's." };

        (await host.PostAsync("/spark/moderation/remove", await host.UserAsync("eve"), remove)).Status.Should().NotBe(HttpStatusCode.OK);
        var removed = await host.PostAsync("/spark/moderation/remove", moderator, remove);

        removed.Status.Should().Be(HttpStatusCode.OK, removed.Raw);
        (await host.GetAsync(Page(song), null)).Status.Should().Be(HttpStatusCode.NotFound);
        (await host.GetAsync(Page(song), owner)).Body.GetProperty("removed").GetBoolean().Should().BeTrue();
        // Publishing it again does not bring it back.
        await PublishAsync(song, owner);
        (await host.GetAsync(Page(song), null)).Status.Should().Be(HttpStatusCode.NotFound);

        var statement = await host.PostAsync("/spark/moderation/removal", owner, target);
        statement.Raw.Should().Contain("This melody is somebody else");
        statement.Raw.Should().NotContain(moderator.Id);

        var appeal = await host.PostAsync("/spark/moderation/appeal", owner, new { target.objectTypeId, target.id, text = "I wrote it." });
        appeal.Status.Should().Be(HttpStatusCode.OK, appeal.Raw);
        var decided = await host.PostAsync("/spark/moderation/appeal/decide", moderator, new { target.objectTypeId, target.id, reinstate = true, reason = "You did." });
        decided.Status.Should().Be(HttpStatusCode.OK, decided.Raw);
        (await host.GetAsync(Page(song), null)).Status.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Everybody_hears_a_published_recording_and_a_removed_one_is_not_taken_again_until_the_appeal_is_granted()
    {
        var owner = await host.UserAsync("ann");
        var song = await host.CreateSongAsync(owner, "Sung");
        var sound = OpusFile.Make(seconds: 1 + Random.Shared.NextDouble());
        Task<Answer> Add(TestSong to, TestUser by) => host.SendAsync(HttpMethod.Post, $"/api/songs/{to.Key}/audio?name=Voice&rights=Own&source=microphone", by, new ByteArrayContent(sound));
        var added = await Add(song, owner);
        added.Status.Should().Be(HttpStatusCode.OK, added.Raw);
        var file = added.Body.GetProperty("file").GetString();
        (await host.SaveAsync(song, owner, new
        {
            baseVersion = 0,
            origin = "tab",
            tracks = new[] { new { id = "voice", value = new { name = "Voice" } } },
            records = new[] { new { kind = "clip", track = "voice", id = "c1", value = new { id = "c1", audio = new { file } } } },
        })).Status.Should().Be(HttpStatusCode.OK);
        var published = await PublishAsync(song, owner);
        published.Status.Should().Be(HttpStatusCode.OK, published.Raw);
        await host.WaitForIndexesAsync();
        var url = $"{Page(song)}/audio/{file}";
        (await host.GetAsync(url, null)).Status.Should().Be(HttpStatusCode.OK);

        var moderator = await host.UserAsync("mod") with { Group = "Moderators" };
        var target = new { objectTypeId = Publications, id = Publication.IdOf(song.Key) };
        var removed = await host.PostAsync("/spark/moderation/remove", moderator, new { target.objectTypeId, target.id, ground = "copyright", reason = "Not yours." });
        removed.Status.Should().Be(HttpStatusCode.OK, removed.Raw);

        (await host.GetAsync(url, null)).Status.Should().Be(HttpStatusCode.NotFound);
        // The files follow a decision by message, just after it.
        await BlockedAsync(file!, true);
        var stranger = await host.UserAsync("sam");
        var other = await host.CreateSongAsync(stranger);
        (await Add(other, stranger)).Error.Should().Be("audioBlocked");

        await host.PostAsync("/spark/moderation/appeal", owner, new { target.objectTypeId, target.id, text = "I sang it." });
        var decided = await host.PostAsync("/spark/moderation/appeal/decide", moderator, new { target.objectTypeId, target.id, reinstate = true, reason = "You did." });
        decided.Status.Should().Be(HttpStatusCode.OK, decided.Raw);
        await BlockedAsync(file!, false);
        (await Add(other, stranger)).Status.Should().Be(HttpStatusCode.OK);
        (await host.GetAsync(url, null)).Status.Should().Be(HttpStatusCode.OK);
    }

    private async Task BlockedAsync(string file, bool expected)
    {
        var until = DateTime.UtcNow.AddSeconds(30);
        while (true)
        {
            using (var scope = host.Factory.Services.CreateScope())
            {
                if (await scope.ServiceProvider.GetRequiredService<Services.SongAudioStore>().IsBlockedAsync(file, CancellationToken.None) == expected)
                    return;
            }
            DateTime.UtcNow.Should().BeBefore(until, $"the file should {(expected ? "be" : "no longer be")} blocked");
            await Task.Delay(100);
        }
    }

    [Fact]
    public async Task A_removed_song_that_its_author_withdrew_cannot_be_published_again()
    {
        var (owner, song) = await PublishedAsync();
        var moderator = (await host.UserAsync("mo")) with { Group = "Moderators" };
        await host.PostAsync("/spark/moderation/remove", moderator, new { objectTypeId = Publications, id = Publication.IdOf(song.Key), ground = "copyright", reason = "Not yours." });
        (await host.SendAsync(HttpMethod.Delete, Page(song), owner)).Status.Should().Be(HttpStatusCode.NoContent);

        var again = await PublishAsync(song, owner);

        again.Status.Should().NotBe(HttpStatusCode.OK);
        (await host.GetAsync(Page(song), owner)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_visitor_reports_a_song_without_an_account()
    {
        var (_, song) = await PublishedAsync();
        var notice = new
        {
            objectTypeId = Publications,
            id = Publication.IdOf(song.Key),
            ground = "copyright",
            explanation = "I am the composer.",
            name = "Cora",
            email = $"{Guid.NewGuid():N}@example.test",
            goodFaith = true,
        };

        var sent = await host.PostAsync("/spark/moderation/notice", null, notice);

        sent.Status.Should().Be(HttpStatusCode.OK, sent.Raw);
    }

    [Fact]
    public async Task The_page_of_an_author_is_theirs_to_change()
    {
        var (owner, song) = await PublishedAsync();
        var key = (await host.GetAsync(Page(song), null)).Body.GetProperty("author").GetProperty("key").GetString();
        var page = "/api/gallery/artists/" + key;

        (await host.PostAsync(page, await host.UserAsync("eve"), new { name = "Eve", about = "" })).Status.Should().Be(HttpStatusCode.NotFound);
        (await host.PostAsync(page, owner, new { name = "ann@example.test", about = "" })).Error.Should().Be("nameIsAddress");
        (await host.PostAsync(page, owner, new { name = "Ann", about = "I write scales." })).Status.Should().Be(HttpStatusCode.NoContent);

        var seen = await host.GetAsync(page, null);
        seen.Body.GetProperty("name").GetString().Should().Be("Ann");
        seen.Body.GetProperty("about").GetString().Should().Be("I write scales.");
        seen.Body.GetProperty("songs").EnumerateArray().Single().GetProperty("key").GetString().Should().Be(song.Key);
        seen.Raw.Should().NotContain(owner.Name);
    }

    /// <summary>D43. The host's setting is changed and put back: the collection's tests run one after another.</summary>
    [Fact]
    public async Task A_shut_gallery_shows_and_takes_nothing()
    {
        var (owner, song) = await PublishedAsync();
        var configuration = host.Factory.Services.GetRequiredService<IConfiguration>();
        configuration[global::Mintbeats.Security.GalleryMembership.EnabledSetting] = "false";
        try
        {
            (await host.GetAsync(Page(song), null)).Status.Should().NotBe(HttpStatusCode.OK);
            (await host.GetAsync(Page(song), owner)).Status.Should().NotBe(HttpStatusCode.OK);
            (await host.GetAsync("/spark/queries", owner)).Raw.Should().NotContain("GetPublications");
            (await PublishAsync(song, owner)).Status.Should().NotBe(HttpStatusCode.OK);
            (await host.GetAsync(song.Content, owner)).Status.Should().Be(HttpStatusCode.OK);
        }
        finally
        {
            configuration[global::Mintbeats.Security.GalleryMembership.EnabledSetting] = "true";
        }

        (await host.GetAsync(Page(song), null)).Status.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_deleted_song_leaves_the_gallery()
    {
        var (owner, song) = await PublishedAsync();
        using (var scope = host.Factory.Services.CreateScope())
            await scope.ServiceProvider.GetRequiredService<global::Mintbeats.Services.SongContentStore>().DeleteAllOfAsync(song.Id, CancellationToken.None);

        (await host.GetAsync(Page(song), owner)).Status.Should().Be(HttpStatusCode.NotFound);
        using var session = host.Store.OpenSession();
        (await session.LoadStartingWithAsync<Publication>(Publication.IdOf(song.Key))).Should().BeEmpty();
    }
}

/// <summary>A song's named versions (D45).</summary>
[Collection(MintbeatsHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class SongVersionTests(MintbeatsHostFixture host)
{
    private static object Save(int baseVersion, int bars) => new { baseVersion, origin = "tab", head = new { bars } };

    [Fact]
    public async Task A_version_stays_as_it_was()
    {
        var owner = await host.UserAsync("ann");
        var song = await host.CreateSongAsync(owner);
        var viewer = await host.UserAsync("vic");
        await host.JoinAsync(song, owner, viewer, ESongRole.Viewer);
        await host.SaveAsync(song, owner, Save(0, 2));
        var versions = $"/api/songs/{song.Key}/versions";

        var kept = await host.PostAsync(versions, owner, new { name = "First idea" });
        await host.SaveAsync(song, owner, Save(1, 9));

        kept.Status.Should().Be(HttpStatusCode.OK, kept.Raw);
        var version = $"{versions}/{kept.Body.GetProperty("key").GetString()}";
        (await host.GetAsync(version, viewer)).Body.GetProperty("head").GetProperty("bars").GetInt32().Should().Be(2);
        (await host.GetAsync(versions, viewer)).Body.EnumerateArray().Single().GetProperty("name").GetString().Should().Be("First idea");
        (await host.PostAsync(versions, viewer, new { name = "Mine" })).Status.Should().Be(HttpStatusCode.Forbidden);
        (await host.SendAsync(HttpMethod.Delete, version, viewer)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await host.GetAsync(version, await host.UserAsync("eve"))).Status.Should().Be(HttpStatusCode.NotFound);

        (await host.SendAsync(HttpMethod.Delete, version, owner)).Status.Should().Be(HttpStatusCode.NoContent);
        (await host.GetAsync(version, owner)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_version_needs_a_name_and_there_is_a_limit()
    {
        var owner = await host.UserAsync("ann");
        var song = await host.CreateSongAsync(owner);
        await host.SaveAsync(song, owner, Save(0, 2));
        var versions = $"/api/songs/{song.Key}/versions";

        (await host.PostAsync(versions, owner, new { name = "  " })).Error.Should().Be("versionName");
        for (var i = 0; i < MintbeatsWebAppFactory.MaxVersions; i++)
            (await host.PostAsync(versions, owner, new { name = $"v{i}" })).Status.Should().Be(HttpStatusCode.OK);
        (await host.PostAsync(versions, owner, new { name = "one more" })).Error.Should().Be("tooManyVersions");
    }

    [Fact]
    public async Task The_copies_go_with_the_song()
    {
        var owner = await host.UserAsync("ann");
        var song = await host.CreateSongAsync(owner);
        await host.SaveAsync(song, owner, Save(0, 2));
        var kept = await host.PostAsync($"/api/songs/{song.Key}/versions", owner, new { name = "First" });
        var copy = kept.Body.GetProperty("key").GetString()!;

        using (var scope = host.Factory.Services.CreateScope())
            await scope.ServiceProvider.GetRequiredService<global::Mintbeats.Services.SongContentStore>().DeleteAllOfAsync(song.Id, CancellationToken.None);

        using var session = host.Store.OpenSession();
        (await session.LoadAsync<SongContent>(SongContent.IdOf(copy))).Should().BeNull();
        (await session.LoadStartingWithAsync<SongVersion>(SongVersion.PrefixOf(song.Key))).Should().BeEmpty();
    }
}
