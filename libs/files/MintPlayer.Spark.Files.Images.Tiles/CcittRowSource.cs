using System.Buffers.Binary;

namespace MintPlayer.Spark.Files.Images.Tiles;

/// <summary>
/// A raw CCITT G4 picture (what a PDF scan holds in a <c>CCITTFaxDecode</c> stream, <c>K</c> below 0) read by rows. The bytes are
/// wrapped in a one-strip TIFF header in memory, and <see cref="TiffRowSource"/> reads that; the picture is never inflated.
/// <paramref name="blackIs1"/> and <paramref name="decodeInverted"/> are the stream's <c>BlackIs1</c> and a <c>Decode [1 0]</c>:
/// the sample the filter gives, and the colour that sample has, as PDF defines them (0 is black in DeviceGray and in an image mask).
/// </summary>
public static class CcittRowSource
{
    public static IImageRowSource OpenG4(ReadOnlyMemory<byte> data, int width, int height, bool blackIs1, bool decodeInverted, long maxPixels)
    {
        if (width < 1 || height < 1 || (long)width * height > maxPixels)
            throw new TileSourceException($"The picture is {width} x {height} pixels, over the cap of {maxPixels / 1_000_000} megapixels.", unsupported: true);

        // Little-endian TIFF: header, one IFD of 9 entries, then the data. Tags in ascending order.
        const int entries = 9;
        var ifdAt = 8;
        var dataAt = ifdAt + 2 + entries * 12 + 4;
        var tiff = new byte[dataAt + data.Length];
        BinaryPrimitives.WriteUInt16LittleEndian(tiff, 0x4949);
        BinaryPrimitives.WriteUInt16LittleEndian(tiff.AsSpan(2), 42);
        BinaryPrimitives.WriteUInt32LittleEndian(tiff.AsSpan(4), (uint)ifdAt);
        BinaryPrimitives.WriteUInt16LittleEndian(tiff.AsSpan(ifdAt), entries);
        var at = ifdAt + 2;
        void Entry(ushort tag, ushort type, uint value)
        {
            BinaryPrimitives.WriteUInt16LittleEndian(tiff.AsSpan(at), tag);
            BinaryPrimitives.WriteUInt16LittleEndian(tiff.AsSpan(at + 2), type);
            BinaryPrimitives.WriteUInt32LittleEndian(tiff.AsSpan(at + 4), 1);
            BinaryPrimitives.WriteUInt32LittleEndian(tiff.AsSpan(at + 8), value);
            at += 12;
        }
        Entry(256, 4, (uint)width);
        Entry(257, 4, (uint)height);
        Entry(258, 3, 1);
        Entry(259, 3, 4);
        // WhiteIsZero: a black pixel is a 1 bit, which the reader below maps to the PDF sample.
        Entry(262, 3, 0);
        Entry(266, 3, 1);
        Entry(273, 4, (uint)dataAt);
        Entry(278, 4, (uint)height);
        Entry(279, 4, (uint)data.Length);
        data.Span.CopyTo(tiff.AsSpan(dataAt));

        var inner = TiffRowSource.Open(new MemoryStream(tiff, writable: false), maxPixels);
        return new Mapped(inner, blackIs1, decodeInverted);
    }

    /// <summary>The TIFF reader gives 0 for a black fax pixel and 255 for white; this applies BlackIs1 and Decode.</summary>
    private sealed class Mapped(TiffRowSource inner, bool blackIs1, bool decodeInverted) : IImageRowSource
    {
        // Fax black -> sample (0, or 1 when BlackIs1); the sample is a colour by Decode: 0 black, 1 white, or the reverse.
        private readonly bool blackBecomesWhite = blackIs1 ^ decodeInverted;

        public int Width => inner.Width;
        public int Height => inner.Height;
        public int Channels => 1;
        public TilePixelKind Kind => TilePixelKind.Bilevel;

        public bool ReadRow(Span<byte> row)
        {
            if (!inner.ReadRow(row)) return false;
            if (blackBecomesWhite)
                for (var x = 0; x < Width; x++) row[x] = (byte)(255 - row[x]);
            return true;
        }

        public void Dispose() => inner.Dispose();
    }
}
