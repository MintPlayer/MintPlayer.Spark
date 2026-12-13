# Mercator spikes: the scripts outside the test projects

The results are in [PRD §5.1 and §5.2](../../../docs/mercator_PRD.md). S1, S2 and S7 are benchmarks in the libraries
and the app's lab pages; S3 is `Mercator.Tests/StorageBenchmark.cs`. This folder holds what runs outside .NET and the browser:
the Python and Node scripts that write the samples and reference values, and check the results independently.

The tools are installed **outside the repository**, never into its `node_modules` or a virtualenv inside it. The
pinned versions are the ones that wrote the committed files:

| Tool | Version | Licence | Used by |
|---|---|---|---|
| ezdxf | 1.4.3 | MIT | `s4/generate.py`, and `Mercator.Tests/Acad/audit.py` since Stage 1 |
| pyproj (PROJ 9.5.1) | 3.7.2 | MIT | `s6/reference.py` |
| proj4 | 2.23.0 | MIT | `s6/grid-check.mjs` (the app's own copy is `libs/mercator/core`'s dependency) |
| geotiff | 3.0.5 | MIT | `s6/grid-check.mjs` |

Run Python with `-I` (isolated), so a file next to the script or in the current directory can't shadow a module.

## S4: the round trip (ACadSharp at the spike, our library since Stage 1)

1. **Samples.** `python -I s4/generate.py <repo>/libs/mercator/cad/conformance/s4-samples.zip` writes one DXF 2018
   per entity type, table and object, audits each with ezdxf, and exits 1 on an audit error. The zip has fixed
   timestamps, so the same ezdxf writes the same bytes. Rebuild it with the script, never by hand.
2. **Round trip.** `Mercator.Tests/Acad/AcadRoundTripTests.cs` reads every sample with our library's C# build
   (`libs/mercator/cad`; ACadSharp at the spike), writes it to each target (DWG R2000, 2004, 2010, 2013 and 2018; DXF
   R2000 and 2018), reads it back and compares fingerprints (`CadFingerprint.cs`). The results are two goldens:
   `RoundTripCoverage.golden.txt`, and `libs/mercator/cad/conformance/s4-written.golden.txt`, the size and SHA-256 of
   every written file, which the TypeScript build must write identically (`libs/mercator/cad/src/conformance.test.ts`):
   ```
   SPARK_UPDATE_GOLDEN=1 dotnet test apps/Mercator/Mercator.Tests --filter FullyQualifiedName~AcadRoundTripTests
   ```
   With `MERCATOR_S4_OUT=<dir>` the test also keeps every written file, plus a `.diff.txt` per file.
3. **Independent audit.** Since Stage 1 a test on CI (PRD §5.8): `Mercator.Tests/Acad/IndependentAuditTests.cs` writes
   every sample to every target and runs `Mercator.Tests/Acad/audit.py`. ezdxf's `recover` audits each DXF, and
   LibreDWG's `dwgread` reads each DWG. For each file it reports the errors, fixes or warnings, and the entities lost or
   added against the original sample. By hand:
   `python -I ../Mercator.Tests/Acad/audit.py <s4-samples.zip> <MERCATOR_S4_OUT dir> [--dwgread <dwgread>]`.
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

## S13: our DWG reader on a large drawing

1. **The drawing.** `Mercator.Tests/Acad/S13Drawing.cs` writes S1's survey mix (seed 1972, eight layers, points as
   inserts of a block with three attributes) as DWG R2018 (AC1032) and R2004 (AC1018), with ACadSharp, which is still
   the test project's reference:
   ```
   MERCATOR_BENCH=1 MERCATOR_S13_OUT=<dir> dotnet test apps/Mercator/Mercator.Tests --filter FullyQualifiedName~S13Drawing
   ```
   `MERCATOR_S13_COUNT` changes the count (default 1,000,000). The 1M R2018 file is 86.4 MB, and is not committed.
2. **Node.** `node s13/bench.mjs <file.dwg> [--runs 3] [--lib <index.ts>]` bundles the library with esbuild and reads
   the file in a child process:
   - each read's time, and the largest heap a GC found in use (`--trace-gc`);
   - the peak RSS;
   - the smallest `--max-old-space-size` a read succeeds in, bisected to 16 MB (`--no-search` skips it).

   `--lib` points it at another build of the library, such as a copy with `i64` handles.
3. **The browser.** `/lab/dwg` in a dev build (D31) reads a picked file in a Web Worker, as the import will. On a
   phone, pick the file from the phone's storage. On a desktop, `?src=<url>&runs=3&auto=1` fetches and reads it
   unattended, and the result lands in `window.__benchResult`. A Chrome worker has no `performance.memory`, so the page
   shows times and counts only. The heap comes from DevTools: attach to the worker, read `Runtime.getHeapUsage` while
   it reads, then again after `HeapProfiler.collectGarbage` for the document it holds.

## S18: one WebGL context, several panes

The results are in PRD §5.56. Serve `s18/index.html` from any static server and open it in a window that stays visible
(a covered one gets no animation frames). In the console:

- `await all()` runs every case and answers the times; `wholeMs` is a whole frame, the GPU's work included.
- `await run({ mode: 'draw2d', panes: 2, width: 1920, height: 1080 })` runs one. The modes are `direct`, `draw2d` and
  `bitmap`.
- `contexts(40)` says how many WebGL contexts the browser keeps.
