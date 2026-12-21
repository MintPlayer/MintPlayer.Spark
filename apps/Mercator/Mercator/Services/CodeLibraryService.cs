using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Mercator.Entities;
using Mercator.LookupReferences;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>A code as the editor reads and writes it: <see cref="CodeFeature"/> without its row key.</summary>
public sealed record CodeFeatureRow(
    string? Code,
    string? Name,
    [property: JsonConverter(typeof(JsonStringEnumConverter<EMercatorFeatureKind>))] EMercatorFeatureKind Kind,
    string? Layer = null,
    string? Color = null,
    double? LineWeight = null,
    string? LineStyle = null,
    string? Symbol = null,
    double? SymbolSize = null);

/// <summary>A word as the editor reads and writes it: <see cref="CodeWord"/> without its row key.</summary>
public sealed record CodeWordRow(
    string? Word,
    [property: JsonConverter(typeof(JsonStringEnumConverter<EMercatorLineAction>))] EMercatorLineAction Action);

/// <summary>A library read from a file (docs/mercator_surveying_PRD.md D14).</summary>
public sealed record CodeLibraryRequest(
    string? Name,
    [property: JsonConverter(typeof(JsonStringEnumConverter<EMercatorCodeWriting>))] EMercatorCodeWriting Writing,
    string? Notes,
    List<CodeFeatureRow>? Features,
    List<CodeWordRow>? Words,
    string? SourceName = null,
    string? SourceFingerprint = null);

/// <summary>Codes for a library the caller has (docs/mercator_surveying_PRD.md D18).</summary>
public sealed record CodeFeaturesRequest(string? Library, List<CodeFeatureRow>? Features);

/// <summary>A library as the editor reads it. <see cref="Starter"/>: the system's, which nobody changes (D32).</summary>
public sealed record CodeLibraryAnswer(
    string Id,
    string Name,
    bool Starter,
    [property: JsonConverter(typeof(JsonStringEnumConverter<EMercatorCodeWriting>))] EMercatorCodeWriting Writing,
    IReadOnlyList<CodeFeatureRow> Features,
    IReadOnlyList<CodeWordRow> Words,
    string? SourceName,
    string? SourceFingerprint);

