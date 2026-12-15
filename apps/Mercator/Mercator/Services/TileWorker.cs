using System.Collections.Concurrent;
using System.Threading.Channels;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Images.Tiles;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>One page of one file whose tiles are to be made.</summary>
public readonly record struct TileJob(string DrawingKey, string FileKey, int Page)
{
    internal string Identity => $"{DrawingKey}/{FileKey}/{Page}";
}

/// <summary>The queue of tile jobs: in memory, one job at a time. A restart loses it, and <see cref="TileWorker"/> reads it back from the manifests.</summary>
[Register(ServiceLifetime.Singleton)]
public sealed class TileJobs
{
    private readonly Channel<TileJob> channel = Channel.CreateUnbounded<TileJob>(new UnboundedChannelOptions { SingleReader = true });
    private readonly ConcurrentDictionary<string, byte> waiting = new(StringComparer.Ordinal);

    internal ChannelReader<TileJob> Reader => channel.Reader;

    /// <summary>Queues the job unless it is queued or running already. True when it was added.</summary>
    public bool Enqueue(TileJob job) => waiting.TryAdd(job.Identity, 0) && channel.Writer.TryWrite(job);

    /// <summary>Whether the job is queued or running in this process.</summary>
    public bool IsActive(TileJob job) => waiting.ContainsKey(job.Identity);

    internal void Done(TileJob job) => waiting.TryRemove(job.Identity, out _);
}

/// <summary>
/// Makes the tiles of large scans in the background (annotation PRD D27): one job at a time, so memory stays under about
/// 100 MB however many scans are waiting. A job copies the file out of the store to a scratch file, reads its picture row by row
/// (<see cref="TilePyramid"/>) and writes the tiles into <see cref="TileStore"/> as they are made. A job cut off by a restart
/// starts again from its manifest. The same loop sweeps the tiles of drawings that have not been opened for 30 days.
/// </summary>
public sealed partial class TileWorker : BackgroundService
{
    [Inject] private readonly TileJobs jobs;
    [Inject] private readonly TileStore tiles;
    [Inject] private readonly IServiceScopeFactory scopes;
    [Inject] private readonly ILogger<TileWorker> logger;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // The jobs a restart cut off: their tiles are made again, from the first row.
        try
        {
            foreach (var (drawingKey, fileKey, page) in tiles.Interrupted().ToList())
            {
                var manifest = tiles.ReadManifest(drawingKey, fileKey, page);
                if (manifest is null) continue;
                manifest.State = TileStates.Queued;
                manifest.RowsRead = 0;
                manifest.TilesWritten = 0;
                tiles.ClearTiles(drawingKey, fileKey, page);
                tiles.WriteManifest(drawingKey, fileKey, manifest);
                jobs.Enqueue(new TileJob(drawingKey, fileKey, page));
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            logger.LogWarning(ex, "The tiles folder could not be read at start; interrupted jobs stay as they are.");
        }

        _ = SweepAsync(stoppingToken);

        await foreach (var job in jobs.Reader.ReadAllAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await RunAsync(job, scope.ServiceProvider, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                // Shutdown: the manifest says running, and the next start makes the tiles again.
                return;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Tiles of {Job} failed.", job.Identity);
            }
            finally
            {
                jobs.Done(job);
            }
        }
    }

