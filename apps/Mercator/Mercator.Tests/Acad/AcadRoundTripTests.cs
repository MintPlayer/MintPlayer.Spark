using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using Mercator.Cad;
using Mercator.Cad.Io;
using Mercator.Cad.Io.Dwg;
using Mercator.Cad.Io.Dxf;
using Xunit.Abstractions;

namespace Mercator.Tests.Acad;

/// <summary>Runs only with <c>MERCATOR_S4_SAMPLES=&lt;dir&gt;</c>: public sample drawings are not committed.</summary>
public sealed class PublicSamplesFactAttribute : FactAttribute
{
    public PublicSamplesFactAttribute()
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("MERCATOR_S4_SAMPLES")))
            Skip = "Set MERCATOR_S4_SAMPLES to a directory of DXF and DWG files to run it.";
    }
}

/// <summary>
/// S4's conformance check (docs/mercator_PRD.md D9, §5.1): what our DWG/DXF library (<c>libs/mercator/cad</c>, its C#
/// build) keeps when it reads a drawing and writes it again, per sample and per target. The samples are written by
/// ezdxf, independently of our library, one per entity type, table and object (<c>apps/Mercator/spikes/s4/generate.py</c>
/// writes <c>libs/mercator/cad/conformance/s4-samples.zip</c>).
/// <list type="bullet">
/// <item>The coverage table is a golden, <c>RoundTripCoverage.golden.txt</c>, so a change in the library that loses or
/// keeps something more shows as its diff.</item>
/// <item>Every written file's hash is a second golden, <c>libs/mercator/cad/conformance/s4-written.golden.txt</c>, which
/// the TypeScript build checks too (<c>conformance.test.ts</c>): both builds write the same bytes.</item>
/// </list>
/// <c>SPARK_UPDATE_GOLDEN=1</c> rewrites both. With <c>MERCATOR_S4_OUT=&lt;dir&gt;</c> the written files are kept for the
/// ezdxf audit and the DWG TrueView and ODA File Converter checks (<c>apps/Mercator/spikes/README.md</c>).
/// </summary>
public sealed class AcadRoundTripTests(ITestOutputHelper output)
{
    // The targets D9 offers: DWG R2000, 2004, 2010, 2013 and 2018, and DXF; DWG 2007 is not written.
    internal static readonly Target[] Targets =
    [
        new("DWG R2000", ACadVersion.AC1015, Dwg: true),
        new("DWG 2004", ACadVersion.AC1018, Dwg: true),
        new("DWG 2010", ACadVersion.AC1024, Dwg: true),
        new("DWG 2013", ACadVersion.AC1027, Dwg: true),
        new("DWG 2018", ACadVersion.AC1032, Dwg: true),
        new("DXF R2000", ACadVersion.AC1015, Dwg: false),
        new("DXF 2018", ACadVersion.AC1032, Dwg: false),
    ];

    internal sealed record Target(string Name, ACadVersion Version, bool Dwg);

    [Fact]
    public void Generated_samples_round_trip_as_the_coverage_table_says()
    {
        var samples = GeneratedSamples();
        var written = new StringBuilder();
        var actual = Coverage(samples, written);
        output.WriteLine(actual);
        if (Environment.GetEnvironmentVariable("SPARK_UPDATE_GOLDEN") == "1")
        {
            File.WriteAllText(GoldenPath, actual);
            File.WriteAllText(WrittenGoldenPath, written.ToString());
        }
        actual.Should().Be(File.ReadAllText(GoldenPath).Replace("\r\n", "\n"));
        written.ToString().Should().Be(File.ReadAllText(WrittenGoldenPath).Replace("\r\n", "\n"));
    }

    [PublicSamplesFact]
    public void Public_samples_round_trip()
    {
        var directory = Environment.GetEnvironmentVariable("MERCATOR_S4_SAMPLES")!;
        var samples = Directory.EnumerateFiles(directory, "*", SearchOption.AllDirectories)
            .Where(f => f.EndsWith(".dxf", StringComparison.OrdinalIgnoreCase) || f.EndsWith(".dwg", StringComparison.OrdinalIgnoreCase))
            .OrderBy(f => f, StringComparer.Ordinal)
            .Select(f => (Path.GetRelativePath(directory, f).Replace('\\', '/'), File.ReadAllBytes(f)))
            .ToList();
        var table = Coverage(samples, new StringBuilder());
        output.WriteLine(table);
        File.WriteAllText(Path.Combine(OutDirectory ?? directory, "public-coverage.txt"), table);
    }

