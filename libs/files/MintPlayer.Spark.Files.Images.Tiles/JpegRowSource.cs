using BitMiracle.LibJpeg.Classic;

namespace MintPlayer.Spark.Files.Images.Tiles;

/// <summary>
/// A JPEG read one scanline at a time (a managed libjpeg). A baseline one is streamed; a progressive one first buffers all its
/// coefficients (about 3 bytes a pixel in 4:2:0 colour: 800 MB for 267 megapixels), so it is read only up to
/// <see cref="DefaultMaxProgressiveBytes"/> and refused above it; CMYK is refused. The header is read, and the size checked against
/// <c>maxPixels</c>, before a pixel is decoded.
/// </summary>
public sealed class JpegRowSource : IImageRowSource
{
    /// <summary>
    /// The coefficient memory a progressive JPEG may need: 64 MB, which is 22 megapixels of 4:2:0 colour (3 bytes a pixel), 11 of
    /// 4:4:4 colour (6) and 33 of grey (2). The tiling keeps its other buffers (the strips of the levels, a few MB) under 36 MB more.
    /// A progressive JPEG above it is refused as unsupported; a baseline one has no such limit.
    /// </summary>
    public const long DefaultMaxProgressiveBytes = 64L * 1024 * 1024;

    private readonly jpeg_decompress_struct decoder;
    private readonly byte[][] line;
    private readonly Stream? owned;
    private int rowsRead;

    private JpegRowSource(jpeg_decompress_struct decoder, Stream? owned, int width, int height, int channels)
    {
        this.decoder = decoder;
        this.owned = owned;
        Width = width;
        Height = height;
        Channels = channels;
        line = [new byte[width * channels]];
    }

    public int Width { get; }
    public int Height { get; }
    public int Channels { get; }
    public TilePixelKind Kind => Channels == 1 ? TilePixelKind.Grey : TilePixelKind.Rgb;

    /// <summary>Opens <paramref name="jpeg"/>, which stays open until the source is disposed when <paramref name="leaveOpen"/> is false.</summary>
    public static JpegRowSource Open(Stream jpeg, long maxPixels, bool leaveOpen = true, long maxProgressiveBytes = DefaultMaxProgressiveBytes)
    {
        var decoder = new jpeg_decompress_struct(new jpeg_error_mgr());
        try
        {
            // The size and the kind of the frame, read apart, since a progressive JPEG must be refused before libjpeg buffers it.
            var frame = ImageHeader.Read(jpeg) ?? throw new TileSourceException("The JPEG's header could not be read.", unsupported: false);
            jpeg.Position = 0;
            if (frame.Pixels > maxPixels)
                throw new TileSourceException($"The picture is {frame.Width} x {frame.Height} pixels, over the cap of {maxPixels / 1_000_000} megapixels.", unsupported: true);
            decoder.jpeg_stdio_src(jpeg);
            decoder.jpeg_read_header(true);
            int channels;
            switch (decoder.Jpeg_color_space)
            {
                case J_COLOR_SPACE.JCS_GRAYSCALE:
                    decoder.Out_color_space = J_COLOR_SPACE.JCS_GRAYSCALE;
                    channels = 1;
                    break;
                case J_COLOR_SPACE.JCS_YCbCr:
                case J_COLOR_SPACE.JCS_RGB:
                    decoder.Out_color_space = J_COLOR_SPACE.JCS_RGB;
                    channels = 3;
                    break;
                default:
                    throw new TileSourceException("A JPEG in this colour space (CMYK) cannot be tiled.", unsupported: true);
            }
            if (frame.Progressive)
            {
                // Decoding a progressive JPEG first reads every scan into a buffer of all its DCT coefficients (2 bytes each, 64
                // per block, every component), which is freed only with the decoder. That is known from the header, so the
                // cost is checked before any scan is read.
                long coefficients = 0;
                for (var i = 0; i < decoder.Num_components; i++)
                {
                    var component = decoder.Comp_info[i];
                    var blocksHigh = ((long)decoder.Image_height * component.V_samp_factor / decoder.Max_v_samp_factor + 7) / 8;
                    coefficients += component.Width_in_blocks * blocksHigh * 64 * sizeof(short);
                }
                if (coefficients > maxProgressiveBytes)
                    throw new TileSourceException($"A progressive JPEG of {frame.Width} x {frame.Height} pixels needs {coefficients / (1024 * 1024)} MB of coefficients, over the {maxProgressiveBytes / (1024 * 1024)} MB allowed.", unsupported: true);
            }
            var width = decoder.Image_width;
            var height = decoder.Image_height;
            if (width < 1 || height < 1 || (long)width * height > maxPixels)
                throw new TileSourceException($"The picture is {width} x {height} pixels, over the cap of {maxPixels / 1_000_000} megapixels.", unsupported: true);
            decoder.Scale_num = 1;
            decoder.Scale_denom = 1;
            decoder.Dct_method = J_DCT_METHOD.JDCT_ISLOW;
            decoder.jpeg_start_decompress();
            return new JpegRowSource(decoder, leaveOpen ? null : jpeg, width, height, channels);
        }
        catch (TileSourceException)
        {
            throw;
        }
        catch (Exception ex)
        {
            throw new TileSourceException("The JPEG could not be read: " + ex.Message, unsupported: false);
        }
    }

    public bool ReadRow(Span<byte> row)
    {
        if (rowsRead >= Height) return false;
        try
        {
            decoder.jpeg_read_scanlines(line, 1);
        }
        catch (Exception ex)
        {
            throw new TileSourceException("The JPEG could not be read: " + ex.Message, unsupported: false);
        }
        line[0].AsSpan(0, Width * Channels).CopyTo(row);
        rowsRead++;
        return true;
    }

    public void Dispose() => owned?.Dispose();
}
