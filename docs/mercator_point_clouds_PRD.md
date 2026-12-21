# Mercator: point clouds, and meshes made from them

Issue [#762](https://github.com/MintPlayer/MintPlayer.Spark/issues/762) has the study of 2026-12-05: formats, libraries, licences, and drone photogrammetry. This file is the plan for the clouds and the meshes. It is Stage 7
of `docs/mercator_PRD.md` §6, brought forward by the owner on 2026-12-21 (`docs/mercator_3d_views_PRD.md` §5, §7). Photogrammetry (#762 §4.3) and orthophotos (§4.2) are not in it.

## 0. Where it stands

- **NOW:** building the first pull request (§5), branch `feat/762-mercator-point-clouds`. In `libs/mercator/cloud`: LAS, LAZ and COPC are read (`las.ts`, `laz/`). Next: E57, lists of points, the tiles (C2's four steps), then the app.
  C2's numbers in a real browser and C4 on a phone are still to be measured.
- **The spikes' code** is not in the repository: `cloud-spike/` in the session's scratchpad (`chunk-table.mjs`, `laz-js.mjs`, `chunks.mjs`, `tiles.mjs`). What has to be known of it is in D3, D4 and D6.
- **What it builds on:** the one 3D renderer with cuts and cameras (`libs/mercator/view3d`: `TiledCloud`, `SceneSource`, `Cut`), the project's origin and coordinate system (`ProjectOrigin`), and the 3D window that every kind of
  thing shares (`stage3d`). All of it is in #925, #926 and #927.

## 1. What was asked

- 2026-12-20, "Point clouds are planned for the future - yet these will also have to be drawn on a 3D renderer for the entire project."
- 2026-12-21, "the Model is the one source-of-truth on which all views, sections, and camera-perspectives are based", also for a point cloud, "or when we create meshes for a point cloud".
- In #762: "Point cloud => doorsnede van x millimeter (10 mm) => export to dxf".
- 2026-12-21, "Do you want to use webassembly? Or could we do everything in ecmascript?" (D6)
- 2026-12-21, "If you know how to process LAZ and E57 files, you can include it into the current work." (D7)

## 2. What was found

- **F1 — The renderer is ready for them.** A made-up cloud of 10 million points in tiles is drawn, cut and photographed beside a board and a drawing (3D views PRD, S10). `TiledCloud` asks a `CloudStore` for tiles; nothing
  gives it real ones yet.
- **F2 — The browser build of laz-perf only reads** (`laz-perf` 0.0.7, Apache-2.0: its types have `LASZip` and `ChunkDecoder`, and no encoder). So a LAS file can't be made into COPC in the browser with it, as #762 §4.1
  proposed.
- **F3 — Reading LAZ is slow.** 0.87 million points a second on one thread (C1), so 100 million take about two minutes. Reading them from the disk and packing them again are 4 to 100 times faster.
- **F4 — Tiles of our own are as small as LAZ:** 7.8 bytes a point against 7.6, deflated by columns (C1). They can be read by the browser's own `DecompressionStream`.
- **F5 — 16 bits are not exact enough for a place.** In the coarsest tile of C1's cloud one step would be 71 mm. A LAS file keeps whole numbers with a scale of its own (0.01 or 0.001 of a unit).
- **F6 — `LASZip` in laz-perf wants the whole file in its memory,** which has a limit of 2 to 4 GB. `ChunkDecoder` takes one chunk (50,000 points as a rule), but where the chunks are stands in a table that is compressed too, and
  that the package doesn't read.
  - Its memory grows while it decodes, so a view of it made before `getPoint` can be empty after it.
- **F7 — What is kept in the browser belongs to the account** and is emptied when somebody else signs in, or at sign-out (`drawing-cache-scope.ts`). That goes for clouds too.
- **F9 — What a surveyor's office has** (the owner's example, counted without names, 2026-12-21). The scans of a Trimble SX10 are exported from Trimble Business Center (TBC) as **LAS**: the folder has 637 of the notes
  that TBC writes beside each export (`<name>.las.txt`), and none for another format. The scans themselves are not in the folder, so no real file was tried yet. E57 is there by name only, in six Pythagoras drawings
  (74 MB).
  - One job has 231 exports: a file for each scan and for each part of a building.
  - The note has the unit and the coordinate system. 142 of the 637 are in Lambert 72, with its parameters as WKT; the other 495 have only a scale factor.
  - What was drawn from the scans are corners of buildings (closed 3D polylines of 3 to 5 points), a lengthwise section and a level section 1 m above the ground. So slices are what clouds are for here.
  - The points measured with GPS come as lists of number, x, y, z and code. Mercator's reader takes all five files of the example as they are, with tabs and decimal commas too.
- **F8 — A project's members are references to documents** (`ProjectMember`: a drawing, a component or a code library), and where they stand is kept beside them (`ProjectPlace`).

## 3. Decisions

All of them are Claude's proposals, unless the owner is named.

- **D1 — A cloud is a document of its own, and a new kind of member of a project.** It keeps the name, the number of points, the box, the coordinate system, the unit and a fingerprint of the file. As the 3D views PRD's D32 says,
  it is part of the model: views, sections and cameras are made from it, and never the other way round.
- **D2 — The points stay on the user's own computer** (#762 Q-B's first option). The server never gets them. On another computer the project shows the cloud's box and asks for the file; the fingerprint says whether it is the
  same one.
  - *Rejected for now:* on the server. A cloud of 100 million points is 0.8 GB (F4), and a user has 500 MB.
- **D3 — A COPC file is read where it is, and everything else becomes tiles of our own** in the browser's private storage. Our tiles hold the file's whole numbers, by columns, deflated (F4, F5). *Rejected:* COPC for everything,
  because the browser can't write it (F2).
  - **How they are made (C2),** in four steps, so that memory doesn't follow the size of the cloud:
    1. Each worker decodes chunks and appends their points to a file of its own, sorted by cell of a grid of 64 × 64 × 64. No two workers write the same file, so nothing has to wait.
    2. Cells are put together to units of at most 2 million points. A cell with more is sorted again into its own 64 × 64 × 64. That is what a stray point far away does: it puts the whole cloud into a few cells.
    3. Each unit becomes a part of the octree. A tile holds the first point in each cell of its own grid of 128 × 128 × 128, and its children the rest, so every point is in exactly one tile. Fewer than 2,000 points stay
       with their parent.
    4. The tiles above the units take their points from the units' top tiles.
  - **A tile's side is a power of two of the file's own whole numbers,** so which tile a point is in is found by shifting bits, and is exact.
- **D4 — Several workers read,** each with chunks of its own (F3). For that we read the chunk table ourselves (F6, C3).
- **D6 — Everything in TypeScript, and no WebAssembly** (the owner's question). LAS, XYZ and PTS need no decoder, and E57 is whole numbers packed in bits beside an XML text. Only LAZ needs one, and in plain JavaScript it is as
  fast as laz-perf's WASM (C6). So there is one language, no package at version 0.0.7, no 214 KB binary, and none of its traps (F6).
  - It is a port of laz-perf, which is Apache-2.0: the file says so, and the licence goes with it.
  - *Rejected:* laz-perf itself. It works, and stays what our decoder is compared with in the spikes.
- **D7 — LAS, LAZ and E57 are all in the first pull request** (owner, 2026-12-21), with XYZ and PTS.
- **D8 — Many files can be opened at once, and make one cloud with parts** (F9: 231 files for one job). A part can be hidden, and keeps its name.
- **D9 — TBC's note beside a file is read when it is chosen too:** it has the coordinate system, which its LAS file may not have. Otherwise Mercator asks.
- **D5 — A slice is the cut that is there already,** with a thickness (3D views PRD, D19 and D20). `TiledCloud.pointsAfter` gives its points at full detail.

## 4. Spikes

- [x] **C1 — How fast is LAZ read, and how small are tiles of our own?** (2026-12-21.) Node, one thread, laz-perf 0.0.7, on the public sample `autzen-classified.copc.laz` (81 MB, 10,653,336 points, 278 nodes, 6 levels).

  | | points a second |
  |---|---|
  | from the disk | 101 million |
  | decoding LAZ | 0.87 million |
  | into columns | 20 million |
  | deflate, level 3 | 3.4 million |

- [x] **C2 — Can a LAZ file of any size become tiles within a fixed memory?** Passes when a worker's heap stays under 512 MB (as S14 did for drawings), every point is in exactly one tile, and the time for 100 million
  points is known. **Passed in Node (2026-12-21);** the browser is still to be measured. The points were read back from the tiles and compared with those of the file by a sum over all their values.

  | Cloud | Points | Workers | Time | Memory of the whole process |
  |---|---|---|---|---|
  | `autzen-classified.copc.laz` | 10.7 million | 4 | 8.6 s | 473 MB |
  | the same, five times beside itself | 53.3 million | 4 | 35 s | 517 MB |
  | `autzen.laz` (format 3), in a box 500 times larger, as with one stray point | 10.7 million | 2 | 15.4 s | 325 MB |

  - So 100 million points take a little over a minute. Two thirds of it is decoding.
  - The tiles have 12,000 points as a rule, and 88,000 at most. They take 5.4 to 8.2 bytes a point.
- [x] **C3 — The chunk table** (F6), read by our own code, and the chunks decoded by several workers at once. Passes when the points are the same as laz-perf's own reading of the whole file. **Passed (2026-12-21):** the same
  278 chunks, and no point different of 10,653,336. Four workers decode 2.8 million points a second, one 0.87 million.
- [x] **C6 — Is WebAssembly needed for LAZ?** Passes when plain JavaScript gives the same bytes, at half the speed or better. **Passed for the point formats 0 to 3 (2026-12-21):** 72 chunks of `autzen.laz` are the same byte for
  byte, at 0.93 million points a second against 0.91 for laz-perf's WASM.
  - The formats 6 to 8 (COPC, and newer drones) keep each kind of value apart, so the time, the angle and the scan line are passed over.
  - **As built:** 3.7 million points of both samples (formats 3 and 7) are the same as laz-perf's: place, brightness, class and colour. 0.81 to 0.85 million points a second against 0.91 to 0.95.
  - Files whose scanner has several channels are read as LASzip's version 3 or 4 says, but none was at hand to try.
- [ ] **C7 — E57,** read by our own code: several scans with their own place and turn. Passes when the points are those that another reader gives, on public samples.
- [ ] **C4 — How much can a phone draw?** The points per frame at 30 fps, on the owner's phone.
- [ ] **C5 — Lines from a slice.** Can the points of a slice of 10 mm become lines for a DXF, and how far are they from the points?

## 5. Order

One pull request for each.

1. **Open a cloud:** LAS, LAZ, COPC, E57, XYZ and PTS (D7), one file or many (D8), in a project's 3D window beside everything else. Colours by the file's own, height, brightness or class. Cuts and cameras work, because they are the scene's.
2. **Slices and drawing on it:** a slice of so many millimetres, exported as DXF; snapping to points; measuring.
3. **Cleaning:** thinning, loose points, ground against the rest.
4. **Meshes:** the ground as triangles (with Stage 6's terrain), volumes, and what a cloud of an object needs.

## 6. Questions for the owner

- Is it right that a cloud stays on the computer where it was opened (D2)?
- One or two real LAS files from TBC, and one E57, to try. They stay out of the repository.

## 7. Log

- **2026-12-21:** started, from #762. C1, C2 and C3 done, in Node, on two public samples.
  - Found on the way: CI's job E2E 2/2 took 17 to 18 minutes of its 20 in three of five runs, and ran out of time once (run 50842210468), about 9 seconds before its end. All its tests had run by then, and their results
    were lost with it. The last 3 minutes went to the report of the browser's coverage: `tools/browser-coverage.mjs` parsed every script again for every reading, and the workers are read each second. It parses each
    script once now: 66 ms a reading instead of 573, on a script of 2.4 MB, with the same report.
  - The owner asked whether everything can be in ECMAScript. C6 says yes (D6). They pointed to an example of a surveyor's office (F9), and want LAZ and E57 in the first pull request (D7).
  - C2's first comparison said that points differed. The sums were at fault: they passed 2^53, where whole numbers are rounded, so the order counted.
