using System.Text.Json;
using System.Text.RegularExpressions;
using Mercator.Services;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Services;

namespace Mercator.Tests;

/// <summary>
/// A refusal reaches the user in their language (docs/mercator_leftovers_PRD.md D19): the server names a code and the numbers
/// it needs, the translations hold the text in English, French and Dutch.
/// </summary>
public sealed partial class MercatorRefusalTests
{
    /// <summary>Every code the server refuses with that a person can see, and how many arguments it sends.</summary>
    private static readonly (string Code, int Args)[] Codes =
    [
        ("quota.drawings", 2),
        ("quota.folders", 2),
        ("quota.codeLibraries", 2),
        ("quota.projects", 2),
        ("quota.pointClouds", 2),
        ("pointCloud.name", 1),
        ("pointCloud.notes", 1),
        ("pointCloud.crs", 0),
        ("pointCloud.shape", 0),
        ("quota.pcbMakers", 2),
        ("quota.pcbMakerReports", 2),
        ("pcbMaker.name", 1),
        ("pcbMaker.notes", 1),
        ("pcbMaker.website", 0),
        ("pcbMaker.rule", 1),
        ("pcbMaker.size", 1),
        ("pcbMaker.layers", 1),
        ("pcbMaker.viaDrills", 2),
        ("pcbMaker.startDrill", 0),
        ("pcbMaker.below", 1),
        ("project.signIn", 0),
        ("project.members", 1),
        ("project.memberShape", 0),
        ("project.memberTwice", 0),
        ("project.memberMissing", 0),
        ("project.memberNotYours", 0),
        ("project.kind", 0),
        ("links.count", 1),
        ("links.shape", 0),
        ("links.self", 0),
        ("links.source", 0),
        ("quota.storage", 1),
        ("quota.reports", 0),
        ("folder.missing", 0),
        ("folder.name", 1),
        ("folder.nameLength", 1),
        ("folder.cycle", 1),
        ("folder.moveByEdit", 0),
        ("move.sources", 1),
        ("drawing.crs", 0),
        ("drawing.verticalDatum", 0),
        ("drawing.missing", 0),
        ("content.version", 0),
        ("import.gone", 0),
        ("report.gone", 0),
        ("codeLibrary.notFound", 0),
        ("codeLibrary.name", 1),
        ("codeLibrary.notes", 1),
        ("codeLibrary.source", 1),
        ("codeLibrary.codes", 1),
        ("codeLibrary.words", 1),
        ("codeLibrary.codeShape", 1),
        ("codeLibrary.wordShape", 1),
        ("codeLibrary.codeTwice", 1),
        ("codeLibrary.wordTwice", 1),
        ("codeLibrary.codeText", 2),
        ("codeLibrary.codeColour", 1),
        ("codeLibrary.codeLineWidth", 2),
        ("codeLibrary.codeSymbolSize", 2),
        ("file.type", 0),
        ("file.job", 0),
        ("file.pixels", 0),
        ("file.drawing", 0),
        ("file.gone", 0),
        ("file.invalid", 0),
        ("file.copy", 0),
        ("file.parts", 0),
        ("file.bytes", 0),
        ("asset.type", 0),
        ("asset.size", 1),
        ("asset.exists", 1),
        ("tiles.disk", 0),
    ];

    private static readonly string[] Languages = ["en", "fr", "nl"];

    [GeneratedRegex(@"\{(\d+)\}")]
    private static partial Regex Placeholder();

    /// <summary>Mercator's own translations, as the running app composes them.</summary>
    private static IReadOnlyDictionary<string, TranslatedString> Translations()
    {
        var root = AppContext.BaseDirectory;
        while (!File.Exists(Path.Combine(root, "apps", "Mercator", "Mercator", "App_Data", "translations.json")))
            root = Path.GetDirectoryName(root) ?? throw new InvalidOperationException("The repository root is not above the test's folder.");
        return SparkTranslations.Compose(Path.Combine(root, "apps", "Mercator", "Mercator"), []).All;
    }

    private sealed class Loader(IReadOnlyDictionary<string, TranslatedString> all) : ITranslationsLoader
    {
        public TranslatedString? Resolve(string key) => all.GetValueOrDefault(key);

