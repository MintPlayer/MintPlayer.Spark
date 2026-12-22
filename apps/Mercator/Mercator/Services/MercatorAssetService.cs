using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>
/// The account's own fonts and pen tables (annotation PRD D2, D15): TrueType and OpenType fonts, SHX fonts, CTB and STB files. Each
/// is a document under the owner's id (<see cref="MercatorUserAsset.IdOf"/>) with its bytes as an object of Files' store, so a
/// request can only name its own: nobody else can list, read or delete them. They are checked by their bytes
/// (<see cref="MercatorFileSniffer.SniffAsset"/>), limited in size, counted in the storage, and go with the account.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class MercatorAssetService
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkEntityFiles entityFiles;
    [Inject] private readonly IFileStore files;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;

    [GeneratedRegex("^[0-9a-f]{32}$")]
    internal static partial Regex AssetKey();

    private MercatorQuotas Q => quotas.Value;

    /// <summary>The most bytes an asset of this kind may have.</summary>
    internal long MaxBytes(string kind) => kind switch
    {
        MercatorUserAsset.KindFont => Q.MaxFontBytes,
        MercatorUserAsset.KindShx => Q.MaxShxBytes,
        _ => Q.MaxPenTableBytes,
    };

    /// <summary>The largest body a request may bring: the largest of the kinds, which the kind of the bytes then tightens.</summary>
    internal long LargestBody => Math.Max(Q.MaxFontBytes, Math.Max(Q.MaxShxBytes, Q.MaxPenTableBytes));

    internal static object Shape(string userId, MercatorUserAsset a)
    {
        var key = a.Id![MercatorUserAsset.PrefixOf(userId).Length..];
        return new
        {
            id = key,
            name = a.Name,
            kind = a.Kind,
            bytes = a.Bytes,
            sha256 = a.Sha256,
            createdAt = a.CreatedAt,
            download = $"/api/mercator/assets/{key}",
        };
    }

    internal static async Task<IReadOnlyList<MercatorUserAsset>> OfAsync(ISparkSession session, string userId, CancellationToken ct)
        => (await PrefixPages.LoadAllAsync<MercatorUserAsset>(session, MercatorUserAsset.PrefixOf(userId), ct))
            .OrderBy(a => a.CreatedAt)
            .ToList();

    public async Task<IResult> ListAsync(CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var list = await OfAsync(session, userId, ct);
        return TypedResults.Ok(new
        {
            assets = list.Select(a => Shape(userId, a)),
            storageBytes = await drawings.StorageBytesAsync(userId, ct),
            maxStorageBytes = await drawings.ShownMaxStorageBytesAsync(userId, await drawings.StorageBytesAsync(userId, ct), ct),
        });
    }

    /// <summary>
    /// <c>POST /api/mercator/assets?name=</c>: the body is the file. Its type comes from its bytes; a name only labels it. The body
    /// goes to a scratch file with its length bounded as it arrives, so an oversized upload is refused without being held.
    /// </summary>
    public async Task<IResult> UploadAsync(string? name, Stream body, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var label = DrawingFileService.CleanName(name);

        var path = Path.Combine(Path.GetTempPath(), "mercator-asset-" + Path.GetRandomFileName());
        await using var temp = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[81920];
        long total = 0;
        int read;
        while ((read = await body.ReadAsync(buffer, ct)) > 0)
        {
            total += read;
            if (total > LargestBody) return TooBig(LargestBody);
            hash.AppendData(buffer, 0, read);
            await temp.WriteAsync(buffer.AsMemory(0, read), ct);
        }

        var kind = MercatorFileSniffer.SniffAsset(temp);
        if (kind is null)
            return new MercatorRefusal(415, "asset.type", "Mercator keeps TrueType and OpenType fonts, SHX fonts, and CTB and STB pen tables.").ToResult();
        if (total > MaxBytes(kind)) return TooBig(MaxBytes(kind));

        var existing = await OfAsync(session, userId, ct);
        if (existing.Any(a => a.Kind == kind && string.Equals(a.Name, label, StringComparison.OrdinalIgnoreCase)))
            return new MercatorRefusal(409, "asset.exists", $"You have a file named \"{label}\" already. Delete it first.", label).ToResult();
        if (await drawings.RoomRefusalAsync(userId, await drawings.StorageBytesAsync(userId, ct, fresh: true) + total, total, ct) is { } room) return room.ToResult();

        var asset = new MercatorUserAsset
        {
            Id = MercatorUserAsset.IdOf(userId, Guid.NewGuid().ToString("N")),
            OwnerId = userId,
            Name = label,
            Kind = kind,
            Bytes = total,
            Sha256 = Convert.ToHexStringLower(hash.GetHashAndReset()),
            CreatedAt = DateTimeOffset.UtcNow,
        };
        temp.Position = 0;
        await session.StoreAsync(asset, asset.Id!, ct);
        await entityFiles.StoreAsync(session, asset.Id!, MercatorUserAsset.ContentFile, temp, "application/octet-stream", ct);
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(new { asset = Shape(userId, asset) });
    }

    private static IResult TooBig(long max)
        => new MercatorRefusal(413, "asset.size", $"This kind of file is at most {max / (1024 * 1024)} MB.", max / (1024 * 1024)).ToResult();

    private async Task<(MercatorUserAsset? Asset, IResult? Error)> LoadAsync(string key, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return (null, TypedResults.Unauthorized());
        if (!AssetKey().IsMatch(key)) return (null, TypedResults.NotFound());
        var asset = await session.LoadAsync<MercatorUserAsset>(MercatorUserAsset.IdOf(userId, key), ct);
        return asset is null ? (null, TypedResults.NotFound()) : (asset, null);
    }

    public async Task<IResult> DownloadAsync(string key, CancellationToken ct)
    {
        var (asset, error) = await LoadAsync(key, ct);
        if (asset is null) return error!;
        // Fonts and pen tables are not shown by a browser: always an attachment, as bytes.
        return new StoredFileResult(files, files.EntityKey(asset.Id!, MercatorUserAsset.ContentFile), asset.Name, "application/octet-stream", asset.Bytes, asset.Sha256);
    }

    public async Task<IResult> DeleteAsync(string key, CancellationToken ct)
    {
        var (asset, error) = await LoadAsync(key, ct);
        if (asset is null) return error!;
        session.Delete(asset);
        await session.SaveChangesAsync(ct);
        await files.DeleteAsync(files.EntityKey(asset.Id!, MercatorUserAsset.ContentFile), ct);
        return TypedResults.NoContent();
    }
}
