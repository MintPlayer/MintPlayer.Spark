using System.Globalization;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;

namespace Mercator.Services;

/// <summary>
/// A refusal the user reads (docs/mercator_leftovers_PRD.md D19): the server names it by a <see cref="Code"/> and the
/// numbers or names it needs (<see cref="Args"/>, in the order of the text's <c>{0}</c>, <c>{1}</c>), and the text is in the
/// translations, in every language. <see cref="English"/> is only the fallback for a log and for a client that does not know the code.
/// </summary>
/// <remarks>
/// The text is <c>app.refusal…</c> in <c>App_Data/translations.json</c>: the page reads it there, and the server reads it
/// there for what Spark shows itself (a notice above a list, a validation message), through <see cref="Say"/>. One text, two readers.
/// </remarks>
public sealed record MercatorRefusal(int Status, string Code, string English, params object[] Args)
{
    /// <summary>The translation key of the code: <c>quota.drawings</c> is <c>app.refusalQuotaDrawings</c>.</summary>
    public string TextKey => "app." + KeyOf(Code);

    /// <summary>The key (without <c>app.</c>) of a code: <c>refusal</c> and each part, capitalised.</summary>
    public static string KeyOf(string code)
        => "refusal" + string.Concat(code.Split('.').Select(part => char.ToUpperInvariant(part[0]) + part[1..]));

    /// <summary>The text in every language the translations have it in, with the arguments filled in; English alone without them.</summary>
    public TranslatedString Say(ITranslationsLoader? translations)
    {
        var template = translations?.Resolve(TextKey);
        if (template is null || template.Translations.Count == 0)
            return TranslatedString.Create(English);
        var said = new TranslatedString();
        foreach (var (language, text) in template.Translations)
            said.Translations[language] = string.Format(CultureInfo.InvariantCulture, text, Args);
        return said;
    }

    /// <summary>The text in the language of the request, for what Spark shows as a plain string (a client notification).</summary>
    public string Say(IManager manager)
    {
        var said = manager.GetTranslatedMessage(TextKey, Args);
        return said == TextKey ? English : said;
    }

    /// <summary>The refusal as the API answers it: status, code, the English fallback and the arguments.</summary>
    public IResult ToResult() => TypedResults.Json(new { code = Code, message = English, args = Args }, statusCode: Status);

    /// <summary>A refusal of a save, for Spark's validation envelope: each language of the text.</summary>
    public SparkValidationException ToException(ITranslationsLoader? translations, string? attributeName = null)
        => new(Say(translations), attributeName);
}

/// <summary>
/// A rule of the data that a static check refuses (a code library's rows): the refusal and the attribute it belongs to. The
/// API answers it as it is; Spark's save hook turns it into a validation error in every language.
/// </summary>
public sealed class MercatorRefusalException(MercatorRefusal refusal, string attributeName) : Exception(refusal.English)
{
    public MercatorRefusal Refusal { get; } = refusal;

    public string AttributeName { get; } = attributeName;

    /// <summary>The validation error Spark's save answers with, in every language.</summary>
    public SparkValidationException ToValidation(ITranslationsLoader? translations) => Refusal.ToException(translations, AttributeName);
}
