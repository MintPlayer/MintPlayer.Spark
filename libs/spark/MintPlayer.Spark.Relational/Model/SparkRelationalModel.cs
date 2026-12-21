using System.Collections;
using System.Linq.Expressions;
using System.Reflection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Abstractions.Views;

namespace MintPlayer.Spark.Relational.Model;

/// <summary>How a table's key column holds the entity's id (#536 D23 rule 8).</summary>
public enum SparkKeyShape
{
    /// <summary>A <see cref="string"/> <c>Id</c> property: the whole id, as text.</summary>
    Text,

    /// <summary>A Guid-kind <see cref="Id{T}"/>: the key as <c>uniqueidentifier</c>/<c>uuid</c>.</summary>
    Guid,

    /// <summary>An Integer-kind <see cref="Id{T}"/>: the key as <c>bigint</c>.</summary>
    Integer,

    /// <summary>A Natural-kind <see cref="Id{T}"/>: the key (everything after the collection) as text.</summary>
    Natural,
}

/// <summary>One collection's table: the root type, its stored derived types (TPH) and its key.</summary>
public sealed class SparkTable
{
    internal SparkTable(Type root, string name, SparkKeyShape key)
    {
        Root = root;
        Name = name;
        Key = key;
        Prefix = name.ToLowerInvariant() + "/";
        IdProperty = root.GetProperty("Id", BindingFlags.Public | BindingFlags.Instance)!;
    }

    public Type Root { get; }

    /// <summary>The table name, which is the collection name.</summary>
    public string Name { get; }

    public SparkKeyShape Key { get; }

    /// <summary>The lowercase id prefix of a typed key, <c>"people/"</c> (D7).</summary>
    public string Prefix { get; }

    public PropertyInfo IdProperty { get; }

    public List<Type> Derived { get; } = [];

    /// <summary>
    /// The value the <c>Id</c> property holds for <paramref name="id"/>, or <see langword="null"/> when the text is not an
    /// id of this table: another collection's, or a key the column can't hold. Ids are lowered first (D7).
    /// </summary>
    public object? KeyValue(string? id)
    {
        if (string.IsNullOrEmpty(id))
            return null;
        var lowered = id.ToLowerInvariant();
        if (Key == SparkKeyShape.Text)
            return lowered;
        if (!lowered.StartsWith(Prefix, StringComparison.Ordinal) || lowered.Length == Prefix.Length)
            return null;
        var key = lowered[Prefix.Length..];
        var valid = Key switch
        {
            SparkKeyShape.Guid => System.Guid.TryParse(key, out _),
            SparkKeyShape.Integer => long.TryParse(key, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out _),
            _ => true,
        };
        return valid ? SparkIdValues.FromText(IdProperty.PropertyType, lowered) : null;
    }
}

/// <summary>A reference list (<c>List&lt;Id&lt;T&gt;&gt;</c>, or a <c>[Reference]</c> string list) as a join table (D26).</summary>
public sealed record SparkJoinTable(Type Owner, PropertyInfo Property, Type ElementType, SparkTable? Target, string Name);

/// <summary>
/// A view row member that holds its source's whole reference list (<c>Repositories = token.RepositoryIds</c>, #777). A
/// SQL view has no list column, so the member is no column of the view: the session reads it from the join table after
/// the query, by the row's id, as it reads an owner's list (D26). A query cannot filter on it.
/// </summary>
public sealed record SparkViewJoin(ISparkView View, PropertyInfo Member, SparkJoinTable Join);

/// <summary>
/// The relational shape of the stored types (#536 D1, D25, D26, D36): one table per collection, a TPH table for a
/// collection with stored derived types, join tables for reference lists. The EF model is built from it
/// (<see cref="SparkDbContext"/>).
/// </summary>
public sealed class SparkRelationalModel
{
    private readonly Dictionary<Type, SparkTable> byType = [];

    private SparkRelationalModel() { }

    public IReadOnlyList<SparkTable> Tables { get; private set; } = [];

