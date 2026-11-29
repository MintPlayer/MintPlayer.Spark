using System.Globalization;
using System.IO.Compression;
using System.Text;
using ACadSharp;
using ACadSharp.IO;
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
/// Spike S4 (docs/mercator_PRD.md §5.1, D9): what ACadSharp keeps when it reads a drawing and writes it again, per sample
/// and per target format. The samples are written by ezdxf, independently of ACadSharp, one per entity type, table and
/// object (<c>apps/Mercator/spikes/s4/generate.py</c>). The result is the coverage table
/// <c>RoundTripCoverage.golden.txt</c>, so an ACadSharp update that loses or keeps something more shows as its diff;
/// <c>SPARK_UPDATE_GOLDEN=1</c> rewrites it. With <c>MERCATOR_S4_OUT=&lt;dir&gt;</c> the written files are kept for the
/// ezdxf audit and the DWG TrueView and ODA File Converter checks (<c>apps/Mercator/spikes/README.md</c>).
/// </summary>
public sealed class AcadRoundTripTests(ITestOutputHelper output)
{
    private static readonly Target[] Targets =
    [
        new("DWG R2000", ACadVersion.AC1015, Dwg: true),
        new("DWG 2004", ACadVersion.AC1018, Dwg: true),
        new("DWG 2007", ACadVersion.AC1021, Dwg: true),
        new("DWG 2010", ACadVersion.AC1024, Dwg: true),
        new("DWG 2013", ACadVersion.AC1027, Dwg: true),
        new("DWG 2018", ACadVersion.AC1032, Dwg: true),
        new("DXF R2000", ACadVersion.AC1015, Dwg: false),
        new("DXF 2018", ACadVersion.AC1032, Dwg: false),
    ];

    private sealed record Target(string Name, ACadVersion Version, bool Dwg);

    [Fact]
    public void Generated_samples_round_trip_as_the_coverage_table_says()
    {
        using var archive = ZipFile.OpenRead(RepoFile("apps", "Mercator", "Mercator.Tests", "Acad", "s4-samples.zip"));
        var samples = archive.Entries
            .OrderBy(e => e.Name, StringComparer.Ordinal)
            .Select(e => (e.Name, Bytes(e.Open())))
            .ToList();
        var actual = Coverage(samples);
        output.WriteLine(actual);
        if (Environment.GetEnvironmentVariable("SPARK_UPDATE_GOLDEN") == "1")
            File.WriteAllText(GoldenPath, actual);
        actual.Should().Be(File.ReadAllText(GoldenPath).Replace("\r\n", "\n"));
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
        var table = Coverage(samples);
        output.WriteLine(table);
        File.WriteAllText(Path.Combine(OutDirectory ?? directory, "public-coverage.txt"), table);
    }

    private static string GoldenPath => RepoFile("apps", "Mercator", "Mercator.Tests", "Acad", "RoundTripCoverage.golden.txt");

    private static string? OutDirectory => Environment.GetEnvironmentVariable("MERCATOR_S4_OUT") is { Length: > 0 } dir ? dir : null;

    /// <summary>What one round trip did to one sample: the write or read that failed, or what it lost, changed and added.</summary>
    private sealed record Outcome(string? Failure, List<string> Lost, List<string> Changed, int Added, List<string> Notices);

    /// <summary>
    /// One line per sample and target: <c>sample | target | what changed</c>. What changes in every sample a target
    /// writes (the document's own layouts and tables, written the writer's way) is listed once, as <c>(every sample)</c>,
    /// so a sample's line shows only what its own content lost.
    /// </summary>
    private static string Coverage(IEnumerable<(string Name, byte[] Bytes)> samples)
    {
        // ACadSharp's ToString of xdata records and colours follows the current culture; the table must not.
        var culture = CultureInfo.CurrentCulture;
        CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
        try
        {
            return CoverageInvariant(samples);
        }
        finally
        {
            CultureInfo.CurrentCulture = culture;
        }
    }

