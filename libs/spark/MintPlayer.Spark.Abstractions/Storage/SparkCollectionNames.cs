using System.Collections.Concurrent;
using System.Text.RegularExpressions;

namespace MintPlayer.Spark.Abstractions.Storage;

/// <summary>
/// The collection name of a type for a store that has no naming conventions of its own (InMemory, the relational
/// providers): the type's plural name, one collection per concrete type, exactly as RavenDB's default names it. RavenDB
/// keeps its own conventions, and an app names the same collection on every store (#777: a relational table called
/// <c>FormatRunses</c> refused the <c>FormatRuns/…</c> ids RavenDB's collection takes).
/// </summary>
public static class SparkCollectionNames
{
    private static readonly ConcurrentDictionary<Type, string> Names = new();

    /// <summary>
    /// RavenDB's inflector (<c>Raven.Client.Documents.Conventions.Inflector</c>, 7.2), rule for rule: the last rule that
    /// matches wins, matching ignores case, and an uncountable is a whole name.
    /// </summary>
    private static readonly (Regex Pattern, string Replacement)[] Plurals =
    [
        .. new (string Pattern, string Replacement)[]
        {
            ("$", "s"),
            ("s$", "s"),
            ("(ax|test)is$", "$1es"),
            ("(octop|vir)us$", "$1i"),
            ("(alias|status)$", "$1es"),
            ("(bu)s$", "$1ses"),
            ("(buffal|tomat)o$", "$1oes"),
            ("([ti])um$", "$1a"),
            ("sis$", "ses"),
            ("(?:([^f])fe|([lr])f)$", "$1$2ves"),
            ("(hive)$", "$1s"),
            ("([^aeiouy]|qu)y$", "$1ies"),
            ("(x|ch|ss|sh)$", "$1es"),
            ("(matr|vert|ind)ix|ex$", "$1ices"),
            ("([m|l])ouse$", "$1ice"),
            ("^(ox)$", "$1en"),
            ("(quiz)$", "$1zes"),
            ("(p)erson$", "$1eople"),
            ("(m)an$", "$1en"),
            ("(c)hild$", "$1hildren"),
            ("(s)ex$", "$1exes"),
            ("(m)ove$", "$1oves"),
        }.Select(r => (new Regex(r.Pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant), r.Replacement)),
    ];

    private static readonly HashSet<string> Uncountables =
        new(["equipment", "information", "rice", "money", "species", "series", "fish", "sheep"], StringComparer.OrdinalIgnoreCase);

    public static string Of(Type type) => Names.GetOrAdd(type, static t => Pluralize(BaseName(t)));

    private static string BaseName(Type type)
    {
        var name = type.Name;
        var tick = name.IndexOf('`');
        return tick < 0 ? name : name[..tick];
    }

    /// <summary>The plural RavenDB's default conventions give <paramref name="name"/>.</summary>
    public static string Pluralize(string name)
    {
        if (name.Length == 0 || Uncountables.Contains(name))
            return name;
        for (var i = Plurals.Length - 1; i >= 0; i--)
        {
            var (pattern, replacement) = Plurals[i];
            if (pattern.IsMatch(name))
                return pattern.Replace(name, replacement);
        }
        return name;
    }
}
