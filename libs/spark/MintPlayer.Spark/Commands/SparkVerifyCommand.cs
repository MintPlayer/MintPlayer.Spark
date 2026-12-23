using Microsoft.Extensions.Hosting;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Commands;
using MintPlayer.Spark.Extensions;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Commands;

/// <summary>
/// <c>--spark-verify</c> (#912, D19): the one command a pipeline runs. The model and the security baseline against their committed
/// files, then every registered <see cref="SparkCheck"/> that needs no database. It goes on after a failure, so one run reports
/// every problem. <c>--spark-verify-rules</c> runs the check of the access rules alone.
/// </summary>
internal sealed partial class SparkVerifyCommand : ISparkCommand
{
    internal const string Flag = "--spark-verify";
    internal const string RulesFlag = "--spark-verify-rules";

    /// <summary>A file that cannot be read: nothing can be said about what it means, so this outranks a failed check.</summary>
    private const int ExitMisconfigured = 2;
    private const int ExitProblems = 3;

    [Inject] private readonly SparkServiceRegistrations registrations;
    [Inject] private readonly IHostEnvironment environment;
    [Inject] private readonly IServiceProvider provider;

    public Task<int> RunAsync(IReadOnlyList<string> args, CancellationToken cancellationToken)
    {
        var exitCode = 0;
        var rulesOnly = args.Contains(RulesFlag);
        if (!rulesOnly)
        {
            var host = new SparkCommandHost(registrations.Services, environment, provider);
            Report("model", () => SparkCoreCommands.ExitCodeOf(() =>
                SparkDevelopmentExtensions.RunModelCommands(host, [SparkDevelopmentExtensions.VerifyFlag])));
            Report("security baseline", () => SparkCoreCommands.ExitCodeOf(() =>
                SparkSecurityVerificationExtensions.RunSecurityPosture(host, [SparkSecurityVerificationExtensions.VerifyFlag])));
        }

        foreach (var check in SparkChecks.Of(provider).Where(check => !rulesOnly || check.Name == SparkChecks.AccessRules))
        {
            if (check.NeedsDatabase)
                Console.WriteLine($"{check.Name}: skipped, it needs the database. Startup runs it.");
            else
                Report(check.Name, () => ProblemsOf(check));
        }
        return Task.FromResult(exitCode);

        void Report(string name, Func<int> run)
        {
            int result;
            try
            {
                result = run();
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // A loader refuses a file in its own words. The checks after it still run.
                Console.Error.WriteLine($"Spark: {ex.Message}");
                result = ExitMisconfigured;
            }
            Console.WriteLine($"{name}: {(result == 0 ? "ok" : "FAILED")}");
            exitCode = Worse(exitCode, result);
        }
    }

    private int ProblemsOf(SparkCheck check)
    {
        var problems = check.Problems(provider);
        foreach (var problem in problems)
            Console.Error.WriteLine($"  - {problem}");
        return problems.Count == 0 ? 0 : ExitProblems;
    }

    internal static int Worse(int left, int right)
        => left == ExitMisconfigured || right == ExitMisconfigured ? ExitMisconfigured : Math.Max(left, right);
}
