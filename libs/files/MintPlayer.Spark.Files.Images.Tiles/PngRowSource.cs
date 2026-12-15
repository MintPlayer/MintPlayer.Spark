using System.Buffers.Binary;
using System.IO.Compression;

namespace MintPlayer.Spark.Files.Images.Tiles;

/// <summary>
/// A PNG read one row at a time, with no package: the IDAT chunks are one zlib stream (<see cref="ZLibStream"/>), and each
/// row is unfiltered against the row before it. Grey, grey with alpha, RGB, RGBA and palette, at 1 to 16 bits; alpha is
/// dropped and 16 bits become 8. An interlaced PNG (Adam7) stores its pixels in passes, not rows, so it is refused. The
/// stream is read once, forward only. The size is checked against <c>maxPixels</c> before any row is inflated, and no more
/// than the declared rows are ever inflated, so a small file that claims a huge picture does no harm.
/// </summary>
public sealed class PngRowSource : IImageRowSource
{
    private static readonly byte[] Signature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

    private readonly Stream inflated;
    private readonly IdatStream idat;
    private readonly int colorType;
    private readonly int bitDepth;
    private readonly int bytesPerPixelFilter;
    private readonly byte[]? palette;
    private readonly bool greyPalette;
    private byte[] previous;
    private byte[] current;
    private int rowsRead;

    private PngRowSource(IdatStream idat, int width, int height, int colorType, int bitDepth, byte[]? palette)
    {
        this.idat = idat;
        Width = width;
        Height = height;
        this.colorType = colorType;
        this.bitDepth = bitDepth;
        this.palette = palette;
        var samples = colorType switch { 0 => 1, 2 => 3, 3 => 1, 4 => 2, _ => 4 };
        var bitsPerPixel = samples * bitDepth;
        bytesPerPixelFilter = Math.Max(1, bitsPerPixel / 8);
        var rowBytes = (width * bitsPerPixel + 7) / 8;
        previous = new byte[rowBytes];
        current = new byte[rowBytes];
        greyPalette = palette is not null && IsGrey(palette);
        Channels = colorType is 0 or 4 || greyPalette ? 1 : 3;
        Kind = Channels == 3 ? TilePixelKind.Rgb : bitDepth == 1 && colorType is 0 or 3 ? TilePixelKind.Bilevel : TilePixelKind.Grey;
        inflated = new ZLibStream(idat, CompressionMode.Decompress);
    }

    public int Width { get; }
    public int Height { get; }
    public int Channels { get; }
    public TilePixelKind Kind { get; }

    public static PngRowSource Open(Stream png, long maxPixels)
    {
        try
        {
            Span<byte> header = stackalloc byte[8];
            ReadExactly(png, header);
            if (!header.SequenceEqual(Signature)) throw new TileSourceException("This is not a PNG.", unsupported: false);

            int width = 0, height = 0, colorType = -1, bitDepth = 0, interlace = 0;
            byte[]? palette = null;
            Span<byte> chunk = stackalloc byte[8];
            while (true)
            {
                ReadExactly(png, chunk);
                var length = BinaryPrimitives.ReadUInt32BigEndian(chunk);
                var type = System.Text.Encoding.ASCII.GetString(chunk[4..8]);
                if (length > int.MaxValue) throw new TileSourceException("The PNG is damaged.", unsupported: false);
                if (type == "IHDR")
                {
                    var body = new byte[length];
                    ReadExactly(png, body);
                    width = (int)BinaryPrimitives.ReadUInt32BigEndian(body);
                    height = (int)BinaryPrimitives.ReadUInt32BigEndian(body.AsSpan(4));
                    bitDepth = body[8];
                    colorType = body[9];
                    interlace = body[12];
                    SkipExactly(png, 4);
                }
                else if (type == "PLTE")
                {
                    palette = new byte[length];
                    ReadExactly(png, palette);
                    SkipExactly(png, 4);
                }
                else if (type == "IDAT")
                {
                    if (colorType < 0) throw new TileSourceException("The PNG is damaged.", unsupported: false);
                    if (width < 1 || height < 1 || (long)width * height > maxPixels)
                        throw new TileSourceException($"The picture is {width} x {height} pixels, over the cap of {maxPixels / 1_000_000} megapixels.", unsupported: true);
                    if (interlace != 0) throw new TileSourceException("An interlaced PNG cannot be read row by row.", unsupported: true);
                    var allowed = colorType switch { 0 => bitDepth is 1 or 2 or 4 or 8 or 16, 3 => bitDepth is 1 or 2 or 4 or 8, 2 or 4 or 6 => bitDepth is 8 or 16, _ => false };
                    if (!allowed) throw new TileSourceException("This PNG's colour type and depth are not valid.", unsupported: false);
                    if (colorType == 3 && palette is null) throw new TileSourceException("The PNG has no palette.", unsupported: false);
                    return new PngRowSource(new IdatStream(png, length), width, height, colorType, bitDepth, palette);
                }
                else if (type == "IEND")
                {
                    throw new TileSourceException("The PNG has no image data.", unsupported: false);
                }
                else
                {
                    SkipExactly(png, length + 4L);
                }
            }
        }
        catch (EndOfStreamException)
        {
            throw new TileSourceException("The PNG is cut off.", unsupported: false);
        }
    }

