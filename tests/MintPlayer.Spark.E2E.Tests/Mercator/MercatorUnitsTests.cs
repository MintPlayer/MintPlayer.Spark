using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The user's length and angle units of <c>docs/mercator_line_tools_PRD.md</c> (D21 to D25) end to end: numbers typed and
/// shown in the unit chosen in the coordinate strip (SC32, SC33), the drawing's own unit and its "(assumed)" (SC35), the
/// choice kept per user (SC36), and files that never change because of it (D25).
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorUnitsTests : MercatorBrowserTest
{
    public MercatorUnitsTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>A file uploaded from the list and open in the viewer, saved, with the lease.</summary>
    private async Task OpenAsync(IPage page, FilePayload file)
    {
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, file);
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
    }

    /// <summary><c>line.dxf</c> with <c>$INSUNITS</c> 0: a file that names no unit (D23).</summary>
    private static FilePayload UnitlessLineFile()
    {
        var text = Encoding.Latin1.GetString(MercatorTestHost.LineDrawing());
        text = Regex.Replace(text, @"(\$INSUNITS\r?\n 70\r?\n)6", "${1}0");
        return new FilePayload
        {
            Name = "unitless.dxf",
            MimeType = "application/dxf",
            Buffer = Encoding.Latin1.GetBytes(text),
        };
    }

    /// <summary>Where a world point of <c>line.dxf</c> shows on the canvas, as the drawing opens.</summary>
    private static async Task<Func<double, double, (float X, float Y)>> ScreenAsync(IPage page)
    {
        var box = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / box.Width, 25.0 / box.Height) * 1.05;
        return (x, y) => ((float)(box.X + box.Width / 2.0 + (x - 152005) / unitsPerPixel), (float)(box.Y + box.Height / 2.0 - (y - 168012.5) / unitsPerPixel));
    }

    /// <summary>Types a line into the command line and presses Enter (the strip shows first, as a user would).</summary>
    private static async Task CommandAsync(IPage page, string text)
    {
        var shown = page.Locator("[data-viewer-command-shown]");
        if (await shown.CountAsync() == 0) await page.Locator("[data-viewer-command-toggle]").ClickAsync();
        await Pw.Expect(shown).ToHaveCountAsync(1);
        var input = page.Locator("[data-viewer-command-input]");
        await input.FillAsync(text);
        await input.PressAsync("Enter");
    }

    /// <summary>A command run to its end: each line is typed once its prompt is up.</summary>
    private static async Task RunAsync(IPage page, string command, params string[] lines)
    {
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await CommandAsync(page, command);
        foreach (var line in lines)
        {
            await Pw.Expect(prompt).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
            await CommandAsync(page, line);
        }
    }

    /// <summary>The length unit chosen in the strip's dropdown, saved for the user (D24).</summary>
    private static async Task ChooseLengthUnitAsync(IPage page, string unit)
    {
        var button = page.Locator("[data-viewer-length-unit]");
        await button.ClickAsync();
        await page.Locator($"[data-length-unit='{unit}']").ClickAsync();
        // The whole label: "m" is in "mm" too.
        await Pw.Expect(button).ToHaveTextAsync(new Regex($@"^\s*{unit}\s*$"), new() { Timeout = Timeout });
    }

    /// <summary>The angle unit chosen in the strip's dropdown, saved for the user (D24).</summary>
    private static async Task ChooseAngleUnitAsync(IPage page, string unit, string label)
    {
        var button = page.Locator("[data-viewer-angle-unit]");
        await button.ClickAsync();
        await page.Locator($"[data-angle-unit='{unit}']").ClickAsync();
        await Pw.Expect(button).ToContainTextAsync(label, new() { Timeout = Timeout });
    }

    /// <summary>The strip's X under the cursor at a canvas point, once it shows one.</summary>
    private static async Task<string> XAtAsync(IPage page, float x, float y)
    {
        // Off and back on, so the strip reads the point anew.
        await page.Mouse.MoveAsync(x + 20, y + 20);
        await page.Mouse.MoveAsync(x, y);
        var cell = page.Locator("[data-coordinate='X']");
        await Pw.Expect(cell).ToHaveTextAsync(new Regex(@"\d"), new() { Timeout = Timeout });
        // The cell reads "X152005.000 m": the number alone.
        return Regex.Match(await cell.InnerTextAsync(), @"-?\d+(\.\d+)?").Value;
    }

    /// <summary>DI between two canvas points, each picked a few pixels off: the readout reads <paramref name="expected"/>.</summary>
    private static async Task ExpectDistanceAsync(IPage page, (float X, float Y) from, (float X, float Y) to, string expected)
    {
        // DI is a measuring tool, not a command: its points are clicked, and its readout card shows meanwhile (§5.24).
        await CommandAsync(page, "DI");
        await Pw.Expect(page.Locator("[data-viewer-readout]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Mouse.ClickAsync(from.X + 3, from.Y - 2);
        await page.Mouse.ClickAsync(to.X - 2, to.Y + 3);
        await Pw.Expect(page.Locator("[data-viewer-readout] [data-readout='distance']")).ToContainTextAsync(expected, new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(page.Locator("[data-viewer-readout]")).ToHaveCountAsync(0, new() { Timeout = Timeout });
    }

    /// <summary>The drawing exported as DXF and downloaded: the file's bytes (§5.43).</summary>
    private static async Task<byte[]> ExportDxfAsync(IPage page)
    {
        // Without the File System Access API the worker answers with the file and the page downloads it.
        await page.EvaluateAsync("() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true })");
        await page.Locator("[data-viewer-export]").ClickAsync();
        await page.Locator("[data-export-format='dxf']").ClickAsync();
        var download = await page.RunAndWaitForDownloadAsync(() => page.Locator("[data-export-start]").ClickAsync(), new() { Timeout = Timeout });
        var path = await download.PathAsync();
        return await File.ReadAllBytesAsync(path);
    }

    [Fact]
    public async Task Lengths_are_typed_and_shown_in_the_users_unit()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "units-mm");
        await OpenAsync(page, LineFile());
        var screen = await ScreenAsync(page);

        // SC32: in mm the strip's coordinates have no decimals, and a metre drawing's X of about 152005 reads 152005xxx.
        await ChooseLengthUnitAsync(page, "mm");
        var centre = screen(152005, 168012.5);
        (await XAtAsync(page, centre.X, centre.Y)).Should().MatchRegex(@"^152\d{6}$", "a millimetre shows no decimals");

        // A line typed in millimetres lands at Lambert 152008, 168006 and runs 4 m east; SC33: one typed with suffixes
        // (metres, while the unit is mm) lands at 152008, 168008 and runs 2.5 m.
        await RunAsync(page, "L", "152008000,168006000", "@4000,0", "");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await RunAsync(page, "L", "152008m,168008m", "@2.5m,0", "");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });

        // DI between their end points, snapped where the world points are, reads in mm ...
        await ExpectDistanceAsync(page, screen(152008, 168006), screen(152012, 168006), "4000 mm");
        await ExpectDistanceAsync(page, screen(152008, 168008), screen(152010.5, 168008), "2500 mm");

        // ... and in metres once the unit is back.
        await ChooseLengthUnitAsync(page, "m");
        await ExpectDistanceAsync(page, screen(152008, 168006), screen(152012, 168006), "4.000 m");
    }

    [Fact]
    public async Task A_drawing_without_a_unit_is_assumed_metres_until_it_is_set()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "units-assumed");
        await OpenAsync(page, UnitlessLineFile());
        var screen = await ScreenAsync(page);
        var drawingUnit = page.Locator("[data-viewer-drawing-unit]");

        // SC35: the strip says the metres are assumed.
        await Pw.Expect(drawingUnit).ToContainTextAsync("assumed", new() { Timeout = Timeout });
        var centre = screen(152005, 168012.5);
        var before = double.Parse(await XAtAsync(page, centre.X, centre.Y), CultureInfo.InvariantCulture);

        // Set to millimetres, the same geometry reads a thousand times smaller (the user's unit stays m).
        await drawingUnit.ClickAsync();
        await page.Locator("[data-drawing-unit='mm']").ClickAsync();
        await Pw.Expect(drawingUnit).Not.ToContainTextAsync("assumed", new() { Timeout = Timeout });
        await Pw.Expect(drawingUnit).ToContainTextAsync("mm");
        var after = double.Parse(await XAtAsync(page, centre.X, centre.Y), CultureInfo.InvariantCulture);
        (before / after).Should().BeInRange(999.0, 1001.0);

        // It is an edit: one Undo puts "(assumed)" back.
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(drawingUnit).ToContainTextAsync("assumed", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task The_units_follow_the_user_and_never_change_a_file()
    {
        var user = await SignInNewUserAsync(Devices["desktop"], "units-kept");
        var page = user.Page;
        await OpenAsync(page, LineFile());

        // D25: the export under the defaults (m, gon) ...
        var original = await ExportDxfAsync(page);

        // ... is byte for byte the export under mm and degrees.
        await ChooseLengthUnitAsync(page, "mm");
        await ChooseAngleUnitAsync(page, "deg", "deg");
        (await ExportDxfAsync(page)).Should().Equal(original);

        // SC36: the next drawing opens with the same units, and an import under them gives the same file (D25).
        await OpenAsync(page, LineFile());
        await Pw.Expect(page.Locator("[data-viewer-length-unit]")).ToContainTextAsync("mm");
        await Pw.Expect(page.Locator("[data-viewer-angle-unit]")).ToContainTextAsync("deg");
        (await ExportDxfAsync(page)).Should().Equal(original);

        // ... and so does the next session, in a browser of its own.
        var url = page.Url;
        var next = await NewPageAsync(Devices["desktop"]);
        await BrowserSignIn.SignInAsync(next, Fixture.Host.AppUrl, user.Email, user.Password);
        await next.GotoAsync(url);
        await WaitForViewerAsync(next);
        await Pw.Expect(next.Locator("[data-viewer-length-unit]")).ToContainTextAsync("mm", new() { Timeout = Timeout });
        await Pw.Expect(next.Locator("[data-viewer-angle-unit]")).ToContainTextAsync("deg");
    }
}
