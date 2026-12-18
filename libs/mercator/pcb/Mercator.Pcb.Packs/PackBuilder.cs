using System.Diagnostics;

namespace Mercator.Pcb.Packs;

/// <summary>One build: the archives, the two sources, the checks, the gap list, the files.</summary>
internal static class PackBuilder
{
    public static async Task<PackReport> BuildAsync(BuildOptions options, CancellationToken cancellationToken)
    {
        var clock = Stopwatch.StartNew();
        var pins = Pin.Read(options.Pins);
        var unknown = pins.FirstOrDefault(pin => pin.Source is not (KicadPacks.Source or LibrepcbPacks.Source));
        if (unknown is not null)
            throw new PackBuildException($"pins.txt: {unknown.Source} is neither {KicadPacks.Source} nor {LibrepcbPacks.Source}.");

        var archives = new Dictionary<Pin, string>();
        var mismatches = new List<string>();
        using (var http = Archives.CreateClient())
        {
            foreach (var pin in pins)
            {
                var (path, mismatch) = await Archives.EnsureAsync(pin, options.Cache, options.Offline, http, cancellationToken);
                archives[pin] = path;
                if (mismatch is not null)
                    mismatches.Add(mismatch);
            }
        }

        if (mismatches.Count > 0)
            throw new PackBuildException(string.Join(Environment.NewLine, mismatches.Append(
                "A pinned commit's files cannot change, so a different content hash is a different archive: check it before pinning it.")));

        var libraries = new List<SourcedLibrary>();
        libraries.AddRange(KicadPacks.Read(pins.Where(pin => pin.Source == KicadPacks.Source), archives));
        libraries.AddRange(LibrepcbPacks.Read(pins.Where(pin => pin.Source == LibrepcbPacks.Source), archives));

        var report = new PackReport();
        PackChecks.Run(libraries, report);
        PackGaps.Find(libraries, report);
        var models = await PackModels.ResolveAsync(libraries, archives, options, report, cancellationToken);
        // After the models: a footprint's version counts the one it names.
        var basics = PackBasics.Pack(PackBasics.List(), libraries);
        PackModels.FetchFirst(models, basics);
        PackOutput.Write(libraries, options.Out, report, clock, models, basics);
        return report;
    }
}
