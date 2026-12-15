using System.Buffers.Binary;

namespace MintPlayer.Spark.Files.Images.Tiles;

/// <summary>The kinds of picture whose size and format are read from the file's own header.</summary>
public enum ImageFormat
{
    Unknown,
    Jpeg,
    Png,
    Gif,
    WebP,
    Bmp,
    Tiff,
}

/// <summary>What a picture's header says, before a pixel is decoded. A header can lie: it is a claim to check against a cap, never a size to allocate.</summary>
public sealed record ImageHeader(ImageFormat Format, int Width, int Height, bool Progressive, int Orientation = 1)
{
    /// <summary>
    /// The EXIF orientation (1 to 8) of a JPEG or TIFF, 1 when there is none. The tiles stay in the stored orientation; a viewer
    /// turns the picture by this value (see the README).
    /// </summary>
    private static int? ExifOrientation(byte[] segment)
    {
        if (segment.Length < 14 || !segment.AsSpan(0, 6).SequenceEqual("Exif\0\0"u8)) return null;
        var tiff = segment.AsMemory(6);
        var little = tiff.Span[0] == 'I';
        if (!little && tiff.Span[0] != 'M') return null;
        ushort U16(int at) => little ? BinaryPrimitives.ReadUInt16LittleEndian(tiff.Span[at..]) : BinaryPrimitives.ReadUInt16BigEndian(tiff.Span[at..]);
        uint U32(int at) => little ? BinaryPrimitives.ReadUInt32LittleEndian(tiff.Span[at..]) : BinaryPrimitives.ReadUInt32BigEndian(tiff.Span[at..]);
        if (U16(2) != 42) return null;
        var ifd = U32(4);
        if (ifd > tiff.Length - 2) return null;
        var count = U16((int)ifd);
        for (var i = 0; i < count; i++)
        {
            var at = (int)ifd + 2 + i * 12;
            if (at + 12 > tiff.Length) return null;
            if (U16(at) == 0x0112 && U16(at + 2) == 3)
            {
                var value = U16(at + 8);
                return value is >= 1 and <= 8 ? value : null;
            }
        }
        return null;
    }

    public long Pixels => (long)Width * Height;

