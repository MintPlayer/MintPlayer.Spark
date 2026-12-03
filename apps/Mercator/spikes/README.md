# Mercator spikes: the scripts outside the test projects

The results are in [PRD §5.1](../../../docs/mercator_PRD.md). S1, S2 and S7 are benchmarks in the libraries and the
app's lab pages; S3 is `Mercator.Tests/StorageBenchmark.cs`. This folder holds what runs outside .NET and the browser:
the Python and Node scripts that write the samples and reference values, and check the results independently.

The tools are installed **outside the repository**, never into its `node_modules` or a virtualenv inside it. The
pinned versions are the ones that wrote the committed files:

| Tool | Version | Licence | Used by |
|---|---|---|---|
| ezdxf | 1.4.3 | MIT | `s4/generate.py`, `s4/audit.py` |
| pyproj (PROJ 9.5.1) | 3.7.2 | MIT | `s6/reference.py` |
| proj4 | 2.23.0 | MIT | `s6/grid-check.mjs` (the app's own copy is `libs/mercator/core`'s dependency) |
| geotiff | 3.0.5 | MIT | `s6/grid-check.mjs` |

Run Python with `-I` (isolated), so a file next to the script or in the current directory can't shadow a module.

## S4: ACadSharp round trip

1. **Samples.** `python -I s4/generate.py <repo>/apps/Mercator/Mercator.Tests/Acad/s4-samples.zip` writes one DXF 2018
   per entity type, table and object, audits each with ezdxf, and exits 1 on an audit error. The zip has fixed
   timestamps, so the same ezdxf writes the same bytes. Rebuild it with the script, never by hand.
2. **Round trip.** `Mercator.Tests/Acad/AcadRoundTripTests.cs` reads every sample with ACadSharp, writes it to each
   target (DWG R2000, 2004, 2007, 2010, 2013 and 2018; DXF R2000 and 2018), reads it back and compares fingerprints
   (`CadFingerprint.cs`). The result is a golden, `RoundTripCoverage.golden.txt`:
   ```
   SPARK_UPDATE_GOLDEN=1 dotnet test apps/Mercator/Mercator.Tests --filter FullyQualifiedName~AcadRoundTripTests
   ```
   With `MERCATOR_S4_OUT=<dir>` the test also keeps every written file, plus a `.diff.txt` per file.
3. **Independent audit.** `python -I s4/audit.py <s4-samples.zip> <MERCATOR_S4_OUT dir>` reads every written DXF with
   ezdxf's `recover`. For each file it reports the auditor's errors and fixes, and the entities lost or added against
   the original sample.
4. **Public samples.** `Public_samples_round_trip` runs only with `MERCATOR_S4_SAMPLES=<dir>`, a folder of DXF and DWG
   files that are not committed. The ones S4 used are ACadSharp's own (MIT), from
   `https://github.com/DomCR/ACadSharp/tree/master/samples` (AutoCAD-written, R14–2018). It writes
   `public-coverage.txt` to `MERCATOR_S4_OUT`, or else to the samples folder.
5. **Owner step.** Audit the written DWG files in DWG TrueView or ODA File Converter (both free, both need installing),
   and convert the samples with ODA File Converter into each DWG version, so the DWG reads no longer depend on
   ACadSharp's own writer.

## S6: Lambert 72 to Lambert 2008

1. **Reference.** `python -I s6/reference.py <repo>/libs/mercator/core/src/fixtures/bd72-etrs89-grid.json` asks PROJ for
   its operations from EPSG:31370 to EPSG:3812. PROJ fetches NGI's grid `be_ign_bd72lb72_etrs89lb08` from
   cdn.proj.org. For a 20 km lattice over Belgium, the script writes both PROJ results: with the grid, and with the
   seven-parameter Helmert.
2. **The browser's path.** Download the grid from `https://cdn.proj.org/be_ign_bd72lb72_etrs89lb08.tif` into a folder of
   its own, then run `node s6/grid-check.mjs <the .tif> <the fixture>`. It loads the grid into proj4js through
   geotiff.js and prints the forward and inverse differences from PROJ, in millimetres, and the load and per-point
   times.
3. `libs/mercator/core/src/grid-reference.test.ts` keeps the seven-parameter measurement in the test suite. It needs
   no download.
