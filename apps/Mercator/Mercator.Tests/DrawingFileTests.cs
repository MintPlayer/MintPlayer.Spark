using System.IO.Compression;
using Mercator.Entities;
using Mercator.Services;
using Microsoft.Net.Http.Headers;
using MintPlayer.Spark.Files.Images.Tiles;
using SkiaSharp;

namespace Mercator.Tests;

/// <summary>
/// A drawing's pictures and PDFs, and the tiles of a large one (annotation PRD D17, D25, D27): what the bytes are, the ranges a
/// download answers, and the pyramid of tiles cut from rows. The pictures are made here; no real survey is used.
/// </summary>
public sealed class DrawingFileTests
{
    private static byte[] Picture(int width, int height, SKEncodedImageFormat format, int quality = 85)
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

    private sealed class MemorySink : ITileSink
    {
        public Dictionary<TileId, int> Tiles { get; } = [];

        public ValueTask WriteTileAsync(TileId tile, ReadOnlyMemory<byte> webp, CancellationToken cancellationToken)
        {
            lock (Tiles) Tiles[tile] = webp.Length;
            return ValueTask.CompletedTask;
        }
    }

    [Fact]
    public void The_type_comes_from_the_bytes_not_the_name()
    {
        using var jpeg = new MemoryStream(Picture(60, 40, SKEncodedImageFormat.Jpeg));
        var sniffed = MercatorFileSniffer.SniffDrawingFile(jpeg);
        sniffed!.ContentType.Should().Be("image/jpeg");
        sniffed.Width.Should().Be(60);
        sniffed.Height.Should().Be(40);

        using var png = new MemoryStream(Picture(30, 20, SKEncodedImageFormat.Png));
        MercatorFileSniffer.SniffDrawingFile(png)!.ContentType.Should().Be("image/png");

        using var pdf = new MemoryStream("%PDF-1.4\n%%EOF"u8.ToArray());
        MercatorFileSniffer.SniffDrawingFile(pdf)!.Kind.Should().Be(DrawingFile.KindPdf);

        // A page that would run in the browser is neither a picture nor a PDF.
        using var html = new MemoryStream("<html><script>alert(1)</script></html>"u8.ToArray());
        MercatorFileSniffer.SniffDrawingFile(html).Should().BeNull();
        MercatorFileSniffer.IsInlineType("image/svg+xml").Should().BeFalse();
        MercatorFileSniffer.IsInlineType("application/pdf").Should().BeFalse();
    }

    [Fact]
    public void A_3d_model_is_known_by_its_bytes_and_a_name_alone_makes_none()
    {
        // PCB PRD §5.10 T5: a binary glTF by its magic and version 2.
        var glb = new byte[20];
        "glTF"u8.CopyTo(glb);
        glb[4] = 2;
        glb[8] = 20;
        Sniffed(glb).Should().Be((DrawingFile.KindModel, "model/gltf-binary"));
        // Version 1 is not glTF 2.
        glb[4] = 1;
        Sniffed(glb).Should().BeNull();

        // A glTF by its asset's version, wherever the member stands; another JSON file is not one.
        Sniffed("""{ "scenes": [], "asset": { "generator": "x", "version": "2.0" } }"""u8.ToArray()).Should().Be((DrawingFile.KindModel, "model/gltf+json"));
        Sniffed("""{ "nodes": [ { "asset": { "version": "2.0" } } ] }"""u8.ToArray()).Should().BeNull();
        Sniffed("""{ "asset": { "version": "1.0" } }"""u8.ToArray()).Should().BeNull();

        // STEP by its first statement, after a byte-order mark and blank lines.
        Sniffed([0xEF, 0xBB, 0xBF, .. "\r\nISO-10303-21;\r\nHEADER;\r\n"u8.ToArray()]).Should().Be((DrawingFile.KindModel, "model/step"));

        // OBJ: OBJ's statements, a vertex among them; text with another line is not OBJ, nor is OBJ without a vertex.
        Sniffed("# a cube\nmtllib cube.mtl\no Cube\nv 0 0 0\nv 1 0 0\nv 1 1 0\nvn 0 0 1\nf 1//1 2//1 3//1\n"u8.ToArray()).Should().Be((DrawingFile.KindModel, "model/obj"));
        Sniffed("v 0 0 0\n<script>alert(1)</script>\n"u8.ToArray()).Should().BeNull();
        Sniffed("# only a comment\ng group\n"u8.ToArray()).Should().BeNull();

        // A model is never shown inline: it downloads.
        MercatorFileSniffer.IsInlineType("model/gltf-binary").Should().BeFalse();
        MercatorFileSniffer.IsInlineType("model/obj").Should().BeFalse();
    }

    [Fact]
    public void A_long_obj_file_is_judged_by_its_head_without_its_cut_last_line()
    {
        // 64 KiB of vertices, the last one cut in the middle where the head ends: still an OBJ.
        var text = new System.Text.StringBuilder();
        while (text.Length < 70_000) text.Append("v 1.234567 2.345678 3.456789\n");
        Sniffed(System.Text.Encoding.ASCII.GetBytes(text.ToString())).Should().Be((DrawingFile.KindModel, "model/obj"));
    }

