using Microsoft.Playwright;

namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// A click on an in-app link, then a wait for the address it should lead to. When the address never comes, the
/// failure says what the page did instead (#755, #769): the address now, and every address change and navigation
/// event from the click on. A passing run costs nothing extra.
/// </summary>
/// <remarks>
/// The router's own events are not reachable from outside a production bundle. The browser shows the same story:
/// the router pushes or replaces an address through <c>history.pushState</c> and <c>history.replaceState</c>, and
/// Chromium's Navigation API reports <c>navigate</c>, <c>navigatesuccess</c> and <c>navigateerror</c>. Read the log
/// this way:
/// <list type="bullet">
/// <item>the detail page's own address, from a <c>replaceState</c> after the click: a page that was left wrote it back;</item>
/// <item>no entry at all: the click did not start a navigation;</item>
/// <item>a <c>navigateerror</c> or a second <c>pushState</c>: something took the navigation over.</item>
/// </list>
/// Never put cookies, storage or request headers in this log: it ends up in CI output.
/// </remarks>
public static class ClickNavigation
{
    private const string Install = """
        () => {
          const log = [];
          const t0 = performance.now();
          const note = what => log.push(Math.round(performance.now() - t0) + ' ms ' + what + ' ' + location.pathname + location.search);
          for (const name of ['pushState', 'replaceState']) {
            const original = history[name];
            history[name] = function (state, title, url) {
              note(name + ' ' + String(url));
              return original.apply(this, arguments);
            };
          }
          window.addEventListener('popstate', () => note('popstate'));
          if (window.navigation) {
            for (const name of ['navigate', 'navigatesuccess', 'navigateerror'])
              window.navigation.addEventListener(name, () => note(name));
          }
          window.__sparkClickLog = log;
          note('click');
        }
        """;

    /// <summary>Clicks <paramref name="link"/> and waits until the address satisfies <paramref name="expected"/>.</summary>
    /// <remarks>
    /// The address is polled, not awaited through <c>WaitForURLAsync</c>. That method checks the address once and then
    /// waits for the next navigation event, so a same-document navigation whose event lands between the check and the
    /// subscription is never seen: PR #867's run 49963343308 (FleetNavbarTests) logged <c>navigatesuccess /query/cars</c>
    /// 133 ms after the click and the page was at <c>/query/cars</c>, yet the wait ran its full 20 s.
    /// </remarks>
    public static async Task ClickAndWaitForUrlAsync(this IPage page, ILocator link, Func<string, bool> expected, float timeout)
    {
        await page.EvaluateAsync(Install);
        await link.ClickAsync(new() { Timeout = timeout });
        var deadline = DateTime.UtcNow.AddMilliseconds(timeout);
        while (!expected(page.Url))
        {
            if (DateTime.UtcNow >= deadline)
            {
                var log = await ReadLogAsync(page);
                throw new TimeoutException(
                    $"The click did not lead to the expected address within {timeout} ms. The address now: {page.Url}. "
                    + $"From the click on:{Environment.NewLine}{log}");
            }
            await Task.Delay(50);
        }
        // A link to another document waits for it as WaitForURLAsync did; an in-app one is loaded already.
        var left = Math.Max(1, (deadline - DateTime.UtcNow).TotalMilliseconds);
        await page.WaitForLoadStateAsync(LoadState.Load, new() { Timeout = (float)left });
    }

    private static async Task<string> ReadLogAsync(IPage page)
    {
        try
        {
            var entries = await page.EvaluateAsync<string[]>("() => window.__sparkClickLog ?? []");
            return entries.Length == 0 ? "(nothing)" : string.Join(Environment.NewLine, entries);
        }
        catch (PlaywrightException ex)
        {
            return "(the log could not be read: " + ex.Message.Split('\n')[0] + ")";
        }
    }
}
