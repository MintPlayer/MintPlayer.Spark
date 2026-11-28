using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using MintPlayer.Spark.Services;
using NSubstitute;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// The model lookups by CLR type and by name run once per mapped row and per nested object (<c>EntityMapper</c>), so
/// they are dictionary hits that allocate nothing (#701 M1). They used to be <c>FirstOrDefault</c> scans over every
/// type, with a new predicate and a boxed enumerator on each call. The dictionaries keep the scan's answer for a
/// duplicate: the first type in model order.
/// </summary>
public sealed class ModelLoaderLookupTests : IDisposable
{
    private readonly string _tempDir;
    private readonly IHostEnvironment _hostEnv = Substitute.For<IHostEnvironment>();
    private readonly TranslationsLoader _translations;

    public ModelLoaderLookupTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), "spark-model-lookup-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path.Combine(_tempDir, "App_Data", "Model"));
        _hostEnv.ContentRootPath.Returns(_tempDir);
        _translations = TranslationsLoader.For(_hostEnv, []);
    }

    public void Dispose()
    {
        _translations.Dispose();
        try { if (Directory.Exists(_tempDir)) Directory.Delete(_tempDir, recursive: true); } catch { /* watcher locks — best-effort */ }
    }

    private void WriteModel(string fileName, string id, string name, string clrType)
        => File.WriteAllText(
            Path.Combine(_tempDir, "App_Data", "Model", fileName),
            $$"""{ "persistentObject": { "id": "{{id}}", "name": "{{name}}", "clrType": "{{clrType}}", "attributes": [] }, "queries": [] }""");

    private ModelLoader CreateLoader() => new(ModelSource.For(_hostEnv, []), _translations, NullLogger<ModelLoader>.Instance);

    [Fact]
    public void A_shared_clr_type_resolves_to_the_first_type_in_model_order()
    {
        WriteModel("CarA.json", "11111111-1111-1111-1111-111111111111", "CarA", "Demo.Car");
        WriteModel("CarB.json", "22222222-2222-2222-2222-222222222222", "CarB", "Demo.Car");
        using var loader = CreateLoader();

        var first = loader.GetEntityTypes().First(type => type.ClrType == "Demo.Car");

        loader.GetEntityTypeByClrType("Demo.Car").Should().BeSameAs(first);
    }

    [Fact]
    public void A_name_resolves_case_insensitively()
    {
        WriteModel("Car.json", "11111111-1111-1111-1111-111111111111", "Car", "Demo.Car");
        using var loader = CreateLoader();

        loader.GetEntityTypeByName("cAR")!.ClrType.Should().Be("Demo.Car");
        loader.GetEntityTypeByName("Bike").Should().BeNull();
        loader.GetEntityTypeByClrType("Demo.Bike").Should().BeNull();
    }

    [Fact]
    public void A_lookup_hit_allocates_nothing()
    {
        WriteModel("Car.json", "11111111-1111-1111-1111-111111111111", "Car", "Demo.Car");
        WriteModel("Bike.json", "22222222-2222-2222-2222-222222222222", "Bike", "Demo.Bike");
        using var loader = CreateLoader();
        var id = Guid.Parse("22222222-2222-2222-2222-222222222222");

        // One unmeasured round loads the model and runs each path once.
        Lookup();
        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < 100; i++)
            Lookup();
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;

        allocated.Should().Be(0, "the lookups run once per mapped row and nested object, so a hit must not allocate");

        void Lookup()
        {
            loader.GetEntityTypeByClrType("Demo.Bike");
            loader.GetEntityTypeByName("Bike");
            loader.GetEntityType(id);
        }
    }
}