    public IReadOnlyList<SparkJoinTable> Joins { get; private set; } = [];

    /// <summary>The neutral views (D32) the context maps to SQL views.</summary>
    public IReadOnlyList<ISparkView> Views { get; private set; } = [];

    /// <summary>The view row members read from a join table rather than from the view (<see cref="SparkViewJoin"/>).</summary>
    public IReadOnlyList<SparkViewJoin> ViewJoins { get; private set; } = [];

    /// <param name="storedTypes">The stored types (<see cref="ISparkStoredTypes"/>).</param>
    /// <param name="kindOf">The id kind of a type with an <see cref="Id{T}"/> key (<see cref="ISparkIds.KindOf"/>'s rule).</param>
    /// <param name="views">The neutral views to map.</param>
    public static SparkRelationalModel Build(IEnumerable<Type> storedTypes, Func<Type, SparkIdKind> kindOf, IEnumerable<ISparkView>? views = null)
    {
        var model = new SparkRelationalModel();
        var types = storedTypes.Distinct().ToList();
        var tables = new List<SparkTable>();

        foreach (var type in types.Where(t => !types.Any(other => other != t && other.IsAssignableFrom(t))).OrderBy(t => t.FullName, StringComparer.Ordinal))
        {
            var idProperty = type.GetProperty("Id", BindingFlags.Public | BindingFlags.Instance)
                ?? throw new InvalidOperationException($"Stored type {type.FullName} has no public Id property.");
            var shape = idProperty.PropertyType == typeof(string)
                ? SparkKeyShape.Text
                : SparkIdValues.IsId(idProperty.PropertyType)
                    ? kindOf(type) switch
                    {
                        SparkIdKind.Integer => SparkKeyShape.Integer,
                        SparkIdKind.Natural => SparkKeyShape.Natural,
                        _ => SparkKeyShape.Guid,
                    }
                    : throw new InvalidOperationException($"Stored type {type.FullName}: Id must be a string or an Id<{type.Name}>.");
            var table = new SparkTable(type, SparkCollectionNames.Of(type), shape);
            tables.Add(table);
            model.byType[type] = table;
        }

        // L1 (D7): two collections whose names are equal ignoring case are one table on SQL Server and one collection
        // on RavenDB.
        foreach (var clash in tables.GroupBy(t => t.Name, StringComparer.OrdinalIgnoreCase).Where(g => g.Count() > 1))
            throw new InvalidOperationException(
                $"Stored types {string.Join(" and ", clash.Select(t => t.Root.FullName))} map to the same collection '{clash.Key}'. Rename one of them.");

        foreach (var type in types.Where(t => !model.byType.ContainsKey(t)))
        {
            var table = tables.Where(t => t.Root.IsAssignableFrom(type)).OrderByDescending(t => Depth(t.Root)).First();
            table.Derived.Add(type);
            model.byType[type] = table;
        }

        model.Tables = tables;
        model.Joins = [.. types.SelectMany(t => JoinsOf(model, t))];
        model.Views = MapViews(model, views ?? [], out var unmapped);
        model.UnmappedViews = unmapped;
        model.ViewJoins = [.. model.Views.SelectMany(v => ViewJoinsOf(model, v))];
        return model;
    }

    /// <summary>
    /// The members of <paramref name="view"/>'s rows assigned a whole reference list of the map's source
    /// (<see cref="SparkViewJoin"/>). The row's id must be that source's (<c>Id = s.IdOf(token)</c>), since the list is
    /// read by it, and a reduced view has no such member: its rows are no source's.
    /// </summary>
    private static IEnumerable<SparkViewJoin> ViewJoinsOf(SparkRelationalModel model, ISparkView view)
    {
        var finder = new ViewJoinFinder(model, view.RowType);
        finder.Visit(view.Definition);
        foreach (var (member, join, source, id) in finder.Found)
        {
            if (view.ReduceDefinition is not null)
                throw new NotSupportedException(
                    $"View {view.Name}: {view.RowType.Name}.{member.Name} holds {join.Owner.Name}.{join.Property.Name}, a reference list, and the view reduces its rows. A reduced row holds no source's list on the relational providers.");
            if (id is not MethodCallExpression { Method.Name: nameof(ISparkViewSource.IdOf), Arguments: [var idSource] } || idSource != source)
                throw new NotSupportedException(
                    $"View {view.Name}: {view.RowType.Name}.{member.Name} holds {join.Owner.Name}.{join.Property.Name}, a reference list, which the relational providers read by the row's id: assign Id = s.IdOf({source.Name}) beside it.");
            yield return new SparkViewJoin(view, member, join);
        }
    }

