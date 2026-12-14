using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using BitMiracle.LibJpeg.Classic;
using BitMiracle.LibTiff.Classic;
using SkiaSharp;

namespace Mercator.Tests;

/// <summary>Pictures and PDFs made for the tests: nothing here is a real survey. Lines crossing a white page, so a tile is not blank.</summary>
internal static class TestPictures
{
    public static byte[] Skia(int width, int height, SKEncodedImageFormat format, int quality = 85)
    {
        using var bitmap = new SKBitmap(width, height);
        using (var canvas = new SKCanvas(bitmap))
        {
            canvas.Clear(SKColors.White);
            using var paint = new SKPaint { Color = SKColors.DarkBlue, StrokeWidth = 3 };
            canvas.DrawLine(0, 0, width, height, paint);
            canvas.DrawLine(0, height, width, 0, paint);
        }
        using var image = SKImage.FromBitmap(bitmap);
        return image.Encode(format, quality).ToArray();
    }

    public static byte[] Jpeg(int width, int height) => Skia(width, height, SKEncodedImageFormat.Jpeg);

    public static byte[] Png(int width, int height) => Skia(width, height, SKEncodedImageFormat.Png);

    /// <summary>A progressive JPEG (several scans), written by libjpeg itself.</summary>
    public static byte[] ProgressiveJpeg(int width, int height)
    {
        using var output = new MemoryStream();
        var compress = new jpeg_compress_struct(new jpeg_error_mgr());
        compress.jpeg_stdio_dest(output);
        compress.Image_width = width;
        compress.Image_height = height;
        compress.Input_components = 3;
        compress.In_color_space = J_COLOR_SPACE.JCS_RGB;
        compress.jpeg_set_defaults();
        compress.jpeg_set_quality(80, true);
        compress.jpeg_simple_progression();
        compress.jpeg_start_compress(true);
        var row = new byte[width * 3];
        var rows = new[] { row };
        for (var y = 0; y < height; y++)
        {
            for (var x = 0; x < width; x++)
            {
                var on = Math.Abs(x * height - y * width) < 3L * width;
                row[x * 3] = (byte)(on ? 20 : 250);
                row[x * 3 + 1] = (byte)(on ? 20 : 250);
                row[x * 3 + 2] = (byte)(on ? 120 : 250);
            }
            compress.jpeg_write_scanlines(rows, 1);
        }
        compress.jpeg_finish_compress();
        return output.ToArray();
    }

    /// <summary>The JPEG with an EXIF block that says its orientation, after the start marker as a camera writes it.</summary>
    public static byte[] WithOrientation(byte[] jpeg, int orientation)
    {
        var exif = new List<byte>();
        exif.AddRange("Exif\0\0"u8.ToArray());
        exif.AddRange("MM"u8.ToArray());
        exif.AddRange([0, 42, 0, 0, 0, 8]);
        exif.AddRange([0, 1]);
        exif.AddRange([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, (byte)orientation, 0, 0]);
        exif.AddRange([0, 0, 0, 0]);
        var length = exif.Count + 2;
        var result = new List<byte> { 0xFF, 0xD8, 0xFF, 0xE1, (byte)(length >> 8), (byte)length };
        result.AddRange(exif);
        result.AddRange(jpeg.Skip(2));
        return [.. result];
    }

    /// <summary>The JPEG with the size its header claims changed, as a hostile file would: the data is still the small picture's.</summary>
    public static byte[] JpegClaiming(byte[] jpeg, int width, int height)
    {
        var copy = (byte[])jpeg.Clone();
        for (var i = 2; i < copy.Length - 9; i++)
        {
            if (copy[i] != 0xFF || copy[i + 1] is not (0xC0 or 0xC1 or 0xC2)) continue;
            BinaryPrimitives.WriteUInt16BigEndian(copy.AsSpan(i + 5), (ushort)height);
            BinaryPrimitives.WriteUInt16BigEndian(copy.AsSpan(i + 7), (ushort)width);
            return copy;
        }
        throw new InvalidOperationException("No frame header.");
    }

    private static uint Crc(ReadOnlySpan<byte> data)
    {
        var crc = 0xFFFFFFFFu;
        foreach (var b in data)
        {
            crc ^= b;
            for (var k = 0; k < 8; k++) crc = (crc & 1) != 0 ? 0xEDB88320u ^ (crc >> 1) : crc >> 1;
        }
        return ~crc;
    }

    private static void Chunk(Stream stream, string type, byte[] data, long? claimedLength = null)
    {
        var length = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(length, (uint)(claimedLength ?? data.Length));
        stream.Write(length);
        var body = Encoding.ASCII.GetBytes(type).Concat(data).ToArray();
        stream.Write(body);
        var crc = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(crc, Crc(body));
        stream.Write(crc);
    }

    /// <summary>A PNG whose header claims <paramref name="width"/> x <paramref name="height"/> and whose data chunk claims <paramref name="idatClaims"/> bytes, of which it holds few.</summary>
    public static byte[] HostilePng(int width, int height, long idatClaims)
    {
        using var stream = new MemoryStream();
        stream.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        var header = new byte[13];
        BinaryPrimitives.WriteUInt32BigEndian(header, (uint)width);
        BinaryPrimitives.WriteUInt32BigEndian(header.AsSpan(4), (uint)height);
        header[8] = 8;
        header[9] = 2;
        Chunk(stream, "IHDR", header);
        Chunk(stream, "IDAT", [0x78, 0x9C, 1, 2, 3], idatClaims);
        return stream.ToArray();
    }

