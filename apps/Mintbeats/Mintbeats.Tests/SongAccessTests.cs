using System.Net;
using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using Mintbeats.Tests._Infrastructure;

namespace Mintbeats.Tests;

/// <summary>Who reaches a song (D10, D31): a visitor, a stranger, a viewer, an editor, a removed member and the owner.</summary>
[Collection(MintbeatsHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class SongAccessTests(MintbeatsHostFixture host)
{
    private sealed record Band(TestUser Owner, TestUser Editor, TestUser Viewer, TestUser Stranger, TestSong Song);

    private async Task<Band> BandAsync()
    {
        var owner = await host.UserAsync("ann");
        var editor = await host.UserAsync("ed");
        var viewer = await host.UserAsync("vic");
        var stranger = await host.UserAsync("sam");
        var song = await host.CreateSongAsync(owner);
        await host.JoinAsync(song, owner, editor, ESongRole.Editor);
        await host.JoinAsync(song, owner, viewer, ESongRole.Viewer);
        return new(owner, editor, viewer, stranger, song);
    }

    /// <summary>Every song endpoint that takes a signed-in caller.</summary>
    private static IEnumerable<(HttpMethod Method, string Url, object? Payload)> Endpoints(TestSong song) =>
    [
        (HttpMethod.Get, song.Content, null),
        (HttpMethod.Patch, song.Content, new { baseVersion = 0, origin = "t", head = new { bars = 1 } }),
        (HttpMethod.Get, song.Content + "/saves?since=0", null),
        (HttpMethod.Post, $"/api/songs/{song.Key}/lease", new { origin = "t", parts = new[] { "song" } }),
        (HttpMethod.Post, $"/api/songs/{song.Key}/lease/request", new { origin = "t", parts = new[] { "song" } }),
        (HttpMethod.Post, $"/api/songs/{song.Key}/lease/release", new { origin = "t" }),
        (HttpMethod.Post, $"/api/songs/{song.Key}/copy", new { }),
        (HttpMethod.Get, $"/api/songs/{song.Key}/share-link", null),
        (HttpMethod.Post, $"/api/songs/{song.Key}/share-link", new { }),
        (HttpMethod.Delete, $"/api/songs/{song.Key}/share-link", null),
        (HttpMethod.Post, $"/api/songs/{song.Key}/invitations", new { email = "someone@example.test", role = "Viewer" }),
    ];

    private async Task AllAnswerAsync(TestSong song, TestUser? user, HttpStatusCode expected)
    {
        foreach (var (method, url, payload) in Endpoints(song))
        {
            var answer = await host.SendAsync(method, url, user, payload);
            answer.Status.Should().Be(expected, $"{method} {url}: {answer.Raw}");
        }
    }

    [Fact]
    public async Task A_visitor_is_told_to_sign_in()
    {
        var band = await BandAsync();

        await AllAnswerAsync(band.Song, null, HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task A_song_of_somebody_else_answers_like_one_that_does_not_exist()
    {
        var band = await BandAsync();

        await AllAnswerAsync(band.Song, band.Stranger, HttpStatusCode.NotFound);
        await AllAnswerAsync(new("songs/" + Guid.NewGuid(), Guid.NewGuid().ToString()), band.Stranger, HttpStatusCode.NotFound);

        var page = await host.PostAsync("/spark/po/load", band.Stranger, new { objectTypeId = "Song", id = band.Song.Id });
        page.Status.Should().Be(HttpStatusCode.NotFound, page.Raw);
    }

    [Fact]
    public async Task A_viewer_reads_and_changes_nothing()
    {
        var band = await BandAsync();

        var loaded = await host.GetAsync(band.Song.Content, band.Viewer);
        var saved = await host.SaveAsync(band.Song, band.Viewer, new { baseVersion = 0, origin = "t", head = new { bars = 1 } });
        var held = await host.PostAsync($"/api/songs/{band.Song.Key}/lease", band.Viewer, new { origin = "t", parts = new[] { "song" } });
        var shared = await host.PostAsync($"/api/songs/{band.Song.Key}/share-link", band.Viewer);
        var invited = await host.PostAsync($"/api/songs/{band.Song.Key}/invitations", band.Viewer, new { email = "x@example.test", role = "Editor" });

        loaded.Status.Should().Be(HttpStatusCode.OK, loaded.Raw);
        loaded.Body.GetProperty("role").GetString().Should().Be("Viewer");
        saved.Status.Should().Be(HttpStatusCode.Forbidden, saved.Raw);
        held.Status.Should().Be(HttpStatusCode.Forbidden, held.Raw);
        shared.Status.Should().Be(HttpStatusCode.Forbidden, shared.Raw);
        invited.Status.Should().Be(HttpStatusCode.Forbidden, invited.Raw);
    }

    [Fact]
    public async Task An_editor_saves_but_does_not_share_invite_or_delete()
    {
        var band = await BandAsync();

        var saved = await host.SaveAsync(band.Song, band.Editor, new { baseVersion = 0, origin = "t", head = new { bars = 1 } });
        var shared = await host.PostAsync($"/api/songs/{band.Song.Key}/share-link", band.Editor);
        var invited = await host.PostAsync($"/api/songs/{band.Song.Key}/invitations", band.Editor, new { email = "x@example.test", role = "Editor" });
        var page = await host.PostAsync("/spark/po/load", band.Editor, new { objectTypeId = "Song", id = band.Song.Id });
        var deleted = await host.PostAsync("/spark/po/delete", band.Editor,
            new { objectTypeId = "Song", id = band.Song.Id, etag = page.Body.GetProperty("etag").GetString() });

        saved.Status.Should().Be(HttpStatusCode.OK, saved.Raw);
        shared.Status.Should().Be(HttpStatusCode.Forbidden, shared.Raw);
        invited.Status.Should().Be(HttpStatusCode.Forbidden, invited.Raw);
        deleted.Status.Should().NotBe(HttpStatusCode.NoContent, deleted.Raw);
        (await host.GetAsync(band.Song.Content, band.Owner)).Status.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_removed_member_is_a_stranger_at_once()
    {
        var band = await BandAsync();
        using (var session = host.Store.OpenSession())
        {
            var member = await session.LoadAsync<SongMember>(SongMember.IdOf(band.Editor.Id, band.Song.Id));
            session.Delete(member!);
            await session.SaveChangesAsync();
        }

        await AllAnswerAsync(band.Song, band.Editor, HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task The_song_list_holds_only_own_and_shared_songs()
    {
        var band = await BandAsync();
        await host.WaitForIndexesAsync();

        var members = await host.PostAsync("/spark/queries/execute", band.Viewer, new { queryId = "songs" });
        var strangers = await host.PostAsync("/spark/queries/execute", band.Stranger, new { queryId = "songs" });

        members.Raw.Should().Contain(band.Song.Id);
        strangers.Status.Should().Be(HttpStatusCode.OK, strangers.Raw);
        strangers.Raw.Should().NotContain(band.Song.Id);
    }

    [Fact]
    public async Task A_deleted_song_takes_its_content_and_members_along()
    {
        var band = await BandAsync();
        await host.SaveAsync(band.Song, band.Owner, new { baseVersion = 0, origin = "t", head = new { bars = 1 } });
        await host.WaitForIndexesAsync();
        var page = await host.PostAsync("/spark/po/load", band.Owner, new { objectTypeId = "Song", id = band.Song.Id });

        var deleted = await host.PostAsync("/spark/po/delete", band.Owner,
            new { objectTypeId = "Song", id = band.Song.Id, etag = page.Body.GetProperty("etag").GetString() });

        deleted.Status.Should().Be(HttpStatusCode.NoContent, deleted.Raw);
        using var session = host.Store.OpenSession();
        (await session.LoadAsync<SongContent>(SongContent.IdOf(band.Song.Key.ToLowerInvariant()))).Should().BeNull();
        (await session.LoadAsync<SongMember>(SongMember.IdOf(band.Editor.Id, band.Song.Id))).Should().BeNull();
    }
}
