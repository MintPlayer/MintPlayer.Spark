using System.Buffers;
using System.Text.Json;
using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Sharing;

namespace Mintbeats.Services;

/// <summary>
/// The link with which others play a song (D31, D40), on Spark's share links: one link per song, of which only the hash is
/// stored. Making a new one, or revoking it, ends the old one at once.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongShareService
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly SongAccess access;
    [Inject] private readonly SongContentStore contents;
    [Inject] private readonly ISparkShareLinks links;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;

    /// <summary>Whether the song has a link. The link itself is shown once, when it is made.</summary>
    public async Task<IResult> GetAsync(string key, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Owner, ct);
        return reach.Error ?? TypedResults.Json(new { shared = reach.Song!.ShareTokenHash is { Length: > 0 } });
    }

    public async Task<IResult> CreateAsync(string key, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Owner, ct);
        if (reach.Error is { } error)
            return error;
        var id = reach.Song!.Id!;
        if (!await links.IsEnabledAsync(nameof(Song), id, ct))
            return new SongRefusal(StatusCodes.Status403Forbidden, new("sharingOff")).ToResult();

        var token = await links.CreateAsync(nameof(Song), id, ct);
        return TypedResults.Json(new { token, url = links.LinkFor(nameof(Song), id, token, httpContextAccessor.HttpContext) });
    }

    public async Task<IResult> RevokeAsync(string key, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Owner, ct);
        if (reach.Error is { } error)
            return error;
        await links.RevokeAsync(nameof(Song), reach.Song!.Id!, ct);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// The anonymous read behind a link: the music and its credits, nothing about who owns it or who works on it. Every
    /// refusal is the same 404: an unknown song or token, a revoked or replaced link, sharing switched off.
    /// </summary>
    public async Task<IResult> PlayAsync(string key, string token, CancellationToken ct)
    {
        if (!SongKeys.IsKey(key) || !await links.IsValidAsync(nameof(Song), SongKeys.IdOf(key), token, ct))
            return TypedResults.NotFound();
        if (await session.LoadAsync<Song>(SongKeys.IdOf(key), ct) is not { } song)
            return TypedResults.NotFound();

        var snapshot = await contents.ReadAsync(key.ToLowerInvariant(), ct);
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteString("title", song.Title);
            writer.WriteString("composer", song.Composer);
            writer.WriteString("arranger", song.Arranger);
            writer.WriteString("originSource", song.OriginSource);
            writer.WriteString("originUrl", song.OriginUrl);
            writer.WriteString("originLicence", song.OriginLicence);
            snapshot.Write(writer);
            writer.WriteEndObject();
        }

        // A revoked link must not live on in a cache.
        if (httpContextAccessor.HttpContext is { } http)
            http.Response.Headers.CacheControl = "no-store";
        return TypedResults.Bytes(buffer.WrittenSpan.ToArray(), "application/json");
    }
}