    private async Task SweepAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(tiles.Options.SweepInterval);
        try
        {
            do
            {
                try
                {
                    var deleted = tiles.Sweep(DateTime.UtcNow, workIdle: false);
                    if (deleted > 0) logger.LogInformation("Deleted the tiles of {Count} drawings not opened for {Days} days.", deleted, tiles.Options.UnopenedDays);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    logger.LogWarning(ex, "The tiles sweep failed.");
                }
            } while (await timer.WaitForNextTickAsync(ct));
        }
        catch (OperationCanceledException)
        {
        }
    }

    /// <summary>One job. Everything but a shutdown ends in the manifest's state, never in an exception.</summary>
    internal async Task RunAsync(TileJob job, IServiceProvider services, CancellationToken ct)
    {
        var (drawingKey, fileKey, page) = job;
        var options = tiles.Options;
        var store = services.GetRequiredService<ISparkStore>();
        var files = services.GetRequiredService<IFileStore>();

        DrawingFile? file;
        using (var session = store.OpenSession())
            file = await session.LoadAsync<DrawingFile>(DrawingFile.IdOf(drawingKey, fileKey), ct);
        if (file is not { Complete: true })
        {
            // The file was deleted while the job waited.
            tiles.DeleteFile(drawingKey, fileKey);
            return;
        }

        var generation = tiles.Removals(drawingKey, fileKey);
        void StillWanted()
        {
            if (tiles.Removals(drawingKey, fileKey) != generation) throw new TileJobGoneException();
        }

        var manifest = tiles.ReadManifest(drawingKey, fileKey, page) ?? new TileManifest { Page = page };
        manifest.TileSize = options.TileSize;
        void Finish(string state, string? reason)
        {
            tiles.ClearTiles(drawingKey, fileKey, page);
            manifest.State = state;
            manifest.Reason = reason;
            tiles.WriteManifest(drawingKey, fileKey, manifest);
        }

        // Room for the scratch copy of the file and the tiles, which take about as much again.
        if (!tiles.HasRoom(file.Bytes * 2))
        {
            Finish(TileStates.NoSpace, "The server has too little disk space left to prepare this picture.");
            return;
        }

        manifest.State = TileStates.Running;
        manifest.RowsRead = 0;
        manifest.TilesWritten = 0;
        tiles.ClearTiles(drawingKey, fileKey, page);
        tiles.WriteManifest(drawingKey, fileKey, manifest);

        Directory.CreateDirectory(tiles.WorkRoot);
        var scratch = Path.Combine(tiles.WorkRoot, Guid.NewGuid().ToString("N") + ".bin");
        try
        {
            await using var work = new FileStream(scratch, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
            await using (var stored = await files.OpenReadAsync(files.EntityKey(file.Id!, DrawingFile.ContentFile), ct))
            {
                if (stored is null)
                {
                    Finish(TileStates.Failed, "The file's bytes are gone.");
                    return;
                }
                await stored.CopyToAsync(work, ct);
            }
            work.Position = 0;

            IImageRowSource? source = null;
            try
            {
                if (file.Kind == DrawingFile.KindPdf)
                {
                    var opened = PdfScanPicture.Open(work, page, options.MaxPixels);
                    manifest.Pages = opened.Pages == 0 ? null : opened.Pages;
                    manifest.Placement = opened.Placement;
                    if (opened.Source is null)
                    {
                        var state = opened.Refusal switch
                        {
                            PdfScanPicture.Refusal.NoSuchPage => TileStates.NoSuchPage,
                            PdfScanPicture.Refusal.NotAPicture => TileStates.NotAPicture,
                            PdfScanPicture.Refusal.Unsupported => opened.Reason?.Contains("over the cap", StringComparison.Ordinal) == true ? TileStates.TooLarge : TileStates.Unsupported,
                            _ => TileStates.Failed,
                        };
                        Finish(state, opened.Reason);
                        return;
                    }
                    source = opened.Source;
                }
                else
                {
                    if (page != 1)
                    {
                        Finish(TileStates.NoSuchPage, "A picture has one page.");
                        return;
                    }
                    // The orientation a camera or scanner wrote (EXIF). The tiles stay as stored; the viewer turns them (README).
                    manifest.Orientation = ImageHeader.Read(work)?.Orientation ?? 1;
                    work.Position = 0;
                    source = ImageRowSources.Open(work, options.MaxPixels, options.MaxWholePixels);
                }

                manifest.Width = source.Width;
                manifest.Height = source.Height;
                var plan = TilePyramid.Plan(source.Width, source.Height, options.TileSize);
                manifest.Levels = [.. plan.Select(l => new TileLevelInfo(l.Level, 1 << l.Level, l.Width, l.Height, l.Columns, l.Rows))];
                manifest.Rows = source.Height;
                manifest.TilesTotal = plan.Sum(l => l.Columns * l.Rows);
                tiles.WriteManifest(drawingKey, fileKey, manifest);

                var sink = new DiskSink(this, drawingKey, fileKey, page, manifest, options.MinFreeBytes / 2, StillWanted);
                await TilePyramid.BuildAsync(source, sink, new TilePyramidOptions
                {
                    TileSize = options.TileSize,
                    Quality = options.Quality,
                    Progress = new InlineProgress(p =>
                    {
                        StillWanted();
                        manifest.RowsRead = p.RowsRead;
                        manifest.TilesWritten = p.TilesWritten;
                        tiles.WriteManifest(drawingKey, fileKey, manifest);
                    }),
                }, ct);
                StillWanted();
                manifest.RowsRead = manifest.Rows;
                manifest.TilesWritten = manifest.TilesTotal;
                manifest.TileBytes = sink.Bytes;
                manifest.State = TileStates.Ready;
                manifest.Reason = null;
                tiles.WriteManifest(drawingKey, fileKey, manifest);
            }
            finally
            {
                source?.Dispose();
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (TileJobGoneException)
        {
            // The file or its drawing was deleted while the job ran: what it wrote goes, and nothing is recorded.
            tiles.CleanFile(drawingKey, fileKey);
        }
        catch (TileDiskFullException)
        {
            Finish(TileStates.NoSpace, "The server ran low on disk space while it prepared this picture.");
        }
        catch (TileSourceException ex)
        {
            Finish(ex.Message.Contains("over the cap", StringComparison.Ordinal) ? TileStates.TooLarge : ex.Unsupported ? TileStates.Unsupported : TileStates.Failed, ex.Message);
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or InvalidOperationException)
        {
            logger.LogWarning(ex, "Tiles of {Job} could not be made.", job.Identity);
            Finish(TileStates.Failed, "The picture could not be read.");
        }
    }

    private sealed class TileDiskFullException : Exception;

    private sealed class TileJobGoneException : Exception;

    /// <summary>Reports on the calling thread: <see cref="Progress{T}"/> posts to the pool, where it would race the manifest's other writes.</summary>
    private sealed class InlineProgress(Action<TileProgress> report) : IProgress<TileProgress>
    {
        public void Report(TileProgress value) => report(value);
    }

    private sealed class DiskSink(TileWorker worker, string drawingKey, string fileKey, int page, TileManifest manifest, long floor, Action stillWanted) : ITileSink
    {
        private int written;

        public long Bytes { get; private set; }

        public async ValueTask WriteTileAsync(TileId tile, ReadOnlyMemory<byte> webp, CancellationToken cancellationToken)
        {
            stillWanted();
            // The disk is looked at every 64 tiles: a job that fills it stops, and its tiles go.
            if (written++ % 64 == 0 && worker.tiles.FreeBytes() < floor) throw new TileDiskFullException();
            await worker.tiles.WriteTileAsync(drawingKey, fileKey, page, tile, webp, cancellationToken);
            Bytes += webp.Length;
        }
    }
}
