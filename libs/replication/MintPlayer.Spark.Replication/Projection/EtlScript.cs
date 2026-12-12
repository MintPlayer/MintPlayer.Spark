using System.Text;
using System.Text.RegularExpressions;
using MintPlayer.Spark.Replication.Registry;

namespace MintPlayer.Spark.Replication.Projection;

/// <summary>
/// The RavenDB ETL transformation of a feed, generated from the copy's members (D10, R9): it loads into the collection of
/// the same name, so the copy keeps the source document's id, and with nothing else on the copy, ETL and HTTP produce
/// the same document.
/// </summary>
internal static partial class EtlScript
{
    public static string For(RegisteredFeed feed)
    {
        var script = new StringBuilder();
        script.Append(Identifier().IsMatch(feed.Collection) ? $"loadTo{feed.Collection}({{\n" : $"loadTo('{Escape(feed.Collection)}', {{\n");
        foreach (var member in feed.Members.OrderBy(m => m.Copy, StringComparer.Ordinal))
            script.Append($"    {Key(member.Copy)}: this[{Quote(member.Source)}],\n");
        script.Append($"    '@metadata': {{ '@collection': {Quote(feed.Collection)} }}\n");
        script.Append("});");
        return script.ToString();
    }

    private static string Key(string name) => Identifier().IsMatch(name) ? name : Quote(name);

    private static string Quote(string text) => $"'{Escape(text)}'";

    private static string Escape(string text) => text.Replace("\\", "\\\\").Replace("'", "\\'");

    [GeneratedRegex("^[A-Za-z_][A-Za-z0-9_]*$")]
    private static partial Regex Identifier();
}
