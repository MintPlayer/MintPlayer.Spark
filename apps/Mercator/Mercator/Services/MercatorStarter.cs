using System.Security.Cryptography;
using System.Text;
using Mercator.Entities;
using Mercator.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>
/// The starter style drawing (docs/mercator_styles_symbols_PRD.md D17, D46): drawn by us, owned by the system, read by
/// every visitor and edited by nobody, and copied by a user into a style drawing of their own. It is the one exception to
/// the owner-only rule of D26, and it holds for this drawing alone.
/// <para>
/// Its <see cref="Drawing"/> document is seeded at startup (<see cref="MercatorStarterSeeder"/>); its content is the DXF
/// that <see cref="StarterDxf"/> builds, held in memory and served as a file (S10). The content is not stored as records:
/// the editor's record format is the TypeScript library's alone (D32), so the browser converts the DXF, in memory when it
/// opens the starter and into the user's own drawing when it copies it.
/// </para>
/// </summary>
public static class MercatorStarter
{
    /// <summary>The starter's drawing key: a fixed GUID, so every client and every deploy agrees on it.</summary>
    public const string Key = "00000000-0000-4000-8000-000000000d46";

    /// <summary>The starter's document id.</summary>
    public const string DrawingId = "Drawings/" + Key;

    /// <summary>
    /// The starter's owner (<c>CreatedBy</c>). It is no user's id, so no user passes an owner check on it (D26), which is
    /// what keeps the starter read-only: every write path checks ownership.
    /// </summary>
    public const string SystemOwner = "mercator-system";

    /// <summary>Where the browser fetches the starter's source, for reading and for copying.</summary>
    public const string SourcePath = "/api/mercator/starter/source";

    public static bool IsStarter(string key) => string.Equals(key, Key, StringComparison.OrdinalIgnoreCase);

    private static readonly Lazy<byte[]> source = new(() => Encoding.UTF8.GetBytes(StarterDxf.Build(StarterDxf.Template(), StarterCatalogue.Items)));

    /// <summary>The starter's DXF: our own items, spliced into the new-drawing template. Built once per process.</summary>
    internal static byte[] Source => source.Value;

    /// <summary>The source's version: the start of its SHA-256. A client keeps a copy by it.</summary>
    internal static string Version { get; } = Convert.ToHexString(SHA256.HashData(Source))[..16].ToLowerInvariant();
}

/// <summary>
/// Seeds the starter's drawing document once the host has started, and again when its metadata is stale (a deploy that
/// changes the items changes their count or the source's size). Idempotent and safe on several instances: the write is
/// optimistic, so a concurrent seed makes the pass read again.
/// </summary>
public sealed partial class MercatorStarterSeeder : IHostedLifecycleService
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ILogger<MercatorStarterSeeder> logger;

    private const int Attempts = 5;

    public async Task StartedAsync(CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                if (await SeedAsync(cancellationToken))
                    logger.LogInformation("Starter style drawing seeded (source {Version}).", MercatorStarter.Version);
                return;
            }
            catch (SparkStoreConcurrencyException) when (attempt < Attempts)
            {
                // Another instance seeded in between; read again.
            }
        }
    }

    public Task StartingAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    public Task StartAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    public Task StoppingAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    public Task StoppedAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    /// <summary>One pass: true when the document was added or refreshed.</summary>
    internal async Task<bool> SeedAsync(CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        session.OptimisticConcurrency = true;
        var existing = await session.LoadAsync<Drawing>(MercatorStarter.DrawingId, cancellationToken);
        var now = DateTimeOffset.UtcNow;
        var itemCount = StarterCatalogue.Items.Count;
        var sourceBytes = MercatorStarter.Source.Length;

        if (existing is null)
        {
            var created = new Drawing
            {
                Name = StarterCatalogue.GroupName,
                Kind = EMercatorDrawingKind.StyleDrawing,
                EntityCount = itemCount,
                ContentBytes = sourceBytes,
                CreatedBy = MercatorStarter.SystemOwner,
                CreatedAt = now,
                ModifiedBy = MercatorStarter.SystemOwner,
                ModifiedAt = now,
            };
            // An empty version: the write fails if the document appeared in the meantime.
            await session.StoreAsync(created, string.Empty, MercatorStarter.DrawingId, cancellationToken);
            await session.SaveChangesAsync(cancellationToken);
            return true;
        }

        if (existing.Name == StarterCatalogue.GroupName
            && existing.Kind == EMercatorDrawingKind.StyleDrawing
            && existing.CreatedBy == MercatorStarter.SystemOwner
            && existing.EntityCount == itemCount
            && existing.ContentBytes == sourceBytes)
            return false;

        existing.Name = StarterCatalogue.GroupName;
        existing.Kind = EMercatorDrawingKind.StyleDrawing;
        existing.CreatedBy = MercatorStarter.SystemOwner;
        existing.EntityCount = itemCount;
        existing.ContentBytes = sourceBytes;
        existing.ModifiedBy = MercatorStarter.SystemOwner;
        existing.ModifiedAt = now;
        await session.SaveChangesAsync(cancellationToken);
        return true;
    }
}