    /// <summary>A bilevel TIFF in CCITT G4, a diagonal across it. Also its raw G4 strip.</summary>
    public static (byte[] Tiff, byte[] RawStrip) G4(int width, int height)
    {
        var path = Path.Combine(Path.GetTempPath(), "mercator-g4-" + Guid.NewGuid().ToString("N") + ".tif");
        try
        {
            using (var tiff = Tiff.Open(path, "w"))
            {
                tiff.SetField(TiffTag.IMAGEWIDTH, width);
                tiff.SetField(TiffTag.IMAGELENGTH, height);
                tiff.SetField(TiffTag.BITSPERSAMPLE, 1);
                tiff.SetField(TiffTag.SAMPLESPERPIXEL, 1);
                tiff.SetField(TiffTag.COMPRESSION, Compression.CCITTFAX4);
                tiff.SetField(TiffTag.PHOTOMETRIC, Photometric.MINISWHITE);
                tiff.SetField(TiffTag.ROWSPERSTRIP, height);
                tiff.SetField(TiffTag.FILLORDER, FillOrder.MSB2LSB);
                tiff.SetField(TiffTag.PLANARCONFIG, PlanarConfig.CONTIG);
                var row = new byte[(width + 7) / 8];
                for (var y = 0; y < height; y++)
                {
                    Array.Clear(row);
                    var x = (int)((long)y * width / height);
                    row[x / 8] |= (byte)(0x80 >> (x % 8));
                    tiff.WriteScanline(row, y);
                }
            }
            var bytes = File.ReadAllBytes(path);
            using var read = Tiff.Open(path, "r");
            var raw = new byte[read.RawStripSize(0)];
            read.ReadRawStrip(0, raw, 0, raw.Length);
            return (bytes, raw);
        }
        finally
        {
            File.Delete(path);
        }
    }

    /// <summary>A one-page PDF whose page is one picture. <paramref name="imageEntries"/> is the image dictionary's own entries (the filter, the colour space).</summary>
    public static byte[] Pdf(int width, int height, string imageEntries, byte[] data, string? claimedLength = null)
    {
        using var ms = new MemoryStream();
        var offsets = new List<long>();
        void W(string s) => ms.Write(Encoding.ASCII.GetBytes(s));
        void Obj(int n, Action body)
        {
            offsets.Add(ms.Position);
            W($"{n} 0 obj\n");
            body();
            W("endobj\n");
        }
        W("%PDF-1.4\n");
        Obj(1, () => W("<< /Type /Catalog /Pages 2 0 R >>\n"));
        Obj(2, () => W("<< /Type /Pages /Kids [3 0 R] /Count 1 >>\n"));
        Obj(3, () => W($"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {width} {height}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\n"));
        Obj(4, () =>
        {
            W($"<< /Type /XObject /Subtype /Image /Width {width} /Height {height} {imageEntries} /Length {claimedLength ?? data.Length.ToString()} >>\nstream\n");
            ms.Write(data);
            W("\nendstream\n");
        });
        var content = $"q {width} 0 0 {height} 0 0 cm /Im0 Do Q";
        Obj(5, () => W($"<< /Length {content.Length} >>\nstream\n{content}\nendstream\n"));
        var xref = ms.Position;
        W("xref\n0 6\n0000000000 65535 f \n");
        foreach (var offset in offsets) W($"{offset:D10} 00000 n \n");
        W($"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n");
        return ms.ToArray();
    }

    public static byte[] PdfOfJpeg(int width, int height, string? claimedLength = null)
        => Pdf(width, height, "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", Jpeg(width, height), claimedLength);

    public static byte[] PdfOfG4(int width, int height)
    {
        var (_, raw) = G4(width, height);
        return Pdf(width, height, $"/ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns {width} /Rows {height} >>", raw);
    }

    /// <summary>A zlib stream, as a pen table holds its text after the header.</summary>
    public static byte[] Zlib(string text)
    {
        using var buffer = new MemoryStream();
        using (var z = new ZLibStream(buffer, CompressionLevel.Fastest, leaveOpen: true)) z.Write(Encoding.ASCII.GetBytes(text));
        return buffer.ToArray();
    }

    /// <summary>A CTB file as the sniffer knows it: the header line, 60 bytes in, a zlib stream of the table's text.</summary>
    public static byte[] Ctb()
    {
        var head = new byte[60];
        Encoding.ASCII.GetBytes("PIAFILEVERSION_2.0,CTBVER1,compress\r\npmzlibcodec").CopyTo(head, 0);
        return [.. head, .. Zlib("description=\"test\"\naci_table_available=TRUE\nplot_style{\n}\n")];
    }

    /// <summary>The bytes of a TrueType font's table directory with four small tables: enough for the sniffer, not a font to draw with.</summary>
    public static byte[] Font()
    {
        var bytes = new byte[12 + 4 * 16 + 16];
        bytes[1] = 1;
        bytes[5] = 4;
        for (var i = 0; i < 4; i++)
        {
            var at = 12 + i * 16;
            Encoding.ASCII.GetBytes("tab" + i).CopyTo(bytes, at);
            BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at + 8), 76);
            BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at + 12), 8);
        }
        return bytes;
    }

    public static byte[] Shx() => Encoding.ASCII.GetBytes("AutoCAD-86 shapes 1.0\r\n\u001a").Concat(new byte[64]).ToArray();
}
