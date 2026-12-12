using System.Text.Json;

namespace MintPlayer.Spark.Benchmarks.Fixture;

/// <summary>
/// The fixture's model: the files <c>--spark-synchronize-model</c> wrote into <c>App_Data/Model</c> (see README.md),
/// copied to the build output. Read the way Spark's own model commands read them (case-insensitive names).
/// </summary>
public static class BmModel
{
    private static readonly Lazy<EntityTypeFile[]> Files = new(Load);

    public static EntityTypeFile[] All() => Files.Value;

    public static Guid OrderTypeId => TypeNamed(nameof(BmOrder)).Id;

    public static Guid OrdersQueryId => Files.Value
        .SelectMany(file => file.Queries)
        .Single(query => query.Source == $"Database.{nameof(BmContext.Orders)}")
        .Id;

    private static EntityTypeDefinition TypeNamed(string name) => Files.Value
        .Select(file => file.PersistentObject)
        .Single(type => type.Name == name);

    private static EntityTypeFile[] Load()
    {
        var directory = Path.Combine(AppContext.BaseDirectory, "App_Data", "Model");
        var options = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
        var files = Directory.GetFiles(directory, "*.json")
            .Order(StringComparer.Ordinal)
            .Select(path => JsonSerializer.Deserialize<EntityTypeFile>(File.ReadAllText(path), options)
                ?? throw new InvalidOperationException($"{path} holds no model."))
            .ToArray();
        return files.Length > 0
            ? files
            : throw new InvalidOperationException($"No model in {directory}; run the benchmark with --spark-synchronize-model.");
    }
}
