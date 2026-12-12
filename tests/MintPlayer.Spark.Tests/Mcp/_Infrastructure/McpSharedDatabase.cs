using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;

namespace MintPlayer.Spark.Tests.Mcp._Infrastructure;

/// <summary>
/// The MCP classes' shared database, on the assembly's database type (#777). The rows the tests seed before a host
/// starts are declared, so every store maps them; what a host writes, the test reads through that host.
/// </summary>
public class McpSharedDatabase : SparkSharedDatabase
{
    protected override void ConfigureServices(IServiceCollection services) => services
        .AddSparkStoredType<GuardedDoc>()
        .AddSparkStoredType<FilteredDoc>();
}
