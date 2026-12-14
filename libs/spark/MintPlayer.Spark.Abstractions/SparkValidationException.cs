namespace MintPlayer.Spark.Abstractions;

/// <summary>
/// Refuses a save for a reason the person at the screen has to read. Throw this from an Actions
/// class wherever the rule is a business rule rather than a shape the declarative validator can
/// express.
/// <para>
/// The endpoints translate it into the same <c>errors</c> envelope the declarative validator
/// produces, so the message lands on the field it names and the client needs no new branch.
/// Anything else thrown from an Actions class is a bug, not a refusal, and stays a 500 —
/// distinguishing the two is the whole point: a stack trace tells the operator nothing, and a
/// validation message tells the developer nothing.
/// </para>
/// </summary>
public sealed class SparkValidationException : Exception
{
    /// <summary>The attribute the message belongs to, or null when it concerns the whole object.</summary>
    public string? AttributeName { get; }

    /// <summary>The message in every language the application has it in, or null when it is only the plain <see cref="Exception.Message"/>.</summary>
    public TranslatedString? Translated { get; }

    public SparkValidationException(string message, string? attributeName = null)
        : base(message)
    {
        AttributeName = attributeName;
    }

    /// <summary>
    /// A refusal the user reads in their own language: <paramref name="message"/> carries each language, and the plain
    /// <see cref="Exception.Message"/> is its first (for a log).
    /// </summary>
    public SparkValidationException(TranslatedString message, string? attributeName = null)
        : base(message.GetDefaultValue())
    {
        AttributeName = attributeName;
        Translated = message;
    }

    public ValidationError ToError() => new()
    {
        AttributeName = AttributeName ?? string.Empty,
        ErrorMessage = Translated ?? TranslatedString.Create(Message),
        RuleType = "custom",
    };
}
