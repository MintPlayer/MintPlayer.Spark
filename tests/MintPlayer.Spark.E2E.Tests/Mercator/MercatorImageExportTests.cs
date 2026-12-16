using System.Buffers.Binary;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Images and icons from sheets, end to end (<c>docs/mercator_image_icon_export_PRD.md</c> M10, #850): an image zone drawn round a
/// shape, a named export of three sizes taken from it as an ICO, and an animated shape taken from a clip as an APNG and an ANI.
/// Each file is read back with the small readers at the bottom of this class, as another program would read it. Written without a run.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorImageExportTests : MercatorBrowserTest
{
    public MercatorImageExportTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private static ILocator Prompt(IPage page) => page.Locator("[data-viewer-command-prompt]");

    /// <summary>
    /// A drawing made with New, holding a square (0,0)–(100,100) and, far to each side of it, two short lines whose only job is to
    /// widen the drawing's extents. Zoom extents then shows the square at about a quarter of the canvas, with room all round it for
    /// the zone, clear of the docked windows (right) and of the command line (bottom left). Then an image zone is made round the
    /// square with IMAGEZONE and two clicks.
    /// </summary>
    private async Task<IPage> OpenDrawingWithZoneAsync(string user)
    {
        var page = await SignedInPageAsync(Devices["desktop"], user);
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "New");
        await page.Locator("spark-po-form input#Name").FillAsync("Icons");
        await page.Locator("spark-po-form button[type='submit']").ClickAsync();
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await SavedAsync(page);
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });

        await RunAsync(page, "REC", "0,0", "100,100");
        await Pw.Expect(Prompt(page)).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await RunAsync(page, "L", "-150,50", "-140,50", "");
        await Pw.Expect(Prompt(page)).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await RunAsync(page, "L", "240,50", "250,50", "");
        await Pw.Expect(Prompt(page)).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await CommandAsync(page, "ZE");
        await Pw.Expect(Prompt(page)).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await SettledAsync(page);

        // The extents are 400 units wide and centred on (50, 50), so the square's centre is the canvas's centre. The corners lie
        // 0.3 of the canvas's height from it: outside the square (about 0.12 of the width, 150 px), inside the canvas.
        var box = (await canvas.BoundingBoxAsync())!;
        var (cx, cy, d) = (box.X + box.Width / 2.0, box.Y + box.Height / 2.0, box.Height * 0.3);

        // IMAGEZONE answers "edit elsewhere" until the drawing's image setup has come from the server, and nothing in the page shows
        // that: the command is asked again until the canvas is armed for the two clicks.
        var armed = false;
        for (var attempt = 0; attempt < 20 && !armed; attempt++)
        {
            await CommandAsync(page, "IMAGEZONE");
            try
            {
                await Pw.Expect(canvas).ToHaveClassAsync(new Regex("windowing"), new() { Timeout = 1500 });
                armed = true;
            }
            catch (PlaywrightException)
            {
                // Not loaded yet: ask again.
            }
        }
        armed.Should().BeTrue("IMAGEZONE arms the canvas for its two corners once the image setup is loaded");
        // The page's own pick says what it wants on the command line, as a command does (M11).
        await Pw.Expect(Prompt(page)).ToContainTextAsync("Image zone", new() { Timeout = Timeout });

        // Two clicks (a drag works too): the first corner starts the window, the second ends it.
        await page.Mouse.ClickAsync((float)(cx - d), (float)(cy - d));
        await page.Mouse.ClickAsync((float)(cx + d), (float)(cy + d));
        await Pw.Expect(page.Locator("[data-page-frame]").First).ToBeAttachedAsync(new() { Timeout = Timeout });
        await Pw.Expect(canvas).Not.ToHaveClassAsync(new Regex("windowing"), new() { Timeout = Timeout });
        return page;
    }

    /// <summary>
    /// The canvas has stopped changing: two screenshots 150 ms apart are the same. Zoom extents moves the view after its command
    /// has ended, and the zone's corners are picked on the screen.
    /// </summary>
    private static async Task SettledAsync(IPage page)
    {
        var canvas = page.Locator("[data-viewer-canvas]");
        var deadline = DateTime.UtcNow.AddMilliseconds(Timeout);
        var previous = await canvas.ScreenshotAsync();
        while (DateTime.UtcNow < deadline)
        {
            await page.WaitForTimeoutAsync(150);
            var current = await canvas.ScreenshotAsync();
            if (current.AsSpan().SequenceEqual(previous)) return;
            previous = current;
        }
        throw new Xunit.Sdk.XunitException("The drawing never stopped changing after zoom extents.");
    }

    /// <summary>The plot dialog, switched to its Images mode.</summary>
    private static async Task OpenImagesAsync(IPage page)
    {
        await CommandAsync(page, "PLOT");
        await Pw.Expect(page.Locator("[data-plot]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-plot-mode='images']").ClickAsync();
        await Pw.Expect(page.Locator("[data-image-export]")).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    /// <summary>
    /// A new export of the format whose option has this label, with the zone as it is: the export is selected afterwards, so its
    /// rows are shown. "Icon (.ico)" is the form's own default, so it needs no choice.
    /// </summary>
    private static async Task NewExportAsync(IPage page, string? formatLabel)
    {
        if (formatLabel is not null)
        {
            await page.Locator("[data-image-new-format] select").First.SelectOptionAsync(new SelectOptionValue { Label = formatLabel });
        }
        var create = page.Locator("[data-image-new]");
        await Pw.Expect(create).ToBeEnabledAsync(new() { Timeout = Timeout });
        var listed = page.Locator("[data-image-export-pick] option");
        var before = await listed.CountAsync();
        await create.ClickAsync();
        // The fields of the export shown before stay on screen and are reused for the new one: until the panel lists and shows the new
        // export, a field typed into would be the old export's, and Angular would then overwrite it with the new export's value. A run
        // that typed the ANI's frame rate in that window read 12, the default, where it typed 10 (2026-12-16).
        await Pw.Expect(listed).ToHaveCountAsync(before + 1, new() { Timeout = Timeout });
        if (formatLabel is not null)
        {
            await Pw.Expect(page.Locator("[data-image-format] select option:checked")).ToHaveTextAsync(formatLabel, new() { Timeout = Timeout });
        }
        await Pw.Expect(page.Locator("[data-image-rows]")).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    /// <summary>Presses Export and takes the one file the browser downloads (one file is downloaded as it is, not zipped).</summary>
    private static async Task<(string Name, byte[] Bytes)> ExportOneFileAsync(IPage page)
    {
        var start = page.Locator("[data-image-start]");
        await Pw.Expect(start).ToBeEnabledAsync(new() { Timeout = Timeout });
        var download = await page.RunAndWaitForDownloadAsync(() => start.ClickAsync(), new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-image-failed], [data-image-error]")).ToHaveCountAsync(0);
        return (download.SuggestedFilename, await File.ReadAllBytesAsync(await download.PathAsync()));
    }

    // ------------------------------------------------------------------------------------------------------ the ICO

    [Fact]
    public async Task An_icon_of_16_32_and_256_pixels_is_made_from_an_image_zone_and_reads_back_with_its_alpha()
    {
        var page = await OpenDrawingWithZoneAsync("image-ico");
        await OpenImagesAsync(page);
        await NewExportAsync(page, null);

        // The Favicon preset fills the rows 16 and 32 (BMP by default, D12). A new row takes the smallest free size, 24, which is
        // typed over as 256: a row at 256 takes PNG by default, as long as the user did not choose its format.
        await page.Locator("[data-image-preset='favicon']").ClickAsync();
        await Pw.Expect(page.Locator("[data-image-row]")).ToHaveCountAsync(2);
        await page.Locator("[data-image-row-add]").ClickAsync();
        var added = page.Locator("[data-image-row='24'] [data-image-row-size]");
        await Pw.Expect(added).ToBeVisibleAsync(new() { Timeout = Timeout });
        await added.FillAsync("256");
        await added.PressAsync("Tab");
        await Pw.Expect(page.Locator("[data-image-row='256']")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-image-row]")).ToHaveCountAsync(3);

        var (name, bytes) = await ExportOneFileAsync(page);
        await Pw.Expect(page.Locator("[data-image-done]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        name.Should().EndWith(".ico");

        var icon = IcoFile.Read(bytes);
        icon.Type.Should().Be(1, "an icon, not a cursor");
        icon.Entries.Select(e => e.Size).Order().ToArray().Should().Equal(new[] { 16, 32, 256 }, "one image for each row");
        foreach (var entry in icon.Entries)
        {
            entry.Width.Should().Be(entry.Height, $"the {entry.Size} px image is square");
        }

        // D12's default: BMP below 256 pixels, PNG at 256.
        foreach (var entry in icon.Entries.Where(e => e.Size < 256))
        {
            var header = entry.Data.AsSpan(0, 40);
            BinaryPrimitives.ReadInt32LittleEndian(header).Should().Be(40, $"the {entry.Size} px image is a BMP with a BITMAPINFOHEADER");
            BinaryPrimitives.ReadInt32LittleEndian(header[4..]).Should().Be(entry.Size, "its width");
            BinaryPrimitives.ReadInt32LittleEndian(header[8..]).Should().Be(entry.Size * 2, "its height counts the colour rows and the AND mask");
            BinaryPrimitives.ReadUInt16LittleEndian(header[14..]).Should().Be(32, "it has an alpha channel");
        }
        var png = icon.Entries.Single(e => e.Size == 256);
        png.Data.AsSpan(0, 8).ToArray().Should().Equal(PngSignature, "the 256 px image is a PNG");
        BinaryPrimitives.ReadUInt32BigEndian(png.Data.AsSpan(16)).Should().Be(256u, "its IHDR width");
        BinaryPrimitives.ReadUInt32BigEndian(png.Data.AsSpan(20)).Should().Be(256u, "its IHDR height");
        png.Data[25].Should().Be(6, "its colour type is RGBA");

        // Alpha where nothing was drawn: the zone's top left corner lies outside the square. A BMP's rows run bottom up, so that
        // pixel is the first of the last row; its fourth byte (BGRA) is the alpha. Something is drawn too, or the zone is empty.
        foreach (var size in new[] { 16, 32 })
        {
            var entry = icon.Entries.Single(e => e.Size == size);
            var pixels = entry.Data.AsSpan(40, size * size * 4).ToArray();
            pixels[((size - 1) * size * 4) + 3].Should().Be(0, $"the corner of the {size} px image is transparent");
            Enumerable.Range(0, size * size).Count(i => pixels[(i * 4) + 3] > 0).Should().BeGreaterThan(0, $"the square is drawn in the {size} px image");
        }
    }

    // ------------------------------------------------------------------------------------------- the animated formats

    [Fact]
    public async Task A_shape_moved_in_a_clip_is_exported_as_an_APNG_and_an_ANI_with_the_frames_and_delays_of_the_clip()
    {
        var page = await OpenDrawingWithZoneAsync("image-animation");

        // The Timeline window and a clip of one second.
        await CommandAsync(page, "TIMELINE");
        await Pw.Expect(page.Locator("[data-timeline]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-timeline-new]").ClickAsync();
        var clipName = page.Locator("[data-timeline-name]");
        await Pw.Expect(clipName).ToBeVisibleAsync(new() { Timeout = Timeout });
        await clipName.PressAsync("Enter");
        var length = page.Locator("[data-timeline-length]");
        await Pw.Expect(length).ToBeVisibleAsync(new() { Timeout = Timeout });
        await length.FillAsync("1");
        await length.PressAsync("Tab");
        await Pw.Expect(length).ToHaveValueAsync("1", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-timeline-refused]")).ToHaveCountAsync(0);

        // Animate on, a later time (a click on the ruler is the scrubber), and every shape moved: the move becomes keys at that time
        // instead of changing the drawing as drawn. The selection is made first (Select all), so the command asks for no pick.
        var animate = page.Locator("[data-timeline-animate]");
        await animate.ClickAsync();
        await Pw.Expect(animate).ToHaveAttributeAsync("aria-pressed", "true", new() { Timeout = Timeout });
        var ruler = page.Locator("[data-timeline-ruler]");
        var rulerBox = (await ruler.BoundingBoxAsync())!;
        await ruler.ClickAsync(new() { Position = new() { X = (float)(rulerBox.Width * 0.5), Y = (float)(rulerBox.Height / 2) } });
        await Pw.Expect(page.Locator("[data-timeline-time]")).Not.ToHaveTextAsync(new Regex(@"^0\.00 s"), new() { Timeout = Timeout });

        await CommandAsync(page, "selectAll");
        await Pw.Expect(page.Locator("[data-viewer-selected]").First).ToBeAttachedAsync(new() { Timeout = Timeout });
        await CommandAsync(page, "M");
        await Pw.Expect(Prompt(page)).ToContainTextAsync("Base point", new() { Timeout = Timeout });
        await CommandAsync(page, "0,0");
        await Pw.Expect(Prompt(page)).ToContainTextAsync("Second point", new() { Timeout = Timeout });
        await CommandAsync(page, "@20,0");
        await Pw.Expect(Prompt(page)).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-timeline-key]").First).ToBeAttachedAsync(new() { Timeout = Timeout });
        await SavedAsync(page);

        // The zone as an APNG: the clip, 10 frames a second, looping.
        await OpenImagesAsync(page);
        await NewExportAsync(page, "Animated PNG (APNG)");
        await SetFpsAsync(page, 10);
        var (apngName, apngBytes) = await ExportOneFileAsync(page);
        apngName.Should().EndWith(".png");
        var apng = Apng.Read(apngBytes);
        apng.FrameCount.Should().Be(10, "a clip of 1 s at 10 frames a second");
        apng.PlayCount.Should().Be(0, "it loops for ever");
        apng.Frames.Should().HaveCount(10);
        apng.Frames.Should().OnlyContain(f => f.DelayNumerator * 10 == f.DelayDenominator, "each frame lasts 1/10 s");

        // And as an animated cursor, from the same clip.
        await NewExportAsync(page, "Animated cursor (.ani)");
        await SetFpsAsync(page, 10);
        var (aniName, aniBytes) = await ExportOneFileAsync(page);
        aniName.Should().EndWith(".ani");
        var ani = Ani.Read(aniBytes);
        ani.FrameCount.Should().Be(10, "the same ten frames");
        ani.Frames.Should().HaveCount(10, "one icon chunk in the LIST fram for each");
        ani.Frames.Should().OnlyContain(f => f.Type == 2 && f.ImageCount >= 1, "each frame is a CUR");
        // An ANI says its pace in jiffies of 1/60 s, in the header's default and in the optional 'rate' chunk, one per step.
        ani.DefaultJiffies.Should().Be(6, "1/10 s is 6 jiffies");
        ani.Rates.Should().OnlyContain(r => r == 6, "each step lasts 1/10 s");
    }

    /// <summary>The frame rate of the selected animated export. The input's change event fires when it loses the focus.</summary>
    private static async Task SetFpsAsync(IPage page, int fps)
    {
        var input = page.Locator("[data-image-fps]");
        await Pw.Expect(input).ToBeVisibleAsync(new() { Timeout = Timeout });
        await input.FillAsync(fps.ToString(System.Globalization.CultureInfo.InvariantCulture));
        await input.PressAsync("Tab");
        await Pw.Expect(input).ToHaveValueAsync(fps.ToString(System.Globalization.CultureInfo.InvariantCulture), new() { Timeout = Timeout });
    }

    // ---------------------------------------------------------------------------------------------------- the readers

    private static readonly byte[] PngSignature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

    /// <summary>One image of an ICO or CUR: the directory entry's fields and the image's own bytes (a BMP without its file header, or a PNG).</summary>
    private sealed record IconImage(int Width, int Height, int Size, byte[] Data);

    /// <summary>An ICONDIR: reserved 0, type 1 (icon) or 2 (cursor), a count, and 16-byte entries that point at the images.</summary>
    private sealed record IcoFile(int Type, List<IconImage> Entries)
    {
        public static IcoFile Read(ReadOnlySpan<byte> bytes)
        {
            BinaryPrimitives.ReadUInt16LittleEndian(bytes).Should().Be(0, "the directory's reserved word");
            var type = BinaryPrimitives.ReadUInt16LittleEndian(bytes[2..]);
            var count = BinaryPrimitives.ReadUInt16LittleEndian(bytes[4..]);
            var entries = new List<IconImage>();
            for (var i = 0; i < count; i++)
            {
                var entry = bytes.Slice(6 + (i * 16), 16);
                // A width or height byte of 0 means 256.
                var width = entry[0] == 0 ? 256 : entry[0];
                var height = entry[1] == 0 ? 256 : entry[1];
                var length = (int)BinaryPrimitives.ReadUInt32LittleEndian(entry[8..]);
                var offset = (int)BinaryPrimitives.ReadUInt32LittleEndian(entry[12..]);
                entries.Add(new IconImage(width, height, width, bytes.Slice(offset, length).ToArray()));
            }
            return new IcoFile(type, entries);
        }
    }

    private sealed record ApngFrame(int DelayNumerator, int DelayDenominator);

    /// <summary>An animated PNG: <c>acTL</c> says the frame and play counts, and each frame has an <c>fcTL</c> with its delay as a fraction of a second.</summary>
    private sealed record Apng(int FrameCount, int PlayCount, List<ApngFrame> Frames)
    {
        public static Apng Read(ReadOnlySpan<byte> bytes)
        {
            bytes[..8].ToArray().Should().Equal(PngSignature, "an APNG is a PNG");
            int frameCount = -1, plays = -1;
            var frames = new List<ApngFrame>();
            var at = 8;
            while (at + 12 <= bytes.Length)
            {
                var length = (int)BinaryPrimitives.ReadUInt32BigEndian(bytes[at..]);
                var type = Encoding.ASCII.GetString(bytes.Slice(at + 4, 4));
                var data = bytes.Slice(at + 8, length);
                if (type == "acTL")
                {
                    frameCount = (int)BinaryPrimitives.ReadUInt32BigEndian(data);
                    plays = (int)BinaryPrimitives.ReadUInt32BigEndian(data[4..]);
                }
                else if (type == "fcTL")
                {
                    // sequence, width, height, x, y (4 bytes each), then the delay's numerator and denominator (2 bytes each).
                    var numerator = BinaryPrimitives.ReadUInt16BigEndian(data[20..]);
                    var denominator = BinaryPrimitives.ReadUInt16BigEndian(data[22..]);
                    // A denominator of 0 means 100.
                    frames.Add(new ApngFrame(numerator, denominator == 0 ? 100 : denominator));
                }
                // Length, type, data, CRC.
                at += 12 + length;
            }
            frameCount.Should().BeGreaterThan(0, "the file has an acTL chunk");
            return new Apng(frameCount, plays, frames);
        }
    }

    private sealed record AniFrame(int Type, int ImageCount);

    /// <summary>
    /// An animated cursor: RIFF 'ACON', an <c>anih</c> header (the frame count, the default pace in jiffies of 1/60 s), an optional
    /// <c>rate</c> chunk (a pace per step) and a LIST 'fram' of <c>icon</c> chunks, each a CUR file.
    /// </summary>
    private sealed record Ani(int FrameCount, int DefaultJiffies, List<int> Rates, List<AniFrame> Frames)
    {
        public static Ani Read(ReadOnlySpan<byte> bytes)
        {
            Encoding.ASCII.GetString(bytes[..4]).Should().Be("RIFF");
            Encoding.ASCII.GetString(bytes.Slice(8, 4)).Should().Be("ACON");
            var frameCount = -1;
            var jiffies = -1;
            var rates = new List<int>();
            var frames = new List<AniFrame>();
            Walk(bytes[12..]);
            frameCount.Should().BeGreaterThan(0, "the file has an anih chunk");
            return new Ani(frameCount, jiffies, rates, frames);

            // The chunks of a RIFF body: an id, a size, the data, and a pad byte when the size is odd. A LIST starts with its own type.
            void Walk(ReadOnlySpan<byte> body)
            {
                var at = 0;
                while (at + 8 <= body.Length)
                {
                    var id = Encoding.ASCII.GetString(body.Slice(at, 4));
                    var size = (int)BinaryPrimitives.ReadUInt32LittleEndian(body[(at + 4)..]);
                    var data = body.Slice(at + 8, size);
                    switch (id)
                    {
                        case "anih":
                            // cbSize, frames, steps, width, height, bit count, planes, display rate, flags.
                            frameCount = (int)BinaryPrimitives.ReadUInt32LittleEndian(data[4..]);
                            jiffies = (int)BinaryPrimitives.ReadUInt32LittleEndian(data[28..]);
                            break;
                        case "rate":
                            for (var i = 0; i + 4 <= data.Length; i += 4) rates.Add((int)BinaryPrimitives.ReadUInt32LittleEndian(data[i..]));
                            break;
                        case "icon":
                            frames.Add(new AniFrame(BinaryPrimitives.ReadUInt16LittleEndian(data[2..]), BinaryPrimitives.ReadUInt16LittleEndian(data[4..])));
                            break;
                        case "LIST":
                            Walk(data[4..]);
                            break;
                    }
                    at += 8 + size + (size & 1);
                }
            }
        }
    }
}
