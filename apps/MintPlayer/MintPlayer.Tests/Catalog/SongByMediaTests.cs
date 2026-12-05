using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Entities;
using MintPlayer.Migrations;

namespace MintPlayer.Tests.Catalog;

/// <summary>
/// #756 D12 (the owner's O6): a song is found by any player's media id, through <c>Songs_ByYouTubeId</c>, a view over
/// the references each song stores (<see cref="Song.MediaRefs"/>), and answered by <c>GET /api/songs/media/{platform}/{id}</c>.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class SongByMediaTests : MintPlayerAppTest
{
    private const string Video = "dQw4w9WgXcQ";

    private async Task<string> StoreSongAsync(string title, bool deleted = false, params string[] urls)
    {
        using var session = OpenSession();
        var song = new Song { Title = title, IsDeleted = deleted, Media = [.. urls.Select(url => new Medium { Value = url })] };
        await session.StoreAsync(song);
        await session.SaveChangesAsync();
        return session.GetId(song)!;
    }

    private async Task<(HttpStatusCode Status, string? Id)> GetAsync(string platform, string id)
    {
        await WaitForViewsAsync();
        using var client = App.CreateClient();
        using var response = await client.GetAsync($"/api/songs/media/{platform}/{Uri.EscapeDataString(id)}");
        if (response.StatusCode != HttpStatusCode.OK)
            return (response.StatusCode, null);
        var song = await response.Content.ReadFromJsonAsync<JsonElement>();
        return (response.StatusCode, song.GetProperty("id").GetString());
    }

    [Fact]
    public async Task Every_players_id_finds_its_song_from_any_url_shape()
    {
        var song = await StoreSongAsync("Never Gonna Give You Up", false,
            $"https://www.youtube.com/watch?v={Video}&ab_channel=RickAstley",
            "https://vimeo.com/76979871",
            "https://en.wikipedia.org/wiki/Never_Gonna_Give_You_Up");

        (await GetAsync("youtube", Video)).Should().Be((HttpStatusCode.OK, song));
        (await GetAsync("YouTube", Video)).Should().Be((HttpStatusCode.OK, song));
        (await GetAsync("vimeo", "76979871")).Should().Be((HttpStatusCode.OK, song));
    }

    [Fact]
    public async Task An_unknown_id_and_a_deleted_song_answer_404()
    {
        await StoreSongAsync("Gone", true, $"https://youtu.be/{Video}");

        (await GetAsync("youtube", Video)).Status.Should().Be(HttpStatusCode.NotFound);
        (await GetAsync("vimeo", "1")).Status.Should().Be(HttpStatusCode.NotFound);
    }

    /// <summary>
    /// A song saved before <see cref="Song.MediaRefs"/> existed has none stored, so the view has no row for it until
    /// the migration saves it again. On RavenDB, where production runs (D2), the patch writes the media on the server,
    /// past the getter, as those older saves did. A relational or in-memory store applies a patch by loading and saving
    /// the row, which computes the getter, so there the song is stale only after a schema migration adds the column.
    /// </summary>
    [Fact]
    public async Task The_migration_stores_the_references_of_songs_saved_before_them()
    {
        var song = await StoreSongAsync("Saved before");
        using (var session = OpenSession())
        {
            session.PatchSet<Song, List<Medium>>(song, s => s.Media, [new Medium { Value = $"https://youtu.be/{Video}" }]);
            await session.SaveChangesAsync();
        }
        if (Database.ProviderName == "RavenDB")
            (await GetAsync("youtube", Video)).Status.Should().Be(HttpStatusCode.NotFound);

        using (var scope = App.Services.CreateScope())
            await ActivatorUtilities.CreateInstance<M_202612051200_SongMediaRefs>(scope.ServiceProvider).UpAsync(CancellationToken.None);

        (await GetAsync("youtube", Video)).Should().Be((HttpStatusCode.OK, song));
    }
}
