using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;

namespace MintPlayer.Spark.E2E.Tests.Navbar;

/// <summary>
/// #728 M4 (<c>docs/spark_navbar_PRD.md</c>): Fleet runs on <c>&lt;spark-navbar&gt;</c> (Dec1). Its menu is
/// <c>App_Data/programUnits.json</c>: Fleet Management and Contacts are dropdowns, Mail holds one unit and shows as a
/// plain link (<c>[flattenSingleUnitGroups]</c>), and the app slots a Demo dropdown into <c>*sparkNavbarMenuEnd</c>.
/// </summary>
/// <remarks>
/// Driven through the browser because the parts meet only there: ng-bootstrap's fixed bar and its collapse, the height
/// the navbar publishes (<c>--spark-chrome-top</c>), the sticky action bar and Spark's scroller (Dec8). Each test boots
/// Angular once against Fleet's shared rate-limit bucket.
/// </remarks>
[Collection(FleetE2ECollection.Name)]
public class FleetNavbarTests
{
    private const int Timeout = 20_000;
    private const string Bar = "spark-navbar .navbar";
    private const string Menu = "spark-navbar bs-navbar-nav:not([align=end])";
    private const string DemoMenu = "bs-dropdown-menu[data-testid='fleet-demo-menu']";

    private readonly FleetE2ECollectionFixture _fixture;
    public FleetNavbarTests(FleetE2ECollectionFixture fixture) => _fixture = fixture;

    [Fact]
    public async Task The_menu_has_a_dropdown_per_group_flattens_the_single_unit_group_and_marks_the_active_page()
    {
        await WithPageAsync(1280, 800, async page =>
        {
            await page.GotoAsync("/home");
            await page.Locator($"{Menu} > bs-navbar-item a").WaitForAsync(new() { Timeout = Timeout });

            var items = await page.EvaluateAsync<string[]>(
                """
                menu => Array.from(document.querySelector(menu).children)
                  .filter(child => child.matches('bs-dropdown-menu, bs-navbar-item'))
                  .map(child => child.matches('bs-dropdown-menu')
                    ? 'group:' + child.querySelector('summary').textContent.trim()
                    : 'unit:' + child.querySelector('a').textContent.trim())
                """, Menu);
            items.Should().Equal("group:Fleet Management", "group:Contacts", "unit:Mail deliveries", "group:Demo");
            (await page.Locator($"{Menu} > bs-dropdown-menu details > summary").CountAsync())
                .Should().Be(3, "in the bar's nav every dropdown is a disclosure, the slotted one included (Dec5)");

            // A unit in a dropdown navigates, and its item is the one marked.
            var fleet = page.Locator($"{Menu} > bs-dropdown-menu").First;
            await fleet.Locator("summary").ClickAsync();
            var cars = fleet.Locator("bs-dropdown-item a[href^='/query/cars']");
            await cars.ClickAsync();
            await page.WaitForURLAsync(url => new Uri(url).AbsolutePath == "/query/cars", new() { Timeout = Timeout });
            await page.Locator($"{Menu} a.active").WaitForAsync(new() { State = WaitForSelectorState.Attached, Timeout = Timeout });
            (await cars.GetAttributeAsync("aria-current")).Should().Be("page");
            (await page.Locator($"{Menu} a.active").CountAsync()).Should().Be(1, "only the Cars item is the current page");

            // The flattened group: the unit on the bar itself.
            var mail = page.Locator($"{Menu} > bs-navbar-item a");
            await mail.ClickAsync();
            await page.WaitForURLAsync(url => new Uri(url).AbsolutePath == "/query/maildeliveries", new() { Timeout = Timeout });
            await page.Locator($"{Menu} > bs-navbar-item a.active[aria-current='page']").WaitForAsync(new() { State = WaitForSelectorState.Attached, Timeout = Timeout });
        });
    }