    /// <summary>Finds the row initializer's bindings of a whole reference list (<c>Member = source.List</c>).</summary>
    private sealed class ViewJoinFinder(SparkRelationalModel model, Type row) : ExpressionVisitor
    {
        public List<(PropertyInfo Member, SparkJoinTable Join, ParameterExpression Source, Expression? Id)> Found { get; } = [];

        protected override Expression VisitMemberInit(MemberInitExpression node)
        {
            if (node.Type == row)
            {
                var id = node.Bindings.OfType<MemberAssignment>().FirstOrDefault(b => b.Member.Name == "Id")?.Expression;
                foreach (var binding in node.Bindings.OfType<MemberAssignment>())
                {
                    var value = binding.Expression is UnaryExpression { NodeType: ExpressionType.Convert } convert ? convert.Operand : binding.Expression;
                    if (binding.Member is PropertyInfo member
                        && value is MemberExpression { Member: PropertyInfo list, Expression: ParameterExpression source }
                        && model.Joins.FirstOrDefault(j => j.Property.Name == list.Name && j.Owner.IsAssignableFrom(source.Type)) is { } join)
                        Found.Add((member, join, source, id));
                }
            }
            return base.VisitMemberInit(node);
        }
    }

    /// <summary>
    /// The views declared over types that are not stored here (a module's view over a type this app doesn't keep), by
    /// view type, with the reason: they get no SQL view, and querying one says why.
    /// </summary>
    public IReadOnlyDictionary<Type, string> UnmappedViews { get; private set; } = new Dictionary<Type, string>();

    private static List<ISparkView> MapViews(SparkRelationalModel model, IEnumerable<ISparkView> views, out Dictionary<Type, string> unmapped)
    {
        unmapped = [];
        var mapped = new List<ISparkView>();
        foreach (var view in views.DistinctBy(v => v.GetType()))
        {
            if (view.ReadTypes.FirstOrDefault(t => model.TableOf(t) is null) is { } missing)
            {
                unmapped[view.GetType()] = $"View {view.Name} reads {missing.Name}, which this app does not store.";
                continue;
            }
            if (model.TableOf(view.RowType) is not null)
                throw new InvalidOperationException($"View {view.Name}: its row type {view.RowType.FullName} is a stored type. A view yields a row type of its own.");
            if (mapped.FirstOrDefault(v => v.RowType == view.RowType) is { } other)
                throw new InvalidOperationException($"Views {other.Name} and {view.Name} yield the same row type {view.RowType.Name}: a row type maps to one SQL view.");
            if (mapped.FirstOrDefault(v => string.Equals(v.Name, view.Name, StringComparison.OrdinalIgnoreCase)) is { } named)
                throw new InvalidOperationException($"Views {named.GetType().FullName} and {view.GetType().FullName} have the same name '{view.Name}'.");
            if (model.Tables.Any(t => string.Equals(t.Name, view.Name, StringComparison.OrdinalIgnoreCase))
                || model.Joins.Any(j => string.Equals(j.Name, view.Name, StringComparison.OrdinalIgnoreCase)))
                throw new InvalidOperationException($"View {view.Name} has the name of a table. Rename the view (override Name).");
            mapped.Add(view);
        }
        return mapped;
    }

