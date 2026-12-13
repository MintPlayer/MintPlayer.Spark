using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;

namespace MintPlayer.Spark.Relational.Model;

/// <summary>
/// What EF's model cache goes by (<see cref="SparkModelCacheKeyFactory"/>): stores whose models are made of the same parts
/// have the same identity, so a process builds that EF model, renders its views and compiles each of its queries once.
/// </summary>
/// <remarks>
/// <para>
/// An app has one store, so it never notices. A test process has a store per test: with the store itself as the key,
/// every test built CodeCoverage's model of 79 tables three times over (to render the views, to run, and to migrate) and
/// compiled its own queries, which was most of a test's time on PostgreSQL.
/// </para>
/// <para>
/// The parts are everything <see cref="SparkDbContext"/> maps by: the dialect, the tables with their keys and stored
/// types, the attribute ids and the views. The rest follows from the types. An app's <c>ConfigureModel</c> hooks cannot be
/// compared, so a store with hooks has an identity of its own.
/// </para>
/// </remarks>
internal sealed class SparkModelIdentity
{
    private static readonly ConcurrentDictionary<Parts, SparkModelIdentity> Known = new();

    private SparkModelIdentity() { }

    /// <summary>The views' SQL, once a store of this identity has rendered it with no context options of its own.</summary>
    public IReadOnlyDictionary<string, SparkViewSql>? RenderedViews { get; set; }

    public static SparkModelIdentity Of(
        SparkRelationalModel model, SparkRelationalDialect dialect, IReadOnlyList<Action<ModelBuilder>> configureModel,
        Func<Type, string, Guid?> attributeId)
        => configureModel.Count > 0
            ? new SparkModelIdentity()
            : Known.GetOrAdd(new Parts(PartsOf(model, dialect, attributeId)), static _ => new SparkModelIdentity());

    private static IEnumerable<object?> PartsOf(SparkRelationalModel model, SparkRelationalDialect dialect, Func<Type, string, Guid?> attributeId)
    {
        // A dialect has no state of its own: SparkRelationalDialect.Register keeps one per EF provider too.
        yield return dialect.GetType();
        foreach (var table in model.Tables)
        {
            yield return table.Name;
            yield return table.Key;
            yield return table.Derived.Count;
            foreach (var type in table.Derived.Prepend(table.Root))
            {
                yield return type;
                foreach (var property in SparkRelationalModel.DeclaredStoredProperties(type))
                    yield return attributeId(type, property.Name);
            }
        }
        // The name is the view's to choose; its map is a constant of its type (RelationalViewRenderer refuses a variable).
        foreach (var view in model.Views)
        {
            yield return view.GetType();
            yield return view.Name;
        }
    }

    /// <summary>The parts in order, compared by value.</summary>
    private sealed class Parts : IEquatable<Parts>
    {
        private readonly object?[] values;
        private readonly int hash;

        public Parts(IEnumerable<object?> parts)
        {
            values = [.. parts];
            var code = new HashCode();
            foreach (var value in values)
                code.Add(value);
            hash = code.ToHashCode();
        }

        public bool Equals(Parts? other) => other is not null && hash == other.hash && values.AsSpan().SequenceEqual(other.values);

        public override bool Equals(object? obj) => Equals(obj as Parts);

        public override int GetHashCode() => hash;
    }
}
