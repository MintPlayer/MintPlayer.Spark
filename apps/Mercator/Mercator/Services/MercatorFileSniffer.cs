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
/// drawing's picture, PDF or 3D model, and an account's font or pen table. Nothing else is stored. A name is only a label.
/// </summary>
public static class MercatorFileSniffer
{
    /// <summary>A picture, a PDF or a 3D model, or null when the bytes are none of them. <paramref name="file"/> is seekable.</summary>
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

        // PCB PRD §5.10 T5: a footprint's 3D model. Served for download only, as every type that is not a picture is.
        if (SniffModel(file) is { } model) return new SniffedFile(DrawingFile.KindModel, model, 0, 0);

        file.Position = 0;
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

    /// <summary>How much of a file the model sniffing reads: a model says what it is in its first lines.</summary>
    private const int ModelHeadBytes = 64 * 1024;

    /// <summary>The statements an OBJ file is made of, by their keyword (Wavefront's specification).</summary>
    private static readonly HashSet<string> ObjKeywords =
    [
        "v", "vt", "vn", "vp", "f", "l", "p", "o", "g", "s", "mtllib", "usemtl", "cstype", "deg", "bmat", "step", "curv", "curv2",
        "surf", "parm", "trim", "hole", "scrv", "sp", "end", "con", "mg", "lod", "maplib", "usemap", "shadow_obj", "trace_obj",
    ];

    /// <summary>
    /// The type of a 3D model (PCB PRD §5.10 T5), or null: a binary glTF by its magic and version, a glTF by its JSON's
    /// <c>asset.version</c> 2, a STEP file by its first statement, an OBJ file by statements that are all OBJ's with a vertex among them.
    /// </summary>
    private static string? SniffModel(Stream file)
    {
        file.Position = 0;
        var buffer = new byte[ModelHeadBytes];
        var read = 0;
        while (read < buffer.Length)
        {
            var n = file.Read(buffer, read, buffer.Length - read);
            if (n == 0) break;
            read += n;
        }
        var head = buffer.AsSpan(0, read);
        if (head.Length >= 12 && head[..4].SequenceEqual("glTF"u8) && BinaryPrimitives.ReadUInt32LittleEndian(head[4..8]) == 2) return "model/gltf-binary";

        var text = head;
        if (text.StartsWith((ReadOnlySpan<byte>)[0xEF, 0xBB, 0xBF])) text = text[3..];
        // Text only: a NUL byte is a binary file, whatever its first letters say.
        if (text.IndexOf((byte)0) >= 0) return null;
        var start = 0;
        while (start < text.Length && text[start] is (byte)' ' or (byte)'\t' or (byte)'\r' or (byte)'\n') start++;
        text = text[start..];
        if (text.StartsWith("ISO-10303-21;"u8)) return "model/step";
        if (text.Length > 0 && text[0] == (byte)'{') return IsGltfJson(text, read < buffer.Length) ? "model/gltf+json" : null;
        return IsObj(text, read < buffer.Length) ? "model/obj" : null;
    }

    /// <summary>Whether JSON text is a glTF 2: its top-level <c>asset</c> names a <c>version</c> that starts with 2.</summary>
    private static bool IsGltfJson(ReadOnlySpan<byte> text, bool whole)
    {
        var reader = new System.Text.Json.Utf8JsonReader(text, whole, default);
        try
        {
            var inAsset = false;
            while (reader.Read())
            {
                if (reader.TokenType != System.Text.Json.JsonTokenType.PropertyName) continue;
                if (reader.CurrentDepth == 1)
                {
                    inAsset = reader.ValueTextEquals("asset"u8);
                    continue;
                }
                if (inAsset && reader.CurrentDepth == 2 && reader.ValueTextEquals("version"u8))
                {
                    if (!reader.Read() || reader.TokenType != System.Text.Json.JsonTokenType.String) return false;
                    return reader.GetString()?.StartsWith('2') == true;
                }
            }
        }
        catch (System.Text.Json.JsonException)
        {
            return false;
        }
        return false;
    }

    /// <summary>
    /// Whether text is an OBJ file: every line read is blank, a comment or an OBJ statement, and one is a vertex. When the head is not
    /// the whole file, its last line may be cut, so it is not judged.
    /// </summary>
    private static bool IsObj(ReadOnlySpan<byte> text, bool whole)
    {
        var content = Encoding.UTF8.GetString(text);
        var lines = content.Split('\n');
        var count = whole ? lines.Length : lines.Length - 1;
        var vertex = false;
        for (var i = 0; i < count; i++)
        {
            var line = lines[i].Trim();
            if (line.Length == 0 || line[0] == '#') continue;
            var end = line.IndexOfAny([' ', '\t']);
            var keyword = end < 0 ? line : line[..end];
            if (!ObjKeywords.Contains(keyword)) return false;
            if (keyword == "v") vertex = true;
        }
        return vertex;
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
