using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text.Json;
using Microsoft.Playwright;

namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// Reads V8's coverage of the pages a browser test opens, and of their web workers, so CI can report which TypeScript
/// ran in the browser (<c>docs/mercator_leftovers_PRD.md</c> D26). Opt in with <c>SPARK_E2E_BROWSER_COVERAGE=true</c>:
/// one of CI's E2E jobs sets it, because a test then takes 14 to 16 % longer (S3); a local run does not. Off, nothing here runs.
/// </summary>
/// <remarks>
/// <para>
/// One <see cref="Recorder"/> per browser context. It opens a CDP session on each page, starts precise coverage
/// (call counts, per block), and asks Chromium to pause each new worker until the recorder has started coverage in it
/// too (<c>Target.setAutoAttach</c> with <c>waitForDebuggerOnStart</c>; the older, unflattened form, which a second
/// session can use beside Playwright's own). Each reading is written as a JSON file in <see cref="CapturesDirectory"/>.
/// </para>
/// <para>
/// A worker that the page terminates takes its counts with it, and <c>takePreciseCoverage</c> resets the counters, so
/// the workers are read every <see cref="PollInterval"/> and once more when the test ends. The readings add up in
/// <c>tools/browser-coverage.mjs</c>, which also maps them through the build's source maps and counts what never ran
/// as not covered: V8 leaves out scripts that never loaded and functions that never compiled.
/// </para>
/// </remarks>
public static class BrowserCoverage
{
    public static bool Enabled => string.Equals(Environment.GetEnvironmentVariable("SPARK_E2E_BROWSER_COVERAGE"), "true", StringComparison.OrdinalIgnoreCase)
        || Environment.GetEnvironmentVariable("SPARK_E2E_BROWSER_COVERAGE") == "1";

    public static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(1);

    /// <summary>The raw readings of this test process. In the temp folder: only the report is kept.</summary>
    public static string CapturesDirectory { get; } = Path.Combine(Path.GetTempPath(), $"spark-browser-coverage-{Environment.ProcessId}");

    private static int _next;

    internal static void Write(string json)
    {
        Directory.CreateDirectory(CapturesDirectory);
        File.WriteAllText(Path.Combine(CapturesDirectory, $"{Interlocked.Increment(ref _next):D6}.json"), json);
    }