    [Fact]
    public async Task The_slotted_dropdown_opens_with_the_arrow_keys_closes_with_Escape_and_its_links_navigate()
    {
        await WithPageAsync(1280, 800, async page =>
        {
            await page.GotoAsync("/query/people");
            var summary = page.Locator($"{DemoMenu} details > summary");
            await summary.WaitForAsync(new() { Timeout = Timeout });

            await summary.FocusAsync();
            await page.Keyboard.PressAsync("ArrowDown");
            await WaitForOpenAsync(page, true);
            await page.Keyboard.PressAsync("ArrowDown");
            (await page.EvaluateAsync<bool>("menu => document.activeElement?.tagName === 'A' && !!document.activeElement.closest(menu)", DemoMenu))
                .Should().BeTrue("the arrow keys move focus onto the menu's links");

            await page.Keyboard.PressAsync("Escape");
            await WaitForOpenAsync(page, false);
            (await page.EvaluateAsync<bool>("menu => document.activeElement === document.querySelector(menu + ' details > summary')", DemoMenu))
                .Should().BeTrue("Escape hands focus back to the trigger");

            await summary.ClickAsync();
            await page.Locator($"{DemoMenu} a[href^='/home']").ClickAsync();
            await page.WaitForURLAsync(url => new Uri(url).AbsolutePath == "/home", new() { Timeout = Timeout });
            await WaitForOpenAsync(page, false);
        });

        static Task WaitForOpenAsync(IPage page, bool open)
            => page.WaitForFunctionAsync(
                "([menu, open]) => document.querySelector(menu + ' details')?.open === open",
                new object[] { DemoMenu, open },
                new() { Timeout = 10_000 });
    }

    /// <summary>
    /// Below the breakpoint the menu collapses behind the toggler. A fixed bar does not scroll with the window, so with
    /// a group open on a short screen it is capped at the screen's height and scrolls itself, and its last item can
    /// still be reached. (ng-bootstrap keeps one dropdown open at a time: opening one closes the other, so the tallest
    /// state is the biggest group open.)
    /// </summary>
    [Fact]
    public async Task Below_the_breakpoint_the_toggler_opens_the_menu_and_its_last_item_can_be_reached()
    {
        await WithPageAsync(375, 360, async page =>
        {
            await page.GotoAsync("/home");
            var toggler = page.Locator("spark-navbar label.navbar-toggler");
            await toggler.WaitForAsync(new() { Timeout = Timeout });
            await page.Locator($"{Menu} > bs-dropdown-menu").Nth(2).WaitForAsync(new() { State = WaitForSelectorState.Attached, Timeout = Timeout });
            (await CollapseHeightAsync(page)).Should().Be(0, "the menu starts collapsed");

            await toggler.ClickAsync();
            await page.WaitForFunctionAsync("() => document.querySelector('spark-navbar .navbar-collapse').getBoundingClientRect().height > 0", null, new() { Timeout = 10_000 });

            // Fleet Management, the group with the most units.
            var fleetGroup = page.Locator($"{Menu} > bs-dropdown-menu:has(a[href^='/query/cars']) details");
            await fleetGroup.Locator(":scope > summary").ClickAsync();
            (await fleetGroup.EvaluateAsync<bool>("d => d.open")).Should().BeTrue("the group opens as a disclosure inside the collapse");

            var bar = await page.EvaluateAsync<double[]>(
                "bar => { const b = document.querySelector(bar); return [b.getBoundingClientRect().height, b.scrollHeight, b.clientHeight, innerHeight]; }", Bar);
            (bar[0] <= bar[3] + 1).Should().BeTrue($"the open bar must fit the screen: it is {bar[0]} px on a {bar[3]} px screen");
            bar[1].Should().BeGreaterThan(bar[2], "with the group open the bar's content outgrows the screen, so the cap is what keeps it reachable");

            var authBar = page.Locator("spark-navbar .spark-navbar-end spark-auth-bar");
            await authBar.ScrollIntoViewIfNeededAsync();
            var box = await authBar.EvaluateAsync<double[]>("e => { const r = e.getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; }");
            (box[0] >= 0 && box[1] <= box[2] + 1).Should().BeTrue($"the auth bar, the menu's last item, scrolls into view: top {box[0]}, bottom {box[1]}, screen {box[2]}");
            await ExpectNoSidewaysScrollAsync(page, 375);
        });
    }

