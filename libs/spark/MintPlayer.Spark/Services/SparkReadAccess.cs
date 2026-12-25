using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Services;

/// <summary>
/// Whether the current caller may open a record by its id alone, through the same gates the detail read path applies.
/// </summary>
/// <remarks>
/// For a feature that inherits its access from another record whose type it does not know at compile time: a log that
/// belongs to some persistent object (#660 G15) is readable exactly when that object is. The type is resolved from the
/// stored document's collection, never from the id's text, so an id cannot claim a type it does not have.
/// </remarks>
public interface ISparkReadAccess
{
    /// <summary>
    /// True when the record exists, its type is in the model, the caller holds the type's <c>Read</c> right, and the
    /// type's row rule admits this row for <c>Read</c>. Everything else, a missing record included, is false: the
    /// answer is no existence oracle.
    /// </summary>
    Task<bool> MayReadAsync(string id, CancellationToken cancellationToken = default);

    /// <summary>
    /// Those of <paramref name="ids"/> for which <see cref="MayReadAsync"/> is true, ignoring case. The number of requests
    /// depends on how many types they are of, never on how many there are.
    /// </summary>
    Task<IReadOnlySet<string>> WhichMayReadAsync(IReadOnlyCollection<string> ids, CancellationToken cancellationToken = default);
}

[Register(typeof(ISparkReadAccess), Microsoft.Extensions.DependencyInjection.ServiceLifetime.Scoped)]
internal sealed partial class SparkReadAccess : ISparkReadAccess
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IModelLoader modelLoader;
    [Inject] private readonly ISparkTypeResolver typeResolver;
    [Inject] private readonly IPermissionService permissionService;
    [Inject] private readonly IRowSecurity rowSecurity;

    /// <summary>What this request already decided: a list asks about every row, and its page and its total ask twice.</summary>
    private readonly Dictionary<string, bool> decided = new(StringComparer.OrdinalIgnoreCase);

    public async Task<bool> MayReadAsync(string id, CancellationToken cancellationToken = default)
        => !string.IsNullOrEmpty(id) && (await WhichMayReadAsync([id], cancellationToken)).Contains(id);

    public async Task<IReadOnlySet<string>> WhichMayReadAsync(IReadOnlyCollection<string> ids, CancellationToken cancellationToken = default)
    {
        var unknown = ids
            .Where(id => !string.IsNullOrEmpty(id) && !decided.ContainsKey(id))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        if (unknown.Count > 0)
            await DecideAsync(unknown, cancellationToken);
        return ids.Where(id => !string.IsNullOrEmpty(id) && decided[id]).ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    private async Task DecideAsync(IReadOnlyList<string> ids, CancellationToken cancellationToken)
    {
        // Untyped, only to read the stored collections, and in a side session: a document may deserialize to a JObject
        // when its CLR type does not resolve, and that must not become the request session's tracked instance.
        var collections = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        using (var probe = store.OpenSession())
        {
            foreach (var (id, document) in await probe.LoadAsync<object>(ids, cancellationToken))
            {
                if (document is not null && probe.GetStoredCollectionName(document) is { Length: > 0 } collection)
                    collections[id] = collection;
            }
        }

        foreach (var id in ids)
            decided[id] = false;

        foreach (var ofOneType in collections.GroupBy(c => c.Value, c => c.Key, StringComparer.Ordinal))
        {
            var found = modelLoader.GetEntityTypes()
                .Select(definition => (Definition: definition, ClrType: typeResolver.Resolve(definition.ClrType)))
                .FirstOrDefault(type => type.ClrType is { } clrType
                    && string.Equals(session.GetCollectionName(clrType), ofOneType.Key, StringComparison.Ordinal));
            if (found.ClrType is null || !await permissionService.IsAllowedAsync("Read", found.Definition.Name, cancellationToken))
                continue;

            // It loads the rows under their declared type and applies the type's row rules.
            foreach (var id in await rowSecurity.WhichMayReadAsync(session, found.ClrType, [.. ofOneType]))
                decided[id] = true;
        }
    }
}
