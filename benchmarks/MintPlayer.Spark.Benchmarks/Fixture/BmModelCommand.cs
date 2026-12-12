using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Commands;

namespace MintPlayer.Spark.Benchmarks.Fixture;

/// <summary>
/// Spark's commands for the fixture, run the way an application runs them (<c>RunSparkCommandIfRequestedAsync</c>), with
/// the project directory as the content root. <c>--spark-synchronize-model</c> therefore writes the fixture's
/// <c>App_Data</c> from <see cref="BmContext"/>, exactly as it writes an application's.
/// </summary>
internal static class BmModelCommand
{
    public static async Task<int> RunAsync(string[] args)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            Args = args,
            ContentRootPath = ProjectDirectory(),
            EnvironmentName = Environments.Development,
        });
        builder.Services.AddSpark(builder.Configuration, spark =>
        {
            spark.UseInMemory();
            spark.UseContext<BmContext>();
        });

        await using var app = builder.Build();
        if (!await app.RunSparkCommandIfRequestedAsync(args))
        {
            Console.Error.WriteLine("No Spark command in the arguments; try --spark-synchronize-model.");
            return 2;
        }
        return Environment.ExitCode;
    }

    /// <summary>The source directory of this project, found from the build output by its project file.</summary>
    private static string ProjectDirectory()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            if (File.Exists(Path.Combine(directory.FullName, "MintPlayer.Spark.Benchmarks.csproj")))
                return directory.FullName;
        }
        throw new InvalidOperationException($"No MintPlayer.Spark.Benchmarks.csproj above {AppContext.BaseDirectory}.");
    }
}
