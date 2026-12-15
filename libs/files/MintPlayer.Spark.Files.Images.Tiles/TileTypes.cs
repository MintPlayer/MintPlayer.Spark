namespace MintPlayer.Spark.Files.Images.Tiles;

/// <summary>What a row of a source holds. Every row is 8 bits per channel, whatever the file stores.</summary>
public enum TilePixelKind
{
    /// <summary>One channel.</summary>
    Grey,

    /// <summary>One channel that holds only 0 and 255: a black and white scan. Such tiles stay sharp (lossless) at the full-size levels.</summary>
    Bilevel,

    /// <summary>Three channels: red, green, blue.</summary>
    Rgb,
}

/// <summary>
/// A picture read from the top, one row at a time. A source never holds more than a few rows, so a scan of hundreds of
/// megapixels costs memory for a strip, not for its pixels.
/// </summary>
public interface IImageRowSource : IDisposable
{
    int Width { get; }

    int Height { get; }

    TilePixelKind Kind { get; }

    /// <summary>1 for <see cref="TilePixelKind.Grey"/> and <see cref="TilePixelKind.Bilevel"/>, 3 for <see cref="TilePixelKind.Rgb"/>.</summary>
    int Channels { get; }

    /// <summary>Reads the next row into <paramref name="row"/> (<c>Width * Channels</c> bytes); false after the last row.</summary>
    bool ReadRow(Span<byte> row);
}

/// <summary>A picture that cannot be cut into tiles: a format or a variant of it that the sources do not read, or a size over the cap.</summary>
public sealed class TileSourceException(string reason, bool unsupported) : Exception(reason)
{
    /// <summary>True when the picture is valid but of a kind these sources do not read (progressive JPEG, CMYK, tiled TIFF, interlaced PNG, over the cap).</summary>
    public bool Unsupported { get; } = unsupported;
}

/// <summary>Where a tile is in the pyramid: <see cref="Level"/> 0 is the full size, each next level is half as wide and high.</summary>
public readonly record struct TileId(int Level, int X, int Y);

/// <summary>One level of the pyramid: its size in pixels and in tiles.</summary>
public sealed record TileLevel(int Level, int Width, int Height, int Columns, int Rows);

/// <summary>Where the finished tiles go. Called in the order the rows allow; a tile is final when this is called.</summary>
public interface ITileSink
{
    ValueTask WriteTileAsync(TileId tile, ReadOnlyMemory<byte> webp, CancellationToken cancellationToken);
}

/// <summary>What the builder has done so far, for a progress display.</summary>
public readonly record struct TileProgress(int RowsRead, int Rows, int TilesWritten, int TilesTotal)
{
    public double Fraction => Rows == 0 ? 1 : (double)RowsRead / Rows;
}

public sealed class TilePyramidOptions
{
    /// <summary>The tile's width and height in pixels (the last column and row are smaller).</summary>
    public int TileSize { get; set; } = 512;

    /// <summary>Lossy WebP quality, 0 to 100.</summary>
    public int Quality { get; set; } = 80;

    /// <summary>
    /// How many levels from the full size are lossless when the source is <see cref="TilePixelKind.Bilevel"/>: lines of a
    /// scan are traced at 1:1 and read at 1:2, and the lossless tile of a black and white picture is small. The levels below
    /// are grey and lossy.
    /// </summary>
    public int LosslessBilevelLevels { get; set; } = 2;

    /// <summary>Called after each strip of the full-size level, at most.</summary>
    public IProgress<TileProgress>? Progress { get; set; }
}
