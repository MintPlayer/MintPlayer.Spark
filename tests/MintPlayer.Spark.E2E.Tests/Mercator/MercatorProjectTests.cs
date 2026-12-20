using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// A project's page (<c>docs/mercator_multi_board_PRD.md</c> M4): "New project with boards…" makes the project, a design with its boards and the enclosure's
/// drawing, and opens the page that shows how they belong together. The page follows what happens in another tab, and "New" beside it makes another board.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorProjectTests : MercatorBrowserTest
{
    private const string Name = "E2E amplifier";
    private const string EnclosureName = $"{Name} enclosure";

    public MercatorProjectTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private static ILocator Boards(IPage page) => page.Locator("[data-project-map] [data-project-board]");

    [Fact]
    public async Task A_project_with_boards_is_made_at_once_and_its_page_follows_the_editor()
    {
        var project = (await SignInNewUserAsync(Devices["desktop"], "project")).Page;
        await project.GotoAsync("/query/my-projects");
        await ClickInActionBarAsync(project, "[data-new-project-open]");
        await project.Locator("[data-new-project-name]").FillAsync(Name);
        await project.Locator("select[data-new-project-boards], [data-new-project-boards] select").First.SelectOptionAsync(new SelectOptionValue { Label = "2" });
        // The enclosure's drawing comes along unless it is left out.
        await Pw.Expect(project.Locator("[data-new-project-enclosure] input")).ToBeCheckedAsync();
        await project.Locator("[data-new-project-make]").ClickAsync();
        await project.WaitForURLAsync(new Regex("/projects/"), new() { Timeout = Timeout });

        // D26: the schematic, its boards and the enclosure beside each other, with a line between what belongs together.
        await Pw.Expect(project.Locator($"[data-project-design='{Name}']")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(Boards(project)).ToHaveCountAsync(2, new() { Timeout = Timeout });
        await Pw.Expect(project.Locator("[data-project-board='Board 1']")).ToHaveCountAsync(1);
        var card = project.Locator($"[data-project-enclosure='{EnclosureName}']");
        // Made for both boards, which are not in it yet.
        await Pw.Expect(card.Locator("[data-project-link='updatesWaiting']")).ToHaveCountAsync(2, new() { Timeout = Timeout });
        await Pw.Expect(project.Locator("[data-project-map] svg.lines path")).Not.ToHaveCountAsync(0, new() { Timeout = Timeout });

        // D31: opened in another tab, the enclosure takes the boards, and the page here says so by itself.
        var editor = await project.Context.NewPageAsync();
        await editor.GotoAsync((await card.Locator("[data-project-open]").GetAttributeAsync("href"))!);
        await WaitForViewerAsync(editor);
        await Pw.Expect(card.Locator("[data-project-link='updatesWaiting']")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await Pw.Expect(card.Locator("[data-project-link='upToDate']")).Not.ToHaveCountAsync(0, new() { Timeout = Timeout });

        // D30: the editor names the project, and goes back to it.
        await Pw.Expect(editor.Locator("[data-viewer-project]")).ToHaveTextAsync(Name, new() { Timeout = Timeout });
        await editor.Locator("[data-viewer-project]").ClickAsync();
        await editor.WaitForURLAsync(new Regex("/projects/"), new() { Timeout = Timeout });

        // D36: the whole project in 3D, with a button that hides its enclosures, and back to the overview. Its boards have no outline and no parts yet: it says so.
        await editor.Locator("[data-project-view='3d']").ClickAsync();
        await editor.WaitForURLAsync(new Regex("view=3d"), new() { Timeout = Timeout });
        await Pw.Expect(editor.Locator("[data-project-3d] [data-assembly3d-nothing]")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(editor.Locator("[data-project-3d] [data-assembly3d-failed]")).ToHaveCountAsync(0);
        var enclosures = editor.Locator("[data-project-3d-enclosures]");
        await Pw.Expect(enclosures).ToHaveAttributeAsync("aria-pressed", "true");
        await enclosures.ClickAsync();
        await Pw.Expect(enclosures).ToHaveAttributeAsync("aria-pressed", "false");
        await editor.Locator("[data-project-view='map']").ClickAsync();
        await Pw.Expect(editor.Locator("[data-project-map]")).ToHaveCountAsync(1, new() { Timeout = Timeout });

        // D29: "New", "Board": the design opens with the form of a new board, and the project's page has it once it is saved.
        await editor.Locator("[data-project-new]").ClickAsync();
        await editor.Locator("[data-project-new-item='board']").ClickAsync();
        await editor.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(editor);
        await editor.Locator("[data-pcb-board-form-name]").FillAsync("Display");
        await editor.Locator("[data-pcb-board-form-apply]").ClickAsync();
        await SavedAsync(editor);
        await Pw.Expect(Boards(project)).ToHaveCountAsync(3, new() { Timeout = Timeout });

        // A board's card opens the editor on that board.
        await project.Locator("[data-project-board='Display'] [data-project-open]").ClickAsync();
        await WaitForViewerAsync(project);
        await Pw.Expect(project.Locator("[data-viewer-layouts] [data-layout][aria-current='true']")).ToContainTextAsync("Display", new() { Timeout = Timeout });
    }
}
