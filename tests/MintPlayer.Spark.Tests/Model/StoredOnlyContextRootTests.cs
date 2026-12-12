using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Model;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Tests.Builder;
using NSubstitute;

namespace MintPlayer.Spark.Tests.Model;

/// <summary>
/// A context root marked <see cref="IgnorePropertyAttribute"/> (#756 M8j): a collection the app stores that is no
/// persistent object, such as a queue's state or an outbox. It stays out of the Spark model, as an ignored property does,
/// and a store with a schema still creates its table, so the context lists every collection the app keeps.
/// </summary>
public class StoredOnlyContextRootTests : IDisposable
{
    private readonly string root = Path.Combine(Path.GetTempPath(), "spark-storedonly-" + Guid.NewGuid().ToString("N"));

    public StoredOnlyContextRootTests() => Directory.CreateDirectory(root);

    public void Dispose()
    {
        try { Directory.Delete(root, recursive: true); } catch (IOException) { }
        GC.SuppressFinalize(this);
    }

    private string Synchronize(Type contextType, string name)
    {
        var contentRoot = Path.Combine(root, name);
        Directory.CreateDirectory(contentRoot);
        var host = Substitute.For<IHostEnvironment>();
        host.ContentRootPath.Returns(contentRoot);
        new ModelSynchronizer(host, Substitute.For<IIndexCatalog>()).SynchronizeModels(contextType);
        return contentRoot;
    }

    [Fact]
    public void An_ignored_root_gets_no_model_file_and_leaves_the_models_fingerprint_as_it_was()
    {
        var without = Synchronize(typeof(HashProbeContext), "without");
        var with = Synchronize(typeof(StoredOnlyProbeContext), "with");

        Directory.GetFiles(with, "*.json", SearchOption.AllDirectories).Select(Path.GetFileName)
            .Should().NotContain(name => name!.Contains(nameof(StoredOnlyProbe)));
        var hashes = ModelHashFile.Read(with)!;
        var expected = ModelHashFile.Read(without)!;
        hashes.Entities.Keys.Should().BeEquivalentTo(expected.Entities.Keys);
        hashes.ContextRoots.Should().Be(expected.ContextRoots, "the model's roots are the same: the ignored one is none");
    }

    [Fact]
    public void An_ignored_roots_type_is_a_stored_type()
    {
        using var scratch = new ScratchContentRoot();
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            ContentRootPath = scratch.Path,
            EnvironmentName = Environments.Production,
        });
        builder.Services.AddSpark(spark => spark.UseContext<StoredOnlyProbeContext>());

        using var provider = builder.Services.BuildServiceProvider();
        provider.GetRequiredService<ISparkStoredTypes>().Types.Should().Contain(typeof(StoredOnlyProbe));
    }
}

/// <summary>A document the app stores that is no persistent object.</summary>
public sealed class StoredOnlyProbe
{
    public string? Id { get; set; }
    public string? State { get; set; }
    public HashProbeDetail? Detail { get; set; }
}

public sealed class StoredOnlyProbeContext : SparkContext
{
    public IQueryable<HashProbe> HashProbes => Session.Query<HashProbe>();

    /// <summary>Stored, but no persistent object.</summary>
    [IgnoreProperty]
    public IQueryable<StoredOnlyProbe> StoredOnlyProbes => Session.Query<StoredOnlyProbe>();
}
