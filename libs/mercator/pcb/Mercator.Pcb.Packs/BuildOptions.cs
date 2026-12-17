namespace Mercator.Pcb.Packs;

/// <summary>Why the packs could not be built: a bad argument, a pin, a download or an archive. The message is the whole story.</summary>
internal sealed class PackBuildException(string message) : Exception(message);

/// <summary>The builder's arguments (Program.cs).</summary>
internal sealed record BuildOptions(string Pins, string Cache, string Out, bool Offline)
{
    public static BuildOptions Parse(IReadOnlyList<string> args)
    {
        string? pins = null;
        string? cache = null;
        string? output = null;
        var offline = false;
        for (var i = 0; i < args.Count; i++)
        {
            switch (args[i])
            {
                case "--pins":
                    pins = Value(args, ++i, "--pins");
                    break;
                case "--cache":
                    cache = Value(args, ++i, "--cache");
                    break;
                case "--out":
                    output = Value(args, ++i, "--out");
                    break;
                case "--offline":
                    offline = true;
                    break;
                default:
                    throw new PackBuildException($"Unknown argument {args[i]}. Usage: --pins <pins.txt> --cache <folder> --out <folder> [--offline]");
            }
        }

        return new BuildOptions(
            pins ?? throw new PackBuildException("--pins <pins.txt> is required."),
            cache ?? throw new PackBuildException("--cache <folder> is required."),
            output ?? throw new PackBuildException("--out <folder> is required."),
            offline);
    }

    private static string Value(IReadOnlyList<string> args, int index, string name)
        => index < args.Count ? args[index] : throw new PackBuildException($"{name} needs a value.");
}

/// <summary>An upstream library archive, pinned to a commit and the SHA-256 of its archive (pins.txt).</summary>
internal sealed record Pin(string Source, string Id, string Version, string Sha256, string Url, string Home)
{
    /// <summary>The archive's name in the cache: its hash, so a new pin never meets an old file.</summary>
    public string FileName => $"{Sha256}.zip";

    public static IReadOnlyList<Pin> Read(string path)
    {
        if (!File.Exists(path))
            throw new PackBuildException($"{path}: no such pins file.");
        var pins = new List<Pin>();
        foreach (var raw in File.ReadAllLines(path))
        {
            var line = raw.Trim();
            if (line.Length == 0 || line.StartsWith('#'))
                continue;
            var columns = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            if (columns.Length != 6 || columns[3].Length != 64)
                throw new PackBuildException($"{path}: six columns expected (source, id, version, sha256, url, home): {line}");
            pins.Add(new Pin(columns[0], columns[1], columns[2], columns[3].ToLowerInvariant(), columns[4], columns[5]));
        }

        return pins;
    }
}
