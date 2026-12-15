namespace MintPlayer.Spark.Files.Images.Tiles;

/// <summary>Opens the row source that fits a picture's format.</summary>
public static class ImageRowSources
{
    /// <summary>
    /// JPEG, TIFF and PNG are read by rows, up to <paramref name="maxPixels"/>; WebP, GIF and BMP are decoded whole, up to
    /// <paramref name="maxWholePixels"/>. <paramref name="picture"/> must be seekable. Throws <see cref="TileSourceException"/>.
    /// </summary>
    public static IImageRowSource Open(Stream picture, long maxPixels, long maxWholePixels = BitmapRowSource.DefaultMaxPixels)
    {
        var header = ImageHeader.Read(picture) ?? throw new TileSourceException("The picture's header could not be read.", unsupported: false);
        if (header.Pixels > maxPixels)
            throw new TileSourceException($"The picture is {header.Width} x {header.Height} pixels, over the cap of {maxPixels / 1_000_000} megapixels.", unsupported: true);
        picture.Position = 0;
        return header.Format switch
        {
            ImageFormat.Jpeg => JpegRowSource.Open(picture, maxPixels),
            ImageFormat.Tiff => TiffRowSource.Open(picture, maxPixels),
            ImageFormat.Png => PngRowSource.Open(picture, maxPixels),
            ImageFormat.Gif or ImageFormat.WebP or ImageFormat.Bmp => BitmapRowSource.Open(picture, Math.Min(maxPixels, maxWholePixels)),
            _ => throw new TileSourceException("This kind of picture cannot be tiled.", unsupported: true),
        };
    }
}
