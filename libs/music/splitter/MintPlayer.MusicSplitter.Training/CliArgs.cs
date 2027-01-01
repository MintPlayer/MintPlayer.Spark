using System.Globalization;

namespace MintPlayer.MusicSplitter.Training;

/// <summary>Reads <c>--flag value</c>; the last one counts, and numbers have a point on every computer.</summary>
internal readonly struct CliArgs(string[] args)
{
    /// <summary>True when the switch is there.</summary>
    public bool Has(string flag) => Array.IndexOf(args, flag) >= 0;

    /// <summary>
    /// The token following the flag's LAST occurrence, or null if the flag is absent, has no value, or is
    /// followed by another flag.
    /// </summary>
    private string? Value(string flag)
    {
        int i = Array.LastIndexOf(args, flag);
        if (i < 0 || i + 1 >= args.Length) return null;
        string next = args[i + 1];
        return next.StartsWith("--", StringComparison.Ordinal) ? null : next;
    }

    public string Str(string flag, string @default) => Value(flag) ?? @default;
    public double Dbl(string flag, double @default) => Value(flag) is { } v ? double.Parse(v, CultureInfo.InvariantCulture) : @default;
    public float Flt(string flag, float @default) => Value(flag) is { } v ? float.Parse(v, CultureInfo.InvariantCulture) : @default;
    public int Int(string flag, int @default) => Value(flag) is { } v ? int.Parse(v, CultureInfo.InvariantCulture) : @default;
    public ulong ULong(string flag, ulong @default) => Value(flag) is { } v ? ulong.Parse(v, CultureInfo.InvariantCulture) : @default;
}
