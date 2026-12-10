namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// Installs Chromium once per test process: on a developer's machine with its system packages, on CI without.
/// </summary>
/// <remarks>
/// <para>
/// The Fleet and QnA collections initialise in parallel, and each used to run
/// <c>playwright install chromium --with-deps</c> itself. On a Linux runner both then call
/// <c>apt-get</c> at once and the second fails on <c>/var/lib/apt/lists/lock</c> (exit code 1),
/// failing every test of that collection at fixture start — measured on PR #461's first CI run.
/// One shared task serialises them: the second caller awaits the first install.
/// </para>
/// <para>
/// On CI (<c>CI</c> set) it installs the browser only, as the workflow's Playwright action does
/// (<c>.github/actions/playwright/action.yml</c>, which says why): <c>--with-deps</c> runs apt-get against the runner's
/// Ubuntu mirror, every library Chromium needs is already on the image, and when the mirror fails the install fails
/// with it. On PR #820 it failed in two seconds, exit code 1, and took every test of shard 2/2 with it (119 of 127).
/// A missing library still fails loudly: Chromium refuses to start with "Host system is missing dependencies".
/// </para>
/// </remarks>
internal static class PlaywrightInstall
{
    private static readonly string[] Arguments = Environment.GetEnvironmentVariable("CI") is { Length: > 0 }
        ? ["install", "chromium"]
        : ["install", "chromium", "--with-deps"];

    private static readonly Lazy<Task<int>> Install = new(
        () => Task.Run(() => Microsoft.Playwright.Program.Main(Arguments)),
        LazyThreadSafetyMode.ExecutionAndPublication);

    public static async Task EnsureAsync()
    {
        var exitCode = await Install.Value;
        if (exitCode != 0)
            throw new InvalidOperationException($"Playwright install failed with exit code {exitCode}");
    }
}