    public bool ReadRow(Span<byte> row)
    {
        if (rowsRead >= Height) return false;
        try
        {
            var filter = inflated.ReadByte();
            if (filter < 0) throw new EndOfStreamException();
            ReadExactly(inflated, current);
            Unfilter(filter);
        }
        catch (Exception ex) when (ex is EndOfStreamException or InvalidDataException)
        {
            throw new TileSourceException("The PNG's image data is damaged or cut off.", unsupported: false);
        }
        rowsRead++;
        Convert(row);
        (previous, current) = (current, previous);
        return true;
    }

    private void Unfilter(int filter)
    {
        var bpp = bytesPerPixelFilter;
        for (var i = 0; i < current.Length; i++)
        {
            int left = i >= bpp ? current[i - bpp] : 0;
            int up = previous[i];
            int upLeft = i >= bpp ? previous[i - bpp] : 0;
            int predictor = filter switch
            {
                0 => 0,
                1 => left,
                2 => up,
                3 => (left + up) >> 1,
                4 => Paeth(left, up, upLeft),
                _ => throw new InvalidDataException("A PNG row has an unknown filter."),
            };
            current[i] = (byte)(current[i] + predictor);
        }
    }

    private static int Paeth(int a, int b, int c)
    {
        var p = a + b - c;
        var pa = Math.Abs(p - a);
        var pb = Math.Abs(p - b);
        var pc = Math.Abs(p - c);
        return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }

    private void Convert(Span<byte> row)
    {
        switch (colorType)
        {
            case 0:
                for (var x = 0; x < Width; x++) row[x] = GreyAt(x);
                break;
            case 4:
                for (var x = 0; x < Width; x++) row[x] = bitDepth == 8 ? current[x * 2] : current[x * 4];
                break;
            case 2:
            case 6:
            {
                var samples = colorType == 2 ? 3 : 4;
                var step = bitDepth == 8 ? 1 : 2;
                for (var x = 0; x < Width; x++)
                    for (var c = 0; c < 3; c++)
                        row[x * 3 + c] = current[(x * samples + c) * step];
                break;
            }
            default:
                for (var x = 0; x < Width; x++)
                {
                    var index = IndexAt(x);
                    if (index * 3 + 2 >= palette!.Length) index = 0;
                    if (greyPalette) row[x] = palette[index * 3];
                    else
                    {
                        row[x * 3] = palette[index * 3];
                        row[x * 3 + 1] = palette[index * 3 + 1];
                        row[x * 3 + 2] = palette[index * 3 + 2];
                    }
                }
                break;
        }
    }

    private byte GreyAt(int x)
    {
        if (bitDepth == 8) return current[x];
        if (bitDepth == 16) return current[x * 2];
        var value = IndexAt(x);
        return (byte)(value * 255 / ((1 << bitDepth) - 1));
    }

    private int IndexAt(int x)
    {
        if (bitDepth == 8) return current[x];
        var perByte = 8 / bitDepth;
        var shift = 8 - bitDepth * (x % perByte + 1);
        return (current[x / perByte] >> shift) & ((1 << bitDepth) - 1);
    }

    private static bool IsGrey(byte[] palette)
    {
        for (var i = 0; i + 2 < palette.Length; i += 3)
            if (palette[i] != palette[i + 1] || palette[i] != palette[i + 2]) return false;
        return true;
    }

    private static void ReadExactly(Stream stream, Span<byte> buffer)
    {
        var done = 0;
        while (done < buffer.Length)
        {
            var read = stream.Read(buffer[done..]);
            if (read == 0) throw new EndOfStreamException();
            done += read;
        }
    }

    private static void SkipExactly(Stream stream, long count)
    {
        if (stream.CanSeek)
        {
            stream.Seek(count, SeekOrigin.Current);
            return;
        }
        Span<byte> scratch = stackalloc byte[256];
        while (count > 0)
        {
            var read = stream.Read(scratch[..(int)Math.Min(scratch.Length, count)]);
            if (read == 0) throw new EndOfStreamException();
            count -= read;
        }
    }

    public void Dispose()
    {
        inflated.Dispose();
        idat.Dispose();
    }

    /// <summary>The IDAT chunks as one stream: each chunk's data, then its CRC skipped and the next chunk's header read.</summary>
    private sealed class IdatStream(Stream source, long firstLength) : Stream
    {
        private long remaining = firstLength;
        private bool finished;

        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

        public override int Read(Span<byte> buffer)
        {
            while (!finished)
            {
                if (remaining > 0)
                {
                    var read = source.Read(buffer[..(int)Math.Min(buffer.Length, remaining)]);
                    if (read == 0) throw new EndOfStreamException();
                    remaining -= read;
                    return read;
                }
                PngRowSource.SkipExactly(source, 4);
                Span<byte> chunk = stackalloc byte[8];
                PngRowSource.ReadExactly(source, chunk);
                if (System.Text.Encoding.ASCII.GetString(chunk[4..8]) != "IDAT")
                {
                    finished = true;
                    break;
                }
                remaining = BinaryPrimitives.ReadUInt32BigEndian(chunk);
            }
            return 0;
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
