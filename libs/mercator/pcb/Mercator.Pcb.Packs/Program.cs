using Mercator.Pcb.Packs;

// The built-in PCB part packs (docs/mercator_pcb_PRD.md §5.4 L5, S12, D8): LibrePCB's and KiCad's libraries at the versions
// pins.txt pins, converted to the pack format by the PCB library's readers, one gzipped JSON file per library, the index the
// browser searches, and a report of what was left out and why.
//
// Usage: Mercator.Pcb.Packs --pins <pins.txt> --cache <folder> --out <folder> [--offline]
//   --cache  where the upstream archives are kept, by SHA-256; a missing one is downloaded, every one is checked.
//   --out    the packs folder, replaced whole when the build succeeds.
//   --offline  never download (the image's packs stage has fetched every archive with fetch.sh).
try
{
    var options = BuildOptions.Parse(args);
    var report = await PackBuilder.BuildAsync(options, CancellationToken.None);
    Console.WriteLine(report.Summary());
    return 0;
}
catch (PackBuildException exception)
{
    Console.Error.WriteLine(exception.Message);
    return 1;
}