    private static string CoverageInvariant(IEnumerable<(string Name, byte[] Bytes)> samples)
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
            var repairs = Repair(original);
            var before = CadFingerprint.Of(original);
            reads.Add((name, $"{before.Count} items{(repairs.Count > 0 ? $"; repaired {string.Join(", ", repairs)}" : "")}{Notices(notices)}"));
            foreach (var target in Targets)
                outcomes.Add((name, target, RoundTrip(name, bytes, target, before)));
        }

        var table = new StringBuilder();
        var baselines = new Dictionary<Target, HashSet<string>>();
        foreach (var target in Targets)
        {
            var written = outcomes.Where(o => o.Target == target && o.Outcome.Failure is null).Select(o => o.Outcome.Changed).ToList();
            var baseline = written.Count > 1
                ? written.Skip(1).Aggregate(written[0].ToHashSet(StringComparer.Ordinal), (common, next) => { common.IntersectWith(next); return common; })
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

    private static Outcome RoundTrip(string name, byte[] bytes, Target target, SortedDictionary<string, List<string>> before)
    {
        var notices = new List<string>();
        // A fresh read per target: a writer may change the document it writes.
        var doc = Read(name, bytes, []);
        Repair(doc);
        doc.Header.Version = target.Version;
        byte[] written;
        try
        {
            using var stream = new MemoryStream();
            if (target.Dwg)
            {
                var configuration = new DwgWriterConfiguration
                {
                    CloseStream = false,
                    WriteShapes = true,
                };
                DwgWriter.Write(stream, doc, configuration, (_, e) => Notice(notices, e));
            }
            else
            {
                var configuration = new DxfWriterConfiguration
                {
                    CloseStream = false,
                    WriteShapes = true,
                };
                DxfWriter.Write(stream, doc, false, configuration, (_, e) => Notice(notices, e));
            }
            written = stream.ToArray();
        }
        catch (Exception exception)
        {
            return new Outcome($"write fails: {Describe(exception)}", [], [], 0, notices);
        }
        if (OutDirectory is { } directory)
        {
            Directory.CreateDirectory(directory);
            var file = $"{Path.GetFileNameWithoutExtension(name).Replace('/', '_')}.{target.Name.Replace(' ', '-')}.{(target.Dwg ? "dwg" : "dxf")}";
            File.WriteAllBytes(Path.Combine(directory, file), written);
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

    /// <summary>
    /// What Mercator's import must do before ACadSharp can write a drawing as DWG: point the header's current styles,
    /// layer and linetype at entries that exist. A DXF may name ones its tables lack (ezdxf names dimension style ISO-25),
    /// and the DWG writer then throws <see cref="KeyNotFoundException"/>. Returns what it changed.
    /// </summary>
    private static List<string> Repair(CadDocument doc)
    {
        var repairs = new List<string>();
        var header = doc.Header;
        if (!doc.DimensionStyles.Contains(header.CurrentDimensionStyleName))
        {
            repairs.Add($"$DIMSTYLE {header.CurrentDimensionStyleName} → Standard");
            header.CurrentDimensionStyleName = "Standard";
        }
        if (!doc.TextStyles.Contains(header.CurrentTextStyleName))
        {
            repairs.Add($"$TEXTSTYLE {header.CurrentTextStyleName} → Standard");
            header.CurrentTextStyleName = "Standard";
        }
        if (!doc.TextStyles.Contains(header.DimensionTextStyleName))
        {
            repairs.Add($"$DIMTXSTY {header.DimensionTextStyleName} → Standard");
            header.DimensionTextStyleName = "Standard";
        }
        if (!doc.Layers.Contains(header.CurrentLayerName))
        {
            repairs.Add($"$CLAYER {header.CurrentLayerName} → 0");
            header.CurrentLayerName = "0";
        }
        if (!doc.LineTypes.Contains(header.CurrentLineTypeName))
        {
            repairs.Add($"$CELTYPE {header.CurrentLineTypeName} → ByLayer");
            header.CurrentLineTypeName = "ByLayer";
        }
        return repairs;
    }

    private static CadDocument Read(string name, byte[] bytes, List<string> notices)
    {
        using var stream = new MemoryStream(bytes);
        return name.EndsWith(".dwg", StringComparison.OrdinalIgnoreCase)
            ? DwgReader.Read(stream, (_, e) => Notice(notices, e))
            : DxfReader.Read(stream, (_, e) => Notice(notices, e));
    }

    /// <summary>Errors and unsupported or unimplemented parts; warnings are left out.</summary>
    private static void Notice(List<string> notices, NotificationEventArgs e)
    {
        if (e.NotificationType is NotificationType.Error or NotificationType.NotSupported or NotificationType.NotImplemented)
            notices.Add($"{e.NotificationType}: {e.Message}");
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

    private static string RepoFile(params string[] parts)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "MintPlayer.Spark.slnx")))
            directory = directory.Parent;
        return directory is null
            ? throw new InvalidOperationException($"Could not locate the repository root above '{AppContext.BaseDirectory}'.")
            : Path.Combine([directory.FullName, .. parts]);
    }
}