    /// <summary>
    /// Reads the format from the first bytes and the size from the header, by reading no more than it needs. Null when the
    /// bytes are none of the formats, or the header is cut off or nonsense (a zero size). A JPEG's size sits after its
    /// metadata segments, so up to a few MB are read on a JPEG that has a large EXIF block; the stream is left at no place in particular.
    /// </summary>
    public static ImageHeader? Read(Stream stream)
    {
        Span<byte> head = stackalloc byte[16];
        stream.Position = 0;
        var n = ReadSome(stream, head);
        if (n < 8) return null;
        head = head[..n];
        if (head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF) return ReadJpeg(stream);
        if (head[..8].SequenceEqual((ReadOnlySpan<byte>)[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))
        {
            var rest = new byte[25];
            stream.Position = 0;
            if (ReadSome(stream, rest) < 24 || rest[12] != (byte)'I' || rest[13] != (byte)'H') return null;
            return Make(ImageFormat.Png, BinaryPrimitives.ReadUInt32BigEndian(rest.AsSpan(16)), BinaryPrimitives.ReadUInt32BigEndian(rest.AsSpan(20)), false);
        }
        if (head[0] == 'G' && head[1] == 'I' && head[2] == 'F' && head[3] == '8' && n >= 10)
            return Make(ImageFormat.Gif, BinaryPrimitives.ReadUInt16LittleEndian(head[6..]), BinaryPrimitives.ReadUInt16LittleEndian(head[8..]), false);
        if (head[0] == 'B' && head[1] == 'M') return ReadBmp(stream);
        if (head[0] == 'R' && head[1] == 'I' && head[2] == 'F' && head[3] == 'F' && head[8] == 'W' && head[9] == 'E' && head[10] == 'B' && head[11] == 'P')
            return ReadWebP(stream);
        if ((head[0] == 'I' && head[1] == 'I' && (head[2] == 42 || head[2] == 43) && head[3] == 0)
            || (head[0] == 'M' && head[1] == 'M' && head[2] == 0 && (head[3] == 42 || head[3] == 43)))
            return ReadTiff(stream);
        return null;
    }

    private static ImageHeader? Make(ImageFormat format, long width, long height, bool progressive)
        => width is < 1 or > int.MaxValue || height is < 1 or > int.MaxValue ? null : new ImageHeader(format, (int)width, (int)height, progressive);

    private static int ReadSome(Stream stream, Span<byte> buffer)
    {
        var done = 0;
        while (done < buffer.Length)
        {
            var read = stream.Read(buffer[done..]);
            if (read == 0) break;
            done += read;
        }
        return done;
    }

    private static ImageHeader? ReadJpeg(Stream stream)
    {
        stream.Position = 2;
        Span<byte> marker = stackalloc byte[4];
        var orientation = 1;
        // At most 4,096 segments: a file of endless empty ones is no JPEG.
        for (var guard = 0; guard < 4096; guard++)
        {
            int b;
            do
            {
                b = stream.ReadByte();
                if (b < 0) return null;
            } while (b != 0xFF);
            int code;
            do
            {
                code = stream.ReadByte();
                if (code < 0) return null;
            } while (code == 0xFF);
            if (code is 0x00 or 0x01 or (>= 0xD0 and <= 0xD8)) continue;
            if (ReadSome(stream, marker[..2]) < 2) return null;
            var length = BinaryPrimitives.ReadUInt16BigEndian(marker);
            if (length < 2) return null;
            var isFrame = code is >= 0xC0 and <= 0xCF && code is not (0xC4 or 0xC8 or 0xCC);
            if (isFrame)
            {
                Span<byte> frame = stackalloc byte[6];
                if (length < 8 || ReadSome(stream, frame) < 6) return null;
                var height = BinaryPrimitives.ReadUInt16BigEndian(frame[1..]);
                var width = BinaryPrimitives.ReadUInt16BigEndian(frame[3..]);
                // SOF2, SOF6, SOF10 and SOF14 are progressive.
                return Make(ImageFormat.Jpeg, width, height, code is 0xC2 or 0xC6 or 0xCA or 0xCE) is { } header
                    ? header with { Orientation = orientation }
                    : null;
            }
            if (code == 0xDA) return null;
            if (code == 0xE1 && length >= 16)
            {
                // The EXIF block sits before the frame; only its orientation is read, from at most the segment's 64 KB.
                var segment = new byte[length - 2];
                if (ReadSome(stream, segment) < segment.Length) return null;
                orientation = ExifOrientation(segment) ?? orientation;
                continue;
            }
            stream.Seek(length - 2, SeekOrigin.Current);
        }
        return null;
    }

    private static ImageHeader? ReadBmp(Stream stream)
    {
        var b = new byte[26];
        stream.Position = 0;
        if (ReadSome(stream, b) < 26) return null;
        var size = BinaryPrimitives.ReadUInt32LittleEndian(b.AsSpan(14));
        if (size == 12) return Make(ImageFormat.Bmp, BinaryPrimitives.ReadUInt16LittleEndian(b.AsSpan(18)), BinaryPrimitives.ReadUInt16LittleEndian(b.AsSpan(20)), false);
        return Make(ImageFormat.Bmp, BinaryPrimitives.ReadInt32LittleEndian(b.AsSpan(18)), Math.Abs((long)BinaryPrimitives.ReadInt32LittleEndian(b.AsSpan(22))), false);
    }

    private static ImageHeader? ReadWebP(Stream stream)
    {
        var b = new byte[32];
        stream.Position = 0;
        if (ReadSome(stream, b) < 30) return null;
        var kind = System.Text.Encoding.ASCII.GetString(b, 12, 4);
        if (kind == "VP8X") return Make(ImageFormat.WebP, 1 + (b[24] | b[25] << 8 | b[26] << 16), 1 + (b[27] | b[28] << 8 | b[29] << 16), false);
        if (kind == "VP8L" && b[20] == 0x2F)
        {
            var bits = BinaryPrimitives.ReadUInt32LittleEndian(b.AsSpan(21));
            return Make(ImageFormat.WebP, (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1, false);
        }
        if (kind == "VP8 " && b[23] == 0x9D && b[24] == 0x01 && b[25] == 0x2A)
            return Make(ImageFormat.WebP, BinaryPrimitives.ReadUInt16LittleEndian(b.AsSpan(26)) & 0x3FFF, BinaryPrimitives.ReadUInt16LittleEndian(b.AsSpan(28)) & 0x3FFF, false);
        return null;
    }

    private static ImageHeader? ReadTiff(Stream stream)
    {
        var head = new byte[16];
        stream.Position = 0;
        if (ReadSome(stream, head) < 16) return null;
        var little = head[0] == 'I';
        var big = (little ? head[2] : head[3]) == 43;
        long ReadN(ReadOnlySpan<byte> s, int size) => size switch
        {
            2 => little ? BinaryPrimitives.ReadUInt16LittleEndian(s) : BinaryPrimitives.ReadUInt16BigEndian(s),
            4 => little ? BinaryPrimitives.ReadUInt32LittleEndian(s) : BinaryPrimitives.ReadUInt32BigEndian(s),
            _ => little ? (long)BinaryPrimitives.ReadUInt64LittleEndian(s) : (long)BinaryPrimitives.ReadUInt64BigEndian(s),
        };
        var offset = big ? ReadN(head.AsSpan(8), 8) : ReadN(head.AsSpan(4), 4);
        if (offset < 8 || offset >= stream.Length) return null;
        stream.Position = offset;
        var countSize = big ? 8 : 2;
        var entrySize = big ? 20 : 12;
        var raw = new byte[8];
        if (ReadSome(stream, raw.AsSpan(0, countSize)) < countSize) return null;
        var count = ReadN(raw, countSize);
        if (count is < 1 or > 4096) return null;
        long width = 0, height = 0;
        var orientation = 1;
        var entry = new byte[entrySize];
        for (var i = 0; i < count; i++)
        {
            if (ReadSome(stream, entry) < entrySize) return null;
            var tag = (int)ReadN(entry, 2);
            var valueAt = big ? 12 : 8;
            if (tag == 274 && ReadN(entry.AsSpan(2), 2) == 3)
            {
                var o = (int)ReadN(entry.AsSpan(valueAt), 2);
                if (o is >= 1 and <= 8) orientation = o;
                continue;
            }
            if (tag is not (256 or 257)) continue;
            var type = (int)ReadN(entry.AsSpan(2), 2);
            var value = type == 3 ? ReadN(entry.AsSpan(valueAt), 2) : type == 4 ? ReadN(entry.AsSpan(valueAt), 4) : type == 16 ? ReadN(entry.AsSpan(valueAt), 8) : 0;
            if (tag == 256) width = value;
            else height = value;
        }
        return Make(ImageFormat.Tiff, width, height, false) is { } header ? header with { Orientation = orientation } : null;
    }
}
