namespace MintPlayer.Spark.Legal;

/// <summary>
/// Who operates the application, for its privacy policy and terms (<see cref="SparkLegalPage"/>), bound from
/// <c>Spark:Legal</c> by <see cref="SparkBuilderLegalExtensions.AddLegal"/>. Configuration only, never the repository: in
/// production the server's <c>.env</c>.
/// <para>
/// A required value that is empty shows as "[to be completed]" on the pages, and production logs a warning at startup;
/// it never stops the app. <see cref="Address"/> and <see cref="EnterpriseNumber"/> are optional (a private operator has
/// no registered enterprise) and left out when empty. An empty <see cref="Court"/> reads "the competent Belgian courts".
/// </para>
/// </summary>
/// <remarks>From SeoTester's legal pages (<c>docs/seo_analyzer_PRD.md</c> D47), made generic for Mercator (<c>docs/mercator_PRD.md</c> §5.27).</remarks>
public sealed class SparkLegalOptions
{
    public const string SectionName = "Spark:Legal";

    /// <summary>The controller's legal name (a person or a company).</summary>
    public string? OperatorName { get; set; }

    /// <summary>The controller's postal address, one line. Optional: left out of the pages when empty.</summary>
    public string? Address { get; set; }

    /// <summary>The address for questions about the service and for privacy requests.</summary>
    public string? ContactEmail { get; set; }

    /// <summary>The Belgian enterprise number (KBO/BCE), when there is one. Optional: left out of the pages when empty.</summary>
    public string? EnterpriseNumber { get; set; }

    /// <summary>The courts competent for disputes, e.g. "the courts of …". Optional: empty reads "the competent Belgian courts".</summary>
    public string? Court { get; set; }

    /// <summary>Who hosts the server (and where), as the privacy policy names it.</summary>
    public string? HostingProvider { get; set; }

    /// <summary>The required configuration keys whose value is empty (the optional ones never count).</summary>
    public IReadOnlyList<string> Missing()
    {
        var missing = new List<string>();
        void Check(string? value, string name)
        {
            if (string.IsNullOrWhiteSpace(value)) missing.Add($"{SectionName}:{name}");
        }
        Check(OperatorName, nameof(OperatorName));
        Check(ContactEmail, nameof(ContactEmail));
        Check(HostingProvider, nameof(HostingProvider));
        return missing;
    }
}
