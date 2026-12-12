using System.Text.RegularExpressions;

namespace MintPlayer.Spark.Legal;

/// <summary>One open-source package an application ships: its name, version and licence.</summary>
/// <param name="Name">The package's name.</param>
/// <param name="Version">The version, when known (Angular's list has none).</param>
/// <param name="License">The SPDX licence expression, when the package names one.</param>
/// <param name="LicenseText">The full licence text, when the package ships one.</param>
/// <param name="LicenseUrl">The licence's URL, from an older nuspec.</param>
/// <param name="ProjectUrl">The project's home page.</param>
/// <param name="Copyright">The copyright notice.</param>
public sealed record SparkLicensedPackage(
    string Name,
    string? Version,
    string? License,
    string? LicenseText,
    string? LicenseUrl,
    string? ProjectUrl,
    string? Copyright);

/// <summary>
/// Reads the lists of an application's open-source packages: the server's, which the <c>SparkWritePackageLicences</c> MSBuild
/// target (<c>spark.targets</c>) writes on build and publish, and the browser's, which Angular's production build writes as
/// <c>3rdpartylicenses.txt</c> (docs/mercator_PRD.md §5.54). Both readers are tolerant: a missing file is an empty list
/// (<c>null</c> from the file readers, so a page can tell "no list" from "no packages").
/// </summary>
public static partial class SparkLicenseList
{
    /// <summary>The directory beside the application's assemblies that holds the server's list.</summary>
    public const string DirectoryName = "spark-licenses";

    /// <summary>The server's list inside <see cref="DirectoryName"/>.</summary>
    public const string ListFileName = "packages.tsv";

    /// <summary>The .NET runtime and ASP.NET Core, which every Spark application runs on: named by the framework, MIT.</summary>
    public static IReadOnlyList<SparkLicensedPackage> FrameworkPackages { get; } =
    [
        new(".NET runtime", null, "MIT", null, null, "https://github.com/dotnet/runtime", "© .NET Foundation and Contributors"),
        new("ASP.NET Core", null, "MIT", null, null, "https://github.com/dotnet/aspnetcore", "© .NET Foundation and Contributors"),
    ];

    /// <summary>
    /// The server's packages as written beside <paramref name="baseDirectory"/> (the application's base directory), or
    /// <c>null</c> when the application was not built with the target.
    /// </summary>
    public static IReadOnlyList<SparkLicensedPackage>? ReadServerPackages(string baseDirectory)
    {
        var directory = Path.Combine(baseDirectory, DirectoryName);
        var list = Path.Combine(directory, ListFileName);
        if (!File.Exists(list))
            return null;
        return ParseServerPackages(
            File.ReadAllText(list),
            file => Path.Combine(directory, "files", Path.GetFileName(file)) is { } path && File.Exists(path) ? File.ReadAllText(path) : null);
    }

    /// <summary>
    /// Parses the server's list: one package per line, tab-separated: id, version, licence expression, licence file,
    /// licence URL, project URL, copyright. <paramref name="readLicenseFile"/> reads a named licence file.
    /// </summary>
    public static IReadOnlyList<SparkLicensedPackage> ParseServerPackages(string text, Func<string, string?> readLicenseFile)
    {
        var packages = new List<SparkLicensedPackage>();
        foreach (var line in text.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var cells = line.TrimEnd('\r').Split('\t');
            if (cells.Length < 2 || cells[0].Length == 0)
                continue;
            string? Cell(int index) => index < cells.Length && cells[index].Length > 0 ? cells[index] : null;
            var file = Cell(3);
            packages.Add(new SparkLicensedPackage(
                Name: cells[0],
                Version: Cell(1),
                License: Cell(2),
                LicenseText: file is null ? null : readLicenseFile(file),
                LicenseUrl: Cell(4),
                ProjectUrl: Cell(5),
                Copyright: Cell(6)));
        }
        return packages;
    }

    /// <summary>
    /// The browser's packages from <paramref name="path"/> (Angular's <c>3rdpartylicenses.txt</c>), or <c>null</c> when
    /// there is no such file: a development build does not write one.
    /// </summary>
    public static IReadOnlyList<SparkLicensedPackage>? ReadAngularPackages(string path)
        => File.Exists(path) ? ParseAngularPackages(File.ReadAllText(path)) : null;

    /// <summary>
    /// Parses Angular's list: blocks separated by a line of 80 dashes, each <c>Package: name</c>, then <c>License: "spdx"</c>,
    /// then the licence text.
    /// </summary>
    public static IReadOnlyList<SparkLicensedPackage> ParseAngularPackages(string text)
    {
        var packages = new List<SparkLicensedPackage>();
        foreach (var block in Separator().Split(text))
        {
            var lines = block.Replace("\r\n", "\n").Split('\n');
            var first = Array.FindIndex(lines, l => l.StartsWith("Package: ", StringComparison.Ordinal));
            if (first < 0)
                continue;
            var name = lines[first]["Package: ".Length..].Trim();
            string? license = null;
            var next = first + 1;
            if (next < lines.Length && lines[next].StartsWith("License: ", StringComparison.Ordinal))
            {
                license = lines[next]["License: ".Length..].Trim().Trim('"');
                next++;
            }
            var body = string.Join('\n', lines.Skip(next)).Trim();
            packages.Add(new SparkLicensedPackage(
                Name: name,
                Version: null,
                License: license is { Length: > 0 } ? license : null,
                LicenseText: body.Length > 0 ? body : null,
                LicenseUrl: null,
                ProjectUrl: null,
                Copyright: null));
        }
        return packages;
    }

    [GeneratedRegex(@"^-{80}\r?$", RegexOptions.Multiline)]
    private static partial Regex Separator();
}
