# Mercator: point clouds, and meshes made from them

Issue [#762](https://github.com/MintPlayer/MintPlayer.Spark/issues/762) has the study of 2026-12-05: formats, libraries, licences, and drone photogrammetry. This file is the plan for the clouds and the meshes. It is Stage 7
of `docs/mercator_PRD.md` §6, brought forward by the owner on 2026-12-21 (`docs/mercator_3d_views_PRD.md` §5, §7). Photogrammetry (#762 §4.3) and orthophotos (§4.2) are not in it.

## 0. Where it stands

- **The first pull request (§5) is merged** (#929): a cloud is opened from its files and stands in the project's 3D. NEXT: the second one, slices as DXF, snapping and measuring.
- **A fifth kind of file, the SX10's own scans** (`.rwcx`), came with the field scans (#928 phase 2, pull request #931,
  [mercator_field_scans_PRD.md](mercator_field_scans_PRD.md)): the scans of a job become one cloud of its project, each scan a part placed by its
  station (D20), which a correction of the station moves (D34), and coloured from the instrument's photographs (D31).
- **Where it is:**
  - `libs/mercator/cloud` reads the files and makes the tiles, and knows nothing of the app: `open.ts` (which kind of file), `las.ts` with `laz/`, `e57/`, `text.ts`, `rwcx.ts` with `scan-colors.ts`, `look.ts` (what is in the chosen files, and their fingerprint),
    `crs.ts`, `tiles/` (`make.ts` says who does what, `worker.ts` does it, `crew.ts` carries it to other workers), `kept.ts` (the folder's last file), `measure.ts` and `view.ts` (the tiles as the renderer wants them).
  - `libs/mercator/view3d`: `tiled-cloud.ts` draws them, and `ray-points.ts` finds the point under a press.
  - The app: `ClientApp/src/app/clouds/` (the window to open one, the worker, the folders), `projects/project-clouds.ts` with its tools, and `PointCloud` with its endpoints on the server.
- **NEXT: planes with a slider** (§5, item 3; D12 to D18), asked by the owner on 2026-12-25. Its first spike (C8) passed that day; C9 to C15 come before what they decide. Slices (item 2) are built as the strip section, pull request #950.
  The two reports behind it are in the git-ignored `tmp/views-3d/`: `v3-12-planes-others.md` and `v3-13-planes-our-code.md`; the trial is `harness/planes.ts`.
- **Still open:** C4 on a phone (§6), and C5.
- **What it builds on:** the one 3D renderer with cuts and cameras (`libs/mercator/view3d`: `TiledCloud`, `SceneSource`, `Cut`), the project's origin and coordinate system (`ProjectOrigin`), and the 3D window that every kind of
  thing shares (`stage3d`). All of it is in #925, #926 and #927.

## 1. What was asked

- 2026-12-20, "Point clouds are planned for the future - yet these will also have to be drawn on a 3D renderer for the entire project."
- 2026-12-21, "the Model is the one source-of-truth on which all views, sections, and camera-perspectives are based", also for a point cloud, "or when we create meshes for a point cloud".
- In #762: "Point cloud => doorsnede van x millimeter (10 mm) => export to dxf".
- 2026-12-21, "Do you want to use webassembly? Or could we do everything in ecmascript?" (D6)
- 2026-12-21, "If you know how to process LAZ and E57 files, you can include it into the current work." (D7)
- 2026-12-25: "When the user wants to interpolate planes from a point-cloud, can't we provide a slider (input type range) that regulates the allowed divergence for a plane, and visualize the result?" And on the proposal to make it a milestone, with a slider for *Find the lines* in it: "yes, if necessary launch a new team to further investigate. Then update the PRD/Plan files, and include several spikes".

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
- **F10 — Nothing in Mercator finds planes for the user** [read, 2026-12-25]. `planesOf` (`cloud/src/match.ts`) fits small flat pieces to lay scans on each other, and throws them away. *Find the lines* (`libs/mercator/fit`) works in a thin section, and takes its
  band from the noise (`max(4 mm, 2.8 × noise)`, `find.ts`), without a setting.
- **F11 — No program was found with a live slider for it** [searched; for RealWorks, Undet, Pythagoras and FARO As-Built nothing could be verified]. CloudCompare runs once for a set of numbers, begins at 0.5% of the size of the cloud (25 cm for 50 m), and doesn't
  give the same answer twice. Cyclone 3DR has an *Extraction tolerance* with a *Preview* button.
- **F12 — The slow work has to be done only once** [measured, C8]. Small flat pieces are joined, the cheapest pair first, and each join keeps the error at which it happens. A slider then only cuts that tree. The books call it agglomerative hierarchical clustering.
- **F13 — The average error of a joined plane is the wrong measure** [measured, C8]. A small piece disappears in the average of a large wall: with the slider at 10 cm there were points 2.1 m beside their plane. When each of the two pieces has to fit the joint plane by itself, that was 0.34 m,
  and at 8 mm it was 63 instead of 126 mm.
- **F14 — The renderer can show it without sending points again** [read]. A number for each point, sent once, and the colours in a small texture: a move of the slider changes only the texture. There is no room for the colours in the uniforms (`renderer.ts`). Flat pieces that can be seen through are
  there already (`ScenePart.flat`).
- **F15 — Tiles know neither directions nor where the scanner stood** [read]. So a plane has no front and back of its own, and the two faces of a thin wall are told apart by their distance only.
- **F16 — Licences and a patent** [searched; this is no legal advice]. CGAL's code is GPL and PEAC's is AGPL, so neither is copied or translated. US patent 9,412,040 (Mitsubishi Electric Research Laboratories, until 2034 by Google Patents, with one in Japan and none shown in Europe) describes joining pieces of
  points in a graph. Its first claim begins with a depth map, a grid of pixels, and joins the node with the least mean squared error first. We have no depth map, and D13 joins another pair by another measure. The owner doesn't want it looked into further (§6).

## 3. Decisions

All of them are Claude's proposals, unless the owner is named.

- **D1 — A cloud is a document of its own, and a new kind of member of a project.** It keeps the name, the number of points, the box, the coordinate system, the unit and a fingerprint of the file. As the 3D views PRD's D32 says,
  it is part of the model: views, sections and cameras are made from it, and never the other way round.
- **D2 — The points stay on the user's own computer** (#762 Q-B's first option). **Taken back 2026-12-22** by the owner: the clouds move to the
  server ([mercator_field_notes_PRD.md](mercator_field_notes_PRD.md) D55, its M9). As it was built first: the server never got them; on another
  computer the project showed the cloud's box and asked for the file, and the fingerprint said whether it was the same one. Since M9 the
  tiles go to the server in slabs as they are made, and another computer reads them from there; asking for the file stays only for a cloud
  made before, whose tiles the server doesn't have.
  - *Rejected for now:* on the server. A cloud of 100 million points is 0.8 GB (F4), and a user has 500 MB.
  - **As built:** the tiles are in the browser's private storage, in one folder for each cloud, named by its fingerprint. So two projects with the same files share it, and opening them again takes no time.
    - The fingerprint is made of a digest of each file, in the order of the digests: the names and the order of the files don't matter.
    - A folder counts only when its last file, `index.json`, is in it. Cancel, or a fault while tiles are made, throws it away. When only the server didn't answer, the tiles stay for the next try.
    - Folders that no cloud of the user is named after are cleared once a visit, except one that is being made (a Web Lock). At a sign-out, or for another account, all of them are (F7).
    - Before it begins there has to be room for 28 bytes a point, and the browser is asked not to clear the storage by itself (`navigator.storage.persist()`).
    - Whose tiles are gone while it is shown, becomes its box again, with "Open the files again…".
- **D3 — Every file becomes tiles of our own,** in the browser's private storage. Our tiles hold the file's whole numbers, by columns, deflated (F4, F5). *Rejected:* COPC as the format of all tiles, because the browser can't write it (F2).
  - *Changed:* COPC files were to be read where they are. But then the user has to choose the file again at every visit, and there would be two ways to draw a cloud. Making tiles of one takes a second for each million points.
  - **How they are made (C2),** in four steps, so that memory doesn't follow the size of the cloud:
    1. Each worker decodes chunks and appends their points to a file of its own, sorted by cell of a grid of 64 × 64 × 64. No two workers write the same file, so nothing has to wait.
    2. Cells are put together to units of at most 2 million points. A cell with more is sorted again into its own 64 × 64 × 64. That is what a stray point far away does: it puts the whole cloud into a few cells.
    3. Each unit becomes a part of the octree. A tile holds the first point in each cell of its own grid of 128 × 128 × 128, and its children the rest, so every point is in exactly one tile. Fewer than 2,000 points stay
       with their parent.
    4. The tiles above the units take their points from the units' top tiles.
  - **A tile's side is a power of two of the file's own whole numbers,** so which tile a point is in is found by shifting bits, and is exact.
  - **What was added to the spike's way:** the units' top tiles go to the disk too, so that nothing grows with the cloud. The box in a file's header is only a guess: when points are outside it, they are sorted again in the right one. Every
    point knows of which file it is (D8). A point that is too far away to be counted in 32 bits is left out, and counted.
- **D4 — Several workers read,** each with chunks of its own (F3). For that we read the chunk table ourselves (F6, C3).
- **D6 — Everything in TypeScript, and no WebAssembly** (the owner's question). LAS, XYZ and PTS need no decoder, and E57 is whole numbers packed in bits beside an XML text. Only LAZ needs one, and in plain JavaScript it is as
  fast as laz-perf's WASM (C6). So there is one language, no package at version 0.0.7, no 214 KB binary, and none of its traps (F6).
  - It is a port of laz-perf, which is Apache-2.0: the file says so, and the licence goes with it.
  - *Rejected:* laz-perf itself. It works, and stays what our decoder is compared with in the spikes.
- **D7 — LAS, LAZ and E57 are all in the first pull request** (owner, 2026-12-21), with XYZ and PTS.
- **D8 — Many files can be opened at once, and make one cloud with parts** (F9: 231 files for one job). A part can be hidden, and keeps its name.
  - **As built:** a part is a file, or a scan in an E57 file. Each says itself whether it has colours, brightness or classes. A file that can't be read is left out, with the reason; the others still make the cloud.
- **D9 — TBC's note beside a file is read when it is chosen too:** it has the coordinate system, which its LAS file may not have. Otherwise Mercator asks.
  - **As built:** the files' own text goes first, then the note, and then the system in whose area the points lie. The window says which of the three it was, and the user can choose another system and unit. A system without a number is
    known by its false origin (TBC writes Lambert 72 that way).
  - The unit is read from the text, or from the file's own number for it. Older programs (libLAS) wrote the text under another name than LAS 1.4 does; that one is read too.
- **D5 — A slice is the cut that is there already,** with a thickness (3D views PRD, D19 and D20). `TiledCloud.pointsAfter` gives its points at full detail.
- **D10 — A cloud in the project's 3D:**
  - It stands at its coordinates among the drawings when it has a system, and in the row beside them when it hasn't. In a project without an origin it gives one: the middle of nearly all its points, at the height where most are lowest.
  - Its colours are its own, or by brightness, class or file. *Colour by height* of the drawings goes for clouds too, and before the others.
  - A project without boards shows all its clouds. Beside boards they are off until switched on, because a street is a thousand times as large as a board; one that was just opened is shown.
  - A camera keeps which clouds and which of their files it leaves out, and their colours. Its picture fails, and says so, when the points of a cloud in it are not in this browser: without them it would be another picture.
- **D11 — Pointing at a cloud.** A press takes the point that is seen within 6 pixels, and never what is behind the gaps of a wall. What the surface is like there is told by the points round it. So:
  - A cut starts at a press on a cloud. It is level on ground that is nearly level and upright on a wall (within 9°): scanned points are never exactly either. A roof keeps its slope.
  - A double click looks at a point. Both work on drawings now too.
  - **One stray point doesn't decide the view.** The first view, *Fit* and "through the middle" go by a box round nearly all points: without the outermost thousandth at each end, and with half its size as room. It is measured on the
    10,000 points of the coarsest tiles. With one point 95 m up in the air, "through the middle" of a street had been at 53 m.
  - A class or a file has one colour, with the points' brightness in it. Without that a house is a blob.
- **D12 — Planes are found in a box or in the whole cloud,** and shown in the 3D window: each plane in a colour of its own, points of no plane grey. Beside the slider: the number of planes, the part of the points in them, and how far the points lie beside them.
- **D13 — One tree, and the slider cuts it** (F12). The pieces are 40 cm where it is flat, and 20 or 10 cm elsewhere. The pair whose worst piece fits the joint plane best is joined first (F13). What the slider says must not decide how pieces are joined, or the tree would have to be made again.
- **D14 — The slider is *Allowed deviation*, in millimetres,** from 2 mm to 10 cm, in steps that grow, with a field for a number beside it. It starts at a value taken from the noise of the cloud (C9). Under *More*: the *Smallest plane* (0.25 m²), which works on the cut and so is live too.
  - It limits a mean, not the farthest point. The line beside it therefore says what 95% of the points keep to, as measured, and C9 decides whether the slider itself should mean that.
- **D15 — One value doesn't suit every wall.** A plane that is clicked can be taken apart with a smaller value of its own, or joined with its neighbour. Both are steps in the same tree.
- **D16 — *Keep* makes them part of the project:** the equation, the outline, a name and a colour for each, with the box, the value and the fingerprint of the cloud. The tree isn't kept; it is made again when it is needed. A document of its own, and not in the list of cameras, which is
  saved whole each time. Like a section it says when what it was made from has changed.
- **D17 — Edges and corners.** Two planes make an edge only where both have points near it, over some length; three make a corner. They are laid through the points near the edge again, because an old wall isn't flat over its whole length. What had to be guessed looks different, and is only taken when
  the user says so. They go to the plan as 3D polylines, as *Copy to the plan* does.
- **D18 — *Find the lines* gets the same slider,** in the drawing of a section. It has no tree, so it isn't live: it searches again when the slider is let go, with what doesn't depend on the value kept. It starts at the value that is worked out now.
- *Rejected:* RANSAC (another answer each time, and everything again for each value); growing planes from a point (everything again for each value); WebAssembly (D6; C8 needs none).

## 4. Spikes

- [x] **C1 — How fast is LAZ read, and how small are tiles of our own?** (2026-12-21.) Node, one thread, laz-perf 0.0.7, on the public sample `autzen-classified.copc.laz` (81 MB, 10,653,336 points, 278 nodes, 6 levels).

  | | points a second |
  |---|---|
  | from the disk | 101 million |
  | decoding LAZ | 0.87 million |
  | into columns | 20 million |
  | deflate, level 3 | 3.4 million |

- [x] **C2 — Can a LAZ file of any size become tiles within a fixed memory?** Passes when a worker's heap stays under 512 MB (as S14 did for drawings), every point is in exactly one tile, and the time for 100 million
  points is known. **Passed in Node, and in the browser (2026-12-21).** The points were read back from the tiles and compared with those of the file by a sum over all their values.

  | Cloud | Points | Workers | Time | Memory of the whole process |
  |---|---|---|---|---|
  | `autzen-classified.copc.laz` | 10.7 million | 4 | 8.6 s | 473 MB |
  | the same, five times beside itself | 53.3 million | 4 | 35 s | 517 MB |
  | `autzen.laz` (format 3), in a box 500 times larger, as with one stray point | 10.7 million | 2 | 15.4 s | 325 MB |

  - So 100 million points take a little over a minute. Two thirds of it is decoding.
  - The tiles have 12,000 points as a rule, and 88,000 at most. They take 5.4 to 8.2 bytes a point.
  - **In Chrome,** through the app, from the press on *Open* to the cloud in the project:

    | Cloud | Points | Time |
    |---|---|---|
    | two made-up LAS files, 77 MB | 2.3 million | 2.5 s |
    | `autzen-classified.copc.laz` | 10.7 million | 10.2 s |
    | `autzen.laz` | 10.7 million | 10.0 s |

    The same files once more, in another project: 0.1 s. The page itself never waited longer than 21 ms. The memory of the browser's process with the page and all its workers grew by 330 MB at most.
- [x] **C3 — The chunk table** (F6), read by our own code, and the chunks decoded by several workers at once. Passes when the points are the same as laz-perf's own reading of the whole file. **Passed (2026-12-21):** the same
  278 chunks, and no point different of 10,653,336. Four workers decode 2.8 million points a second, one 0.87 million.
- [x] **C6 — Is WebAssembly needed for LAZ?** Passes when plain JavaScript gives the same bytes, at half the speed or better. **Passed for the point formats 0 to 3 (2026-12-21):** 72 chunks of `autzen.laz` are the same byte for
  byte, at 0.93 million points a second against 0.91 for laz-perf's WASM.
  - The formats 6 to 8 (COPC, and newer drones) keep each kind of value apart, so the time, the angle and the scan line are passed over.
  - **As built:** 3.7 million points of both samples (formats 3 and 7) are the same as laz-perf's: place, brightness, class and colour. 0.81 to 0.85 million points a second against 0.91 to 0.95.
  - Files whose scanner has several channels are read as LASzip's version 3 or 4 says, but none was at hand to try.
- [x] **C7 — E57,** read by our own code: several scans with their own place and turn. Passes when the points are those that another reader gives, on public samples. **Done otherwise (2026-12-21):** no other reader was at hand. 25 public
  samples were read. The same shape is among them in six kinds of number, and is the same within 0.1 mm. Every page is compared with its checksum, and the sample with a damaged page is refused.
- [ ] **C4 — How much can a phone draw?** The points per frame at 30 fps, on the owner's phone.
- [ ] **C5 — Lines from a slice.** Can the points of a slice of 10 mm become lines for a DXF, and how far are they from the points?

**For the planes (D12 to D18).** In this order; C9 and C10 say whether the planes are good enough to go on.

- [x] **C8 — Does one tree give the planes at every value of the slider?** Passes when the walls of a made-up house are found at one value, and a cut takes under 16 ms. **Passed (2026-12-25)** in Node, one thread, with `harness/planes.ts`.

  | | Made-up house | One real SX10 scan |
  |---|---|---|
  | Points, and after thinning to 15 mm within 25 m | 1.65 million, 1.07 million | 3.9 million, 1.55 million |
  | Reading and thinning | 3.1 s (a text file) | 2.0 s |
  | Pieces | 9,152 in 1.3 s | 19,181 in 1.9 s |
  | The tree | 0.3 s | 0.9 s |
  | A cut for a new value | 0.1 ms | 0.3 to 0.8 ms |

  - **The house:** 13 planes from 3 to 20 mm, exactly those it was made of, each within 0.1 mm. At 30 mm there are 41, because window edges and corners become planes of their own; at 50 mm the walls have swallowed them, and there are 13 again.
  - **The real scan,** where nobody has said yet which planes are right:

    | Slider | Planes of 0.25 m² or more | Points in them | 95% lie within |
    |---|---|---|---|
    | 3 mm | 282 | 50% | 4.5 mm |
    | 8 mm | 240 | 76% | 10.6 mm |
    | 20 mm | 177 | 86% | 25 mm |
    | 50 mm | 166 | 92% | 67 mm |
    | 100 mm | 135 | 95% | 96 mm |

  - **Planes at any slope:** the house turned 33° and then tilted 27°, so that nothing lies along the grid of the pieces, gives the same 13 planes from 3 to 100 mm, each within 0.1 mm up to 8 mm and within 0.5 mm at 50 mm.
  - **Found by it:** the areas were wrong, by up to 1.8 times (123.7 m² for a floor of 69.6 m²), because cells were counted that a plane only touches. The area has to be measured in the plane itself, or *Smallest plane* means something else for each slope.
  - Not tried: more than one scan together, a browser, and drawing it.
- [ ] **C9 — Are they the right planes, and where does the slider start?** Three real jobs, one of them of several scans together. What is right comes from the surveyor's own drawing (PYT, DWG or DXF) of the same job (owner, 2026-12-25), for the walls and corners it has; roofs and ceilings are marked by hand first. Passes when at the starting value 90% of the marked area is one plane each, under 2% of the points is in a wrong one, and the start is
  within 1.5 times what the eye chooses. Try first: 3 × the noise of the flattest half, between 3 and 30 mm. *If it fails:* a fixed start of 10 mm; the farthest points in the measure in place of the mean.
- [ ] **C10 — Traps,** made up and with a known answer: a niche 5 cm deep, a wall of 10 cm with two faces, window reveals, stairs, a wall that bulges 3 cm, a round column, and two scans 5 mm apart. Passes when at 15 mm the niche and both faces are apart, the steps are found, and the
  bulging wall is at most 3 planes. The two scans are one wall at 15 mm. *If it fails:* smaller pieces at edges; more weight on D15.
- [ ] **C11 — Does the slider keep up?** A number for each point and the colours in a texture (F14), with 8 million points drawn. Passes when the picture follows within 50 ms and no points are sent again. Also: does `bs-range` tell its value while it is dragged? *If it fails:* colour the thinned points only.
- [ ] **C12 — From the tiles, in the browser.** Collecting a room at 2 cm within 5 s and a cloud of 60 million within 30 s, with at most 512 MB more and the page never held for 100 ms; and each drawn point its plane, within 10 ms a tile, with under 2% other than an exact count says. The points drawn are not
  those the planes were found in, so this is the largest unknown of the drawing. *If it fails:* a box only, and no whole cloud.
- [ ] **C13 — Edges and corners** (D17). The made-up house: every corner within 5 mm and none that isn't there. A real building against the corners in the surveyor's drawing of it: half within 5 mm and 95% within 15 mm. *If it fails:* edges are proposals that are clicked one by one.
- [ ] **C14 — The same answer each time.** The points in another order give the same planes; with half of the points 95% of the area stays the same; a plane keeps its colour while the slider moves, and when it comes back.
- [ ] **C15 — The slider for *Find the lines*** (D18). A new value within 0.5 s on a cross-section with what is kept, and at the starting value the same lines as now. Its tests with faults (3D views PRD, S27) pass at that value.

## 5. Order

One pull request for each.

1. **Open a cloud:** LAS, LAZ, COPC, E57, XYZ and PTS (D7), one file or many (D8), in a project's 3D window beside everything else. Colours by the file's own, height, brightness or class. Cuts and cameras work, because they are the scene's.
2. **Slices and drawing on it:** a slice of so many millimetres, exported as DXF; snapping to points; measuring. The slice and the drawing on it are now the strip section, `docs/mercator_3d_views_PRD.md` D42 to D46 (M3c), with C5.
3. **Planes with a slider** (D12 to D18; after #950). One pull request:
   - [ ] C9 and C10, in Node. They decide the measure, the starting value and the size of the pieces.
   - [ ] The library: the pieces, the tree, the cut, and joining and taking apart, in `libs/mercator/fit`, which knows no cloud and no window. The tests are the made-up house, the traps, and C14.
   - [ ] C11 and C12, then the numbers of the points and the texture in `view3d`, and a worker that stays alive while the tool is open.
   - [ ] The tool in the 3D window, beside the strip: the box or the whole cloud, the slider and its field, the counts, *Stop*, *More*. At 1440 and 390 px, in three languages, with a command.
   - [ ] A click on a plane: its area and its slope, *Take apart*, *Join* (D15).
   - [ ] *Keep* (D16): the document, its rules on the server, 404 for a stranger, deletion with the project and the account, and "Download my data".
   - [ ] C13, then edges and corners, and *Copy to the plan* (D17).
   - [ ] C15, then the slider for *Find the lines* (D18).
   - [ ] An E2E: a made-up room, the slider moved, the count of planes, and an edge in the plan that is measured.
4. **Cleaning:** thinning, loose points, ground against the rest.
5. **Meshes:** the ground as triangles (with Stage 6's terrain), volumes, and what a cloud of an object needs.

## 6. Questions for the owner

- Is it right that a cloud stays on the computer where it was opened (D2)? **Answered 2026-12-22:** no, the clouds are on the server (D2, taken back).
- One or two real LAS files from TBC, and one E57, to try. They stay out of the repository.
- C4: a cloud on your phone. Open one there, and turn it: does it follow your finger?
- The patent in F16: should somebody who knows patents look at it before the planes are published? **Answered 2026-12-25:** "Don't bother."
- C9 and C13: which scan has walls and corners that are known? **Answered 2026-12-25:** "All surveys should have a pyt or dwg/dxf file next to it." Counted without names: 28 jobs in `artifacts/Projects` have scans. 5 have a drawing in the same folder, and the name or number of 21 is found among
  the drawings in `tmp/sourcefiles` and `D:\Papa\Opmetingen`. Whether those are drawings of the same building is seen when they are opened.

## 7. Log

- **2026-12-21:** started, from #762. C1, C2 and C3 done, in Node, on two public samples.
  - Found on the way: CI's job E2E 2/2 took 17 to 18 minutes of its 20 in three of five runs, and ran out of time once (run 50842210468), about 9 seconds before its end. All its tests had run by then, and their results
    were lost with it. The last 3 minutes went to the report of the browser's coverage: `tools/browser-coverage.mjs` parsed every script again for every reading, and the workers are read each second. It parses each
    script once now: 66 ms a reading instead of 573, on a script of 2.4 MB, with the same report.
  - The owner asked whether everything can be in ECMAScript. C6 says yes (D6). They pointed to an example of a surveyor's office (F9), and want LAZ and E57 in the first pull request (D7).
  - C2's first comparison said that points differed. The sums were at fault: they passed 2^53, where whole numbers are rounded, so the order counted.
  - The owner showed what comes from the field after a survey: a list of points and a code file, which together have the points, lines and shapes. That is another import than a cloud's, so it is #928.
  - The first pull request's work is built, and tried in the browser with made-up scans, the two public samples and an E57 file. What was found by looking, and not by the tests:
    - one stray point decided the first view, and a press on points did nothing (D11);
    - a cut on the ground followed its slope of 1° (D11);
    - `autzen.laz` stood 3.3 times too large: it says its unit, feet, by a number only, which wasn't read (D9);
    - a cloud whose tiles were thrown away while it was shown stayed invisible, without a word (D2).
- **2026-12-25:** planes with a slider, asked by the owner. Two investigators (other programs and methods; our own code) and a trial (C8): F10 to F16, D12 to D18, C8 to C15.
  - Found by the trial: `TiledCloud.pointsAfter` never ended without a `progress` function. It came with the strip section and is fixed in #950.