    private static (string Kind, string ContentType)? Sniffed(byte[] bytes)
    {
        using var stream = new MemoryStream(bytes);
        return MercatorFileSniffer.SniffDrawingFile(stream) is { } sniffed ? (sniffed.Kind, sniffed.ContentType) : null;
    }

    [Fact]
    public void A_font_is_known_by_its_table_directory_and_text_is_not_a_font()
    {
        using var text = new MemoryStream("just some text, named font.ttf"u8.ToArray());
        MercatorFileSniffer.SniffAsset(text).Should().BeNull();

        using var shx = new MemoryStream("AutoCAD-86 shapes 1.0\r\n\u001a"u8.ToArray());
        MercatorFileSniffer.SniffAsset(shx).Should().Be(MercatorUserAsset.KindShx);

        // A pen table is a zlib stream after its header; random bytes are not.
        using var noise = new MemoryStream(new byte[2000]);
        MercatorFileSniffer.SniffAsset(noise).Should().BeNull();
    }

    [Theory]
    [InlineData("bytes=0-9", 0, 9, true)]
    [InlineData("bytes=90-", 90, 99, true)]
    [InlineData("bytes=-10", 90, 99, true)]
    [InlineData("bytes=0-999", 0, 99, true)]
    [InlineData("bytes=100-", 0, 0, false)]
    [InlineData("", 0, 99, true)]
    [InlineData("bytes=0-1,5-6", 0, 99, true)]
    public void A_download_answers_one_range_or_the_whole_file(string range, long start, long end, bool satisfiable)
    {
        var etag = new EntityTagHeaderValue("\"abc\"");
        var result = StoredFileResult.ParseRange(range, "", etag, 100);
        result.Satisfiable.Should().Be(satisfiable);
        if (!satisfiable) return;
        result.Start.Should().Be(start);
        result.End.Should().Be(end);
    }

    [Fact]
    public void A_range_for_another_version_of_the_file_gives_the_whole_file()
    {
        var result = StoredFileResult.ParseRange("bytes=10-19", "\"other\"", new EntityTagHeaderValue("\"abc\""), 100);
        (result.Start, result.End).Should().Be((0L, 99L));
    }

    [Fact]
    public async Task A_jpeg_is_cut_into_tiles_at_every_level_by_rows()
    {
        using var stream = new MemoryStream(Picture(1300, 700, SKEncodedImageFormat.Jpeg));
        using var source = ImageRowSources.Open(stream, 100_000_000);
        var sink = new MemorySink();
        var levels = await TilePyramid.BuildAsync(source, sink, new TilePyramidOptions(), CancellationToken.None);

        levels[0].Width.Should().Be(1300);
        levels[0].Columns.Should().Be(3);
        levels[0].Rows.Should().Be(2);
        levels[1].Width.Should().Be(650);
        levels[^1].Columns.Should().Be(1);
        sink.Tiles.Count.Should().Be(levels.Sum(l => l.Columns * l.Rows));
        sink.Tiles.Values.Should().OnlyContain(n => n > 0);
    }

    [Fact]
    public async Task A_png_is_read_by_rows_too()
    {
        using var stream = new MemoryStream(Picture(700, 600, SKEncodedImageFormat.Png));
        using var source = ImageRowSources.Open(stream, 100_000_000);
        var sink = new MemorySink();
        var levels = await TilePyramid.BuildAsync(source, sink, new TilePyramidOptions(), CancellationToken.None);
        sink.Tiles.Count.Should().Be(levels.Sum(l => l.Columns * l.Rows));
    }

    [Fact]
    public void A_header_that_claims_too_many_pixels_is_refused_before_any_row_is_read()
    {
        using var stream = new MemoryStream(Picture(400, 300, SKEncodedImageFormat.Jpeg));
        var open = () => ImageRowSources.Open(stream, 100_000);
        open.Should().Throw<TileSourceException>();
    }

    [Fact]
    public void The_plan_halves_each_level_until_one_tile_holds_it()
    {
        var levels = TilePyramid.Plan(5000, 3000, 512);
        levels[0].Columns.Should().Be(10);
        levels.Should().HaveCountGreaterThan(3);
        levels[^1].Width.Should().BeLessThanOrEqualTo(512);
        levels[^1].Height.Should().BeLessThanOrEqualTo(512);
    }

    [Fact]
    public void A_drawings_tiles_are_found_by_a_shape_checked_path_only()
    {
        var root = Path.Combine(Path.GetTempPath(), "mercator-tiles-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new TileStore(Microsoft.Extensions.Options.Options.Create(new MercatorTileOptions { Root = root }), new DriveInfoTileDisk());
            var drawing = Guid.NewGuid().ToString();
            var file = Guid.NewGuid().ToString("N");
            store.TilePath(drawing, file, 1, 0, 0, 0).Should().StartWith(root);
            var escape = () => store.TilePath("..", file, 1, 0, 0, 0);
            escape.Should().Throw<Exception>();
            var escapeFile = () => store.TilePath(drawing, "../x", 1, 0, 0, 0);
            escapeFile.Should().Throw<Exception>();
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }
}