        public IReadOnlyDictionary<string, TranslatedString> GetAll() => all;

        public event Action? Reloaded { add { } remove { } }
    }

    public static TheoryData<string, int> AllCodes()
    {
        var data = new TheoryData<string, int>();
        foreach (var (code, args) in Codes) data.Add(code, args);
        return data;
    }

    [Theory]
    [MemberData(nameof(AllCodes))]
    public void Every_code_has_its_text_in_three_languages_for_its_arguments(string code, int args)
    {
        var key = new MercatorRefusal(400, code, "x").TextKey;
        var text = Translations().GetValueOrDefault(key);

        text.Should().NotBeNull($"{key} is the text of {code}");
        foreach (var language in Languages)
        {
            var words = text!.Translations.GetValueOrDefault(language);
            words.Should().NotBeNullOrWhiteSpace($"{key} in {language}");
            Placeholder().Matches(words!).Select(m => int.Parse(m.Groups[1].Value)).Should().OnlyContain(n => n < args, $"{key} in {language} takes {args} arguments");
        }
    }

    [Fact]
    public void A_refusal_says_its_numbers_in_every_language()
    {
        var refusal = new MercatorRefusal(409, "quota.drawings", "You have 100 drawings, the most allowed is 100. Delete one first.", 100, 100);

        var said = refusal.Say(new Loader(Translations()));

        said.GetValue("en").Should().Be("You have 100 drawings, the most allowed is 100. Delete one first.");
        said.GetValue("fr").Should().Be("Vous avez 100 dessins, le maximum autorisé est 100. Supprimez-en un d'abord.");
        said.GetValue("nl").Should().Be("Je hebt 100 tekeningen, het maximum is 100. Verwijder er eerst een.");
    }

    [Fact]
    public void Without_translations_a_refusal_keeps_its_english()
    {
        var refusal = new MercatorRefusal(409, "quota.drawings", "You have 1 drawings.", 1, 1);

        refusal.Say((ITranslationsLoader?)null).GetValue("fr").Should().Be("You have 1 drawings.");
        refusal.Say(new Loader(new Dictionary<string, TranslatedString>())).GetValue("nl").Should().Be("You have 1 drawings.");
    }

    [Fact]
    public void A_refusal_as_a_validation_error_carries_every_language()
    {
        var refusal = new MercatorRefusal(409, "folder.name", "A folder named \"Gent\" already exists here.", "Gent");

        var error = refusal.ToException(new Loader(Translations()), "Name").ToError();

        error.ErrorMessage.GetValue("fr").Should().Be("Un dossier nommé « Gent » existe déjà à cet endroit.");
        error.ErrorMessage.GetValue("nl").Should().Contain("Gent");
    }

    [Fact]
    public void Every_description_of_the_model_has_three_languages_and_no_decision_number()
    {
        var root = AppContext.BaseDirectory;
        while (!File.Exists(Path.Combine(root, "apps", "Mercator", "Mercator", "App_Data", "translations.json")))
            root = Path.GetDirectoryName(root)!;
        using var json = JsonDocument.Parse(File.ReadAllText(Path.Combine(root, "apps", "Mercator", "Mercator", "App_Data", "translations.json")));
        var problems = new List<string>();

        void Walk(JsonElement node, string path)
        {
            if (node.ValueKind != JsonValueKind.Object) return;
            if (path.EndsWith(".description", StringComparison.Ordinal))
            {
                foreach (var language in Languages)
                {
                    if (!node.TryGetProperty(language, out var text) || string.IsNullOrWhiteSpace(text.GetString()))
                        problems.Add($"{path} has no {language}");
                    else if (DecisionNumber().IsMatch(text.GetString()!))
                        problems.Add($"{path} ({language}) names a decision or an issue");
                }
                return;
            }
            foreach (var property in node.EnumerateObject())
                Walk(property.Value, path + "." + property.Name);
        }

        Walk(json.RootElement.GetProperty("model"), "model");

        problems.Should().BeEmpty();
    }

    [GeneratedRegex(@"\((?:D|S|M|G|F)\d+[^)]*\)|\b(?:D|G)\d{1,3}\b|#\d{2,4}\b|\bPRD\b")]
    private static partial Regex DecisionNumber();
}
