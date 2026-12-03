using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// What Mercator's browser tests share: the screens they run at, a browser context per page (closed after the test), a
/// new user per test, and running an action from the list's action bar.
/// </summary>
public abstract class MercatorBrowserTest : IAsyncLifetime
{
    // The import, the upload and the first frame run in the browser, WebGL in software.
    protected const int Timeout = 60_000;

    /// <summary>A screen to test at: its size in CSS pixels, its pixel ratio, and whether it is touched.</summary>
    public sealed record Device(int Width, int Height, float Scale, bool Touch);

    protected static readonly Dictionary<string, Device> Devices = new()
    {
        ["desktop"] = new(1280, 800, 1, Touch: false),
        ["tablet"] = new(820, 1180, 2, Touch: true),
        ["phone"] = new(390, 844, 3, Touch: true),
    };

    /// <summary>A new user, signed in on a page of their own.</summary>
    protected sealed record SignedIn(IPage Page, string UserId, string Email, string Password);

    private readonly List<IBrowserContext> _contexts = [];

    protected MercatorBrowserTest(MercatorE2ECollectionFixture fixture) => Fixture = fixture;

    protected MercatorE2ECollectionFixture Fixture { get; }

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        foreach (var context in _contexts) await context.CloseAsync();
    }

    protected static FilePayload LineFile() => new()
    {
        Name = "line.dxf",
        MimeType = "application/dxf",
        Buffer = MercatorTestHost.LineDrawing(),
    };

    protected async Task<IPage> NewPageAsync(Device device)
    {
        var context = await Fixture.Browser.NewContextAsync(new BrowserNewContextOptions
        {
            IgnoreHTTPSErrors = true,
            BaseURL = Fixture.Host.AppUrl,
            ViewportSize = new ViewportSize
            {
                Width = device.Width,
                Height = device.Height,
            },
            DeviceScaleFactor = device.Scale,
            HasTouch = device.Touch,
            IsMobile = device.Touch,
        });
        _contexts.Add(context);
        return await context.NewPageAsync();
    }

    /// <summary>A page signed in as a new user of its own, so each test starts with an empty list.</summary>
    protected async Task<SignedIn> SignInNewUserAsync(Device device, string name)
    {
        var email = $"{name}-{Guid.NewGuid():N}@e2e.local";
        var password = $"Aa1!{Guid.NewGuid():N}";
        var userId = await Fixture.Host.SeedUserAsync(email, password, groupName: null);
        var page = await NewPageAsync(device);
        await BrowserSignIn.SignInAsync(page, Fixture.Host.AppUrl, email, password);
        return new SignedIn(page, userId, email, password);
    }

    protected async Task<IPage> SignedInPageAsync(Device device, string name) => (await SignInNewUserAsync(device, name)).Page;

    /// <summary>Runs a list action: from the action bar, or from its "More" menu on a narrow screen.</summary>
    protected static async Task RunActionAsync(IPage page, string action)
    {
        var button = page.Locator($".spark-actionbar [data-action='{action}']").Filter(new() { Visible = true });
        var more = page.Locator(".spark-actionbar .priority-nav-more-label").Filter(new() { Visible = true });
        await button.Or(more).First.WaitForAsync(new() { Timeout = Timeout });
        if (!await button.First.IsVisibleAsync()) await more.First.ClickAsync();
        await button.First.ClickAsync();
    }
}
