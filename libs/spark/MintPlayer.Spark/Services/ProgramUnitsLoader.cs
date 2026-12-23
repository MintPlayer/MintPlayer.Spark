using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace MintPlayer.Spark.Services;

public interface IProgramUnitsLoader
{
    ProgramUnitsConfiguration GetProgramUnits();
}

/// <summary>
/// The menu: the libraries' <c>programUnits.json</c> layers with the application's on top
/// (<see cref="SparkProgramUnitsFiles"/>, composition D3), names resolved against the translations.
/// Reloaded when the application's file changes and when the translations do, through the one watcher
/// policy (<see cref="AppLayerSnapshot{T}"/>, D8); a reload that does not compose keeps the previous menu.
/// </summary>
[Register(typeof(IProgramUnitsLoader), ServiceLifetime.Singleton)]
internal partial class ProgramUnitsLoader : IProgramUnitsLoader, IDisposable
{
    [Inject] private readonly IHostEnvironment hostEnvironment;
    [Inject] private readonly ITranslationsLoader translationsLoader;
    [Inject] private readonly ILogger<ProgramUnitsLoader> logger;

    private AppLayerSnapshot<ProgramUnitsConfiguration>? layer;

    // The canonical unit types. The loader is the single place that tolerates case — everything
    // above it (the endpoint's rights-per-type switch, the client's router-link mapping) compares
    // these exact strings, so a "Query" unit can't pass the server filter and then silently fail
    // to route on the client.
    internal const string TypeQuery = "query";
    internal const string TypePersistentObject = "persistentObject";
    internal const string TypeUrl = "url";

    // Read first: the lambda captures `this`, so building it is a new delegate on every read (#701 M1).
    private AppLayerSnapshot<ProgramUnitsConfiguration> Layer
        => Volatile.Read(ref layer) ?? LazyInitializer.EnsureInitialized(ref layer, () => new(
            SparkProgramUnitsFiles.AppLayerName,
            Path.GetDirectoryName(SparkProgramUnitsFiles.PathFor(hostEnvironment.ContentRootPath)),
            ["programUnits.json"],
            LoadProgramUnits,
            logger,
            labels: translationsLoader));

    private ProgramUnitsConfiguration LoadProgramUnits()
    {
        var filePath = SparkProgramUnitsFiles.PathFor(hostEnvironment.ContentRootPath);

        // Fail-soft on absence only: an app without a menu is a valid app. A file that exists but
        // cannot be parsed or validated throws instead — the silent alternative is an empty menu
        // that reads exactly like a rights problem.
        string? composed;
        try
        {
            composed = SparkProgramUnitsFiles.Compose(File.Exists(filePath) ? File.ReadAllText(filePath) : null);
        }
        catch (InvalidOperationException ex)
        {
            throw new SparkProgramUnitsConfigurationException(ex.Message, ex);
        }
        if (composed is null)
            return new ProgramUnitsConfiguration();

        var jsonOptions = new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true
        };

        ProgramUnitsConfiguration config;
        try
        {
            if (DescribeLeftoverRights(composed) is { } leftover)
                throw new SparkProgramUnitsConfigurationException(leftover);
            config = JsonSerializer.Deserialize<ProgramUnitsConfiguration>(composed, jsonOptions)
                ?? new ProgramUnitsConfiguration();
        }
        catch (JsonException ex)
        {
            throw new SparkProgramUnitsConfigurationException(
                $"{SparkProgramUnitsFiles.AppLayerName} is not valid JSON: {ex.Message}", ex);
        }