/// <summary>
/// The rules of a user's code libraries (docs/mercator_surveying_PRD.md D13, D32), for every way one is made or changed:
/// Spark's saves (<c>CodeLibraryActions</c>) and Mercator's own endpoints. Every value reaches the store as a parameter.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class CodeLibraryService
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;
    [Inject] private readonly MercatorAccess access;

    public const int MaxNameLength = 200;
    public const int MaxNotesLength = 10_000;
    public const int MaxCodeLength = 50;
    public const int MaxFeatures = 2_000;
    public const int MaxWords = 100;

    /// <summary>The widest line of a DWG or DXF, in millimetres.</summary>
    public const double MaxLineWeight = 2.11;
    public const double MaxSymbolSize = 10_000;

    [GeneratedRegex("^#[0-9a-f]{6}$")]
    private static partial Regex Hex();

    [GeneratedRegex("^[0-9a-f]{64}$")]
    private static partial Regex Sha256();

    /// <summary>The " (2)" of a name that was taken.</summary>
    [GeneratedRegex(@" \([0-9]{1,4}\)$")]
    private static partial Regex Numbered();

    /// <summary>Why <paramref name="userId"/> may not make another library, or null while one more fits the quota.</summary>
    public async Task<MercatorRefusal?> NewLibraryRefusalAsync(string userId, CancellationToken ct)
    {
        // Not stale: a library made a moment ago must count, as for the drawing quota.
        var count = await session.CountAsync(session.Query<CodeLibrary>(DrawingService.IndexWait).Where(l => l.CreatedBy == userId), ct);
        var max = quotas.Value.MaxCodeLibraries;
        return count >= max ? new MercatorRefusal(409, "quota.codeLibraries", $"You have {count} code libraries, the most allowed is {max}. Delete one first.", count, max) : null;
    }

    /// <summary>
    /// Trims the library's texts and empties what holds only spaces, then holds it to the rules. The refusal names the
    /// attribute, and the row's code: a library can have hundreds.
    /// </summary>
    public static void Check(CodeLibrary library)
    {
        library.Name = library.Name?.Trim() ?? string.Empty;
        library.Notes = Clean(library.Notes);
        if (library.Name.Length is 0 or > MaxNameLength)
            throw Refused(new(400, "codeLibrary.name", $"A code library's name has 1 to {MaxNameLength} characters.", MaxNameLength), nameof(CodeLibrary.Name));
        if (library.Notes?.Length > MaxNotesLength)
            throw Refused(new(400, "codeLibrary.notes", $"The notes have at most {MaxNotesLength} characters.", MaxNotesLength), nameof(CodeLibrary.Notes));

        library.SourceName = Clean(library.SourceName);
        library.SourceFingerprint = Clean(library.SourceFingerprint);
        if (library.SourceName?.Length > MaxNameLength || (library.SourceFingerprint is { } fingerprint && !Sha256().IsMatch(fingerprint)))
            throw Refused(new(400, "codeLibrary.source", $"The file's name has at most {MaxNameLength} characters, and its fingerprint is a SHA-256.", MaxNameLength), nameof(CodeLibrary.SourceName));

        library.Features ??= [];
        library.Words ??= [];
        if (library.Features.Count > MaxFeatures)
            throw Refused(new(400, "codeLibrary.codes", $"A code library has at most {MaxFeatures} codes.", MaxFeatures), nameof(CodeLibrary.Features));
        if (library.Words.Count > MaxWords)
            throw Refused(new(400, "codeLibrary.words", $"A code library has at most {MaxWords} words.", MaxWords), nameof(CodeLibrary.Words));

        var codes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var feature in library.Features)
        {
            feature.Code = OneWord(feature.Code, "codeLibrary.codeShape", "code", nameof(CodeLibrary.Features));
            if (!codes.Add(feature.Code))
                throw Refused(new(400, "codeLibrary.codeTwice", $"The code \"{feature.Code}\" is in the library twice.", feature.Code), nameof(CodeLibrary.Features));
            feature.Name = Clean(feature.Name) ?? feature.Code;
            feature.Layer = Clean(feature.Layer);
            feature.LineStyle = Clean(feature.LineStyle);
            feature.Symbol = Clean(feature.Symbol);
            feature.Color = Clean(feature.Color)?.ToLowerInvariant();
            foreach (var text in new[] { feature.Name, feature.Layer, feature.LineStyle, feature.Symbol })
                if (text?.Length > MaxNameLength)
                    throw Refused(new(400, "codeLibrary.codeText", $"The code \"{feature.Code}\" has a text of more than {MaxNameLength} characters.", feature.Code, MaxNameLength), nameof(CodeLibrary.Features));
            if (feature.Color is { } color && !Hex().IsMatch(color))
                throw Refused(new(400, "codeLibrary.codeColour", $"The colour of the code \"{feature.Code}\" is written as #rrggbb.", feature.Code), nameof(CodeLibrary.Features));
            if (feature.LineWeight is { } weight && !(weight is >= 0 and <= MaxLineWeight))
                throw Refused(new(400, "codeLibrary.codeLineWidth", $"The line width of the code \"{feature.Code}\" is 0 to {FormattableString.Invariant($"{MaxLineWeight}")} mm.", feature.Code, FormattableString.Invariant($"{MaxLineWeight}")), nameof(CodeLibrary.Features));
            if (feature.SymbolSize is { } size && !(size is > 0 and <= MaxSymbolSize))
                throw Refused(new(400, "codeLibrary.codeSymbolSize", $"The symbol size of the code \"{feature.Code}\" is more than 0, and at most {MaxSymbolSize}.", feature.Code, MaxSymbolSize), nameof(CodeLibrary.Features));
        }

        var words = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var word in library.Words)
        {
            word.Word = OneWord(word.Word, "codeLibrary.wordShape", "word", nameof(CodeLibrary.Words));
            if (!words.Add(word.Word))
                throw Refused(new(400, "codeLibrary.wordTwice", $"The word \"{word.Word}\" is in the library twice.", word.Word), nameof(CodeLibrary.Words));
        }
    }

    private static MercatorRefusalException Refused(MercatorRefusal refusal, string attribute) => new(refusal, attribute);

    private static string? Clean(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();

    private static string OneWord(string? text, string code, string what, string attribute)
    {
        var word = text?.Trim() ?? string.Empty;
        return word.Length is > 0 and <= MaxCodeLength && !word.Any(char.IsWhiteSpace)
            ? word
            : throw Refused(new(400, code, $"A {what} has 1 to {MaxCodeLength} characters and no spaces.", MaxCodeLength), attribute);
    }

    /// <summary>
    /// <c>GET /api/mercator/code-libraries</c>: the caller's libraries by name, then the starters, for anyone: a visitor
    /// who draws without an account reads a coded list too.
    /// </summary>
    public async Task<IResult> ListAsync(CancellationToken ct)
    {
        IReadOnlyList<CodeLibrary> own = access.UserId is { } userId ? await OfAsync(session, userId, ct) : [];
        return TypedResults.Ok(new
        {
            libraries = own.OrderBy(l => l.Name, StringComparer.OrdinalIgnoreCase)
                .Concat(CodeLibraryStarters.All)
                .Select(Answer),
        });
    }

    /// <summary><c>POST /api/mercator/code-libraries</c>: the library the browser read from a file becomes the caller's.</summary>
    public async Task<IResult> CreateAsync(CodeLibraryRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        if (await NewLibraryRefusalAsync(userId, ct) is { } full) return full.ToResult();
        try
        {
            var library = await StoreAsync(new CodeLibrary
            {
                Name = request.Name ?? string.Empty,
                Writing = request.Writing,
                Notes = request.Notes,
                Features = (request.Features ?? []).ConvertAll(FeatureOf),
                Words = (request.Words ?? []).ConvertAll(w => new CodeWord { Word = w.Word ?? string.Empty, Action = w.Action }),
                SourceName = request.SourceName,
                SourceFingerprint = request.SourceFingerprint,
            }, userId, ct);
            return TypedResults.Ok(Answer(library));
        }
        catch (MercatorRefusalException refused)
        {
            return refused.Refusal.ToResult();
        }
    }

    /// <summary>
    /// <c>POST /api/mercator/code-libraries/features</c>: codes a survey has and a library of the caller's lacks are added to
    /// it, at the end (D18). Not found for a starter too: nobody changes those.
    /// </summary>
    public async Task<IResult> AddFeaturesAsync(CodeFeaturesRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        if (string.IsNullOrEmpty(request.Library) || await OwnAsync(request.Library, userId, ct) is not { } library)
            return new MercatorRefusal(404, "codeLibrary.notFound", "There is no such code library.").ToResult();
        library.Features.AddRange((request.Features ?? []).ConvertAll(FeatureOf));
        try
        {
            Check(library);
        }
        catch (MercatorRefusalException refused)
        {
            return refused.Refusal.ToResult();
        }
        library.ModifiedBy = userId;
        library.ModifiedAt = DateTimeOffset.UtcNow;
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(Answer(library));
    }

    private static CodeFeature FeatureOf(CodeFeatureRow row) => new()
    {
        Code = row.Code ?? string.Empty,
        Name = row.Name ?? string.Empty,
        Kind = row.Kind,
        Layer = row.Layer,
        Color = row.Color,
        LineWeight = row.LineWeight,
        LineStyle = row.LineStyle,
        Symbol = row.Symbol,
        SymbolSize = row.SymbolSize,
    };

    /// <summary>
    /// "Make my own copy": <paramref name="libraryId"/>, a starter or a library of the caller's, as a new library of the
    /// caller's. Null when there is no such library, the same for another user's.
    /// </summary>
    public async Task<CodeLibrary?> CopyAsync(string libraryId, string userId, CancellationToken ct)
    {
        var source = CodeLibraryStarters.Find(libraryId) ?? await OwnAsync(libraryId, userId, ct);
        return source is null ? null : await StoreAsync(CopyOf(source), userId, ct);
    }

    /// <summary>The caller's library, or null; a document of another collection under that id is none.</summary>
    public async Task<CodeLibrary?> OwnAsync(string libraryId, string userId, CancellationToken ct)
    {
        var library = await session.LoadAsync<CodeLibrary>(libraryId, ct);
        return library is not null
            && library.CreatedBy == userId
            && session.GetStoredCollectionName(library) == session.GetCollectionName(typeof(CodeLibrary))
            ? library
            : null;
    }

    /// <summary>Every library of <paramref name="ownerId"/>'s: at most the quota, so one request.</summary>
    internal static Task<List<CodeLibrary>> OfAsync(ISparkSession session, string ownerId, CancellationToken ct)
        => session.ToListAsync(session.Query<CodeLibrary>(DrawingService.IndexWait).Where(l => l.CreatedBy == ownerId), ct);

    /// <summary>The rows anew, each with a key of its own. A copy is made to be changed, so it is not the file's library.</summary>
    private static CodeLibrary CopyOf(CodeLibrary source) => new()
    {
        Name = source.Name,
        Writing = source.Writing,
        Notes = source.Notes,
        Features = source.Features.ConvertAll(f => new CodeFeature
        {
            Code = f.Code,
            Name = f.Name,
            Kind = f.Kind,
            Layer = f.Layer,
            Color = f.Color,
            LineWeight = f.LineWeight,
            LineStyle = f.LineStyle,
            Symbol = f.Symbol,
            SymbolSize = f.SymbolSize,
        }),
        Words = source.Words.ConvertAll(w => new CodeWord { Word = w.Word, Action = w.Action }),
    };

    private async Task<CodeLibrary> StoreAsync(CodeLibrary library, string userId, CancellationToken ct)
    {
        Check(library);
        library.Name = FreeName(library.Name, (await OfAsync(session, userId, ct)).Concat(CodeLibraryStarters.All).Select(l => l.Name));
        var now = DateTimeOffset.UtcNow;
        // The owner: what History stamps on a library Spark's New stores; this write is not Spark's.
        library.CreatedBy = library.ModifiedBy = userId;
        library.CreatedAt = library.ModifiedAt = now;
        await session.StoreAsync(library, ct);
        await session.SaveChangesAsync(ct);
        return library;
    }

    /// <summary>The name, or the first free " (n)" after it: the import's choice of a library is by its name.</summary>
    internal static string FreeName(string name, IEnumerable<string> taken)
    {
        var names = taken.ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (!names.Contains(name)) return name;
        var bare = Numbered().Replace(name, string.Empty);
        for (var n = 2; ; n++)
        {
            var suffix = $" ({n})";
            var free = bare[..Math.Min(bare.Length, MaxNameLength - suffix.Length)] + suffix;
            if (!names.Contains(free)) return free;
        }
    }

    internal static CodeLibraryAnswer Answer(CodeLibrary library) => new(
        library.Id!,
        library.Name,
        CodeLibraryStarters.IsStarter(library.Id),
        library.Writing,
        library.Features.ConvertAll(f => new CodeFeatureRow(f.Code, f.Name, f.Kind, f.Layer, f.Color, f.LineWeight, f.LineStyle, f.Symbol, f.SymbolSize)),
        library.Words.ConvertAll(w => new CodeWordRow(w.Word, w.Action)),
        library.SourceName,
        library.SourceFingerprint);
}