    /// <summary>
    /// Above the breakpoint a menu that doesn't fit wraps onto another row (Dec10) rather than scrolling sideways, and
    /// the page starts below the bar however many rows it has (Dec8): the navbar measures itself.
    /// </summary>
    [Fact]
    public async Task Above_the_breakpoint_nothing_scrolls_sideways_and_the_page_starts_below_the_bar()
    {
        await WithPageAsync(800, 700, async page =>
        {
            await page.GotoAsync("/home");
            await page.Locator("spark-navbar .spark-navbar-end spark-auth-bar").WaitForAsync(new() { Timeout = Timeout });

            foreach (var width in new[] { 800, 1000, 1200, 1400 })
            {
                await page.SetViewportSizeAsync(width, 700);
                // The bar's height reaches --spark-chrome-top through a ResizeObserver, so wait for the two to agree.
                await page.WaitForFunctionAsync(
                    """
                    bar => {
                      const height = document.querySelector(bar).getBoundingClientRect().height;
                      return Math.abs(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--spark-chrome-top')) - height) < 1;
                    }
                    """, Bar, new() { Timeout = 10_000 });
                await ExpectNoSidewaysScrollAsync(page, width);

                var edges = await page.EvaluateAsync<double[]>(
                    "bar => [document.querySelector(bar).getBoundingClientRect().bottom, document.getElementById('spark-main').getBoundingClientRect().top]", Bar);
                (edges[1] >= edges[0] - 0.5).Should().BeTrue($"at {width} px the page starts at {edges[1]} px, under a bar that ends at {edges[0]} px");

                // bs-navbar has no inner .container-fluid, so the side padding is the navbar's own: without it the brand
                // and the auth bar touch the screen's edges.
                var sides = await page.EvaluateAsync<double[]>(
                    "() => [document.querySelector('spark-navbar .navbar-brand').getBoundingClientRect().left, innerWidth - document.querySelector('spark-navbar .spark-navbar-end spark-auth-bar').getBoundingClientRect().right]");
                sides[0].Should().BeGreaterThanOrEqualTo(8, $"at {width} px the brand keeps clear of the left edge");
                sides[1].Should().BeGreaterThanOrEqualTo(8, $"at {width} px the auth bar keeps clear of the right edge");
            }
        });
    }

    /// <summary>
    /// Under the navbar the window scrolls, so a virtual-scrolling list, which scrolls itself, gets the screen's height
    /// minus the bar's, and the window does not scroll at all.
    /// </summary>
    [Fact]
    public async Task A_virtual_scrolling_list_fills_the_screen_below_the_bar()
    {
        await WithPageAsync(1280, 700, async page =>
        {
            await page.GotoAsync("/query/cars");
            await page.Locator("spark-query-list.virtual-scrolling").WaitForAsync(new() { Timeout = Timeout });

            await page.WaitForFunctionAsync(
                """
                bar => {
                  const main = document.getElementById('spark-main').getBoundingClientRect();
                  const top = document.querySelector(bar).getBoundingClientRect().bottom;
                  return Math.abs(main.top - top) < 1 && Math.abs(main.bottom - innerHeight) < 1;
                }
                """, Bar, new() { Timeout = 10_000 });
            var heights = await page.EvaluateAsync<double[]>("() => [document.documentElement.scrollHeight, innerHeight]");
            (heights[0] <= heights[1] + 1).Should().BeTrue($"the window must not scroll: the page is {heights[0]} px on a {heights[1]} px screen");
        });
    }