        Validate(config);
        return config;
    }

    private void Validate(ProgramUnitsConfiguration config)
    {
        foreach (var group in config.ProgramUnitGroups)
        {
            group.Name = ResolveName(group.Name, $"Program unit group '{group.Id}'");
            foreach (var unit in group.ProgramUnits)
            {
                unit.Name = ResolveName(unit.Name, $"Program unit '{unit.Id}'");
                if (DescribeInvalidTarget(unit) is { } problem)
                    throw new SparkProgramUnitsConfigurationException(problem);
                unit.Type = CanonicalType(unit.Type)!;
            }
        }
    }

    /// <summary>A unit type in its canonical spelling, matched ignoring case; <see langword="null"/> when it is none of the three.</summary>
    internal static string? CanonicalType(string? type)
        => string.Equals(type, TypeQuery, StringComparison.OrdinalIgnoreCase) ? TypeQuery
            : string.Equals(type, TypePersistentObject, StringComparison.OrdinalIgnoreCase) ? TypePersistentObject
            : string.Equals(type, TypeUrl, StringComparison.OrdinalIgnoreCase) ? TypeUrl
            : null;

    /// <summary>
    /// Why a unit cannot open its target, or <see langword="null"/> when it can: an unknown type, a missing target
    /// field, or a url that is not <see cref="SparkLinkUrl.AllowedForms"/>. One rule for startup (this loader) and
    /// <c>--spark-verify-model</c>, so the merge queue refuses exactly what startup would.
    /// </summary>
    internal static string? DescribeInvalidTarget(ProgramUnit unit) => CanonicalType(unit.Type) switch
    {
        null => $"Program unit '{unit.Id}' declares unknown type '{unit.Type}'. " +
                $"Valid types are '{TypeQuery}', '{TypePersistentObject}' and '{TypeUrl}'.",
        TypeQuery when unit.QueryId is null => $"Program unit '{unit.Id}' has type '{TypeQuery}' but no 'queryId'.",
        TypePersistentObject when unit.PersistentObjectId is null => $"Program unit '{unit.Id}' has type '{TypePersistentObject}' but no 'persistentObjectId'.",
        TypeUrl when string.IsNullOrWhiteSpace(unit.Url) => $"Program unit '{unit.Id}' has type '{TypeUrl}' but no 'url'.",
        // The url quoted with its control characters escaped: it is printed to a console and a CI log.
        TypeUrl when !SparkLinkUrl.IsAllowed(unit.Url) =>
            $"Program unit '{unit.Id}' has the url \"{JsonEncodedText.Encode(unit.Url!, JavaScriptEncoder.UnsafeRelaxedJsonEscaping)}\", " +
            $"which is not {SparkLinkUrl.AllowedForms}. Whitespace, control characters, '\\', credentials and every other scheme are refused.",
        _ => null,
    };

    /// <summary>
    /// Why a file that still has <c>rights</c> is refused, or <see langword="null"/>. Rights are only in <c>security.json</c>
    /// (#912, D1), and ignoring the field silently would show an entry that somebody meant to hide.
    /// </summary>
    internal static string? DescribeLeftoverRights(string json)
    {
        using var document = JsonDocument.Parse(json, new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true });
        return Find(document.RootElement) is { } owner
            ? $"{owner} has the field 'rights', which no longer exists. An entry follows the right of what it opens, in security.json: "
                + "'Query' for a list and 'Read' for a persistent object. A 'url' entry is visible to everyone."
            : null;

        static string? Find(JsonElement element)
        {
            switch (element.ValueKind)
            {
                case JsonValueKind.Object:
                    if (element.EnumerateObject().Any(p => string.Equals(p.Name, "rights", StringComparison.OrdinalIgnoreCase)))
                        return $"Program unit '{element.EnumerateObject().FirstOrDefault(p => string.Equals(p.Name, "id", StringComparison.OrdinalIgnoreCase)).Value}'";
                    return element.EnumerateObject().Select(p => Find(p.Value)).FirstOrDefault(found => found is not null);
                case JsonValueKind.Array:
                    return element.EnumerateArray().Select(Find).FirstOrDefault(found => found is not null);
                default:
                    return null;
            }
        }
    }

    /// <summary>
    /// A menu entry's <c>name</c> is a <c>translations.json</c> key (#467, D1), e.g.
    /// <c>"programUnits.cars"</c>; its last segment, humanized, is shown when no layer translates it.
    /// </summary>
    private TranslatedString ResolveName(TranslatedString? name, string owner)
    {
        if (name?.Key is not { Length: > 0 } key)
            throw new SparkProgramUnitsConfigurationException(name is { Translations.Count: > 0 }
                ? $"{owner} embeds translated text in its 'name' (\"{name.GetDefaultValue()}\"). " +
                  "Move it into translations.json and set 'name' to that key, e.g. \"programUnits.cars\"."
                : $"{owner} has no 'name'. Set it to a translations.json key, e.g. \"programUnits.cars\".");
        return SparkText.Resolve(translationsLoader.GetAll(), name, key, key)!;
    }

    public ProgramUnitsConfiguration GetProgramUnits() => Layer.Current;

    [NoInterfaceMember]
    public void Dispose() => layer?.Dispose();
}

/// <summary>
/// Thrown when <c>App_Data/programUnits.json</c> exists but cannot be trusted — unparseable, an
/// unknown unit type, a unit missing the field its type requires, or a url that is neither an app
/// path nor an absolute http(s) URL (<see cref="SparkLinkUrl"/>). Loud on purpose: the fail-soft
/// alternative is a menu that silently drops entries, which reads exactly like an authorization
/// problem and gets debugged as one. A missing file stays fail-soft (no menu is a valid choice).
/// </summary>
public sealed class SparkProgramUnitsConfigurationException : Exception
{
    public SparkProgramUnitsConfigurationException(string message) : base(message) { }
    public SparkProgramUnitsConfigurationException(string message, Exception inner) : base(message, inner) { }
}
