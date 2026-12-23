using System.Text.RegularExpressions;
using MintPlayer.Spark.Abstractions.Authorization;

namespace MintPlayer.Spark.Services;

/// <summary>
/// The declared access rules as lines of the security baseline (#912, D9), one per statement, so a change in one rule is a
/// change in one line.
/// </summary>
/// <remarks>
/// The text is the source text, which the compiler passes along. A printed expression tree would show compiler-made names, and
/// could differ between compiler versions.
/// </remarks>
internal static partial class AccessRulePosture
{
    public static IReadOnlyList<string> Describe(IAccessRuleCatalog catalog)
    {
        var lines = new List<string>();
        foreach (var rule in catalog.Rules)
        {
            foreach (var (action, expression) in rule.Predicates)
                Add(action, expression.Text);
            if (rule.WriteAsRead)
                Add("Write", "as Read");
            foreach (var hidden in rule.Hidden)
                Add($"Hide {string.Join(", ", hidden.Attributes)}{(hidden.On.Count == 0 ? "" : $" on {string.Join(", ", hidden.On)}")}", $"unless {hidden.Unless.Text}");
            foreach (var reference in rule.VisibleWith)
                Add("Visible with", reference.Text);
            foreach (var check in rule.Checks)
                Add("Check in code", check.Reason);

            void Add(string action, string text) => lines.Add(string.Join(" | ",
                rule.RowType.Name + (rule.AlsoForTheSystem ? " (also for the system)" : ""), action, OneLine(text), rule.Name, rule.Owner.Name));
        }

        lines.AddRange(catalog.Exemptions.Select(e => $"{e.Type.Name} | No row rule | {OneLine(e.Reason)}"));
        lines.AddRange(catalog.Replaced.Select(r => $"{r.Rule.RowType.Name} | Replaced | {OneLine(r.Reason)} | {r.Rule.Name} | {r.Rule.Owner.Name}"));
        lines.Sort(StringComparer.Ordinal);
        return lines;
    }

    private static string OneLine(string text) => WhiteSpace().Replace(text, " ").Trim();

    [GeneratedRegex(@"\s+")]
    private static partial Regex WhiteSpace();
}
