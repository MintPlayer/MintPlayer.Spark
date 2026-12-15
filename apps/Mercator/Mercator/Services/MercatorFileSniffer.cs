using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using Mercator.Entities;
using MintPlayer.Spark.Files.Images.Tiles;

namespace Mercator.Services;

/// <summary>What a file's bytes are: a kind, the type it is stored and served as, and a picture's size.</summary>
public sealed record SniffedFile(string Kind, string ContentType, int Width, int Height);

/// <summary>
/// Decides what a file is from its bytes, never from its name or the type the browser sent (annotation PRD D17, D25): a
/// drawing's picture or PDF, and an account's font or pen table. Nothing else is stored. A name is only a label.
/// </summary>
public static class MercatorFileSniffer
{
    /// <summary>A picture or a PDF, or null when the bytes are neither. <paramref name="file"/> is seekable.</summary>
    public static SniffedFile? SniffDrawingFile(Stream file)
    {
        file.Position = 0;
        Span<byte> head = stackalloc byte[5];
        var read = 0;
        while (read < head.Length)
        {
            var n = file.Read(head[read..]);
            if (n == 0) break;
            read += n;
        }
        if (read == 5 && head.SequenceEqual("%PDF-"u8)) return new SniffedFile(DrawingFile.KindPdf, "application/pdf", 0, 0);

        var header = ImageHeader.Read(file);
        if (header is null) return null;
        var type = header.Format switch
        {
            ImageFormat.Jpeg => "image/jpeg",
            ImageFormat.Png => "image/png",
            ImageFormat.Gif => "image/gif",
            ImageFormat.WebP => "image/webp",
            ImageFormat.Bmp => "image/bmp",
            ImageFormat.Tiff => "image/tiff",
            _ => null,
        };
        return type is null ? null : new SniffedFile(DrawingFile.KindImage, type, header.Width, header.Height);
    }

    /// <summary>Whether a picture of this type may be shown inline by a browser (the others download).</summary>
    public static bool IsInlineType(string contentType) => contentType is "image/jpeg" or "image/png" or "image/gif" or "image/webp";

    /// <summary>The kind of an account's own file, or null when the bytes are none of them. <paramref name="file"/> is seekable.</summary>
    public static string? SniffAsset(Stream file)
    {
        file.Position = 0;
        var head = new byte[64];
        var read = 0;
        while (read < head.Length)
        {
            var n = file.Read(head, read, head.Length - read);
            if (n == 0) break;
            read += n;
        }
        if (read < 12) return null;

        if (IsSfnt(file, head, read)) return MercatorUserAsset.KindFont;

        var text = Encoding.ASCII.GetString(head, 0, Math.Min(read, 24));
        if (text.StartsWith("AutoCAD-86 shapes ", StringComparison.Ordinal)
            || text.StartsWith("AutoCAD-86 unifont ", StringComparison.Ordinal)
            || text.StartsWith("AutoCAD-86 bigfont ", StringComparison.Ordinal))
            return MercatorUserAsset.KindShx;

        if (read >= 60 && text.StartsWith("PIAFILEVERSION_2.0", StringComparison.Ordinal)) return SniffPenTable(file);
        return null;
    }

    /// <summary>
    /// TrueType (<c>00 01 00 00</c>, <c>true</c>), OpenType (<c>OTTO</c>) or a collection (<c>ttcf</c>): the table directory must
    /// have a plausible count of tables, each inside the file.
    /// </summary>
    private static bool IsSfnt(Stream file, byte[] head, int read)
    {
        var tag = Encoding.Latin1.GetString(head, 0, 4);
        if (tag == "ttcf")
        {
            // A collection: its version, its font count, and the offset of the first font's directory.
            var count = BinaryPrimitives.ReadUInt32BigEndian(head.AsSpan(8));
            return count is > 0 and < 256 && BinaryPrimitives.ReadUInt32BigEndian(head.AsSpan(12)) < file.Length;
        }
        if (!(tag == "OTTO" || tag == "true" || (head[0] == 0 && head[1] == 1 && head[2] == 0 && head[3] == 0))) return false;
        var tables = BinaryPrimitives.ReadUInt16BigEndian(head.AsSpan(4));
        if (tables is < 4 or > 256 || file.Length < 12 + tables * 16L) return false;
        file.Position = 12;
        var entry = new byte[16];
        for (var i = 0; i < tables; i++)
        {
            if (file.Read(entry, 0, 16) < 16) return false;
            var offset = BinaryPrimitives.ReadUInt32BigEndian(entry.AsSpan(8));
            var length = BinaryPrimitives.ReadUInt32BigEndian(entry.AsSpan(12));
            if ((long)offset + length > file.Length) return false;
        }
        return true;
    }

    /// <summary>
    /// A CTB or STB: 60 bytes of header, then a zlib stream of the style text (ezdxf's description of the format, main PRD F7).
    /// The text is inflated up to 4 MB to see it has plot styles; a CTB has the ACI table, an STB has not.
    /// </summary>
    private static string? SniffPenTable(Stream file)
    {
        if (file.Length < 70 || file.Length > 8 * 1024 * 1024) return null;
        file.Position = 60;
        try
        {
            using var inflate = new ZLibStream(file, CompressionMode.Decompress, leaveOpen: true);
            using var limited = new MemoryStream();
            var buffer = new byte[16384];
            int n;
            while ((n = inflate.Read(buffer, 0, buffer.Length)) > 0)
            {
                limited.Write(buffer, 0, n);
                if (limited.Length > 4 * 1024 * 1024) return null;
            }
            var text = Encoding.Latin1.GetString(limited.GetBuffer(), 0, (int)limited.Length);
            if (!text.Contains("plot_style{", StringComparison.Ordinal)) return null;
            return text.Contains("aci_table_available=TRUE", StringComparison.Ordinal) ? MercatorUserAsset.KindCtb : MercatorUserAsset.KindStb;
        }
        catch (InvalidDataException)
        {
            return null;
        }
    }
}