    /// <summary>
    /// A deep link to a section below the fold: the window scrolls (not <c>#spark-main</c>), the action bar rests flush
    /// under the fixed bar, and the section lands below both. Then the skip link: its target, the page, starts below the
    /// bar. The section is a probe the test adds to the query list's content, since Fleet's pages have no section ids.
    /// </summary>
    [Fact]
    public async Task A_fragment_lands_below_the_action_bar_which_rests_under_the_bar_and_the_skip_link_clears_it()
    {
        await WithPageAsync(1280, 500, async page =>
        {
            await page.AddInitScriptAsync(
                """
                // Kept observing: should the list re-render its container, the probe goes back in.
                new MutationObserver(() => {
                  const actionbar = document.querySelector('spark-query-list .spark-actionbar');
                  if (!actionbar || document.getElementById('navbar-probe')) return;
                  const spacer = () => Object.assign(document.createElement('div'), { style: 'height: 1500px' });
                  const probe = Object.assign(document.createElement('h2'), { id: 'navbar-probe', textContent: 'Probe' });
                  // Inside the action bar's own container, so the bar stays stuck while the window scrolls to the probe.
                  actionbar.parentElement.append(spacer(), probe, spacer());
                }).observe(document, { childList: true, subtree: true });
                """);

            await page.GotoAsync("/query/people#navbar-probe");
            await page.Locator("#navbar-probe.spark-section-revealed").WaitForAsync(new() { State = WaitForSelectorState.Attached, Timeout = Timeout });

            var deadline = DateTime.UtcNow.AddSeconds(5);
            while (true)
            {
                var at = await page.EvaluateAsync<double[]>(
                    """
                    bar => {
                      const top = document.querySelector(bar).getBoundingClientRect().bottom;
                      const actionbar = document.querySelector('spark-query-list .spark-actionbar').getBoundingClientRect();
                      const probe = document.getElementById('navbar-probe').getBoundingClientRect();
                      return [top, actionbar.top, actionbar.bottom, probe.top, innerHeight, scrollY, document.getElementById('spark-main').scrollTop];
                    }
                    """, Bar);
                var (barBottom, actionTop, actionBottom, probeTop, screen, windowScroll, mainScroll) = (at[0], at[1], at[2], at[3], at[4], at[5], at[6]);
                var settled = Math.Abs(actionTop - barBottom) < 1 && probeTop >= actionBottom - 0.5 && probeTop < screen;
                if (settled)
                {
                    windowScroll.Should().BeGreaterThan(0, "under the navbar the window is the scroller");
                    mainScroll.Should().Be(0, "#spark-main does not scroll under the navbar");
                    break;
                }
                if (DateTime.UtcNow > deadline)
                    false.Should().BeTrue(
                        $"the action bar should rest at the bar's bottom ({barBottom} px) and the probe below it: action bar {actionTop}–{actionBottom} px, probe at {probeTop} px of {screen}");
                await Task.Delay(100);
            }

            // Back to the top the way a user goes: the scroller holds the section in place while the page settles, and
            // only user input (a wheel, a touch, a press, a key) ends that early. A scripted scrollTo would be undone.
            await page.Mouse.MoveAsync(640, 300);
            await page.Mouse.WheelAsync(0, -100_000);
            await page.WaitForFunctionAsync("() => scrollY === 0", null, new() { Timeout = 10_000 });
            var skip = page.Locator("spark-navbar .spark-skip-link");
            await skip.FocusAsync();
            (await skip.EvaluateAsync<double>("e => e.getBoundingClientRect().top")).Should().BeGreaterThanOrEqualTo(0, "the focused skip link shows on screen");
            await page.Keyboard.PressAsync("Enter");
            await page.WaitForFunctionAsync("() => document.activeElement?.id === 'spark-main'", null, new() { Timeout = 10_000 });
            var edges = await page.EvaluateAsync<double[]>(
                "bar => [document.querySelector(bar).getBoundingClientRect().bottom, document.getElementById('spark-main').getBoundingClientRect().top]", Bar);
            (edges[1] >= edges[0] - 0.5).Should().BeTrue($"the skip link's target starts at {edges[1]} px, under a bar that ends at {edges[0]} px");
        });
    }

    private static async Task<double> CollapseHeightAsync(IPage page)
        => await page.EvaluateAsync<double>("() => document.querySelector('spark-navbar .navbar-collapse').getBoundingClientRect().height");

    private static async Task ExpectNoSidewaysScrollAsync(IPage page, int width)
    {
        var sizes = await page.EvaluateAsync<double[]>(
            """
            () => {
              const collapse = document.querySelector('spark-navbar .navbar-collapse');
              return [document.documentElement.scrollWidth, document.documentElement.clientWidth, collapse.scrollWidth, collapse.clientWidth];
            }
            """);
        (sizes[0] <= sizes[1]).Should().BeTrue($"at {width} px the page scrolls sideways: {sizes[0]} px wide in {sizes[1]}");
        (sizes[2] <= sizes[3] + 1).Should().BeTrue($"at {width} px the menu scrolls sideways: {sizes[2]} px wide in {sizes[3]}");
    }

    /// <summary>Runs <paramref name="body"/> on a fresh page of the given size, signed in as the admin.</summary>
    private async Task WithPageAsync(int width, int height, Func<IPage, Task> body)
    {
        var host = _fixture.Host;
        var context = await _fixture.Browser.NewContextAsync(new BrowserNewContextOptions
        {
            IgnoreHTTPSErrors = true,
            BaseURL = host.FleetUrl,
            ViewportSize = new ViewportSize { Width = width, Height = height },
            // Instant scrolls: the scroller follows prefers-reduced-motion, and a smooth scroll is not what is measured.
            ReducedMotion = ReducedMotion.Reduce,
        });
        try
        {
            var page = await context.NewPageAsync();
            await BrowserSignIn.SignInAsync(page, host.FleetUrl, host.AdminEmailAddress, host.AdminPass);
            await body(page);
        }
        finally
        {
            await context.CloseAsync();
        }
    }
}
