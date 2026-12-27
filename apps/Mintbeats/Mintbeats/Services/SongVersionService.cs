using System.Buffers;
using System.Text.Json;
using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mintbeats.Services;

/// <summary>POST a named version.</summary>
public sealed class KeepVersionRequest
{
    public string? Name { get; set; }
}

/// <summary>
/// A song's named versions (docs/mintbeats_PRD.md D45): keep what it is now under a name, look at one, delete one. Going back to
/// one is an edit in the browser, so it takes the tracks' leases, reaches the others at once, and can be undone.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongVersionService
{
    public const int MaxName = 100;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly SongAccess access;
    [Inject] private readonly SongContentStore contents;
    [Inject] private readonly SongOwnerQuotas quotas;
    [Inject] private readonly TimeProvider time;

    private async Task<IReadOnlyList<SongVersion>> AllAsync(string songKey, CancellationToken ct)
        => await session.LoadStartingWithAsync<SongVersion>(SongVersion.PrefixOf(songKey), 0, 1024, cancellationToken: ct);

    public async Task<IResult> ListAsync(string key, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Viewer, ct);
        if (reach.Error is { } error)
            return error;
        return TypedResults.Json((await AllAsync(SongKeys.KeyOf(reach.Song!.Id!), ct))
            .OrderByDescending(v => v.AtUtc)
            .Select(v => new
            {
                key = v.ContentKey,
                name = v.Name,
                by = v.ByName,
                atUtc = DateTime.SpecifyKind(v.AtUtc, DateTimeKind.Utc),
                bars = v.Bars,
                tracks = v.TrackCount,
            }));
    }

    public async Task<IResult> KeepAsync(string key, KeepVersionRequest request, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Editor, ct);
        if (reach.Error is { } error)
            return error;
        var song = reach.Song!;
        key = SongKeys.KeyOf(song.Id!);
        if (request.Name?.Trim() is not { Length: > 0 and <= MaxName } name)
            return SongRefusal.Invalid("versionName", "name").ToResult();
        if ((await AllAsync(key, ct)).Count >= quotas.Limits.MaxVersions)
            return SongRefusal.Quota("tooManyVersions", quotas.Limits.MaxVersions).ToResult();

        var snapshot = await contents.ReadAsync(key, ct);
        if (snapshot.Content is null)
            return SongRefusal.Invalid("emptySave").ToResult();
        var bytes = snapshot.Content.Bytes;
        if (await quotas.KeepAsync(song.CreatedBy!, bytes, ct) is { } full)
            return full.ToResult();

        var copyKey = SongContentStore.NewCopyKey();
        var version = new SongVersion
        {
            Id = SongVersion.IdOf(key, copyKey),
            SongId = song.Id!,
            OwnerId = song.CreatedBy!,
            Name = name,
            ByName = access.UserName,
            AtUtc = time.GetUtcNow().UtcDateTime,
            Bars = song.Bars,
            TrackCount = snapshot.Tracks.Count,
            Bytes = bytes,
            ContentKey = copyKey,
        };
        await contents.StoreCopyAsync(snapshot, copyKey, song.Id!, ct);
        await session.StoreAsync(version, version.Id, ct);
        await session.SaveChangesAsync(ct);
        return TypedResults.Json(new { key = copyKey });
    }

    private async Task<SongVersion?> FindAsync(string songId, string versionKey, CancellationToken ct)
        => SongKeys.IsKey(versionKey) ? await session.LoadAsync<SongVersion>(SongVersion.IdOf(SongKeys.KeyOf(songId), versionKey.ToLowerInvariant()), ct) : null;

    /// <summary>The music of one version, in the shape of the song's own content.</summary>
    public async Task<IResult> GetAsync(string key, string versionKey, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Viewer, ct);
        if (reach.Error is { } error)
            return error;
        if (await FindAsync(reach.Song!.Id!, versionKey, ct) is not { } version)
            return TypedResults.NotFound();

        var snapshot = await contents.ReadAsync(version.ContentKey, ct);
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteString("name", version.Name);
            snapshot.Write(writer);
            writer.WriteEndObject();
        }
        return TypedResults.Bytes(buffer.WrittenSpan.ToArray(), "application/json");
    }

    /// <summary>Whoever may edit the song may tidy its versions up.</summary>
    public async Task<IResult> DeleteAsync(string key, string versionKey, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Editor, ct);
        if (reach.Error is { } error)
            return error;
        if (await FindAsync(reach.Song!.Id!, versionKey, ct) is not { } version)
            return TypedResults.NotFound();
        // The copy first: a retry still finds the version whose copy is left.
        await contents.DeleteCopyAsync(version.ContentKey, ct);
        session.Delete(version);
        await session.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }
}
