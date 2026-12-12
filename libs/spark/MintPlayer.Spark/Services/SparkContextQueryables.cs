using System.Reflection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Reflection;

namespace MintPlayer.Spark.Services;

/// <summary>
/// Which <see cref="SparkContext"/> properties are query roots (#551 M5). A root is any property whose type is
/// <see cref="IQueryable{T}"/> or implements it: <c>IQueryable&lt;Person&gt; People =&gt; Session.Query&lt;Person&gt;()</c>,
/// and equally a provider's own queryable type (RavenDB's <c>IRavenQueryable&lt;T&gt;</c>). Before #551 only
/// <c>IRavenQueryable&lt;&gt;</c> counted, which tied every context to RavenDB.
/// </summary>
internal static class SparkContextQueryables
{
    /// <summary>The <c>T</c> of a query-root property type, or <see langword="null"/> when it is not one.</summary>
    public static Type? ElementType(Type propertyType)
    {
        if (propertyType.IsGenericType && propertyType.GetGenericTypeDefinition() == typeof(IQueryable<>))
            return propertyType.GetGenericArguments()[0];
        if (!propertyType.IsInterface && !propertyType.IsClass)
            return null;
        foreach (var iface in propertyType.GetInterfaces())
        {
            if (iface.IsGenericType && iface.GetGenericTypeDefinition() == typeof(IQueryable<>))
                return iface.GetGenericArguments()[0];
        }
        return null;
    }

    /// <summary>Whether <paramref name="propertyType"/> is a query root.</summary>
    public static bool IsQueryRoot(Type propertyType) => ElementType(propertyType) is not null;

    /// <summary>
    /// Whether <paramref name="property"/> is a root of the Spark model: a query root not marked
    /// <see cref="IgnorePropertyAttribute"/>. An ignored root is a collection the app stores that is no persistent object
    /// (<see cref="StoredOnlyTypes"/>).
    /// </summary>
    public static bool IsModelRoot(PropertyInfo property)
        => IsQueryRoot(property.PropertyType) && !property.IsIgnoredForSparkModel();

    /// <summary>
    /// The types of the context's roots marked <see cref="IgnorePropertyAttribute"/> (#756 M8j): collections the app
    /// stores that are no persistent object, such as a queue's state or an outbox. They stay out of the model, and a store
    /// with a schema creates a table for each (<see cref="Abstractions.Storage.ISparkStoredTypes"/>). Their nested types
    /// need nothing: they are stored with their document.
    /// </summary>
    public static IEnumerable<Type> StoredOnlyTypes(Type contextType)
        => contextType.GetCachedProperties()
            .Where(p => p.IsIgnoredForSparkModel())
            .Select(p => ElementType(p.PropertyType))
            .OfType<Type>();
}
