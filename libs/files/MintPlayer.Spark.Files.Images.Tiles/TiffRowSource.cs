using BitMiracle.LibTiff.Classic;

namespace MintPlayer.Spark.Files.Images.Tiles;

/// <summary>
/// The first page of a strip-organised TIFF read one scanline at a time (a managed libtiff): 1 bit (CCITT G3 and G4, LZW,
/// Deflate, PackBits or none) and 8 bits grey, RGB or RGBA. A tiled, 16-bit, palette or CMYK TIFF is refused. The header is
/// read, and the size checked, before a pixel is decoded.
/// </summary>
public sealed class TiffRowSource : IImageRowSource
{
    private readonly Tiff tiff;
    private readonly byte[] line;
    private readonly int samplesPerPixel;
    private readonly bool whiteIsZero;
    private readonly bool bits1;
    private int rowsRead;

    private TiffRowSource(Tiff tiff, int width, int height, int samplesPerPixel, bool bits1, bool whiteIsZero)
    {
        this.tiff = tiff;
        Width = width;
        Height = height;
        this.samplesPerPixel = samplesPerPixel;
        this.bits1 = bits1;
        this.whiteIsZero = whiteIsZero;
        Channels = bits1 || samplesPerPixel == 1 ? 1 : 3;
        line = new byte[tiff.ScanlineSize()];
    }

    public int Width { get; }
    public int Height { get; }
    public int Channels { get; }
    public TilePixelKind Kind => bits1 ? TilePixelKind.Bilevel : Channels == 1 ? TilePixelKind.Grey : TilePixelKind.Rgb;

    /// <summary>Opens a seekable <paramref name="tiff"/> stream, which must stay open while the source is used.</summary>
    public static TiffRowSource Open(Stream tiff, long maxPixels)
    {
        Tiff? file = null;
        try
        {
            Tiff.SetErrorHandler(new QuietHandler());
            file = Tiff.ClientOpen("picture", "r", tiff, new TiffStream());
            if (file is null) throw new TileSourceException("The TIFF could not be opened.", unsupported: false);
            if (file.IsTiled()) throw new TileSourceException("A tiled TIFF cannot be read row by row.", unsupported: true);
            var width = file.GetField(TiffTag.IMAGEWIDTH)![0].ToInt();
            var height = file.GetField(TiffTag.IMAGELENGTH)![0].ToInt();
            if (width < 1 || height < 1 || (long)width * height > maxPixels)
                throw new TileSourceException($"The picture is {width} x {height} pixels, over the cap of {maxPixels / 1_000_000} megapixels.", unsupported: true);
            var bits = file.GetFieldDefaulted(TiffTag.BITSPERSAMPLE)![0].ToInt();
            var samples = file.GetFieldDefaulted(TiffTag.SAMPLESPERPIXEL)![0].ToInt();
            var photometric = (Photometric)file.GetFieldDefaulted(TiffTag.PHOTOMETRIC)![0].ToInt();
            var planar = (PlanarConfig)file.GetFieldDefaulted(TiffTag.PLANARCONFIG)![0].ToInt();
            if (planar != PlanarConfig.CONTIG && samples > 1) throw new TileSourceException("A TIFF with separate colour planes cannot be tiled.", unsupported: true);

            var ok = (bits, samples, photometric) switch
            {
                (1, 1, Photometric.MINISWHITE or Photometric.MINISBLACK) => true,
                (8, 1, Photometric.MINISWHITE or Photometric.MINISBLACK) => true,
                (8, 3 or 4, Photometric.RGB) => true,
                _ => false,
            };
            if (!ok) throw new TileSourceException($"A TIFF of {bits} bits, {samples} samples and photometric {photometric} cannot be tiled.", unsupported: true);
            return new TiffRowSource(file, width, height, samples, bits == 1, photometric == Photometric.MINISWHITE);
        }
        catch (TileSourceException)
        {
            file?.Dispose();
            throw;
        }
        catch (Exception ex)
        {
            file?.Dispose();
            throw new TileSourceException("The TIFF could not be read: " + ex.Message, unsupported: false);
        }
    }

    public bool ReadRow(Span<byte> row)
    {
        if (rowsRead >= Height) return false;
        if (!tiff.ReadScanline(line, rowsRead)) throw new TileSourceException($"Row {rowsRead} of the TIFF could not be read.", unsupported: false);
        rowsRead++;
        if (bits1)
        {
            // Packed bits, most significant first. Where a 1 is black (WhiteIsZero) the pixel is 0.
            for (var x = 0; x < Width; x++)
            {
                var bit = (line[x >> 3] >> (7 - (x & 7))) & 1;
                row[x] = (byte)((bit == 1) == whiteIsZero ? 0 : 255);
            }
        }
        else if (Channels == 1)
        {
            if (whiteIsZero)
                for (var x = 0; x < Width; x++) row[x] = (byte)(255 - line[x]);
            else
                line.AsSpan(0, Width).CopyTo(row);
        }
        else
        {
            for (var x = 0; x < Width; x++)
            {
                row[x * 3] = line[x * samplesPerPixel];
                row[x * 3 + 1] = line[x * samplesPerPixel + 1];
                row[x * 3 + 2] = line[x * samplesPerPixel + 2];
            }
        }
        return true;
    }

    public void Dispose() => tiff.Dispose();

    private sealed class QuietHandler : TiffErrorHandler
    {
        public override void ErrorHandler(Tiff tif, string module, string format, params object[] args)
        {
        }

        public override void WarningHandler(Tiff tif, string module, string format, params object[] args)
        {
        }
    }
}