    /// <summary>
    /// Turns the readings into <c>coverage/mercator-browser-{time}/coverage.cobertura.xml</c> in the E2E project, which CI
    /// uploads with the other reports, and deletes them. Does nothing when nothing was read. A failing tool fails the run.
    /// </summary>
    public static async Task WriteReportAsync(string repoRoot, string distDirectory, string slug)
    {
        if (!Enabled || !Directory.Exists(CapturesDirectory)) return;
        try
        {
            var report = Path.Combine(repoRoot, "tests", "MintPlayer.Spark.E2E.Tests", "coverage", $"{slug}-browser-{DateTime.UtcNow:yyyyMMdd-HHmmss}", "coverage.cobertura.xml");
            var psi = new ProcessStartInfo("node")
            {
                WorkingDirectory = repoRoot,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            foreach (var argument in new[] { Path.Combine(repoRoot, "tools", "browser-coverage.mjs"), "--dist", distDirectory, "--captures", CapturesDirectory, "--out", report })
                psi.ArgumentList.Add(argument);
            using var process = Process.Start(psi)!;
            var output = process.StandardOutput.ReadToEndAsync();
            var errors = process.StandardError.ReadToEndAsync();
            await process.WaitForExitAsync();
            Console.Error.WriteLine($"[BrowserCoverage] {(await output).Trim()}");
            if (process.ExitCode != 0)
                throw new InvalidOperationException($"tools/browser-coverage.mjs failed (exit {process.ExitCode}): {await errors}");
        }
        finally
        {
            try { Directory.Delete(CapturesDirectory, recursive: true); } catch (IOException) { }
        }
    }

    /// <summary>Starts reading the coverage of every page of <paramref name="context"/>.</summary>
    public sealed class Recorder
    {
        private readonly ConcurrentDictionary<IPage, Lazy<Task<PageReader>>> _pages = new();
        private readonly CancellationTokenSource _stop = new();
        private Task? _poller;

        public Recorder(IBrowserContext context)
        {
            context.Page += (_, page) => _ = AttachAsync(page);
        }

        /// <summary>Attaches to <paramref name="page"/> once; call it before the page's first navigation.</summary>
        public async Task AttachAsync(IPage page)
        {
            var reader = _pages.GetOrAdd(page, p => new Lazy<Task<PageReader>>(() => PageReader.StartAsync(p)));
            try
            {
                await reader.Value;
            }
            catch (PlaywrightException)
            {
                // A page that is already gone has nothing to read.
            }
            _poller ??= PollAsync();
        }

        private async Task PollAsync()
        {
            while (!_stop.IsCancellationRequested)
            {
                try { await Task.Delay(PollInterval, _stop.Token); } catch (OperationCanceledException) { return; }
                foreach (var lazy in _pages.Values.ToArray())
                {
                    if (lazy.IsValueCreated && lazy.Value.IsCompletedSuccessfully) await lazy.Value.Result.ReadWorkersAsync();
                }
            }
        }

        /// <summary>The last reading of every page and worker, before the context closes.</summary>
        public async Task StopAsync()
        {
            _stop.Cancel();
            if (_poller is not null) await _poller;
            foreach (var lazy in _pages.Values.ToArray())
            {
                if (lazy.IsValueCreated && lazy.Value.IsCompletedSuccessfully) await lazy.Value.Result.ReadAllAsync();
            }
        }
    }

    private sealed class PageReader
    {
        private readonly ICDPSession _session;
        private readonly ConcurrentDictionary<string, bool> _workers = new();
        private readonly ConcurrentDictionary<int, TaskCompletionSource<JsonElement?>> _answers = new();
        private int _id;

        private PageReader(ICDPSession session) => _session = session;

        public static async Task<PageReader> StartAsync(IPage page)
        {
            var reader = new PageReader(await page.Context.NewCDPSessionAsync(page));
            reader._session.Event("Target.attachedToTarget").OnEvent += (_, e) => _ = reader.OnWorkerAsync(e!.Value);
            reader._session.Event("Target.detachedFromTarget").OnEvent += (_, e) => reader.Forget(e!.Value.GetProperty("sessionId").GetString()!);
            reader._session.Event("Target.receivedMessageFromTarget").OnEvent += (_, e) => reader.OnMessage(e!.Value);
            await reader._session.SendAsync("Profiler.enable");
            await reader._session.SendAsync("Profiler.startPreciseCoverage", new() { ["callCount"] = true, ["detailed"] = true });
            await reader._session.SendAsync("Target.setAutoAttach", new() { ["autoAttach"] = true, ["waitForDebuggerOnStart"] = true, ["flatten"] = false });
            return reader;
        }

        private async Task OnWorkerAsync(JsonElement attached)
        {
            var id = attached.GetProperty("sessionId").GetString()!;
            try
            {
                if (attached.GetProperty("targetInfo").GetProperty("type").GetString() == "worker")
                {
                    await AskAsync(id, "Profiler.enable");
                    await AskAsync(id, "Profiler.startPreciseCoverage", new() { ["callCount"] = true, ["detailed"] = true });
                    _workers[id] = true;
                }
            }
            catch (Exception)
            {
                // Without coverage the worker still has to run.
            }
            finally
            {
                try { await AskAsync(id, "Runtime.runIfWaitingForDebugger"); } catch (Exception) { }
            }
        }

        private void Forget(string sessionId) => _workers.TryRemove(sessionId, out bool _);

        private void OnMessage(JsonElement received)
        {
            using var message = JsonDocument.Parse(received.GetProperty("message").GetString()!);
            if (!message.RootElement.TryGetProperty("id", out var id) || !_answers.TryRemove(id.GetInt32(), out var answer)) return;
            answer.TrySetResult(message.RootElement.TryGetProperty("result", out var result) ? result.Clone() : null);
        }

        private async Task<JsonElement?> AskAsync(string sessionId, string method, Dictionary<string, object>? parameters = null)
        {
            var id = Interlocked.Increment(ref _id);
            var answer = new TaskCompletionSource<JsonElement?>(TaskCreationOptions.RunContinuationsAsynchronously);
            _answers[id] = answer;
            await _session.SendAsync("Target.sendMessageToTarget", new()
            {
                ["sessionId"] = sessionId,
                ["message"] = JsonSerializer.Serialize(new { id, method, @params = parameters ?? [] }),
            });
            return await answer.Task.WaitAsync(TimeSpan.FromSeconds(10));
        }

        public async Task ReadWorkersAsync()
        {
            foreach (var worker in _workers.Keys.ToArray())
            {
                try
                {
                    var result = await AskAsync(worker, "Profiler.takePreciseCoverage");
                    if (result is not null) Write(result.Value.GetRawText());
                }
                catch (Exception)
                {
                    Forget(worker);
                }
            }
        }

        public async Task ReadAllAsync()
        {
            await ReadWorkersAsync();
            try
            {
                var page = await _session.SendAsync("Profiler.takePreciseCoverage");
                if (page is not null) Write(page.Value.GetRawText());
            }
            catch (PlaywrightException)
            {
                // The page closed first.
            }
        }
    }
}
