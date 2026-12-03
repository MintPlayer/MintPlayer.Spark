using System.Diagnostics;
using Xunit.Abstractions;

namespace Mercator.Tests.Acad;

/// <summary>
/// Runs only where the independent readers are installed: <c>MERCATOR_AUDIT_PYTHON</c>, a Python with ezdxf, and for
/// the DWG audit <c>MERCATOR_DWGREAD</c>, LibreDWG's <c>dwgread</c> as well. CI sets both (the App suites job).
/// </summary>
public sealed class IndependentAuditFactAttribute : FactAttribute
{
    public IndependentAuditFactAttribute(bool dwg)
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("MERCATOR_AUDIT_PYTHON")))
            Skip = "Set MERCATOR_AUDIT_PYTHON to a Python with ezdxf to run it.";
        else if (dwg && string.IsNullOrEmpty(Environment.GetEnvironmentVariable("MERCATOR_DWGREAD")))
            Skip = "Set MERCATOR_DWGREAD to LibreDWG's dwgread to run it.";
    }
}

/// <summary>
/// D9's independent check (docs/mercator_PRD.md §5.8): readers that share no code with ours read what our library
/// writes. Every S4 sample is written to every target the way <see cref="AcadRoundTripTests"/> writes it, and
/// <c>audit.py</c> then checks each file:
/// <list type="bullet">
/// <item>A DXF goes through ezdxf's <c>recover</c> (MIT) and its auditor.</item>
/// <item>A DWG goes through LibreDWG's <c>dwgread</c>. LibreDWG is GPL-3.0, run here as a separate program and never
/// linked into or shipped with anything.</item>
/// </list>
/// Both count the entities per type against the sample as ezdxf reads it. An audit error or fix, a failed read, a reader
/// error, or an entity lost or added fails the test. The report goes to the test output. CI installs the tools:
/// <c>.github/workflows/test.yml</c> and <c>tools/ci/build-libredwg.sh</c>.
/// </summary>
public sealed class IndependentAuditTests(ITestOutputHelper output)
{
    // Generous: the whole audit takes seconds (ezdxf 5 s for the 84 DXF files).
    private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(5);

    [IndependentAuditFact(dwg: false)]
    public void Ezdxf_audits_every_DXF_we_write() => Audit(dwg: false);

    [IndependentAuditFact(dwg: true)]
    public void LibreDWG_reads_every_DWG_we_write() => Audit(dwg: true);

    private void Audit(bool dwg)
    {
        var directory = Directory.CreateTempSubdirectory("mercator-audit-");
        try
        {
            foreach (var (name, bytes) in AcadRoundTripTests.GeneratedSamples())
            {
                foreach (var target in AcadRoundTripTests.Targets.Where(t => t.Dwg == dwg))
                {
                    var written = AcadRoundTripTests.Write(name, bytes, target, []);
                    File.WriteAllBytes(Path.Combine(directory.FullName, AcadRoundTripTests.WrittenFileName(name, target)), written);
                }
            }
            List<string> arguments =
            [
                "-I",
                AcadRoundTripTests.RepoFile("apps", "Mercator", "Mercator.Tests", "Acad", "audit.py"),
                AcadRoundTripTests.RepoFile("libs", "mercator", "cad", "conformance", "s4-samples.zip"),
                directory.FullName,
            ];
            if (dwg)
                arguments.AddRange(["--dwgread", Environment.GetEnvironmentVariable("MERCATOR_DWGREAD")!]);
            var (exitCode, report) = Run(Environment.GetEnvironmentVariable("MERCATOR_AUDIT_PYTHON")!, arguments);
            output.WriteLine(report);
            exitCode.Should().Be(0, report);
        }
        finally
        {
            directory.Delete(recursive: true);
        }
    }

    /// <summary>Runs a program to its end, bounded, with both streams read as they come (a full pipe would hang it).</summary>
    private static (int ExitCode, string Output) Run(string program, IEnumerable<string> arguments)
    {
        var start = new ProcessStartInfo(program)
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
        };
        foreach (var argument in arguments)
            start.ArgumentList.Add(argument);
        using var process = Process.Start(start) ?? throw new InvalidOperationException($"Could not start {program}.");
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit(Timeout))
        {
            process.Kill(entireProcessTree: true);
            throw new TimeoutException($"{program} did not finish within {Timeout}.");
        }
        return (process.ExitCode, stdout.Result + stderr.Result);
    }
}