    private static int Depth(Type type)
    {
        var depth = 0;
        for (var t = type; t is not null; t = t.BaseType) depth++;
        return depth;
    }

    private static IEnumerable<SparkJoinTable> JoinsOf(SparkRelationalModel model, Type type)
    {
        foreach (var property in model.StoredProperties(type))
        {
            if (ReferenceListElement(property) is not { } element)
                continue;
            var target = SparkIdValues.TargetOf(element) ?? property.GetCustomAttribute<ReferenceAttribute>()?.TargetType;
            var targetTable = target is null ? null : model.TableOf(target);
            // A [Reference] list of strings naming rows that are no document (a [ValueObject] picked by its key) holds
            // names, not ids: a plain list, which keeps each value as the document does (#756 M8j).
            if (element == typeof(string) && targetTable is null)
                continue;
            yield return new SparkJoinTable(type, property, element, targetTable, model.TableOf(type)!.Name + property.Name);
        }
    }

    /// <summary>
    /// The element type of a reference list: <c>List&lt;Id&lt;T&gt;&gt;</c>, or a string list marked <c>[Reference]</c>. The
    /// string list is a join table only when its target is stored (<see cref="JoinsOf"/>).
    /// </summary>
    internal static Type? ReferenceListElement(PropertyInfo property)
    {
        if (CollectionElement(property.PropertyType) is not { } element)
            return null;
        if (SparkIdValues.IsId(element))
            return element;
        return element == typeof(string) && property.GetCustomAttribute<ReferenceAttribute>() is not null ? element : null;
    }

    /// <summary>The element type of a list, array or other collection type; <see langword="null"/> for a string or a non-collection.</summary>
    internal static Type? CollectionElement(Type type)
    {
        if (type == typeof(string))
            return null;
        if (type.IsArray)
            return type.GetElementType();
        if (type.IsGenericType && type.GetGenericArguments().Length == 1 && typeof(IEnumerable).IsAssignableFrom(type))
            return type.GetGenericArguments()[0];
        return null;
    }

    /// <summary>
    /// The public instance properties a stored type brings to its table: those it declares, and those of its base classes up
    /// to the nearest stored one, which maps its own (TPH). A base class that is not stored has no table to map its
    /// properties on; left out, EF's conventions would take a list or an embedded object of it for a relation.
    /// </summary>
    internal IEnumerable<PropertyInfo> StoredProperties(Type type)
    {
        var stored = type.BaseType;
        while (stored is not null && !byType.ContainsKey(stored))
            stored = stored.BaseType;
        return type.GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(p => p.GetIndexParameters().Length == 0 && (stored is null || !p.DeclaringType!.IsAssignableFrom(stored)))
            .DistinctBy(p => p.Name); // one that hides a base class's comes first
    }

    /// <summary>The table a stored type (or a stored derived type) lives in; <see langword="null"/> when it isn't stored.</summary>
    public SparkTable? TableOf(Type type)
    {
        if (byType.TryGetValue(type, out var table))
            return table;
        return Tables.Where(t => t.Root.IsAssignableFrom(type)).OrderByDescending(t => Depth(t.Root)).FirstOrDefault();
    }

    /// <summary>
    /// The table an id names by its collection prefix (D23 rule 2), when that table's key can hold the rest;
    /// <see langword="null"/> when no table claims it. Table names hold no <c>/</c>, so at most one prefix matches.
    /// </summary>
    public SparkTable? TableOfId(string id)
    {
        var lowered = id.ToLowerInvariant();
        return Tables.FirstOrDefault(t => lowered.StartsWith(t.Prefix, StringComparison.Ordinal) && t.KeyValue(lowered) is not null);
    }

    public SparkTable RequireTable(Type type)
        => TableOf(type) ?? throw new InvalidOperationException(
            $"{type.FullName} is not a stored type. List it on the app's SparkContext (marked [IgnoreProperty] when it is no persistent object), or, in a library, add it with services.AddSparkStoredType<{type.Name}>().");
}
