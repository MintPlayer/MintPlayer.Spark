using Microsoft.Extensions.Configuration;
using MintPlayer.Spark.Replication;

namespace MintPlayer.Spark.Tests.Replication;

/// <summary>
/// How <c>Spark:Replication</c> binds. The registry's store is code (<see cref="SparkReplicationOptions.UseRegistry"/>),
/// so what configuration carries is the module's identity and the timings of #766.
/// </summary>
public class SparkReplicationOptionsBindingTests
{
    private static SparkReplicationOptions Bind(params (string Key, string Value)[] settings)
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(settings.Select(s => new KeyValuePair<string, string?>(s.Key, s.Value)))
            .Build();

        var options = new SparkReplicationOptions { ModuleName = "Test", ModuleUrl = "https://localhost" };
        configuration.GetSection("Spark:Replication").Bind(options);
        return options;
    }

    [Fact]
    public void Identity_and_timings_bind_from_the_section()
    {
        var options = Bind(
            ("Spark:Replication:ModuleName", "HR"),
            ("Spark:Replication:ModuleUrl", "https://localhost:5999"),
            ("Spark:Replication:AllowEtl", "false"),
            ("Spark:Replication:ReconcileInterval", "00:15:00"),
            ("Spark:Replication:FeedCheckInterval", "00:00:05"));

        options.ModuleName.Should().Be("HR");
        options.ModuleUrl.Should().Be("https://localhost:5999");
        options.AllowEtl.Should().BeFalse();
        options.ReconcileInterval.Should().Be(TimeSpan.FromMinutes(15));
        options.FeedCheckInterval.Should().Be(TimeSpan.FromSeconds(5));
    }

    [Fact]
    public void Unconfigured_timings_keep_the_documented_defaults()
    {
        var options = Bind(("Spark:Replication:ModuleName", "Test"));

        options.AllowEtl.Should().BeTrue("ETL is used wherever the stores and the licence allow it (D13)");
        options.ReconcileInterval.Should().Be(TimeSpan.FromHours(1), "D8: hourly by default");
        options.EtlUnhealthyBeforeSwitch.Should().BeLessThan(options.EtlHealthyBeforeSwitch,
            "R7: falling back is quicker than switching back, so a flapping task settles on HTTP");
    }

    [Fact]
    public void A_registry_section_in_configuration_does_not_trip_the_binder()
    {
        // The apps keep the registry's location under Spark:Replication:Registry and bind it in UseRegistry themselves.
        var act = () => Bind(
            ("Spark:Replication:Registry:Urls:0", "http://127.0.0.1:9999"),
            ("Spark:Replication:Registry:Database", "SparkModules"));

        act.Should().NotThrow();
    }
}