    internal static List<(string Name, byte[] Bytes)> GeneratedSamples()
    {
        using var archive = ZipFile.OpenRead(RepoFile("libs", "mercator", "cad", "conformance", "s4-samples.zip"));
        return archive.Entries
            .OrderBy(e => e.Name, StringComparer.Ordinal)
            .Select(e => (e.Name, Bytes(e.Open())))
            .ToList();
    }

    private static string GoldenPath => RepoFile("apps", "Mercator", "Mercator.Tests", "Acad", "RoundTripCoverage.golden.txt");

    private static string WrittenGoldenPath => RepoFile("libs", "mercator", "cad", "conformance", "s4-written.golden.txt");

    private static string? OutDirectory => Environment.GetEnvironmentVariable("MERCATOR_S4_OUT") is { Length: > 0 } dir ? dir : null;

    /// <summary>What one round trip did to one sample: the write or read that failed, or what it lost, changed and added.</summary>
    private sealed record Outcome(string? Failure, List<string> Lost, List<string> Changed, int Added, List<string> Notices);

    /// <summary>
    /// One line per sample and target: <c>sample | target | what changed</c>. What changes in every sample a target
    /// writes (the document's own layouts and tables, written the writer's way) is listed once, as <c>(every sample)</c>,
    /// so a sample's line shows only what its own content lost. <paramref name="written"/> gets a line per written file:
    /// <c>sample | target | bytes | sha256</c>.
    /// </summary>
    private static string Coverage(IEnumerable<(string Name, byte[] Bytes)> samples, StringBuilder written)
    {
        // The table must not follow the current culture (a record's ToString formats its numbers with it).
        var culture = CultureInfo.CurrentCulture;
        CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
        try
        {
            return CoverageInvariant(samples, written);
        }
        finally
        {
            CultureInfo.CurrentCulture = culture;
        }
    }

    private static string CoverageInvariant(IEnumerable<(string Name, byte[] Bytes)> samples, StringBuilder written)
    {
        var reads = new List<(string Name, string Line)>();
        var outcomes = new List<(string Name, Target Target, Outcome Outcome)>();
        foreach (var (name, bytes) in samples)
        {
            var notices = new List<string>();
            CadDocument original;
            try
            {
                original = Read(name, bytes, notices);
            }
            catch (Exception exception)
            {
                reads.Add((name, $"fails: {Describe(exception)}"));
                continue;
            }
            var before = CadFingerprint.Of(original);
            reads.Add((name, $"{before.Count} items{Notices(notices)}"));
            foreach (var target in Targets)
                outcomes.Add((name, target, RoundTrip(name, bytes, target, before, written)));
        }

        var table = new StringBuilder();
        var baselines = new Dictionary<Target, HashSet<string>>();
        foreach (var target in Targets)
        {
            var changes = outcomes.Where(o => o.Target == target && o.Outcome.Failure is null).Select(o => o.Outcome.Changed).ToList();
            var baseline = changes.Count > 1
                ? changes.Skip(1).Aggregate(changes[0].ToHashSet(StringComparer.Ordinal), (common, next) => { common.IntersectWith(next); return common; })
                : new HashSet<string>(StringComparer.Ordinal);
            baselines[target] = baseline;
            if (baseline.Count > 0)
                table.Append("(every sample) | ").Append(target.Name).Append(" | changed ").AppendJoin(", ", baseline.Order(StringComparer.Ordinal)).Append('\n');
        }
        foreach (var (name, line) in reads)
        {
            table.Append(name).Append(" | read | ").Append(line).Append('\n');
            foreach (var (_, target, outcome) in outcomes.Where(o => o.Name == name))
                table.Append(name).Append(" | ").Append(target.Name).Append(" | ").Append(Status(outcome, baselines[target])).Append('\n');
        }
        return table.ToString();
    }

    private static string Status(Outcome outcome, HashSet<string> baseline)
    {
        if (outcome.Failure is not null) return outcome.Failure + Notices(outcome.Notices);
        var changed = outcome.Changed.Where(c => !baseline.Contains(c)).ToList();
        var parts = new List<string>();
        if (outcome.Lost.Count > 0) parts.Add($"lost {string.Join(", ", outcome.Lost)}");
        if (changed.Count > 0) parts.Add($"changed {string.Join(", ", changed)}");
        if (outcome.Added > 0) parts.Add($"{outcome.Added} added");
        return (parts.Count == 0 ? "ok" : string.Join("; ", parts)) + Notices(outcome.Notices);
    }

