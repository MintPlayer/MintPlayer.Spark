using System.Net;
using Mintbeats.LookupReferences;
using Mintbeats.Tests._Infrastructure;

namespace Mintbeats.Tests;

/// <summary>The link to play (D31, D40) and the invitations (D10).</summary>
[Collection(MintbeatsHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class SongSharingTests(MintbeatsHostFixture host)
{
    private async Task<(TestUser Owner, TestSong Song)> SongAsync()
    {
        var owner = await host.UserAsync("ann");
        return (owner, await host.CreateSongAsync(owner, "Shared"));
    }

    private async Task<string> ShareAsync(TestUser owner, TestSong song)
    {
        var created = await host.PostAsync($"/api/songs/{song.Key}/share-link", owner);
        created.Status.Should().Be(HttpStatusCode.OK, created.Raw);
        return created.Body.GetProperty("token").GetString()!;
    }

    [Fact]
    public async Task A_link_plays_the_song_for_a_visitor_and_says_nothing_about_people()
    {
        var (owner, song) = await SongAsync();
        var editor = await host.UserAsync("ed");
        await host.JoinAsync(song, owner, editor, ESongRole.Editor);
        await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "t", head = new { bars = 2 } });
        var token = await ShareAsync(owner, song);

        var played = await host.GetAsync($"/api/play/{song.Key}/{token}", null);

        played.Status.Should().Be(HttpStatusCode.OK, played.Raw);
        played.Body.GetProperty("title").GetString().Should().Be("Shared");
        played.Body.GetProperty("head").GetProperty("bars").GetInt32().Should().Be(2);
        played.Raw.Should().NotContain(owner.Name);
        played.Raw.Should().NotContain(owner.Id);
        played.Raw.Should().NotContain(editor.Name);
    }

    [Fact]
    public async Task A_revoked_link_a_wrong_token_and_another_songs_token_all_answer_404()
    {
        var (owner, song) = await SongAsync();
        var other = await host.CreateSongAsync(owner, "Other");
        var token = await ShareAsync(owner, song);

        (await host.GetAsync($"/api/play/{song.Key}/wrong{token}", null)).Status.Should().Be(HttpStatusCode.NotFound);
        (await host.GetAsync($"/api/play/{other.Key}/{token}", null)).Status.Should().Be(HttpStatusCode.NotFound);

        var revoked = await host.SendAsync(HttpMethod.Delete, $"/api/songs/{song.Key}/share-link", owner);

        revoked.Status.Should().Be(HttpStatusCode.NoContent, revoked.Raw);
        (await host.GetAsync($"/api/play/{song.Key}/{token}", null)).Status.Should().Be(HttpStatusCode.NotFound);
        (await host.GetAsync($"/api/songs/{song.Key}/share-link", owner)).Body.GetProperty("shared").GetBoolean().Should().BeFalse();
    }

    /// <summary>Invites and returns the id and token of the mailed link.</summary>
    private async Task<(string Id, string Token)> InviteAsync(TestUser owner, TestSong song, TestUser invitee, string role)
    {
        var invited = await host.PostAsync($"/api/songs/{song.Key}/invitations", owner, new { email = invitee.Email, role });
        invited.Status.Should().Be(HttpStatusCode.NoContent, invited.Raw);
        var mail = host.Mailer.Sent.Last(m => m.To == invitee.Email);
        var link = new Uri((string)((IReadOnlyDictionary<string, object?>)mail.Data!)["link"]!);
        return (Uri.UnescapeDataString(link.Query["?id=".Length..]), link.Segments[^1]);
    }

    [Fact]
    public async Task An_invitation_gives_its_role_once()
    {
        var (owner, song) = await SongAsync();
        var friend = await host.UserAsync("fred");
        var (id, token) = await InviteAsync(owner, song, friend, "Editor");

        var accepted = await host.PostAsync("/api/songs/invitations/accept", friend, new { id, token });
        var again = await host.PostAsync("/api/songs/invitations/accept", await host.UserAsync("eve"), new { id, token });

        accepted.Status.Should().Be(HttpStatusCode.OK, accepted.Raw);
        accepted.Body.GetProperty("role").GetString().Should().Be("Editor");
        again.Status.Should().Be(HttpStatusCode.NotFound, again.Raw);
        (await host.GetAsync(song.Content, friend)).Status.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_wrong_token_or_a_visitor_joins_nothing()
    {
        var (owner, song) = await SongAsync();
        var friend = await host.UserAsync("fred");
        var (id, token) = await InviteAsync(owner, song, friend, "Viewer");

        var wrong = await host.PostAsync("/api/songs/invitations/accept", friend, new { id, token = "nope" });
        var visitor = await host.PostAsync("/api/songs/invitations/accept", null, new { id, token });

        wrong.Status.Should().Be(HttpStatusCode.NotFound, wrong.Raw);
        visitor.Status.Should().Be(HttpStatusCode.Unauthorized, visitor.Raw);
        (await host.GetAsync(song.Content, friend)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("not-an-address", "Viewer", "invalidEmail")]
    [InlineData("a@example.test", "Owner", "invalidRole")]
    [InlineData("a@example.test", "Boss", "invalidRole")]
    public async Task An_invitation_that_is_not_one_is_refused(string email, string role, string error)
    {
        var (owner, song) = await SongAsync();

        var answer = await host.PostAsync($"/api/songs/{song.Key}/invitations", owner, new { email, role });

        answer.Status.Should().Be(HttpStatusCode.BadRequest, answer.Raw);
        answer.Error.Should().Be(error);
    }

    [Fact]
    public async Task Inviting_takes_a_confirmed_address()
    {
        var owner = await host.UserAsync("una", confirmed: false);
        var song = await host.CreateSongAsync(owner);

        var answer = await host.PostAsync($"/api/songs/{song.Key}/invitations", owner, new { email = "a@example.test", role = "Viewer" });

        answer.Status.Should().Be(HttpStatusCode.Forbidden, answer.Raw);
        answer.Error.Should().Be("confirmEmailToInvite");
    }

    [Fact]
    public async Task A_song_takes_a_limited_number_of_members()
    {
        var (owner, song) = await SongAsync();
        for (var i = 0; i < MintbeatsWebAppFactory.MaxMembers; i++)
            await host.JoinAsync(song, owner, await host.UserAsync($"m{i}"), ESongRole.Viewer);
        await host.WaitForIndexesAsync();

        var answer = await host.PostAsync($"/api/songs/{song.Key}/invitations", owner, new { email = "a@example.test", role = "Viewer" });

        answer.Error.Should().Be("tooManyMembers", answer.Raw);
    }
}
