using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.Indexes;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Media;

/// <summary>
/// <c>GET /api/songs/media/{platform}/{id}</c>: the song whose media play <c>id</c> on <c>platform</c>, as its
/// persistent object (#756 D12, the owner's O6). The platform is one of <see cref="MediaUrl"/>'s names (<c>youtube</c>,
/// <c>vimeo</c>, <c>dailymotion</c>, <c>soundcloud</c>, <c>spotify</c>, <c>file</c>), and the id is the one its player
/// takes, e.g. <c>/api/songs/media/youtube/dQw4w9WgXcQ</c> for any of that video's URLs.
/// </summary>
/// <remarks>
/// The read goes through Spark's rights and row security, as the song page's does. So a song the caller may not read
/// answers 404, the same as no song: a refusal tells nothing about what exists. When several songs link the same
/// media, the first readable one by id answers.
/// </remarks>
internal sealed partial class SongByMediaEndpoint : IGetEndpoint
{
    public static string Path => "/api/songs/media/{platform}/{id}";

    /// <summary>How many songs one media id may name before the lookup stops reading: duplicates, not a list.</summary>
    internal const int MaxCandidates = 10;

    [RouteParam] public string Platform { get; set; } = "";
    [RouteParam] public string Id { get; set; } = "";

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IDatabaseAccess databaseAccess;

    public async Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var key = new MediaRef(Platform.ToLowerInvariant(), Id).Key;
        var rows = await session.ToListAsync(
            session.Query<SongMediaRef, Songs_ByYouTubeId>().Where(row => row.Media == key).Take(MaxCandidates),
            httpContext.RequestAborted);

        var songType = Guid.Parse(PersistentObjectIds.Default.Song);
        foreach (var songId in rows.Select(row => row.Id).OfType<string>().Distinct(StringComparer.OrdinalIgnoreCase).Order(StringComparer.Ordinal))
        {
            try
            {
                if (await databaseAccess.GetPersistentObjectAsync(songType, songId) is { } song)
                    return Results.Ok(song);
            }
            catch (SparkAccessDeniedException)
            {
                // Unreadable is answered as missing; a later duplicate may still be readable.
            }
        }
        return Results.NotFound();
    }
}