    private static Outcome RoundTrip(string name, byte[] bytes, Target target, SortedDictionary<string, List<string>> before,
        StringBuilder writtenHashes)
    {
        var notices = new List<string>();
        byte[] written;
        try
        {
            written = Write(name, bytes, target, notices);
        }
        catch (Exception exception)
        {
            return new Outcome($"write fails: {Describe(exception)}", [], [], 0, notices);
        }
        writtenHashes.Append(name).Append(" | ").Append(target.Name).Append(" | ").Append(written.Length)
            .Append(" | ").Append(Convert.ToHexStringLower(SHA256.HashData(written))).Append('\n');
        if (OutDirectory is { } directory)
        {
            Directory.CreateDirectory(directory);
            File.WriteAllBytes(Path.Combine(directory, WrittenFileName(name, target)), written);
        }
        CadDocument back;
        try
        {
            back = Read(target.Dwg ? ".dwg" : ".dxf", written, notices);
        }
        catch (Exception exception)
        {
            return new Outcome($"read back fails: {Describe(exception)}", [], [], 0, notices);
        }
        var (lost, changed, added, details) = CadFingerprint.Diff(before, CadFingerprint.Of(back));
        if (OutDirectory is { } diffs && details.Count > 0)
            File.WriteAllLines(Path.Combine(diffs, $"{Path.GetFileNameWithoutExtension(name).Replace('/', '_')}.{target.Name.Replace(' ', '-')}.diff.txt"), details);
        return new Outcome(null, lost, changed, added, notices);
    }

    /// <summary>Reads a sample afresh (a writer may change the document it writes) and writes it to a target.</summary>
    internal static byte[] Write(string name, byte[] bytes, Target target, List<string> notices)
    {
        var doc = Read(name, bytes, []);
        doc.header.version = target.Version;
        if (target.Dwg)
        {
            var result = DwgwriterModule.writeDwg(doc, new DwgWriterConfiguration());
            Notice(notices, result.notifications);
            return result.data;
        }
        var dxf = DxfwriterModule.writeDxf(doc, false, new DxfWriterConfiguration());
        Notice(notices, dxf.notifications);
        return dxf.data;
    }

    /// <summary>A written file's name: <c>&lt;sample&gt;.&lt;target&gt;.dwg|dxf</c>, e.g. <c>line.DWG-2018.dwg</c>.</summary>
    internal static string WrittenFileName(string name, Target target)
        => $"{Path.GetFileNameWithoutExtension(name).Replace('/', '_')}.{target.Name.Replace(' ', '-')}.{(target.Dwg ? "dwg" : "dxf")}";

    private static CadDocument Read(string name, byte[] bytes, List<string> notices)
    {
        if (name.EndsWith(".dwg", StringComparison.OrdinalIgnoreCase))
        {
            var dwg = DwgreaderModule.readDwg(bytes);
            Notice(notices, dwg.notifications);
            return dwg.document;
        }
        var dxf = DxfreaderModule.readDxf(bytes);
        Notice(notices, dxf.notifications);
        return dxf.document;
    }

    /// <summary>Errors and unsupported or unimplemented parts; warnings are left out.</summary>
    private static void Notice(List<string> notices, List<Notification> notifications)
    {
        foreach (var notification in notifications)
        {
            if (notification.type is NotificationType.Error or NotificationType.NotSupported or NotificationType.NotImplemented)
                notices.Add($"{notification.type}: {notification.message}");
        }
    }

    private static string Notices(List<string> notices)
        => notices.Count == 0
            ? ""
            : " [" + string.Join("; ", notices.GroupBy(n => n, StringComparer.Ordinal).Select(g => g.Count() == 1 ? g.Key : $"{g.Key} ×{g.Count()}")) + "]";

    private static string Describe(Exception exception)
    {
        var message = exception.Message.ReplaceLineEndings(" ");
        return $"{exception.GetType().Name}: {(message.Length > 100 ? message[..100] + "…" : message)}";
    }

    private static byte[] Bytes(Stream stream)
    {
        using (stream)
        using (var copy = new MemoryStream())
        {
            stream.CopyTo(copy);
            return copy.ToArray();
        }
    }

    internal static string RepoFile(params string[] parts)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "MintPlayer.Spark.slnx")))
            directory = directory.Parent;
        return directory is null
            ? throw new InvalidOperationException($"Could not locate the repository root above '{AppContext.BaseDirectory}'.")
            : Path.Combine([directory.FullName, .. parts]);
    }
}
