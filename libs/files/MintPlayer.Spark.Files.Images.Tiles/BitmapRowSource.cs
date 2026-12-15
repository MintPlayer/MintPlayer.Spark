using SkiaSharp;

namespace MintPlayer.Spark.Files.Images.Tiles;

/// <summary>
/// A picture that SkiaSharp reads but cannot read by rows (WebP, GIF, BMP): decoded whole, so only up to a cap. At 4 bytes a
/// pixel, 20 megapixels is 80 MB, which keeps a job under 100 MB. The size is read from the header first; a picture over the
/// cap is refused before a pixel is decoded.
/// </summary>
public sealed class BitmapRowSource : IImageRowSource
{
    /// <summary>The most pixels that are decoded whole.</summary>
    public const long DefaultMaxPixels = 20_000_000;

    private readonly SKBitmap bitmap;
    private int rowsRead;

    private BitmapRowSource(SKBitmap bitmap)
    {
        this.bitmap = bitmap;
        Width = bitmap.Width;
        Height = bitmap.Height;
    }

    public int Width { get; }
    public int Height { get; }
    public int Channels => 3;
    public TilePixelKind Kind => TilePixelKind.Rgb;

    public static BitmapRowSource Open(Stream picture, long maxPixels = DefaultMaxPixels)
    {
        using var codec = SKCodec.Create(picture, out var result);
        if (codec is null || result != SKCodecResult.Success) throw new TileSourceException("The picture could not be read.", unsupported: false);
        var info = codec.Info;
        if (info.Width < 1 || info.Height < 1 || (long)info.Width * info.Height > maxPixels)
            throw new TileSourceException($"The picture is {info.Width} x {info.Height} pixels; this kind of picture is tiled up to {maxPixels / 1_000_000} megapixels.", unsupported: true);
        // Transparent pixels are drawn over white, as a viewer shows them.
        var bitmap = new SKBitmap(new SKImageInfo(info.Width, info.Height, SKColorType.Rgba8888, SKAlphaType.Premul));
        try
        {
            if (codec.GetPixels(bitmap.Info, bitmap.GetPixels()) is not (SKCodecResult.Success or SKCodecResult.IncompleteInput))
                throw new TileSourceException("The picture could not be decoded.", unsupported: false);
            return new BitmapRowSource(bitmap);
        }
        catch
        {
            bitmap.Dispose();
            throw;
        }
    }

    public bool ReadRow(Span<byte> row)
    {
        if (rowsRead >= Height) return false;
        var pixels = bitmap.GetPixelSpan().Slice(rowsRead * bitmap.RowBytes, Width * 4);
        for (var x = 0; x < Width; x++)
        {
            // Premultiplied: over white, colour + (255 - alpha).
            var alpha = pixels[x * 4 + 3];
            row[x * 3] = (byte)Math.Min(255, pixels[x * 4] + 255 - alpha);
            row[x * 3 + 1] = (byte)Math.Min(255, pixels[x * 4 + 1] + 255 - alpha);
            row[x * 3 + 2] = (byte)Math.Min(255, pixels[x * 4 + 2] + 255 - alpha);
        }
        rowsRead++;
        return true;
    }

    public void Dispose() => bitmap.Dispose();
}
