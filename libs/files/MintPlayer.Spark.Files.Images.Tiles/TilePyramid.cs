using SkiaSharp;

namespace MintPlayer.Spark.Files.Images.Tiles;

/// <summary>
/// Rows in, a pyramid of WebP tiles out. The full-size level is cut as its rows arrive; each level feeds the next one
/// with rows averaged two by two, so every level is made in the same pass and the memory is one strip per level: about
/// 25 MB for a colour picture 16,000 pixels wide, and less than twice that for all levels together.
/// </summary>
public static class TilePyramid
{
    /// <summary>The levels a picture of this size gets: until one tile holds it all.</summary>
    public static IReadOnlyList<TileLevel> Plan(int width, int height, int tileSize = 512)
    {
        if (width < 1 || height < 1) throw new ArgumentOutOfRangeException(nameof(width), "A picture has at least one pixel.");
        if (tileSize < 16) throw new ArgumentOutOfRangeException(nameof(tileSize));
        var levels = new List<TileLevel>();
        for (int w = width, h = height, level = 0; ; level++)
        {
            levels.Add(new TileLevel(level, w, h, (w + tileSize - 1) / tileSize, (h + tileSize - 1) / tileSize));
            if (w <= tileSize && h <= tileSize) break;
            w = (w + 1) / 2;
            h = (h + 1) / 2;
        }
        return levels;
    }

    /// <summary>Reads <paramref name="source"/> to its end and writes every tile of its pyramid to <paramref name="sink"/>.</summary>
    public static async Task<IReadOnlyList<TileLevel>> BuildAsync(IImageRowSource source, ITileSink sink, TilePyramidOptions? options, CancellationToken cancellationToken)
    {
        options ??= new TilePyramidOptions();
        var plan = Plan(source.Width, source.Height, options.TileSize);
        var channels = source.Channels;
        var states = plan.Select(l => new LevelState(l, channels, options.TileSize)).ToArray();
        var total = plan.Sum(l => l.Columns * l.Rows);
        var written = 0;
        var rowsRead = 0;

        var row = new byte[source.Width * channels];
        while (source.ReadRow(row))
        {
            cancellationToken.ThrowIfCancellationRequested();
            rowsRead++;
            await PushAsync(0, row);
            if (rowsRead % options.TileSize == 0 || rowsRead == source.Height)
                options.Progress?.Report(new TileProgress(rowsRead, source.Height, written, total));
        }
        if (rowsRead != source.Height) throw new InvalidDataException($"The picture ended after {rowsRead} of {source.Height} rows.");
        options.Progress?.Report(new TileProgress(rowsRead, source.Height, written, total));
        return plan;

        async Task PushAsync(int level, ReadOnlyMemory<byte> data)
        {
            var state = states[level];
            state.Store(data.Span);
            if (level + 1 < states.Length)
            {
                var next = states[level + 1];
                if (state.Hold is null)
                {
                    if (state.RowsReceived == state.Level.Height)
                    {
                        // An odd last row has no partner: it is its own.
                        // The scratch of a level holds the row of the level below it (half as wide).
                        Downsample(data.Span, data.Span, state.Scratch, channels);
                        await PushAsync(level + 1, state.Scratch);
                    }
                    else
                    {
                        state.Hold = data.ToArray();
                    }
                }
                else
                {
                    Downsample(state.Hold, data.Span, state.Scratch, channels);
                    state.Hold = null;
                    await PushAsync(level + 1, state.Scratch);
                }
            }
            if (state.RowsInStrip == options.TileSize || state.RowsReceived == state.Level.Height)
                await FlushAsync(state);
        }

        async Task FlushAsync(LevelState state)
        {
            var lossless = source.Kind == TilePixelKind.Bilevel && state.Level.Level < options.LosslessBilevelLevels;
            var tileRow = (state.RowsReceived - 1) / options.TileSize;
            for (var column = 0; column < state.Level.Columns; column++)
            {
                var x0 = column * options.TileSize;
                var tileWidth = Math.Min(options.TileSize, state.Level.Width - x0);
                var encoded = EncodeTile(state, x0, tileWidth, lossless, options.Quality);
                await sink.WriteTileAsync(new TileId(state.Level.Level, column, tileRow), encoded, cancellationToken);
                written++;
            }
            state.RowsInStrip = 0;
        }
    }

    /// <summary>Averages 2 x 2 samples; a missing right column or bottom row is the sample beside it.</summary>
    private static void Downsample(ReadOnlySpan<byte> a, ReadOnlySpan<byte> b, byte[] output, int channels)
    {
        var width = a.Length / channels;
        var outWidth = (width + 1) / 2;
        for (var x = 0; x < outWidth; x++)
        {
            var x0 = x * 2;
            var x1 = Math.Min(x0 + 1, width - 1);
            for (var c = 0; c < channels; c++)
            {
                var sum = a[x0 * channels + c] + a[x1 * channels + c] + b[x0 * channels + c] + b[x1 * channels + c];
                output[x * channels + c] = (byte)((sum + 2) >> 2);
            }
        }
    }

    private static byte[] EncodeTile(LevelState state, int x0, int tileWidth, bool lossless, int quality)
    {
        var rows = state.RowsInStrip;
        var channels = state.Channels;
        var colorType = channels == 1 ? SKColorType.Gray8 : SKColorType.Rgba8888;
        using var bitmap = new SKBitmap(new SKImageInfo(tileWidth, rows, colorType, SKAlphaType.Opaque));
        var pixels = bitmap.GetPixelSpan();
        var stride = bitmap.RowBytes;
        for (var y = 0; y < rows; y++)
        {
            var source = state.Strip.AsSpan(y * state.Stride + x0 * channels, tileWidth * channels);
            var target = pixels.Slice(y * stride, stride);
            if (channels == 1)
            {
                source.CopyTo(target);
            }
            else
            {
                for (var x = 0; x < tileWidth; x++)
                {
                    target[x * 4] = source[x * 3];
                    target[x * 4 + 1] = source[x * 3 + 1];
                    target[x * 4 + 2] = source[x * 3 + 2];
                    target[x * 4 + 3] = 255;
                }
            }
        }
        using var pixmap = bitmap.PeekPixels();
        using var data = pixmap.Encode(new SKWebpEncoderOptions(lossless ? SKWebpEncoderCompression.Lossless : SKWebpEncoderCompression.Lossy, lossless ? 100 : quality))
            ?? throw new InvalidOperationException("The WebP encoder wrote nothing.");
        return data.ToArray();
    }

    private sealed class LevelState
    {
        public LevelState(TileLevel level, int channels, int tileSize)
        {
            Level = level;
            Channels = channels;
            Stride = level.Width * channels;
            Strip = new byte[(long)Stride * Math.Min(tileSize, level.Height)];
            Scratch = new byte[((level.Width + 1) / 2) * channels];
        }

        public TileLevel Level { get; }
        public int Channels { get; }
        public int Stride { get; }
        public byte[] Strip { get; }

        /// <summary>The row this level hands down, written by the level above.</summary>
        public byte[] Scratch { get; }

        public byte[]? Hold { get; set; }
        public int RowsInStrip { get; set; }
        public int RowsReceived { get; private set; }

        public void Store(ReadOnlySpan<byte> row)
        {
            row[..Stride].CopyTo(Strip.AsSpan(RowsInStrip * Stride, Stride));
            RowsInStrip++;
            RowsReceived++;
        }
    }
}
