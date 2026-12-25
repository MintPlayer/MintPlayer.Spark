# Mercator: cameras, views and sections in 3D, for the whole project (#911) — PRD and plan

**Status (2026-12-25):** M0 to M3 are merged: the spikes, cameras, ordinary drawings and the whole project in 3D, and cutting in 3D. Point clouds, which came next, are merged too. Investigated again on 2026-12-25 for what is left.
**Next is M3b** (§8): cameras and sections shown in 3D as a layer that can be hidden, sections with a name that are kept, and pictures of a front, side or isometric view. D1, D6, D11, D12's three places, D16, D31, D32, D33,
D35's layer, D39, D40 and the order in §7 are the owner's. Every other decision is Claude's, left to Claude by the owner and open to override.

This file is both the PRD and the plan. It builds on:
- `docs/mercator_pcb_PRD.md` ("PCB" below): the shared 3D library (PCB D20), links between documents (PCB D22);
- `docs/mercator_multi_board_PRD.md` ("MB" below): the enclosure and the project in 3D (MB D20–D25, D36);
- `docs/mercator_image_icon_export_PRD.md` ("IMG" below): image zones and named exports (IMG D2–D5);
- `docs/mercator_annotation_plotting_PRD.md`: sheets, viewports, dimensions, plotting;
- `docs/mercator_PRD.md` §6: Stage 6 (terrain), not built, and Stage 7 (point clouds), whose first part is built (`docs/mercator_point_clouds_PRD.md`). §4.5 says what this work takes over from Stage 6.

## 0. Resume here

- **Merged:** M0 and M1 (#925), M2 (#926), M3 (#927), and the first point clouds (#929), all on 2026-12-21. S1, S2, S3, S4, S6, S7, S9 and S10 passed without a fallback, and the first half of S5 on 2026-12-25.
- **NOW (2026-12-25): M3b and M3c are built,** on branch `feat/911-mercator-marks-sections`, from master `982d617e3`, and go in as one pull request. What wasn't seen or tried is under each step of §8; the one unticked line is S23, which needs a surveyor. **The next are planes in a point cloud with a slider** (`mercator_point_clouds_PRD.md` §5, item 3; owner, 2026-12-25), and then M6 (profiles), M4s, M4a, M4b and M5. §1.2 says what of the issue is done.
  - **What stands:** the renderer in `view3d` (`renderer.ts`, `still.ts`, `look.ts`, `cut.ts`, `source.ts`, `tiled-cloud.ts`), and `libs/mercator/project3d`, which waits for M4a: lines (`lines.ts`), arcs and shapes
    (`features.ts`, `drawing.ts`), names for dimensions (`names.ts`). Nothing in the app uses `project3d` yet.
  - **Ordinary drawings:** `libs/mercator/drawing3d` has what an entity is in space (`walk.ts`, `piece.ts`) and the source of cells (`drawing-source.ts`). The app's part is in `ClientApp/src/app/viewer/space/`: the window, the
    height tools, the worker's cells (`WorkerSpace`) and the drawings of a project (`stored-drawings.ts`). Where they stand in a project is in `projects/project-drawings.ts` and `project-coordinates.ts`.
  - **Cameras** are in `ClientApp/src/app/viewer/cameras/`: `SceneCameras` holds which one is looked through and what the hand changed, and every 3D window gives the shared stage a `SceneView` to read and show what is in the
    picture. A new kind of 3D window needs only that, and M2's did. `CameraStudio` makes the pictures for the exports without a window. How it behaves is in D7, D8 and D9, "As built".
  - **Cuts** are in `view3d` (`cut.ts`, `cut-faces.ts`, `cut-painter.ts`, `cut-shape.ts`, `open-bodies.ts`, `ray.ts`) and in `ClientApp/src/app/viewer/cuts/`: `SceneCuts` holds them, `cut-tools` are the buttons and numbers,
    `cut-marks.ts` is the outline with its handles. The shared stage ties them together, so a new kind of 3D window has them without doing anything.
  - The harnesses are in the git-ignored `tmp/views-3d/harness/`: `harness.ts` for the browser; `measure.ts` (lines), `round.ts` and `step.ts` (circles) and `dxf.ts` for Node.
- The grill of 2026-12-21 is finished (§5): the owner chose the road to the point clouds first, with the two spikes for views (S3, S6) early, and left every other choice to Claude: "You can do whatever you wish. No
  backward compat. If we first want to tackle the point-clouds feature, go for it."
- **The order (§7, changed on 2026-12-25):** marks and kept sections (M3b) → **the strip section of a point cloud (M3c, in the same pull request)** → profiles (M6) → side views of ordinary drawings on a sheet (M4s) → views of boards and enclosures (M4a, M4b) → sections on sheets (M5) → more (M7).
- **Easy to forget:** a link misses a change of a case's settings (F28). A list that is added to the image setup has to count in `Empty()` of `MercatorAccountHooks.cs`, or it is missing from "Download my data" (D36).
- This file goes in with M3b, because every merge starts release runs (owner, 2026-12-19).
- The reports on the strip section are `v3-9-strip-other-tools.md`, `v3-10-strip-3d.md` and `v3-11-strip-2d.md`, in the same folder.
- The three reports of 2026-12-25 are in `tmp/views-3d/` too: `v3-6-cameras-cuts.md`, `v3-7-views.md` and `v3-8-sections-profiles.md`, with the browser scripts `browser/marks-1.js` to `marks-3.js` and the probe
  `harness/loops.ts`.
- The five investigators' reports, with a file and line or a URL per claim, are in the git-ignored `tmp/views-3d/` (`v3-1` to `v3-5`), with the probe of F13 in `tmp/views-3d/probe/`.

### Where the source files are

On the owner's computer only (owner, 2026-12-25: "which you can use however you want", and "keep all these different paths containing our source files in the PRD"). They are real surveys of real people: **nothing of them goes into the repository**, no file, no name of a job and no
picture. Tests use made-up points.

| Path | What is in it | How it is read |
|---|---|---|
| `artifacts/Projects` (git-ignored) | Everything from the field controller: jobs (`.job`), and the SX10's scans (`.rwcx`) in `<job> Files`. **The point clouds for S22 to S24 and S27 are here:** 238 scans, 19 GB, the largest job 31 scans and 185 million points | `libs/mercator/cloud/src/rwcx.ts` (a scan), `libs/mercator/formats/src/job-scans.ts` (where it stood) |
| `tmp/sourcefiles` (git-ignored) | Surveys and drawings, thousands of them: `.pyt`, `.dxf`, `.dwg`, `.job`, `.fxl`, `.csv`, `.txt`. No file with the ending of a point cloud | `libs/mercator/formats`, `libs/mercator/cad` |
| `D:\Papa\Opmetingen` | The office's surveys. No LAS, LAZ, E57, PTS, PTX, PLY or `.rwcx` was found in it | The same |
| `tmp/field-data` (git-ignored) | Made-up lists, codes and a street, for trying out | The same |

- **The controller's files are fully worked out, so don't do it again:** `docs/mercator_trimble_files.md` (each format), `libs/mercator/formats/README.md` (the inside of a `.job`), `docs/mercator_field_scans_PRD.md` (F10 to F20).
- **Pythagoras can be started on this computer** to hold a result against (the owner, 2026-12-25: the key is in, by the windows-mcp). The screen locks after 3 minutes without the mouse. It is for comparing only (D47).

## 1. Goal

The owner's words:

- Issue #911: "3D view already exist. Check if it exists for normal CAD drawings too. Let the user position a "camera" on the 3D view. Generate/export an image from that position, similar to how we
  already export bmp/png/ico files."
- The same issue, edited: "Actually we should expand the scope of this feature to: 1. Position a camera => export 3D view as image. 2. Position a "view" - similar to SolidEdge view => export iso view as
  image, or as sub-drawing. 3. Position a "doorsnede"."
- 2026-12-21: "The scope can grow with any related missing feature you can think of."
- 2026-12-21: "Point clouds are planned for the future - yet these will also have to be drawn on a 3D renderer for the entire project."
- 2026-12-21: "with "Position a view" I mean => A camera produces a perspective-ridden image - while a view should produce an ISO view (side view, front view, top view, ...)."

So there are three things to place, and one scene to place them in:

| | **Camera** | **View** | **Section** ("doorsnede") |
|---|---|---|---|
| Projection | perspective, always | parallel, always | parallel, after a cut |
| The user chooses | a place, an aim, a lens, a frame | a direction (front, side, top, isometric) and a scale | where to cut, which side to keep, a scale |
| True to scale | no | yes, 1:n | yes, 1:n |
| Gives | a picture: PNG, BMP, JPEG, WebP, ICO, CUR, animated | lines in a drawing, or a picture or SVG of them | lines and hatched cut faces in a drawing, a picture or SVG, and the open model in 3D |

### 1.1 What a user does

- **A picture for the shop or the README.** Turn the board in 3D until it looks right, press *Camera here*, choose a lens and a frame, export at 1280 × 640. A month later the board has changed: run the same
  export again and get the same picture of the new board.
- **A drawing of the enclosure.** On a sheet, choose *Model view*, the enclosure and *Front*, scale 1:2. Move to the side and below for the side view and the top view, which stay in line with the front.
  Add an isometric one. Put dimensions on them. Move a connector on the board, and the opening moves in all four.
- **A section.** Draw the line A–A over the front view, move to the side, click. The case, the board and the parts are cut, each with its own hatch.
- **A look inside.** In 3D, drag a cutting plane through the closed enclosure and see whether the parts fit under the lid.
- **A surveyor's drawing in 3D.** Open an ordinary drawing with heights and turn it. Draw a line across it and get the long profile (lengteprofiel), or a cross profile (dwarsprofiel) every 20 m.

### 1.2 Where the issue stands (2026-12-25)

| What the issue or the owner asks | State | Where it goes |
|---|---|---|
| Does 3D exist for ordinary drawings too? | **Done:** a 3D window for every drawing, and drawings in a project's 3D | M2 |
| Position a camera, export the picture | **Done:** PNG, BMP, JPEG, WebP, ICO, CUR and the web set, in a chosen size | M1 |
| Position a view, export it as an image | **Missing.** The standard views and *Orthographic* are there, but the window's PNG is a screenshot in the window's size | M3b (D38) |
| Position a view, as a sub-drawing | **Missing.** The calculation of the lines is there and isn't used by the app | M4a, M4b |
| Position a "doorsnede" | **In 3D: done,** as a plane, slice or box, but without a name and kept only in one browser or in a camera. **On a sheet: missing** | M3b (D36), M5 |
| Cameras shown in 3D, as a layer that can be hidden | **Half:** *Show cameras* is there, off at first and forgotten after a reload | M3b (D35) |
| Cut-throughs shown in 3D, as a layer that can be hidden | **Missing:** only the chosen one is drawn, and none after a reload | M3b (D35, D36) |

## 2. Findings

Checked in the code by an investigator unless marked otherwise. "Checked twice" means that the main session read the same lines again.

### 2.1 What exists

- **F1 — An ordinary drawing has no 3D view.** This answers the issue's first question. The 3D library (`libs/mercator/view3d`) has three users: a board's window, an enclosure's window and a project's page
  (`viewer/pcb/pcb-board3d-panel.component.ts`, `viewer/assembly/assembly3d.component.ts`, `projects/project-3d.component.ts`), through one component, `viewer/stage3d/stage3d.component.ts`.
- **F2 — The 3D window's PNG is a screenshot.** Its size is the window's times the screen's pixel ratio, and its background is baked in: the context has no alpha (`view3d/src/viewer.ts:144`, `:222-239`,
  checked twice). A user can't choose a size, a transparent background or a place to come back to.
- **F3 — The named exports can take a picture from anywhere.** Every format downstream takes plain pixels (`Rgba`), made in one function, `pixelsOf` (`viewer/worker/plot/image-export-run.ts:124`, checked twice).
  A camera is one more source of pixels. What is in the way: a row is square and at most 1024 px (`viewer/images/image-setup.ts:61`).
  - **There is no `.bmp` export today.** BMP exists only for an image inside an ICO, CUR or ANI (`image-setup.ts:7-8`, checked twice). There is no JPEG either. The issue names BMP, so it comes in.
- **F4 — The viewer lacks** clip planes, filled cuts, edge lines, shadows, and a size of its own. It is tied to a canvas on the page (`viewer.ts:141`, `:222`, `:276`).
- **F5 — "Isometric" is already right.** The 3D window's *iso* looks along the cube's diagonal, 35.26° above the horizon (`view3d/src/camera.ts:120-122`, checked twice). With its orthographic switch on, it is a true
  isometric view.
- **F6 — A sheet shows a view that isn't from above as nothing.** `viewportViewOf` returns null for it (`render/src/layouts.ts:104-105`, checked twice), although the model reads, keeps and writes its direction,
  turn, lens and clip planes (`viewport.pg:62-135`, `tables/views.pg:84-140`).
- **F7 — References between documents work, and are the pattern to follow.** XREF puts another document's content in a block (`blocks/documentlink.pg`), says when updates wait, can be frozen, updates as one undo
  step, and becomes a plain block in a DXF or DWG (`viewer/links/document-links.ts:12-15`, checked twice).
- **F8 — Every kind of document has sheets.** A PCB design's sheets are ordinary layouts too (PCB §5.1, S2). So one kind of view serves a design, an enclosure and a survey.

### 2.2 The shapes in 3D

- **F9 — Our own bodies are clean, others may not be.** A case and its lid are closed solids by construction (`view3d/src/prisms.ts`; MB S7). A board's plate and its holes are closed, but don't share corners
  (`mesh.ts:142-170`). Copper, mask and silkscreen are flat sheets (`mesh.ts:180`). A part's model from STEP, glTF or OBJ may be anything.
- **F10 — A circle is forgotten.** It becomes 48 straight pieces before it reaches the 3D library (`enclosure/src/rings.ts:75`, checked twice). A front view made from that would draw a hole as a 48-sided figure.
- **F11 — A board's scene doesn't know its parts well enough to hatch them.** Things of one layer and colour are merged into one mesh (`viewer/pcb/board3d-scene.ts:63-65`, checked twice). Parts with a model do
  keep their designator.
- **F12 — How large a scene is** (measured in MB §8.4): two boards of 31 parts have 17,000 to 40,000 triangles, a case 5,196, a bought case 202,800.
- **F13 — Exact line drawings are fast enough.** A probe in plain JavaScript, on a made-up scene of 144,400 triangles (300 pads with holes, 300 boxes, 200 cylinders), run twice:

  | | Time | Check |
  |---|---|---|
  | Isometric view with hidden lines | 1.1 and 1.6 s | 1 of 1,500 samples differs from a ray cast through all triangles |
  | View from nearly above | 0.7 and 1.1 s | 0 of 1,500 |
  | Horizontal section, 600 closed outlines | 0.11 and 0.20 s | the area equals the calculated one, 1,879.58 mm² |

  It doesn't yet draw the line where two bodies pass through each other, doesn't check for lines that are missing, and has no real board in it. S3 and S5 do that.

### 2.3 Ordinary drawings

- **F14 — Heights are in the model and are dropped when drawing.** `render/src/draw.ts` flattens everything: a line's ends, a 3D polyline (`:1197`), a 3D face (`:726`, checked twice), a shape's thickness and
  tilt. Polygon meshes, MESH, REGION, 3DSOLID and BODY aren't drawn at all.
- **F15 — Surveyors' drawings are points and lines with heights, not solids.** From earlier work: 49 of 100 real drawings have 3D polylines, and 29 % of their lines slope
  (`docs/mercator_leftovers_PRD.md:32`, `:65`). A new count over 19 files, the first in the folder and so not a fair sample: 12 have heights, 5 have 3D polylines, none has a 3D face, a mesh or a solid.
- **F16 — A solid from AutoCAD can't be shown with its faces.** The file holds it in ACIS, a closed format. Open CASCADE's reader for it is
  [a commercial add-on](https://www2.opencascade.com/components/acis-import-export-component), and no free one that runs in a browser was found. Some files carry a wireframe beside it, which we keep.
- **F17 — Large drawings come in pieces.** They are stored in cells and read as the view needs them. Reading a drawing of a million shapes whole peaked at 761 MB (`docs/mercator_PRD.md:400`). The cells know no
  heights (`render/src/cells.ts:69-76`).
- **F18 — Lambert coordinates are too large for the 3D library as it is.** Positions and matrices go to the graphics card as 32-bit numbers (`viewer.ts:367-368`, checked twice). At 150 km that is steps of 16 mm,
  so a board or a survey would shake. The 2D renderer solved this with an origin per tile. Lines in the 3D library already do it right (`viewer.ts:388`); meshes and points don't.
- **F19 — There is no terrain and no profile yet** (Stage 6). But a profile needs no terrain model to be useful: the heights where a line crosses other lines and faces are known
  (`snap/src/heights.ts:128`), and points near it can be projected on it.

### 2.4 Point clouds

- **F20 — They were already a reason for the shared 3D library.** In the PCB grill the owner called 3D nice to have, and needed for point clouds too (`docs/mercator_pcb_PRD.md:759`, which led to PCB D20). `view3d/src/points.ts` draws blocks of points
  within a budget of a million, without levels of detail, loading in pieces, or an origin.
- **F21 — What they will need is settled in Stage 7** (Mercator PRD's own spike S10: 100 million points at 30 frames per second). The packages that PRD left open have permissive licences (npm registry, 2026-12-21):
  `laz-perf` 0.0.7 Apache-2.0, `copc` 0.0.9 MIT, `potree-core` 2.0.17 MIT.
- **F22 — A section through a cloud is a slice with a thickness.** CloudCompare's
  [Extract Sections](https://www.cloudcompare.org/doc/wiki/index.php/Extract_Sections) takes the points within a given thickness of a line, Pythagoras
  [sets the width of a section](https://pythagorasbv.freshdesk.com/en/support/solutions/articles/77000537308-how-to-precisely-position-a-section-on-point-clouds), and Potree cuts with boxes.

### 2.5 How other programs do it

- **F23 — Solid Edge** (its own help, read on a public mirror):
  - The first view is placed as a rectangle that follows the cursor. From it, others are folded "by moving the cursor to the right, left, up, down, or diagonally"
    ([views](https://soliddna.com/SEHelp/ST6/EN/drawing_production/dview1a.htm)). First or third angle is an option of the drawing.
  - A section starts with a cutting plane drawn on a view: lines and arcs that join. "Sectioned areas are automatically filled", with a choice for ribs and for bolts and nuts, and a "section only" option for a
    thin slice ([sections](https://soliddna.com/SEHelp/ST6/EN/drawing_production/secvw1a.htm)).
  - A view that is out of date gets a border until it is updated. Dimensions look for their edge again; the ones that fail change colour and are listed
    ([updates](https://soliddna.com/SEHelp/ST6/EN/drawing_production/dvmod1a.htm), [Dimension Tracker](https://soliddna.com/SEHelp/ST5/EN/i_v/trdmch1a.htm)).
  - *Convert to 2D View* makes plain lines, for good: "associativity to the part or assembly document cannot be retrieved" ([2D views](https://soliddna.com/SEHelp/ST6/EN/drawing_production/dwg2v1a.htm)).
- **F24 — The others work the same way** (SolidWorks, Onshape, AutoCAD's VIEWBASE, FreeCAD's TechDraw): one first view, others derived from it, a mark when they are out of date. Dimensions are the weak point
  everywhere, because an update can remove the edge they hang on. FreeCAD has [a repair tool](https://wiki.freecad.org/TechDraw_DimensionRepair/en) for it.
- **F25 — Sections disappoint for the same reasons everywhere:** one fill colour for everything
  ([SketchUp](https://forums.sketchup.com/t/section-plane-color-a-missing-feature/321452)), cuts that stay hollow ([Rhino](https://discourse.mcneel.com/t/clipping-planes-not-capping/30127)), and cut lines lost
  when the section becomes a drawing ([Rhino](https://discourse.mcneel.com/t/make2d-not-showing-all-lines-in-cut/222903)).
- **F26 — Our dimensions know a scale, but can't look into a block.** The style's scale factor works (`annotate/src/measure.ts:153`, checked twice), so a dimension on a 1:2 view can read true. But a dimension
  follows a shape by its handle (`annotate/src/association.ts`, `PointReference`), with no way to name a line inside a block. S6 is about that.
- **F28 — Today's links would miss a change of the case** (found in the grill, 2026-12-21). A link compares `EntitiesModifiedAt`, which a save of the header alone doesn't move
  (`Mercator.Library/Entities/Drawing.cs`, "the settle rule"). A case's wall, height and openings are in the header (`viewer/worker/case-modify.ts`). So a view in another drawing would keep the old wall without
  saying so. The rule is there for a reason: two documents that link each other would otherwise never settle. So it isn't loosened; the case's settings get a time of their own.
- **F27 — The word "view" is taken.** In Dutch, *weergave* is a sheet's window on the drawing (`cmdViewAdd`, "Nieuwe weergave") and *Aanzichten* is already the 3D window's list of directions (`namedViews`).
  In French both are *vue*. *Ontbinden* is EXPLODE, so an exploded view needs another word.

### 2.6 Looked at again (2026-12-25)

Three investigators read the code of the merged milestones and what M4 to M6 will start from. The main session looked in the browser, on a PCB design, and read the lines again that the decisions rest on. **[seen]** is seen in
the browser, **[read]** is read in the code.

- **F29 — Active cuts aren't marked.** With two planes in the picture there is one outline. When neither is chosen there is none, and after a reload none is chosen: a model that is cut twice then looks like a model that is broken
  [seen]. The outline has no name either, so it doesn't say whether it is *Plane 1* or *Plane 2*. The cause is `showCuts` in `stage3d.component.ts`, which draws only the chosen one.
- **F30 — *Show cameras* is off at first, and forgotten after a reload** [seen]. It is a checkbox among the camera's tools, which is there only when the window has a camera. Two cameras at one place look like one with two names.
- **F31 — A cut has no identity.** It is numbers in a camera (`CameraScene.Cuts`) or in one browser's `localStorage`. No other device or person sees it, and a sheet can't point at it.
- **F32 — An older copy of the image setup erases cameras.** The setup is saved whole and nothing compares versions: a save without the cameras, sent as a page would that was opened before them, was answered with 200, and both
  were gone [seen]. A project's page has no lock on editing, so two tabs should be enough [read]. **This is a loss of data in production, also without M3b.**
- **F33 — Four defects of "cuts off" with a camera:**
  - Switching the cuts off while looking through a camera isn't kept with it: the camera still had 2 cuts while the picture had none [seen]. So the window's PNG is whole and the named export is cut [read]. D7 says they are the same.
  - Renaming a camera, or an undo, switches the cuts on again and lets go of the chosen one [seen for the rename].
  - *Camera here* while looking through a camera copies its cuts, also when they are off [read], although D21 says it gets none.
  - Off isn't remembered: after a reload the cuts are on [read].
- **F34 — Leaving a camera of the board alone, chosen from the picture of everything,** didn't bring back the window as it was. *Fixed on 2026-12-25.* The two pictures take each other's place, and what the window was went with the first. Now the two share that memory.
- **F45 — A camera placed from the window's own place stood in the way of the handles** [seen, 2026-12-25]. After *Camera here* the camera's body is at the window's eye, before everything. A press on the handle of a section then hit the body, and turned the view instead.
  *Fixed:* a press goes through a mark that can't be moved, and one at the window's own eye has no size.
- **F46 — A drawing with an erased picture could not be read whole any more** [seen, 2026-12-25; it was there before this work]. The definition of an image lists the object that watches it for the picture. An erase takes the picture and that object, and the definition keeps the name. Everything that reads the whole drawing then stopped on "Record … is referred to, but missing": making a section again (seen), and by the same check a DWG export. An erased PDF page has the same trouble, as its definition lists the page itself.
  *Fixed:* where a whole drawing is read, a watcher that is gone leaves the list (`PartialDocument.missing`). Anything else that is missing is still an error. So drawings that were saved this way can be read again too.
- **F49 — A section became a floor plan when it was made deeper than it is high** [seen, 2026-12-25; from this work, fixed]. Whether a box is an upright strip or a level one was guessed from its thinnest side. A facade of 6.5 m high that was made 9 m deep was so seen from above, and *Make again* put its points at the project's coordinates, 170 km from the lines that were drawn on it. A box that is drawn as a strip now keeps its kind (`BoxCut.level`, `SceneCut.Level`); only one without is guessed.
- **F48 — After a large erase the rest of the drawing was not drawn until it was opened again** [seen, 2026-12-25; it was there before this work]. Nothing was lost. The save removes the cells it leaves empty, but the page still asked for them, and one answer of 404 stopped the drawing of all the others. There were three causes, all fixed:
  - a cell whose last entity lay well inside its box kept that box;
  - a save that was asked for while another was on its way threw away the boxes that the other had measured;
  - the loading of cells, and of their snap points, did not know that a cell may be gone.
- **F46 — A picture could stay away when its drawing opened** [seen and fixed, 2026-12-25]. Older than this work, and it held for every picture. The first tiles are asked for before the file is there. When it came, those were forgotten first and then answered with
  nothing, which was kept as a failure: 6 of 7 tiles never came until the user zoomed. A tile that is forgotten while it is on its way isn't a failure any more (`TileRequests`).
- **F47 — The screen drew all points over all lines,** whatever their order in the drawing [read, seen]. A few survey points don't show it; 200,000 cloud points hide every line that is drawn over them. See D45, *as built*.
- **F35 — `renderStill` draws parallel pictures already** (`look.ts`: a lens is `perspective` or `parallel`) [read]. Only the export's row has no source for one: it knows `zone` and `camera` (`image-setup.ts`).
- **F36 — What `project3d` doesn't do yet** [read]: it takes triangles only, no lines, so an ordinary drawing has no view; it can't clip a body or close it with a cut face; it draws no line where two bodies pass through each other.
- **F37 — Names for dimensions stop in the worker, and are few** [read]. A case's surfaces have names, but the page gets only the meshes. An opening is named after its connector's designator, which numbering again gives to another
  part, against D17's own duty. A board's items know only a part's designator; its holes know nothing (`Item3D` in `pcb/src/board-3d.ts`).
- **F38 — A stepped cut (A–A with a corner) can't be said** [read]. What stays is where all planes agree (`cut.ts`), and a stepped cut is several such parts together.
- **F39 — `heights.ts` gives no height for a 3D face** [read], so F19 and D26 said too much. A profile has to cross a line with a face itself.
- **F40 — Clouds are on the server** since field-notes M9 (`docs/mercator_field_notes_PRD.md` D55) [read], which took back point clouds D2. So a view or section of a cloud can be made again on another computer. *Corrected on 2026-12-25:* this said the opposite.
  Only a cloud from before M9, or one whose upload wasn't finished, is still in one browser alone.
- **F41 — The two halves of "a view follows" that exist** [read]: the links say when a source changed, but one link has one source, and an enclosure's view has several. And a link's description is lost in a DXF or DWG; the
  animation's, in an XRecord, isn't (`cad/src/animation-xrecord.ts`).
- **F42 — Not there:** a way to change a drawing outside its undo steps, clipping of a block, a dash-dot line type, a rule for the next letter. **There:** a dimension's own overrides of its style (`annotate/src/dim-style.ts`), so one
  on a 1:2 view can read true; hatches with 13 patterns; `clipper2-ts` for joining and subtracting shapes.
- **F43 — How others make a strip section** (sources in `v3-9-strip-other-tools.md`):
  - CloudCompare's *Cross Section* is a box of which each side has its own arrow. Its *Extract Sections* starts from a drawn line, and has one thickness, half to each side. What a user does with both together is D42.
  - In 2D arrive either points as a DXF, or a picture with a scale. Users complain of points that become heavy ordinary shapes, of an upright section that shows as a line because it isn't laid flat, of a lost scale or place, and of
    snapping to a wrong point.
  - Trimble Business Center has the drawing on the section itself, and pastes it flat in the plan. So one program for both isn't new. CloudCompare and CloudWorx step to the next section by one thickness.
- **F44 — What Mercator has for it** [read]:
  - A *box* cut has a grip on each side that moves that side only (`cut-shape.ts`). So two arrows are there. A *slice* has one thickness for both sides.
  - `TiledCloud.pointsAfter` gives the exact points, but one tile at a time and without brightness and class. The window's budget counts the points that are cut away too, so a thin strip can look sparse.
  - A cloud is seen in a project's 3D window only, not in the 2D plan.
  - In 2D: a layer that is shown and can be snapped to but not selected (the mode *snap*), snapping to points, ortho, and pictures at true scale. **Not there:** a line that is fitted to points, and a rule that a drawn corner goes before a
    cloud point (`snap-index.ts` takes the nearest).
  - Nothing goes to Pythagoras through the clipboard. DXF and DWG do. An export is one file; the pictures that belong beside it weren't found in it, which has to be looked into apart from this.
- **Tests:** `Stage3dComponent`, where all of this comes together, has no spec. Cameras and cuts in an enclosure and in a project have no E2E.

## 3. The shape of it

One scene, three ways out of it:

```text
 boards · enclosures · ordinary drawings · terrain (Stage 6) · point clouds (Stage 7)
        each with its own origin and unit, loaded by place and level of detail
                                      │
                               the project's scene ── a cut (plane, box or slice)
                                      │
            ┌─────────────────────────┴──────────────────────────┐
      the renderer (view3d)                            the projector (project3d, new)
   window · camera picture · picture                exact lines, hidden lines, cut faces
   behind a view, for a cloud later                    parallel projection only
            │                                                    │
   named exports: PNG, BMP, JPEG, ICO …              a view in the drawing, on a sheet
```

- **The renderer makes pixels.** It draws everything, in perspective or parallel, on the screen or at an exact size.
- **The projector makes lines.** It knows bodies and lines, and only parallel projection. The owner's distinction (D11) is what makes it simple: all lines of sight are parallel, so depth is linear, a flat grid is
  enough to find what is in front, circles become exact ellipses, and nothing lies behind the eye.
- **A point cloud can't become lines.** In a view it will be a picture at true scale under the lines. The renderer makes that same picture for a facade or a site plan (an orthophoto).

## 4. Decisions

### 4.1 One model, one renderer

- **D31 (owner, 2026-12-21, in the grill) — The model is the one source of truth.** "The Model is the one source-of-truth on which all views, sections, and camera-perspectives are based." Views, sections and pictures are
  made from it and never the other way round. A file (a coordinate list, a DWG or DXF, a Pythagoras drawing; later a point cloud, or a mesh made from one) *seeds* the model.
  - **Imports do that already for drawings:** coordinate lists (`formats/src/coordinates.ts`), instrument files, DWG, DXF and both kinds of `.pyt` (`import/file-kind.ts:11`), with their heights.
  - *Not taken:* editing the model's own numbers from a dimension in a view (a wall from 2.0 to 2.5). The owner: only "[if] you're certain option B is feasible". Claude isn't: setting the number is one undo
    step today (`viewer/worker/case-modify.ts`), but nothing yet shows that a dimension can be recognised as measuring that number. If S6 passes it can be offered again, as a shortcut to the model's own setting.
  - *Rejected:* dragging lines in a view. One line is often made by several things, so the change would be a guess.
- **D32 (owner, 2026-12-21, in the grill) — A project's documents together are the model.** Each is the source of truth for its own part: the survey's drawing, the design for its board, the enclosure for its case. The
  project puts them in one scene and holds the coordinate system and where each stands. A point cloud, and a mesh made from one, will be a new kind of document in that list. Nothing is copied.
  - *Rejected:* a document "3D model" that everything is imported into. The plan is where surveyors draw and where all tools work, so a line would be there twice, which one source of truth must prevent. A main document per
    project: when it is deleted, the others lose their place.
  - **Accepted with it:** two drawings that hold the same line can disagree, and 3D shows both.
- **D33 — What is stored changes now, and in one go.** The owner (2026-12-21): "for today no backward compat is required yet. But it may be required before we deal with point clouds or meshes (although I think that's the
  next phase I want to tackle)". So the changes that clouds and meshes will need are made in this work, before the first of them: an origin and unit for everything in a scene (D4), the project's coordinate system and
  places with a height and a turn (D27), one way to say what is shown (D29), and a time for a case's settings (F28).
  - Heights in a drawing's cells (F17) were on this list. S9 showed that they aren't needed: a whole drawing in space is 7 to 70 MB, and a cell tells its heights once it is read. *Rejected:* storing them anyway. Every
    drawing would need a new import, for a number that nothing asks.
  - Drawings that are stored today may need a new import. That is in line with 2026-12-12 ("The data in the database isn't important") and MB D39. Nothing is deleted without asking.

- **D1 (owner, 2026-12-21) — One 3D renderer for the entire project.** Drawings, boards, enclosures, terrain and later point clouds stand in one scene. Point clouds themselves stay in Stage 7. What must not
  happen is that something built here has to be redone for them; S10 checks that before M1 is finished.
- **D39 (owner, 2026-12-25) — 3D is for looking; drawing is done in 2D.** "We should probably mostly focus on AutoCAD/Pythagoras functionality, and keep the 3D viewer a view-only renderer."
  - In 3D the user looks, cuts, places cameras and sections, and exports. None of that changes the model. *Extrude* and *3D face* are commands of the plan, so they stay.
  - **The one exception that exists stays:** where a board, an enclosure or a drawing stands in a project's 3D (D27).
  - Solid Edge goes from a 3D model to a drawing. Mercator goes from a drawing to 3D, and a view on a sheet goes back from there (D31).
- **D2 — Our own viewer grows; no switch to three.js.** What this work and the clouds both need (pictures of an exact size, one cut for everything, an origin per thing, loading by detail) has to be written either
  way, and the board's and the enclosure's windows are built on our viewer's way of picking and dragging.
  - *Rejected:* three.js with `potree-core`, both MIT. It brings good examples, but also a second scene model, and a rewrite of three windows that work. `potree-core` stays a reference for Stage 7, and that
    stage's own spike may still reopen this.
- **D3 — The drawing part comes loose from the window.** `Renderer3D` draws a scene for a given camera, at a given size, into a target. `Viewer3D` keeps the canvas, the mouse and the finger. A picture is made by
  `renderStill(...)`, which **waits until what it shows is loaded**. Today everything is loaded at once; a cloud and a large drawing won't be. A picture above the graphics card's limit is made in tiles.
- **D4 — Everything has its own origin.** A thing's shapes are stored as small numbers from an origin in 64-bit, and the origin and the camera are subtracted before anything goes to the graphics card (F18). For
  meshes that is a few lines now. For points the stored form changes, so it has to come before the first cloud.
- **D5 — A scene is asked for what a camera sees, at a level of detail,** also when the answer is "all of it", as for a board. Cells of a drawing and tiles of a cloud then fit without changing the callers.
  - **As built for S10** (`libs/mercator/view3d/src`): a `Look` is a place, three directions and a lens, perspective or parallel (`look.ts`); the window's camera, a placed camera and a view all become one. A
    `SceneSource` answers `ask` at once with what it has, and `load` settles when it has everything (`source.ts`). A `Cut` is a plane, a slice or a box, and comes down to at most 12 planes (`cut.ts`).
  - Near and far now follow from the depth of the scene. By the distance, as before, a thing at the edge of a wide window could be cut off.

### 4.2 Cameras

- **D6 (owner, 2026-12-21) — A camera gives perspective, always.** It keeps: a name, where it stands, what it looks at, which way is up, a lens in mm, a frame (width × height), a background or none, what is shown
  (lid, case, boards, parts, layers), and a cut if there is one (D21). It is stored as a position and a direction in 64-bit with its unit, not as the window's turn and tilt, which can't look straight down or
  roll (`camera.ts:40`, `:58`).
  - **As built (2026-12-21):** its numbers are always millimetres, as everything in `view3d` is, so no unit is kept with it. Its scene is either **one board alone**, lying where the board's own drawing has it, or
    **everything that belongs together** (`CameraScene.Board`): the board's window shows both, and they have different origins.
  - It keeps what is **left out**, not what is in it (`CameraScene.Hidden`, D29's list of a kind, an id and layers). A board that is added to the case later is then in the picture without touching the camera, which is
    what "the model is the source of truth" (D31) asks for. Beside it: the cases solid, see-through or off, the lids, how far it is taken apart, and which implementation of a design.
- **D7 — Placing one:**
  - *Camera here* makes one from what the 3D window shows now. This is the main way, on a phone the only one.
  - *Look through* shows its picture, with everything outside the frame darkened. Turning and zooming then moves the camera.
  - Seen from outside, it is a small camera with its field of view, and handles for where it stands and what it aims at. It never appears in a picture.
  - Frames to choose from: 16:9, 4:3, 1:1, A4 and A3, 1280 × 640 for a README, the icon sizes, or typed.
  - **As built (2026-12-21)** (`ClientApp/src/app/viewer/cameras/`, on the shared `Stage3dComponent`): a new camera is looked through at once. While one is, the window's own switches (case, lid, boards, layers, apart,
    implementation) belong to the camera too. A change by hand is kept when the hand has been still for 0.4 s, so a turn is one step of the drawing's own Ctrl+Z. Leaving it brings back the window as it was.
  - The handles are blocks on the camera and on its aim, always 14 px on the screen (28 px for a finger). They move over the plane that faces the eye, and a press finds them also behind the case. A camera from a parallel window gets perspective, with the same size at its aim.
  - A board's window lists that board's cameras and those of everything together, and shows the one or the other for them. Cameras of another implementation of the design are not listed until that one is in view; a
    project shows them, because the implementation is chosen there.
  - The PNG button of a window that looks through a camera gives the camera's picture, in its own size.
  - **Shown (owner, 2026-12-21: "i would be interested in showing them on the 3D viewer"):** *Show cameras*, a switch beside the list, shows every camera with its name, also while the list is closed. The marks were there
    before, but only while the list was open, and a new camera stands exactly where the window looks from, so nobody saw them.
    - The window steps back until the cameras fit, and so do *Fit* and the standard views while the switch is on. What is more than 20 times farther away than the scene is large doesn't count: a project has cameras of a whole
      survey beside those of an 8 cm case.
    - They can be moved only while the list is open, and then have the block on their aim. *Rejected:* handles whenever they are shown, because a turn of the view that starts on one moves the camera.
    - Names that would lie over each other stand under each other. They are text over the picture, so they are in no image.
  - The command `CAMERA` opens the 3D window when there is none, and places the camera once something is drawn. The window has the button, so no tool set does (as for `ENCLOSURE3D`).
- **D8 — Pictures go through the named exports that exist** (IMG D3). A row's source becomes an image zone **or** a camera **or** a view, as one field with a kind, so more kinds can follow. All that exports can do
  works at once: icons with several sizes, transparency, the zip, "Save into a folder", running it again in one click.
  - **New:** a row has a width and a height; up to 8192 px for a camera; **BMP** and **JPEG** as formats of their own (F3). JPEG has no transparency, so it takes the background colour.
  - **As built (2026-12-21):** a row is `{ width, height, source: { kind, id }, imageFormat? }`. Icons, cursors and the web set stay square. An image appears once: for those a size, elsewhere a size of one source.
  - **The page makes a camera's pictures and moves them to the worker** with the job. They come from the model (`CameraStudio`), not from a window: no 3D window has to be open, and what is not saved yet is in them.
    At most 400 MB of pictures in one export, which is one of 8192 × 8192 and some beside it.
  - **A picture of another shape than the camera's frame** holds all of the frame, and shows more of the scene beside it. So one camera serves a banner and an icon. An image zone has nothing beside it: it lies in the middle.
  - The maskable icon of the web set has the room round it that a launcher cuts off. SVG and the animated formats are refused for a camera; its web set has no `icon.svg`, also not in the lines to paste.
  - The preview shows an image at 100 % up to 512 px, and a larger one smaller.
  - JPEG is written by the browser's canvas in the worker, on the background colour or on white.
- **D9 — Cameras are kept in the database, beside the image zones.** The owner decided this for zones (IMG D4): "The page position, exports and sizes don't need to be stored in the dwg, just in the database." A camera
  is the same thing in 3D, and the exports that name it are there. A project gets the same document for its own cameras and exports.
  - They go with the drawing's or the project's deletion, with the account's, and into "Download my data", as the zones do.
  - **As built (2026-12-21):** a project's page has the exports in a dialog of its own, and a small worker for the files (`project-images.worker.ts`), since it has no drawing's worker. The formats that take lines or a clip
    are not offered there. It has no toolbar either, so undo and redo are among the cameras' tools, and on Ctrl+Z and Ctrl+Y.
  - *Rejected:* in the drawing's header, as the animation clips are. An export would then point from the database into the drawing.
- **D10 — A turning picture.** A camera that goes round its aim once, in a given time, as GIF, WebP or APNG, through the encoders that exist (IMG D18). A path along several cameras uses the same.

- **D37 — A save never erases what it didn't know** (F32). The setup's answer has a `revision` that goes up with every save, and a save sends the one it started from. When another one is stored, the server answers 409 with what it has. The page then puts
  its own additions, changes and removals, by id, on top of that and saves again.
  - What both changed in one camera: the later save wins, for that camera alone.
  - The steps of the page's undo get the other tab's changes too. Otherwise a Ctrl+Z after it would take them away again.
  - *Not the time of the save:* PostgreSQL keeps fewer digits of it than .NET, so it would differ from itself.
  - A list that a save leaves out is kept as it was. A page from before M3b, still open in a tab, knows no sections and would remove them otherwise.
  - *Rejected:* a lock on a project's page. Two people may well place cameras at the same time; only their lists got in each other's way.

### 4.3 Views

- **D11 (owner, 2026-12-21) — A view is a parallel projection, always:** front, back, left, right, top, bottom, isometric. *Claude's addition:* also "as I look now" for any other direction. It has a scale, a choice of
  hidden lines (dashed or none), and what it shows.
- **D38 — A view as a picture doesn't wait for sheets** (F35). A row of the named exports gets a third kind of source, `view`: a direction (the six sides, isometric, or as the window looks now), what is shown and cut, a background, and a
  scale or "fit". It is drawn as a camera's picture is, in the exact size of the row, but parallel.
  - It is kept beside the cameras, with a name and an id. In the 3D window it is made by *Keep view*, beside the standard views. It has no mark in 3D: a view has a direction and no place.
  - The same thing is what M4a puts on a sheet: *Place on a sheet* starts from it, and so does the SVG, which needs the lines.
  - The issue asks this first under 2 ("export iso view as image").
- **D12 — A view is made of real shapes, in a block on a sheet.** The block holds the lines at true size, and its insert has the view's scale. The view's description (source, direction, scale, what is shown) is
  kept with the block in the drawing. So a view can be moved, copied, undone, plotted, exported, snapped to and dimensioned with what exists.
  - Its lines are on layers of their own (visible, hidden, cut, hatch), so their pens can be chosen.
  - **As an image:** the same view as SVG, or as a picture through the named exports (D8), shaded or as lines.
  - **As a sub-drawing (owner, 2026-12-21: "ALL THREE"):** on a sheet of the model's own drawing; on a sheet of any other drawing; and with *Save as a drawing*, which makes a new drawing from a view that is there.
    All of them keep following the model (D16): *Save as a drawing* makes a linked view and never a loose copy.
  - *Rejected:* a sheet's window that looks at the model from the side, drawn anew each time. There would be nothing to snap to or dimension, and AutoCAD would show an empty window, since the file has no solids.
    Plain shapes without a block: an update can't tell them from the user's own.
- **D13 — The lines are calculated exactly, by a library of our own,** `libs/mercator/project3d`: from triangles and lines to visible lines, hidden lines, cut faces and hatches. It knows no app and no PCB, and runs
  in a worker.
  - S3 gave the numbers: two real boards of 31 parts in 0.6 to 1.9 s the first time, and no line wrong or missing. That is too slow to follow a drag, so while something moves a view shows its last lines.
  - **A view needs to be told what it shows.** A board has 80,000 pieces of hidden line, nearly all inside its own layers. So hidden lines are off until the user asks for them, and silk and texts come from the drawing's
    own strokes, not from their bodies.
  - *Rejected:* reading lines from a rendered picture (thin things vanish, and lines shake at the pixel; it is good for a quick preview only). Open CASCADE's hidden lines (LGPL-2.1, a large download, and it
    needs exact bodies, which we have only for STEP). `three-mesh-bvh` (MIT): needs three.js, and parallel projection doesn't need it (F13).
- **D14 — A circle stays a circle.** The projector finds the circles and arcs in the triangles themselves, for our own bodies and for models from a file alike, and draws an arc, a circle or an ellipse for them (S4).
  - *Dropped after S4:* that what builds a body says where its arcs are. The triangles say it as exactly, within 0.005 mm, and no builder can forget it.
- **D15 — Views belong together.** The first is placed freely. Moving away from it offers the next: below it the top view, to its right the view from the left. That is **first angle**, as is usual in Belgium;
  third angle is a setting of the sheet, and the title block can show the symbol. They share the first one's scale and stay in line when it moves. Diagonally comes the isometric one.
  - On a phone the neighbours come from buttons on the chosen view, because there is no cursor to move.
- **D16 (owner, 2026-12-21: "keep the sync between all drawings and the 3d model") — A view follows the model, wherever it stands,** by the rules of the references (F7). In the same document it is made again by itself,
  a moment after the change. From another document it updates when the drawing opens and when the source is saved. A frozen view, and one whose update was undone, say that an update waits, with a border and in the
  Links window.
  - **It follows everything it shows, not only the document it was made from** (F28): a view of an enclosure in a third drawing depends on the enclosure and on each design whose board stands in it. It keeps the
    time of each, and a change of the case's settings counts as a change.
  - *Make plain* turns it into ordinary shapes for good, as Solid Edge's *Convert to 2D View* does.
  - **Settled on 2026-12-25 (F28, F36, F41, F42):**
    - The times are compared with a new time of the model, which moves with the shapes **and** with the settings that a body is made from, and never with the bookkeeping of links or views. So two documents that show each other settle.
    - The view's description has its own list of sources with their times, and states one link for each. It is written as the animation's is, so that a DXF or DWG keeps it (D30).
    - In a document's own view the source isn't a link: the document is its own source.
    - **Who makes it again:** the tab that holds the part with the view's sheet (MB §8.2), and nobody else. That answers S8's question; S8 still has to prove it.
    - **A view is derived, so making it again shouldn't be an undo step of its own.** Undo takes back the change, and the view is then made again from what stands. S16 decides whether that can be done.
    - **With a point cloud:** it is made again as any other. Where the points can't be had (F40), it keeps its last picture and says so.
- **D40 (owner, 2026-12-25) — A view on a sheet is read-only and updates itself; what is drawn over it doesn't follow.** The owner: "kinda like "read-only" - an auto-updating rectangle when the model changes [...] the user may still want to
  draw a line that snaps to specific points in the projection, but these external lines that snapped to points from a projection don't need to update further".
  - A view, a section and a detail are one thing to the user: moved, given another scale or direction, or deleted as a whole. Their lines can't be edited. *Make plain* (D16) is the way out.
  - Its lines can be snapped to. A line drawn that way is an ordinary one and stays where it was drawn when the view changes.
  - **A dimension is the exception (owner, 2026-12-25):** "Dimensions should probably follow the model changes, or at least cause a drawing conflict and be marked, so that the user notices the dimension isn't connected". So D17 holds, in
    two steps:
    - **From the first view on (M4a): marked.** When the place that a dimension was snapped to is gone or has moved after an update, it keeps its value, turns red as *not connected*, and is in a list of conflicts that leads to it. The
      user connects it again or removes it. A plot or export with such dimensions asks first.
    - **Then (M4b): it follows** where its edge is found again by name (D17, S18), and is marked where it isn't. It never goes to another edge in silence.
- **D41 — Ordinary drawings get side views the way AutoCAD has them:** a sheet's window that looks from the front, the side or at a slope, with the drawing's own lines in it. Mercator reads and keeps such windows, and shows them empty (F6).
  `project3d` takes no lines (F36), so a view in a block isn't the way for a survey. The rejection in D12 was about solids, which a DWG of ours doesn't have; lines with heights are in the file, so AutoCAD shows them too. S21 comes first.
- **D17 — A dimension on a view never lies.** After an update it measures the same thing again. When that is gone, it keeps its last value, turns red and is listed, as in Solid Edge (F23). It never jumps to
  something else in silence.
  - **How (settled by S6, 2026-12-21):** it holds on to surfaces by name, never to a place or to a number in the mesh. What builds a body names its surfaces ("the opening of J1, its left side"). Two planes meet in one
    line, a plane and a round wall in one circle, three planes in one point, so an edge is found again by its surfaces or not at all.
  - A side that the view sees edge-on is held by itself, and the outline of something round by its limb. At the end of a case with rounded corners there is no edge.
  - The sides of an outline are recognised by the order of their directions, wherever the outline starts.
  - **What has no name can't be dimensioned**, and the pointer shows that. A body from a file (STEP, GLB) has no names, so its lines have no dimensions that follow; an ordinary dimension beside it stays possible.
  - **Still to do (F37):** the names have to come out of the worker, openings need a name from the connector's handle, and a board's holes, parts and sides need names at all (S18). What was measured has to give the two points
    of the dimension too, not only its length.
  - **The builder's duty:** a name never goes to another thing. A designator does when parts are numbered again, and so does a place in a list. So names come from handles (M4).
- **D18 — Detail views:** a circle or a rectangle on a view, a letter and a larger scale. The picture is the same lines, cut at the edge.

### 4.4 Sections

- **D19 — One kind of cut for everything:** a box with a place, a direction and a size. A plane is a box without an end on one side. A slice, for a cloud, is a thin box. Stepped cuts (A–A with a corner) are a line
  with several planes, for which the code has no kind yet (F38, S14). What a cut does depends on what it meets:

  | What is cut | In 3D | In a drawing |
  |---|---|---|
  | A body (case, board, part) | open, with the cut face filled in the part's colour | an outline with a hatch |
  | A thin sheet (copper, silkscreen) | a line | drawn solid |
  | Terrain, a drawing's faces and lines | an open edge | the profile's line and points |
  | A point cloud (Stage 7) | the points in the slice | a picture at true scale, to draw over |

- **D20 — In 3D** the user takes *Section*, clicks a face, and drags the plane or types a distance and an angle. *Flip* keeps the other side, *Look straight at it* turns the view to it. There can be several, and a box
  round a part of the project.
  - Cut faces are calculated, by the same code as in the drawing, so both show the same (F13: 0.1 to 0.2 s for 144,000 triangles). S7 decides whether dragging needs a rougher preview.
    - **As built (S7, 2026-12-21; `view3d/src/cut-faces.ts`, `cut-painter.ts`):** each triangle that the plane goes through gives a straight piece, and the pieces of a closed body all run the same way round it. The graphics card
      counts per pixel how often they go round it (one triangle a piece, to the middle of the body, in the stencil), and what isn't 0 is inside. So a face needs no triangles and no closed outlines, it stays filled where two
      bodies overlap in one mesh, and no rougher preview is needed. The drawing (M5) uses the same pieces, and joins them to outlines.
    - A mesh is first taken apart into what hangs together: a drawing has all faces of a layer in one mesh, and a loose 3D face beside a house must not keep the house from being filled.
    - What one plane cuts in one colour is drawn at once, and all colours on one surface, the largest first: where a pin stands in a board, the pin is seen and nothing flickers.
    - *Rejected:* triangles for each face (too slow while dragging, and wrong for overlapping bodies in one mesh); a rough fill while dragging (not needed).
  - A body that isn't closed is shown open and is named, never filled wrongly.
- **D21 — A cut is kept with what uses it:** a camera (for a cutaway picture) or a section view. The 3D window remembers its last one as a setting of the window, not of the drawing.
  - **Changed on 2026-12-25 by D36:** a cut can also be kept by itself, as a section with a name. A camera still has its own copy, and what a window cuts for a moment still stays in the browser.
  - **As built (2026-12-21):** a camera has them in `CameraScene.cuts`, at most 12 planes together (a box is six). A cut that is made or moved while a camera is looked through is the camera's, and the window has its own back when the
    camera is left. A camera that is placed while the cuts are off gets none.
  - The browser keeps the cuts of the last 30 windows that had some (`localStorage`). *Rejected:* on the server, where a look inside would be a change of a shared document.
- **D34 — How a cut is handled in the 3D windows** (worked out for M3, 2026-12-21). The four windows share one stage (`viewer/stage3d`), so it is there once.
  - *Section* waits for a click on a face: the plane lies on it, and what is before it goes. As long as it waits there are also three planes through the middle (level, and upright in two directions), because a survey of lines and
    points has no face to click.
  - The chosen cut has an outline in the picture and a handle that moves it along its own direction; a box has one on each side. Under the picture: *Flip*, *Look straight at it*, a thickness (which makes a plane a slice), its
    position, its tilt and turn, and *Remove*. All cuts can be off for a moment.
  - A position is counted from the scene's 0 in the unit of the window, so a level plane in a survey reads as a height. *Rejected:* counted from the clicked face, which nobody can read back later.
  - **Kept without the exaggeration of heights** (D24). The plane at 40 m stays at 40 m when heights are shown five times larger.
  - What is taken away can't be clicked, and a cut face can.
  - Handles, outlines and the marks of cameras are never cut. The handles are also seen through everything that stands before them: the one of a slice is in the middle of the slice, inside the model.
  - **As built (2026-12-21):**
    - The three planes through the middle are named by where they are seen from: *Seen from above*, *from the front*, *from the right*.
    - A box starts a little larger than everything in the window, so it takes nothing away until a side is pulled in. A slice has two handles: one moves it, the green one beside it makes it thicker.
    - In a project that shows drawings, positions are in the project's coordinates in metres, so the same level plane reads 45.528 m there and in the drawing's own window. Without drawings they are millimetres.
    - The window's *PNG* and a camera's pictures are cut, and never show the handles. The `.glb` isn't cut: it is the model.
    - `SECTIONPLANE` (`SECTION3D`) opens the 3D window and waits for the click. Escape stops waiting.
    - The middle is the middle of everything in the window. A point that was left at 0,0 puts it somewhere between, as it does with the window's first look (§11, M2).
- **D35 (owner, 2026-12-25: "The cameras and cut-throughs should be shown on the 3D renderer, probably as its own layer that can be hidden") — Marks: a layer of the 3D window with cameras and sections.**
  - **One switch, *Marks*, with two under it:** *Cameras* and *Sections*. A survey can have forty cameras and one section, and then only one of the two is in the way. It takes the place of *Show cameras*.
  - It is in the shared stage, so every 3D window has it: a board, an enclosure, a project, an ordinary drawing. It is there also when there is nothing to mark yet.
  - **On at first,** and the browser remembers it, one setting for all windows.
  - **It is no part of the model.** The other lists of a window say what a camera sees (`CameraScene.Hidden`), and this one doesn't: switching it never changes a camera, and marks are never in a picture or a `.glb`.
  - **Opening a window doesn't step back for the marks,** and neither does switching them on. *Fit* takes them in. Until now *Show cameras* framed anew, which a layer that is on at first can't do.
  - **A section's mark** is its outline, a small arrow for the side that is looked at, and its name. There are three looks: bright with handles when it is chosen, bright when it cuts, dim when it is off. So a mark also shows
    where a section *would* cut. The cuts that aren't kept are marked as well, as *Plane 1* and so on, so an open model always shows why it is open (F29).
  - **A camera's own cuts have no marks** until it is looked through. With ten cameras they would hide the model. **Q6** asks the owner.
  - **The name is a button:** on a camera it looks through it, on a section it switches the cut on and chooses it, and a second press undoes that. Lines are too thin to press, above all with a finger. Handles are there only for what
    is chosen or while the list is open, so turning the view never moves anything (D7).
  - While a camera is looked through, no mark is in its frame but the chosen cut.
  - **Many marks:** names stack as they do now. Above 20, only the nearest have their names, and the others get theirs when they are pointed at. S20 looks at this with 50.
  - *Rejected:* two loose layers (two switches to find, for one question: "get this out of my way"). The marks in the plan's layers: they aren't shapes of the drawing.
- **D36 — A section is a thing of its own, with a name, kept beside the cameras.** *Keep as section* does it for a cut that is there.
  - **It has** an id, a name, one cut (plane, slice or box), and whose numbers these are: one board's, a drawing's, or everything's. That is what a camera has too, and without it a board's section stands in the wrong place in the
    enclosure. The first names are the letters A, B, C, without I, O and Q.
  - **Where:** `ImageSetup.Sections`, for a drawing and for a project. Undo, saving, rights, deletion and "Download my data" are then those of the cameras (D9). Nothing stored has to be converted.
  - **Which sections cut in a window** is that window's own and stays in the browser. Moving a section is a change for everyone who may see the drawing, as moving a camera is.
  - **A camera keeps a copy** of its cuts, no reference. A picture that is exported again next month mustn't change because somebody moved a section, and deleting one can't break an export. *Use section A* in a camera copies it.
  - **A section on a sheet points at this one** (D22): the line A–A over a view and the plane A in 3D are one thing. Moving either moves both, and *Place on a sheet* starts from the 3D window.
    - The sheet's block keeps the section's id **and** the numbers it was last made with. So a DXF is complete by itself, and a section that was deleted leaves its view as it is, marked as no longer following.
  - *Rejected:*
    - *In the drawing's own document* (as v3-8 advises): a project has no document of its own, a DXF import would bring sections in twice, and cameras and sections would have two kinds of undo in one list.
    - *Only marks, with nothing kept:* it hides the clutter, but a "doorsnede" would still be nameless and on one computer (F31), and M5 would have to make this after all.
- **D42 (from the owner, 2026-12-25) — The strip section: a surveyor's way from a point cloud to a drawing.** How it is done today, with CloudCompare or Blender and then Pythagoras:
  1. Look from the top and draw a line over the cloud. In 3D it is an upright plane.
  2. Slide two arrows, square to the line, one to each side. They say how thick the section is.
  3. Everything between the two planes is projected on the plane: a flat picture of points.
  4. Paste that in 2D into Pythagoras.
  5. Draw the lines by hand along the points.
  - **Investigated the same day** (F43, F44; `v3-9` to `v3-11`). D43 to D46 are Claude's proposal, and the owner answered Q8 to Q11 (§5).
- **D43 (proposed) — One feature, *Section of a cloud*, in four movements:**
  1. **Draw.** *Strip* turns the project's 3D window to look from above, without perspective, and waits for two presses. It places a cut and draws no shape, so 3D stays for looking (D39). *Along the wall* turns the line to fit the points near it.
     For the time of drawing a level slice can take the roofs away, so that walls show as lines.
  2. **Slide.** Two arrows, one for each side, and the same two numbers typed. It begins 6 cm thick, 3 cm to each side (Q10). An arrow shows which side is looked at, with the first point of the line at the left; *Flip* looks from the other side. *Previous* and *Next* step by the thickness or a typed distance.
  3. **Trace.** *Make a drawing of it* gives a 2D drawing with the points in it, and the user draws over them with the tools that exist (D44, D45).
  4. **Take back.** The lines that were drawn go back into 3D where they belong, as 3D polylines (D46).
  - **A strip is a box** that is turned along the line: its length, a side each way, and the heights. So `Cut` and what is stored don't change, but for a mark on the kept section (D36) that says it is a strip.
  - **A floor plan is the same,** with the box lying flat: a thin level strip, for example 1 m above the floor.
  - It takes over "a slice as DXF" of the point clouds PRD (§5, step 2).
- **D44 (proposed) — The section is a drawing of its own in the project,** with the distance along the line as x and the **true height as y**, in metres. So heights and dimensions are right in Mercator, in Pythagoras and in AutoCAD alike.
  - *Rejected:* beside the plan. The height would then need a coordinate system of the user's own, and Pythagoras doesn't take that over from a file. It would also put 100,000 points in the plan. Copying the lines there by hand stays possible.
  - The drawing keeps the section it was made from, where its plane stands, and from which cloud. When the strip or the cloud changes, it says that it is out of date. **It isn't made again by itself, because somebody has drawn over it;** *Make again* changes the
    points and leaves the lines. It is the owner's rule of D40.
- **D45 (proposed) — Points for a thin strip, a picture as well for a wall.** The two reports differed (picture, or points), and the strip decides:
  - **Points:** one real point for each cell of 5 mm, at most 200,000, as ordinary points on a layer that can be snapped to and not selected. In a floor plan or a cross-section the points lie on lines, and this is enough. They go along in a DXF or DWG.
  - **A picture too, for a facade.** 200,000 points over 20 × 10 m is one in 3 cm, which is too coarse to draw by. The picture has a pixel for 5 mm (4,000 × 2,000), in the cloud's colours or its brightness, at true scale. It is made in a worker from
    the tiles, not by the 3D window, which leaves points out.
  - **To draw well:** a drawn corner goes before a cloud point when snapping. *Fit a line* takes the points along a stroke and lays a line through them, and says how well it fits. *Remove the points* takes them away in one step.
  - **As built (2026-12-25):**
    - **The order is points, picture, and then what is drawn.** The points can still be snapped to under the picture. A layer state has a mark for it (`LayerState.under`), which the drawing gets from the strip's record, so other drawings keep their order (F47).
      In a DXF the order is that of the handles: the lowest are kept for the points and the picture, so it also holds after *Make again*.
    - **The picture closes its holes.** A scan has a point in only a few of a hundred cells of 5 mm (S22: 107,000 on 20 m of facade), so a picture of single pixels showed nothing. Holes as wide as the cloud's own spacing, at most 6 cm to each side, take the
      colour of the nearest point. A window stays open and as large as it was.
    - A picture is made from a strip of 15 cm or thicker; a thinner one has points only.
  - *Rejected:* a kind of point layer of Mercator's own. No other program would see it. One block with all points: each movement of the mouse would go through all of them.
- **D46 (proposed) — What was drawn on a section has a place in space.** The plane is known, so a line on it is known in 3D. *Copy to the plan* makes 3D polylines of the chosen lines. This is what no pasted picture can do, and Trimble's program ranks first for it.
  - **The same with lines in place of points:** a side view of an ordinary drawing as loose, editable lines (in Pythagoras: x → x, y → z), for a line and a depth. It shares everything but the source, and comes last.
- **D47 (owner, 2026-12-25) — Mercator replaces Pythagoras and AutoCAD in full.** "We no longer want to use Pythagoras in the future. Mercator should be a full replacement of Pythagoras and AutoCad." So a section is drawn on in Mercator, and nothing in this
  feature is made for the way to Pythagoras. DXF and DWG stay, for others who ask for a file.
- **D48 (from the owner's question, 2026-12-25: "Can we use regression-math to automatically compute the line from the 2D point clouds? straight lines, arcs?") — Yes: *Find the lines* proposes them all, and the user decides.** It takes the place of drawing by hand
  where the points are good, and drawing stays for the rest.
  - **How:** each point gets the direction of the points round it. Lines and circles are tried through a few points each, and the one with the longest unbroken row of points wins, is fitted square to it (total least squares; for a circle Gauss-Newton), and its points are
    taken out. Then the next. Ends that nearly meet get the corner where the lines cross. How rough the points are is measured from the points themselves.
  - **Plain regression isn't enough:** one wall with a tenth of stray points beside it comes out 9.3 mm off, and 0.08 mm with the stray points left out (S25).
  - **The user sees proposals, not lines:** in a colour of their own, with how well each fits. All, some or none are taken, as one undo step. A proposal with few points or a poor fit says so. *Fit a line* (D45) is the same for one stroke, and a stroke can be an arc too.
  - It is made of the points and never invents: a gap stays a gap, so a door is open, and a wall behind a cupboard isn't there.
  - It answers C5 of the point clouds PRD as far as made-up points can.
- **D22 — On a sheet** the user draws the cutting line over a view, with corners if wanted, and places the section beside it. Mercator adds the line with its arrows and letters, and the caption: "Snede A-A",
  "Coupe A-A" or "Section A-A", with the scale. What lies behind the cut is drawn as in any view; "only the cut" leaves it out.
  - **The line is the section of D36,** drawn over a view. It needs a view on a sheet, so M4a comes first.
  - What lies behind needs bodies that are clipped and closed again at the plane, which `project3d` can't do yet (F36, S12). If S12 fails, "only the cut" is the first version.
  - One plain rule for the words: the letter and the language are kept, and the caption is written again from them.
- **D23 — Hatching:** each part has its own hatch at 45°, turned or spaced differently from its neighbour, the same in every section. Screws and pins aren't cut, by drawing convention, with a switch per part. Mercator
  makes the pattern itself, because no licence for AutoCAD's pattern file was found (`docs/mercator_styles_symbols_PRD.md:266`).
  - The exact numbers of ISO 128 (arrows, line widths, spacing) weren't confirmed: the standard has to be bought. They are settings with ordinary defaults, not a claim to follow the norm.
  - **What it needs first (2026-12-25):** a board's scene that still knows its parts (F11), because everything of one layer and colour is one mesh now; and one shape for each part. Two outlines over each other in one hatch leave a hole,
    so a part's own are joined first, and a pin is taken out of the board it stands in (S13). Nothing says yet that a body is a screw.

### 4.5 Ordinary drawings, and what comes over from Stage 6

- **D24 — A 3D window for every drawing,** offered when there is something to see in it. Lines, 3D polylines, 3D faces and meshes, points, shapes at their elevation and with their thickness, hatches, blocks turned in
  space, texts lying flat. Layers show and hide as in the plan. An AutoCAD solid shows its wireframe if the file has one, and otherwise its place, with a note (F16).
  - The data comes from the cells, nearest first and within a budget (F17). A cell's heights are known once it is read (S9).
  - **One drawing code for the plan and for space (2026-12-21).** What lies in a plane is drawn by the plan's own code in that plane and lifted from there: a circle, a text, a hatch, a dimension, a block. Only what has a height at
    each corner has code of its own. So a style, a layer or a font can't look different in the two, and seen from above the drawing in space is the plan, which is a test. It is in `libs/mercator/drawing3d`; the plan's
    `draw.ts` has one hook for it (`Space`). *Rejected:* a second drawing code beside the plan's 1,700 lines, and projecting everything with a 3D matrix, which can't draw an upright plane as the plan's code sees it.
  - **Not as in the plan, on purpose:** a dashed line is drawn whole, a line has no width, and construction lines without an end are left out.
  - **As built (2026-12-21):** `VIEW3D`, a button beside the layouts and the Windows menu open it, for every drawing that is no design. It is always offered: whether a drawing has heights is only known once it is read, and
    then the window says so ("everything lies flat").
    - It follows every edit, saved or not, also where the plan shows a raster (`touched` in the worker's `edited`).
    - Its layers are the plan's. A camera keeps its own hidden layers, how large the heights are and whether they are in colour (`CameraScene.drawing`). While one is looked through, a switch in the plan still counts.
    - The colours run from the 2nd to the 98th hundredth of the heights, and what lies outside has a colour of its own. So one point that was left at 0 stands out and doesn't spoil the scale.
    - No `.glb`: that file is made of a model's parts, and a drawing has none.
  - Heights can be shown larger than they are (×2, ×5, ×10), and points and lines coloured by height. A point with height 0 among others then stands out, which is a common mistake.
- **D25 — Making something in 3D:** *Extrude* gives a closed shape a thickness, a field that exists and can be typed today but shows nowhere (F14). *3D face* makes a surface of three or four corners. No more
  solid modelling than that: the Mercator PRD keeps it out of scope.
  - **As built (2026-12-21):** one flyout, "extrude" and "3D face", behind *Plane*. Both are off in a PCB design, where a height means nothing.
    - *Extrude* asks a height, or two points whose distance it is. Below 0 the shape goes down, and 0 makes it flat again. It takes what has a thickness: lines, circles, arcs, flat polylines and solids. An open shape
      becomes a wall. What can't have one (a text, a 3D polyline) is named. A shape that is turned upside down gets a negative thickness, because a thickness runs along the shape's own normal.
    - *3D face* asks four corners, and Enter after the third leaves it at three. Every corner takes the height of what it is put on, or a typed one, as a line's does. A corner may be right above another one, so a wall
      can be drawn too. Only the same place at the same height is asked for again.
    - A face now has what a 3D polyline has: a grip and a height at each corner, corners that can be linked to survey points, and heights to snap to along its edges. A face of three corners has its last one twice
      in the file, and stays a triangle when that corner is moved.
    - `EXT` and `EXTRUDE` are typed as in AutoCAD. Its `3F` can't be: an alias starts with a letter, so that it isn't taken for a coordinate (shortcuts PRD). The command is `FACE3D`, and the tool search finds it by "3DFACE".
- **D26 — Profiles without a terrain model.** A line over the drawing gives a long profile, and a distance ("every 20 m", so far left and right) gives cross profiles along it. The heights come from the lines and
  faces that the line crosses, and from points within a chosen distance, marked as projected. The drawing gets the ground line, a reference height, rows with distances and heights, and its own scale for heights.
  - It is a section view (D22) with another way of drawing, so it follows its source and is placed on a sheet like one.
  - **Changed on 2026-12-25: the first version stands by itself.** It is drawn in the plan as an ordinary block, from the lines and 3D polylines that are crossed (exact) and the points within a distance (marked), and has *Make
    again*. It needs neither M4 nor M5, so M6 can go before them. Following by itself, faces (F39) and clouds come after it.
  - The user chooses which layers give heights, because a pipe under a road crosses the same line. Where nothing is crossed the ground is a straight line, and the drawing says so.
  - **What stays in Stage 6:** the terrain model itself, contours, volumes. It becomes one more source for the same profile. "A 3D view" and "profiles and cross sections" move from Stage 6 to here.
- **D27 — Drawings together in a project's 3D.** Drawings with the same coordinate system stand at their own coordinates. One without a coordinate system gets a place, a height and a turn by hand, as an enclosure has
  now (`Project.Places`, MB D36). One with another system isn't moved silently: it says so, and offers what CONVERT does. A board in millimetres and a survey in metres each keep their unit.
  - **As built (2026-12-21)** (`projects/project-drawings.ts`, `project-coordinates.ts`, `viewer/space/stored-drawings.ts`):
    - **The project has a point that lies at 0,** `Project.Origin`: a coordinate system, and a place and a height in it, in metres. The first drawing with coordinates that is shown gives it: the middle of the drawing and
      the height that most things have there, in whole metres. So an enclosure at 0 and a survey 230 km from where its coordinates start stand together, a camera keeps its place when drawings come and go, and a point cloud will use the same
      point. The server keeps the first one it is given, so two tabs end up with the same.
    - **Whether a drawing has coordinates is seen, not asked:** every new drawing says Lambert 72, also one of a case of 100 mm. Its coordinates count when its middle lies where that system is used (`areaOf`). The
      middle is of most of its cells, because one stray at 0,0 pulls the middle of its box away.
    - **Any other drawing stands beside the rest,** in a row that grows to the left, while the enclosures' row grows to the right: neither moves the other. The row begins to the left of the drawings that stand at their
      coordinates (seen in the browser: a house plan stood in the middle of a survey). Where it stands is kept the first time, so it doesn't jump when another one is switched off.
    - **Its own height 0 is at 0,** so a drawing without coordinates whose heights are above the sea hangs that much too high, until a height is typed. Guessing would sink a house plan of 2.70 m into the ground.
      One that has coordinates in another system is put as high above the sea as the rest.
    - **One in another system** stands there too, and the window says so. It names *Convert coordinates*, and has a button that shows the whole project in that drawing's system: the point at 0 is worked out in it, so the cameras
      still see the same ground.
    - **Replaced on 2026-12-22 by `docs/mercator_field_scans_PRD.md` D41** (the owner: "The web-app has to do the proper conversion inbetween coord
      systems"): a drawing or a point cloud in another known system stands at its place, converted into the project's, and the window says from
      which system. The button and the row beside the rest for it are gone, and so is the server's `replaces`: a project keeps its system.
    - **A place has a height and a turn too,** for a drawing, an enclosure and a loose board, typed in fields while *Move* is on. Dragging stays for enclosures and boards. When heights are shown larger, the height of a
      place is too, so what was put on the ground stays on it; an enclosure itself keeps its shape.
    - **Which are shown:** none at first beside boards and enclosures, and otherwise the first four. Each open drawing is a worker of its own, so a project of forty doesn't open forty. A camera names what it leaves out (D29).
    - **It follows every save.** A drawing that was saved in another tab is read again, and what was read before stays in the picture until then.
    - *Rejected:* places at Lambert coordinates (they would be 230 km off when no drawing is shown), and a scene for the drawings apart from the boards (then the project isn't in one picture).
    - **A time for a case's settings (F28) moves to M4,** where the first view reads it. Nothing would use it now, and a field that may be missing needs no migration then.

### 4.6 Words, storage, files

- **D28 — Words that can't be mixed up** (F27). A camera is never called a view, and a view never *weergave*. The Dutch and French words are Claude's and need the owner's eye:

  | English | Nederlands | Français |
  |---|---|---|
  | Camera | Camera | Caméra |
  | Model view | Aanzicht van het model | Vue du modèle |
  | Front, top, left, right view | Vooraanzicht, bovenaanzicht, linker- en rechterzijaanzicht | Vue de face, de dessus, de gauche, de droite |
  | Isometric view | Isometrisch aanzicht | Vue isométrique |
  | Section · Section A-A | Doorsnede · Snede A-A | Coupe · Coupe A-A |
  | Detail | Detail | Détail |
  | Exploded view | Explosietekening | Vue éclatée |
  | Long profile · cross profile | Lengteprofiel · dwarsprofiel | Profil en long · profil en travers |

- **D29 — One way to say what is shown,** for a camera, a view and a section, in a drawing and in a project: a list of things, each with a kind (drawing, design with its board, enclosure; later terrain and cloud), its id,
  and optionally layers. A cloud is then a new kind and not a new format. A thing that was deleted, or that the user may not read, is left out, and the list says that something is missing without its name.
  - **As built:** the list says what is *left out* (`CameraScene.Hidden`), with the kinds board, drawing and cloud. Cases and lids are settings beside it. A view and a section use the same.
- **D30 — In a DXF or DWG** a view and a section are an ordinary block with lines, hatches and texts, so they open anywhere. Mercator's description travels in a record of its own, as the animation's does, so that a
  view still follows its model after a round trip. AutoCAD's own objects for this (VIEWBASE, SECTIONPLANE) aren't written: they are closed formats, kept as they are when read.

## 5. Questions for the owner, all settled (grill of 2026-12-21)

A smaller choice that comes up later follows the owner's rule from #850: "The most advanced experience". Asked in the grill beside Q1 to Q5:

- **In which direction does the sync run?** From the model to the drawings (D31).
- **What is the model of a project?** Its documents together (D32).
- **What comes first, with point clouds as the next phase?** "the road to the clouds first, with both spikes early" (§7). After that the owner left the other choices to Claude: "You can do whatever you wish."

- **Q1 — What is a "sub-drawing" to you?** **Answered (2026-12-21): all three,** and everything stays in step: "I'd be interested in ALL THREE answers - keep the sync between all drawings and the 3d model" (D12, D16).
  - A: a view on a sheet of the drawing you are in, made of real lines, that follows the model.
  - B: a drawing of its own in the folder, linked to the model.
  - C: both: A, with a button "Save as a drawing" for B. **Recommended.**
- **Q2 — Which "doorsnede" comes first?** **Settled by the order:** cutting in 3D first (M3), through everything in the scene. On a sheet, solid things (M5) come before the surveyor's profile (M6).
  - A: through solid things: an enclosure with its boards. **Recommended:** it shares everything with the views, so it follows directly after them.
  - B: the surveyor's profile through an ordinary drawing (D26).
- **Q3 — How far should ordinary drawings go in 3D?** **Left to Claude: A.**
  - A: see, turn, camera, views, profiles, and the two small commands *Extrude* and *3D face*. **Recommended** (D24–D26).
  - B: only see and turn, with a camera. The rest waits for the terrain stage.
- **Q4 — How should a camera's picture look?** **Left to Claude: A.**
  - A: as the window does now, with clean edges round the parts as a choice, and soft shadows in M7. **Recommended.**
  - B: as real as possible, with materials and reflections, as KiCad's ray tracer. That is a large piece of work on its own.
- **Q5 — One pull request for all of it, or one per milestone?** **Left to Claude: one per milestone,** as the owner chose for the several boards (MB §7). Each is usable by itself. M0 and M1 go together, with this file.

**New on 2026-12-25. M3b can be built with the answers under "Recommended"; both are easy to change later.**

- **Q6 — Should the cuts of a camera be marked too, while you don't look through it?** *Recommended:* no, only sections and what the window cuts now (D35).
- **Q7 — May the marks be on at first?** *Recommended:* yes, without moving the window's view for them (D35).

**About the strip section (D42), for the one who uses it:**

**Answered by the owner on 2026-12-25:** Q8: "Pythagoras knows about the point heights". Q9: Pythagoras isn't used any more in the future (D47). Q10: all three as much, 6 cm thick; so points and picture come together. Q11: yes, in this pull request.

- **Q8 — What arrives in Pythagoras today,** a picture or loose points, and are the heights right there?
- **Q9 — Must the lines be drawn in Pythagoras,** or is it as good to draw them in Mercator and take only the lines along? *Recommended:* in Mercator. The points then needn't go anywhere.
- **Q10 — Which sections are made most,** facades, cross-sections or floor plans, and how long and how thick are they? It says whether points or the picture comes first (D45).
- **Q11 — Should the strip section come right after M3b,** before the profiles? *Recommended:* yes. It is work that is done today, by hand, in three programs.

## 6. Spikes

Each ends in a yes or a no. S1 to S6 and S10 come before the milestone that builds on them, because they can change D4, D8, D13, D14 and D17.

- **S1 — A picture of an exact size** (D3, D8). A board at 16, 256, 1280 × 640 and 8192 × 8192, with and without a background.
  - **Pass:** the size is exact. On white, black and red, a transparent picture has no dark or light rim (compared with one rendered on that colour: at most 2 of 255 apart). The tiles of the large one show no seam. It
    works in the E2E's software rendering.
  - **Passed (2026-12-21), except the last line, which M1's E2E checks.** All four sizes are exact; 8192 × 8192 takes 1.7 s on the owner's laptop (Intel Iris Xe). On white, black and red the rim is at most 1 of 255
    off. A picture of 3000 × 3000 in four tiles was compared with one canvas of that size: 35 of 9 million pixels differ by more than 2, one of them near a tile's edge, so there is no seam. Forty pictures in a row don't
    run out of contexts.
  - **How:** colours are drawn multiplied by their alpha; each tile has a border of 16 pixels that is thrown away; a picture below 2016 pixels is drawn up to four times as large and averaged, which an icon needs.
- **S2 — Far from the origin** (D4). The same enclosure at 0 and at Lambert coordinates (150 km, 170 km).
  - **Pass:** the two pictures are equal within 1 of 255 per pixel, and picking a corner gives the same place within 0.01 mm.
  - **Passed (2026-12-21):** the pictures (1280 × 640, a board) are the same in every pixel, and 77 picks differ by at most 0.00000002 mm. The same scene with its place in the 32-bit positions, as a check on the
    check, has 67,746 wrong pixels.
- **S3 — Lines of a real board** (D13). F13's probe as a library in a worker, on the 31-part sample boards in their case and on a scene of 200,000 triangles.
  - **Pass:** at most 2 s for the large one. In 5,000 samples per scene, at most 0.1 % differ from the ray cast, **and no line is missing**, checked the other way round: every edge that a ray finds visible is drawn.
    Six small scenes made by hand are exactly right.
  - **Fail on time:** the view shows a quick picture while the lines are calculated.
  - **Passed (2026-12-21)** (`project3d/src/lines.ts`; the judge is `test-judge.ts`, which sends rays and knows nothing of edges). In Node on the owner's laptop, four measurements at the same time:

    | Scene | Triangles | Time, first and again | Wrong pieces | Missing lines |
    |---|---|---|---|---|
    | Two real boards of 31 parts, from four sides | 131,860 | 0.6 to 1.9 s, 0.3 to 1.1 s | 0 of 20,000 | 0 of 20,000 |
    | The same in their made case without its lid, two sides | 134,460 | 0.7 to 1.6 s, 0.7 to 1.2 s | 0 of 10,000 | 0 of 10,000 |
    | Pads, boxes and rods through each other, 1,120 bodies, four sides | 202,160 | 0.6 to 1.5 s, 0.3 to 0.8 s | 2 of 20,000 | 0 of 20,000 |

    The two aren't wrong: they lie 0.003 and 0.014 mm behind something, which is within the judge's own margin.
  - **Found by the judge on the way:** a line that starts at a triangle's corner and leaves it was hidden for the first 0.00007 mm by nothing. Now only a line that runs along a side has that tolerance.
  - **For M4:** a board gives 80,000 pieces of hidden line, most of them inside its own parts and layers. A view needs a choice of what is shown, and pieces that lie in line have to become one line.
- **S4 — Circles** (D14). **Pass:** every hole, pad and round part that Mercator makes comes out as one circle, arc or ellipse, within 0.005 mm. Of the circles in a STEP model, at least 95 % do. A DXF of it opens in another
  program with circles.
  - **Fail for models:** their round edges stay short lines, and only our own bodies have circles.
  - **Passed (2026-12-21)** (`project3d/src/features.ts` finds the lines and arcs of a body, `drawing.ts` makes the shapes of a view from them):
    - **Own bodies:** on the two boards of S3 every hole (120 of 0.8 mm and 2 of 0.9 mm a board), every pad on both sides, every pin, and the case's screws, corners and slots are whole circles or arcs. In a
      test with 200 small holes up to 300 mm from the origin, centre and radius are within 0.005 mm.
    - **STEP models:** the files say themselves which edges are circles. All 26 that could be held against their place are found, with all their 1,106 chords. In four files in inches or with placed parts the
      radii of all 124 arcs are the file's.
    - **Another program:** ezdxf 1.4.3 reads the DXF of two views (1,692 arcs, 456 parts of ellipses, 3,086 lines) without an error, and the sum of all radii is equal.
    - **Time:** the arcs of a board's largest layer take 61 ms, once for each body. A view as shapes takes as long as its lines.
  - **What is a circle:** at least 4 chords of at most 31° each, within a ten-thousandth of the radius. A curve that goes on past the arc's end in like steps is an ellipse or another free curve, and stays short lines.
  - **Known, for M4:**
    - A lead that a STEP file gives as a spline can still get arcs, where it bends like a circle to that precision. A dimension there says a radius that the file doesn't.
    - The STEP reader cuts some roundings so coarsely that a ring inside them looks sharp. The model's faces are in its result (`brep_faces`): an edge within one face has to be left out.
    - Edges that lie exactly under one another (a barrel under its pad) are drawn double, sometimes in pieces. The clean-up drops what lies under a visible line.
    - Silk has to be drawn from the drawing's own strokes: as a body it is a union of short strokes.
- **S5 — Where bodies meet** (D13). A lead through a hole, a screw in a post, a part sunk into the case. **Pass:** the line where they meet is there, and it costs at most 30 % more time.
  - **And models from files:** 100 STEP models from the KiCad pack are cut. At least 90 give closed outlines; the others are named, not filled wrongly, and nothing hangs.
  - **The first half passed (2026-12-25),** `tmp/views-3d/harness/loops.ts`: do the pieces of a closed body join end to start, by their exact bits? Two real boards in their case: 3,096 cuts, all joined. A scene of 1,120 bodies: 6,068 cuts,
    all joined. Nearly half of the cuts lay exactly in a face or through a corner. So an outline needs no tolerance, for our own bodies.
  - **Left:** the STEP models (there are none in the repository), and the line where bodies meet with its cost.
- **S6 — Dimensions that survive** (D17). Twenty dimensions on a front view and a section. Then twenty changes: a connector moves, a hole gets larger, a wall thicker, a part goes, a part comes.
  - **Pass:** after each change every dimension measures the same thing as before, or is marked as lost. **Not one measures something else.**
  - **Fail:** only things with a name can be dimensioned (D17).
  - **Also:** a dimension on a 1:2 view reads true, and one Ctrl+Z takes back the change and its views together.
  - **Passed (2026-12-21)** (`project3d/src/names.ts`; the test is `enclosure/src/dimensions.test.ts`): 21 dimensions, put on the lines of a front view, a top view and a section, against 33 changes. Their true values
    come from the numbers of the case and the board, which know nothing of the names. **Of 693 checks not one measures something else.**
    - Among the changes: a hole goes and another comes, two holes change places, a part takes the place of a lid's screw, a second connector comes before the first, the outline starts elsewhere or runs the other
      way, the board is turned, and several changes at once.
    - **Lost although the thing is still there: 7.** Four of them rightly: the section no longer goes through that opening. Three when the board gets a notch: with another number of corners it can't be told which
      side is which.
    - **Two things that the case's builder did wrong for this** are already changed: the lid's screws have the name of their place (they were numbered after those without room were left out), and a hole can have a key.
  - **Left for M4, because it needs the views in the app:** the 1:2 view and the one Ctrl+Z. Also names from handles for the holes, parts and drawn shapes.
- **S7 — Dragging a cut** (D20). **Pass:** at least 30 frames per second while a plane goes through 144,000 triangles, with filled faces. **Fail:** a rough fill while dragging, the exact one on release.
  - **Passed (2026-12-21), and the fill is exact while dragging too.** On a laptop's built-in graphics (Intel Iris Xe), 1400 × 900, each picture finished before the next one starts:

    | | Triangles | Without a cut | The plane moves: middle, 95 % | The cut stands still |
    |-|-|-|-|-|
    | 420 pads with holes, 420 boxes, 280 rods; flat cut through all | 202,160 | 21–26 ms | 32 ms, 54 ms | 24 ms |
    | The same, upright cut | 202,160 | 21–26 ms | 17 ms, 27 ms | 17 ms |
    | One board with 600 holes, flat cut | 117,612 | 7 ms | 26 ms, 40 ms | 14 ms |
    | The same, upright cut | 117,612 | 7 ms | 10 ms, 13 ms | 6 ms |

  - The first picture with a cut takes 0.1 s more, once: each mesh is taken apart into its bodies.
  - **Dividing the faces in triangles was too slow:** 130 ms a picture for the board with 600 holes, of which 123 ms the division (earcut). So the faces aren't divided (D20, "As built").
  - **Judged:** 203,188 pixels of a cut board against the calculated shape, none wrong; the slicing itself at 1,035 places in three scenes against a ray's crossings, none wrong; a second picture of the same cut is the same to the bit.
- **S8 — A view and two tabs** (D16). A design open in two tabs, one on the board and one on the sheet with its view. **Pass:** the view is made again once, by the tab that holds the sheet, and nothing is lost when both save
  (MB §8.2, item 4: a table of blocks has no holder, so this needs a rule).
- **S9 — A large drawing in 3D** (D24). First count over the owner's drawings, anonymously and outside the repository, how many have heights, faces, thickness and solids: F15's count was too small. Then the largest
  drawing in 3D.
  - **Pass:** something to see within 2 s, at least 30 frames per second on the desktop, and the worker under 512 MB, as the import is (Mercator S14).
  - **The count (2026-12-21):** 384 DWG files, 382 read, 2.70 million entities; 400 of 2,383 DXF files, evenly over the folders and up to 25 MB, 399 read, 10.2 million entities.

    | | DWG | DXF |
    |-|-|-|
    | Heights that differ | 318 files (83%) | 376 files (94%) |
    | Blocks at a height | 846,000 of 1.37 million (251 files) | 6,500 of 16,800 (39 files) |
    | Points | 313,000 (144 files) | 10.2 million (262 files) |
    | Sloped lines | 74,500 (296 files) | 1,600 (29 files) |
    | 3D polylines | 4,700 (186 files) | 930 (145 files) |
    | On an elevation / tilted / upright / on its back | 3,949 / 500 / 8 / 1,576 | 10 / 32 / 0 / 0 |
    | 3D faces / with a thickness | 1,001 (5 files) / 43 (2 files) | none |
    | Meshes, solids, regions | none | none |

    Points and blocks at a height come first, then. In 329 of the DWG files some things have a height and others 0, and one has a height of 1e100, which survey programs write for "not measured": it counts as no height.
  - **The cost of drawing them, in Node (2026-12-21):** the drawing with the most in it (383,434 entities) becomes 22.6 MB in 1.4 s, 10 ms for each piece of up to 4,096 entities. The largest file (13.4 MB) becomes 68 MB in
    2.7 s, and 520,000 points 7.4 MB. One drawing has everything in one block: 81 entities, 4.3 s, and cut off at 4 million corners.
  - **What follows:** a whole drawing fits. The heights of a cell needn't be known before it is read, so they aren't stored (D24, D33).
  - **Passed in the browser (2026-12-21),** in Chrome on a laptop with an Intel Iris Xe and no graphics card of its own, on the development build. The drawings were made up, as heavy as the largest ones counted: no
    real one was brought in for it.

    | | 385,000 entities, most of them points | 2 million segments of contour lines |
    |-|-|-|
    | A first picture | 0.2 s | 0.2 s |
    | All of it | 10 s (163 cells) | 5.6 s (123 cells) |
    | A frame at 1920 × 1080: middle, slowest 5% | 16 ms, 18 ms | 18 ms, 22 ms |

    - **The worker's memory couldn't be read from outside.** The whole page grew by 329 MB at most. The 512 MB is a mark of ours and nothing enforces it: Chrome gives a page's JavaScript 4 GB.
    - **The time goes to the worker's own work,** some 50 ms for a cell of 2,400 entities to be read, decoded and drawn. The nearest cells come first and the window counts along, so it wasn't made faster.
    - **The budget went from 12 to 6 million corners.** 4 million take 18 ms, so 12 million would be under 30 frames per second. The largest drawing has some 4.2 million and still fits whole.
    - *A trap for the next measurement:* Chrome gives a window that others cover one frame a second. So the drawing itself is timed, until the graphics card is done with it.
- **S10 — Ready for point clouds** (D1, D5, D19). A made-up cloud of 10 million points in tiles, beside a board and a drawing, in the same scene. A camera's picture, a slice, and a view with the cloud as a picture under
  its lines.
  - **Pass:** no type that callers or stored data use has to change for it. The picture waits for its tiles. The slice holds exactly the points that lie in it.
  - It isn't about speed: 100 million points at 30 frames per second stays Stage 7's own spike.
  - **Passed (2026-12-21),** with 10,000,166 made-up points at Lambert coordinates, in 341 tiles of five levels (`view3d/src/tiled-cloud.ts`, its test with `CLOUD_POINTS=10000000`).
    - The picture waits: with tiles that take 5 to 45 ms each it is the same in every pixel as with all tiles ready (1.9 s against 0.35 s).
    - A slice, a slanted slice, a turned box and a plane keep exactly the points that a separate count of all 10 million keeps. The graphics card's slice is the same in every pixel as a picture of only those points.
    - A budget that leaves something out says so (`trimmed`), so a coarser picture is never taken for the full one.
  - **What changed because of it:** a block of points has its own 64-bit origin; `PointCloud` and its flat list of chunks are gone, for one form that boards, drawings and clouds all answer in (`SceneSource`).
- **S11 — A profile without a terrain model** (D26). Five real drawings with heights. **Pass:** at every line that is crossed the height is right within 1 mm, and the owner finds the profile usable beside one from
  Pythagoras.

**New on 2026-12-25.** The numbers go on from S11 and are this file's own. Each comes just before the milestone that it can change.

| | Question | Pass | If it fails | For |
|---|---|---|---|---|
| **S12** | Can a body be clipped at a plane and closed again, so that the lines behind the cut are right? | A case with a board, against the judge of S3: no wrong and no missing line, in at most twice the time of a view | The first section view has only the cut | M5 |
| **S13** | Do hatches per part come out right for a pin in a pad, a screw in a post and a part in the case? | No hatch over another, no hole that isn't there | The largest first, each on a white ground | M5 |
| **S14** | Can the screen show a stepped cut? | 30 frames per second with 144,000 triangles, filled exactly | Stepped only on a sheet; in 3D a mark, with one leg cut | M5 |
| **S15** | Can the worker give all heights near a line of a large stored drawing without reading all of it? | At most 2 s on S9's largest made-up drawing | It reads the whole, and shows how far it is | M6 |
| **S16** | Can a view be made again without an undo step of its own, and is it right after undo, redo and a reload? | One Ctrl+Z takes back the change, and the view fits it; the server has the same as the tab | Two steps, said so | M4a |
| **S17** | How long and how large is a view of a real enclosure with two boards, models of parts included? | At most 2 s, at most 20,000 shapes in the block, and saving and panning as fast as before | Parts as boxes, chosen per view | M4a |
| **S18** | Can every hole, part and side of a board get a name from its handle? | S6 again with dimensions on boards: none measures something else | Only the case has dimensions that follow, and the others are marked (D40) | M4b |
| **S19** | Does a view's description survive DXF and DWG, and does another program open the file? | Written and read back by Mercator, and ezdxf finds no error | The description is lost on export, and Mercator says so before it | M4b |
| **S21** | Can a sheet's window show the drawing from the side, with the drawing code of `drawing3d`, on the screen and in a plot? | A made-up survey from the front is the same as its 3D window in parallel, and it plots to scale; a DWG with such a window looks as in AutoCAD | A picture at true scale in the window | M4s |
| **S20** | Is a window with 50 marks still readable, also at 390 px, and as fast? | The model can be seen and every mark found; at most 1 ms more a frame | Names only when pointed at, and in the list | M3b |

**For the strip section (D43 to D46).** S22 to S24 come before anything of it is built. **S25 passed on made-up points on 2026-12-25;** S26 is dropped (D47).

| | Question | Pass | If it fails | For |
|---|---|---|---|---|
| **S22** | How long does it take to collect a strip from a large cloud? | A facade of 20 m within 5 s from tiles that are here, under 512 MB, with progress | Coarse first and finer after it; more workers | M3c |
| **S23** | Is it good to draw by? Points of 5 mm, and the picture, against the way of today | The corners are within 1 cm of each other, and the surveyor finds it at least as clear | A finer cell, or a chosen one | M3c |
| **S24** | Does Mercator stay fast with 200,000 points in a section? | Open within 5 s, 30 frames per second, a snap within 16 ms | Fewer points shown, with the snaps kept beside the picture | M3c |
| **S25** | Does a line that is fitted lie right? A wall with 3 mm of noise, a window and a tenth of stray points | Within 3 mm and 0.1° | The two presses as they are, and a smaller band | M3c. **Passed,** below |
| **S27** | Does *Find the lines* work on real scans, which have shadows, uneven density, and plaster that isn't flat? | On three real strips (facade, cross-section, floor plan) at least 80% of what the surveyor draws is found within 1 cm, and at most one in ten is wrong | *Fit a line* per stroke only | M3c |
| ~~S26~~ | Does Pythagoras take a DXF with 100,000 points, or one with a picture? Only if Q9 asks for it | Within a minute, and it can be moved and snapped to | Only the lines go along | M3c |

**S25, and lines and arcs found without help (2026-12-25)** (`tmp/views-3d/harness/fit.mjs`). A made-up floor plan of 6 × 4 m: both faces of its walls, a door, a round bay of 1.2 m and a column of 0.15 m; 14 lines and 2 circles, some 8,000 to 11,000
points, thinned to 5 mm. Eight plans each, on the owner's laptop, one thread:

| Roughness | Stray points | Found | Too many | Offset, middle and 95% | Angle, middle and 95% | Ends, middle and 95% | Radius, middle and 95% | Time |
|---|---|---|---|---|---|---|---|---|
| 3 mm | none | 127 of 128 | 1 | 0.1 and 0.4 mm | 0.01 and 0.26° | 0.4 and 14 mm | 0.2 and 0.7 mm | 0.17 s |
| 3 mm | 10% | 128 of 128 | 0 | 0.1 and 0.4 mm | 0.01 and 0.29° | 0.4 and 11 mm | 0.2 and 0.7 mm | 0.18 s |
| 3 mm | 30% | 128 of 128 | 0 | 0.1 and 0.4 mm | 0.01 and 0.29° | 0.4 and 11 mm | 0.2 and 0.8 mm | 0.27 s |
| 6 mm | 10% | 128 of 128 | 0 | 0.2 and 0.7 mm | 0.01 and 0.66° | 0.7 and 8 mm | 0.5 and 2.1 mm | 0.23 s |
| 10 mm | 10% | 128 of 128 | 2 | 0.4 and 1.9 mm | 0.03 and 1.11° | 1.3 and 17 mm | 1.1 and 7.8 mm | 0.27 s |

- The mark of S25 was 3 mm and 0.1°. The place is well within it. The direction is too in the middle, and not in the worst twentieth: up to 0.3° at 3 mm of roughness. The short pieces of 30 cm in the door and at the corners are the likely ones, which wasn't measured
  apart.
- The ends that are up to 1 or 2 cm off are the ones that no corner puts right, such as where the bay begins.
- **Only made-up points were tried.** Every wall in them is straight, seen whole and evenly covered. Real scans aren't, and S27 is about that.

**S27, a first look at real scans (2026-12-25): not passed yet** (`harness/real-strips.ts` and `fit-real.mjs`; the pictures stay in the git-ignored `tmp/views-3d/strips`). Seven scans of the SX10, chosen by size only, four strips of 6 cm in each: two level and two
upright, at directions that have nothing to do with the walls. The finder is the one of S25, unchanged.

- **The points are dense enough within 25 m:** after thinning to 5 mm a strip has 1,300 to 24,000 points, and the nearest other point is typically 3 to 5 mm away (9 mm in one strip). Reading a scan of 4 to 6 million points took 0.5 to 0.9 s, and finding the lines at most 0.9 s.
- **Rooms come out well:** walls, floor and ceiling with their corners.
- **Two halves of the same points** gave the same line or arc for 268 of 467 pieces, which are 82% of the length. Where they agree, lines differ by 0.5 mm in the middle and 5.1 mm at 95%. A half has fewer points for each piece, so this is a hard test, and it isn't a test against the truth: nobody has
  drawn these.
- **Four faults, seen in four of the 28 pictures,** to be put right before D48 is built:
  1. *A wall far from the instrument is missed,* because its points lie further apart than the 6 cm that ends a piece. The gap has to follow from the spacing on the spot.
  2. *A plant gives small lines.* A short piece needs more proof than a long one.
  3. *A wall that crosses the strip at an angle becomes a band* of up to several centimetres, and the line lies somewhere in it. The depth in the strip is known for each point, so it can be brought to the middle of the strip. A strip square to the walls (*Along the wall*, D43) doesn't have it.
  4. *A flat ceiling became an arc* where bands lie at its ends. An arc has to fit clearly better than a line.

**S27, the four faults put right (2026-12-25)** (`libs/mercator/fit`, `harness/fit2.ts` and `faults.ts`), on the same 28 strips and the plan of S25:

- **The plan** is as good as with the finder of the spike: 128 of 128 at 3 and 6 mm of roughness, 126 of 128 at 10 mm, and at most 2 pieces too many in eight plans. The offset is 0.1 to 0.3 mm in the middle.
- **Two halves of the same points** agree on 91% of the length (it was 82%).
- *Far walls:* the gap and the size of the neighbourhood follow the spacing on the spot. 6 m with a point each 3 cm is one line, and a gap of 20 cm in a wall near by is still a gap.
- *Plants:* a piece has to have clearly more points than the strips beside it. What still comes out of leaves is short and touches nothing longer, and is called doubtful.
- *Askew walls:* with the depth of each point, a wall at 10 to 40° comes out within 0.1 mm of the middle of the strip, with 1.2 mm of roughness instead of 14.6 mm. **The drawing of a strip has no depths,** and there the line lies in the middle of the band too, but is called rough.
- *A flat ceiling* stays a line; an arch of 2.4 m that rises 5 cm is found as an arc.
- **Still open:** the mark was 80% of what a surveyor draws, and nobody has drawn these strips. At most 4 s for a strip, so it runs in a worker.

**S24, the drawing (2026-12-25): passed.** The made-up house in one section of 9 m deep, so with as many points as a drawing takes (200,000) and the picture under them. It is ready ("Saved") 2.6 s after its address is opened, and all of it was seen at 7.6 s at the latest, when the picture was taken. Moving and zooming it, from the whole house to a few metres: 220 to 240 frames a second for the page, 19 of 20 within 4 ms. The first movement after opening has one frame of 0.2 s. Measured on the development machine, not on a phone or a slow laptop.

**S24, the snapping (2026-12-25): passed** (`harness/s24.ts`). 200,000 points and 200 lines over them: at most 0.9 ms for a snap, against the mark of 16 ms; 26 MB. The same run showed that drawn corners had to go first: in the overview the end of a line, 3 pixels
from the cursor, was never found (0 of 200), because 256 points were nearer. Now 101 of 200, and the others have a crossing of two lines nearer. Opening and moving with 200,000 points weren't measured apart; a drawing with 85,000 opened in 2.7 s in the browser.

## 7. Milestones

| | What | Spikes | Size |
|---|---|---|---|
| **M0** | The spikes that decide the foundation. Revise §4 from their answers | S1–S4, S6, S10 | M |
| **M1** | **Cameras.** The renderer apart from its window, origins, pictures of any size (D3–D5). Cameras in the 3D windows of a board, an enclosure and a project; the named exports take them; BMP and JPEG (D6–D9) | | L |
| **M2** | **Ordinary drawings and the whole project in 3D.** What is stored changes here (D33): the project's point at 0, and places with a height and a turn. Heights in the cells turned out not to be needed (S9). The window, heights exaggerated and in colour, Extrude and 3D face; cameras there too (D24, D25, D27) | S9 | L |
| **M3** | **Cutting in 3D.** Plane, box and slice, with filled faces, in all 3D windows and in a camera's picture (D19–D21) | S7 | M |
| → | **Point clouds and meshes made from them: the next phase, with a PRD of its own** (Mercator Stage 7 and its spike S10; for meshes also Stage 6's S12). It can start here, before or beside M4 to M7 | | |
| **M3b** | **Marks and sections.** The layer *Marks* (D35), sections with a name (D36), saves that erase nothing (D37), pictures of a view (D38), and the defects of F33 and F34 | S20 | M |
| **M3c** | **The strip section of a point cloud** (D42 to D46): a line from above, two arrows, a drawing with the points, lines and arcs that are found, and back into 3D. In the same pull request as M3b (owner, Q11) | S22–S25, S27 | L |
| **M4s** | **Side views of ordinary drawings.** A sheet's window that looks from any side (D41) | S21 | M |
| **M4a** | **The first view on a sheet.** The model's own sheet: front, side, top or isometric, a scale, visible lines, in a read-only block that updates itself, and dimensions that are marked when they lose their place (D40). It can be plotted, snapped to, dimensioned and exported (D12–D14) | S8, S16, S17 | M |
| **M4b** | **Views that belong together, and from other documents.** Neighbours, hidden lines, captions (D15); following from another document (D16, F28); *Save as a drawing*; dimensions that follow (D17, D40); SVG; DXF and DWG (D30) | S18, S19, S5's meeting lines | L |
| **M5** | **Sections and details on a sheet.** Cutting line with letters, stepped cuts, hatches per part, detail views, the first-angle symbol (D18, D22, D23). Stepped cuts may move to M7 | S12, S13, S14, S5's STEP models | L |
| **M6** | **Profiles.** Long and cross profiles from lines, points and then faces (D26). The first version needs neither M4 nor M5 | S11, S15 | M |
| **M7** | **More.** The table below | | M |

- **The order from here is the owner's (2026-12-25): M3b, M6, M4s, M4a, M4b, M5, M7.** What AutoCAD and Pythagoras do comes before what Solid Edge does (D39). The table keeps its numbers. Stepped cuts and exploded views come last.
- **The order is the owner's (2026-12-21): the road to the clouds first.** A cloud needs the renderer, a scene with real coordinates and a way to cut; it needs no sheets and no hidden lines. And what is stored has to be
  right before compatibility counts (D33). *Rejected:* views before drawings, as this file first had it; and straight from M1 to the clouds, which would have no scene to stand in.
- **The price of that order:** what the issue asks under 2 (views on a sheet) comes later, and its hardest question with it. That is why S3 and S6 are in M0.
- **Every milestone ends with:** translations (en, nl, fr), the model and security synchronize where the model changed, the E2E for its scenarios, and a check by hand in the running app on a desktop and at 390 px
  before it is queued.
- **What only the owner can do:** judge the words (D28), a profile beside Pythagoras' (S11), a DXF with views in AutoCAD or Pythagoras, and 3D on their own phone.

### 7.1 Related features, and where they go

The owner left room for these. "Out" means that Claude advises against it for now.

| Feature | Size | Where |
|---|---|---|
| Pictures with a transparent background, of any size | S | M1 |
| BMP and JPEG as formats of their own | S | M1 |
| Edges drawn round the parts in 3D, and a look with lines only | M | M1 (edges), M4 |
| Turning picture: GIF, WebP, APNG (D10) | M | M7 |
| Exploded view of an enclosure on a sheet, with numbers and a parts list; the slider that takes it apart exists | L | M7 |
| Broken-out section, view with a gap, view at a slope | M | M7 |
| Soft shadows, and the sun's place by date and time for a site | M | M7 |
| Panel drawing: each side of the case with its openings and their sizes, as one command | S | M5 |
| STL, 3MF and GLB of what an ordinary drawing shows; the writers exist | S | M2 |
| Measuring a distance between two points in 3D | S | M2 |
| Aerial photo draped over a surface | M | Stage 6: it needs the terrain model |
| True-scale picture of a facade or site from a cloud | M | Stage 7: M1's renderer makes it possible |
| Turning a slice of a cloud into lines | L | Stage 7 |
| Pictures made on the server, for a README that keeps itself up to date | M | Out: the server never reads a drawing (Mercator D32). A named export run again does most of it |
| Ray tracing with materials | L | Out, unless Q4 says otherwise |
| Faces of AutoCAD solids | L | Out: F16 |
| Walking through the model; VR | M | Out: nobody asked |
| Changing the model from a view | L | Out: the board and the case are changed where they are made |

## 8. Plan

- [x] The owner's answers to §5, into §4 and the log (2026-12-21).

**M0**
- [x] S10 first, on paper and in types: `SceneSource`, `Renderer3D`, `renderStill`, `Cut`. Then its made-up cloud (2026-12-21). `SceneRef` (D29) is a list of `{ kind, id, layers? }` and comes with the server in M1.
- [x] S1 and S2 in `view3d` (2026-12-21). The software rendering of S1 is left to M1's E2E.
- [x] S3 in `libs/mercator/project3d`, with a ray cast as the test's judge (2026-12-21).
- [x] S4 there too (2026-12-21).
- [x] S6 on its output (2026-12-21).
- [x] §4 revised (D13, D14, D17), with the numbers in §6 (2026-12-21).

**M1**
- [x] `view3d`: `Renderer3D` apart from `Viewer3D`; matrices multiplied in 64-bit for meshes and points; an origin per point block; transparency with its own alpha; tiles; `renderStill` (2026-12-21, with M0's spikes).
  - [x] The three 3D windows checked in the app (2026-12-21): a board's, an enclosure's and a project's draw, turn, zoom, fit, go orthographic and keep a PNG. One old defect fixed: a view fitted without perspective
    stood too near once perspective came back.
- [x] A camera's type and its maths: position, aim, up, lens and frame, to and from the window's camera (`view3d/src/placed-camera.ts`, 2026-12-21). The lens is that of a camera with 36 mm film along the longer
  side. A camera from an orthographic window keeps the size of what is aimed at, and stands outside what is shown: that window's own eye can be inside the case.
- [x] `image-formats`: a standalone BMP from the ICO's own writer, and an image put on a colour for JPEG, which the canvas writes (2026-12-21).
- [x] Server: `Cameras` beside the zones, for a drawing and for a project; the same rules as in the client; deletion and "Download my data"; route snapshot (2026-12-21). `ImageSetup` is the base of
  `DrawingImageSetup` and `ProjectImageSetup`. Rows are carried over by `M_202612211500`, so the exports that users made keep working. An image appears once in an export; for icons that is a size, elsewhere a size of one source.
- [x] Export: a row's source as one field with a kind; width × height; a camera that is gone is reported as a missing zone is. The page renders a camera's rows and gives the worker the pixels (2026-12-21, D8 "As built").
- [x] 3D window: *Camera here*, the list, looking through, the frame, the handles; the same on a phone (2026-12-21, D7 "As built").
- [x] Commands, icons, search words, texts in three languages. English "Views" becomes "Standard views" in the 3D window (2026-12-21).
- [x] E2E: place a camera, export at 1280 × 640 and as an icon, check size and transparency; reload and export again (`MercatorPcb3dTests`, 2026-12-21; a JPEG too). It draws in software, which is what was left of S1.

**M2** (worked out 2026-12-21, on branch `feat/911-mercator-drawings-3d`)
- [x] S9's count, and the cost of the largest drawings in Node (2026-12-21).
- [x] `libs/mercator/drawing3d`: a drawing's entities in space, with colours and layers (2026-12-21).
- [x] `view3d`: a colour at each corner of a line; faces in their own colour without light, behind the lines on them; colouring by height (2026-12-21).
- [x] `drawing3d`: a source of cells, nearest first and within a budget, with layers that can be hidden, and a frame on the heights that most of it has, not on the strangest one (2026-12-21). An edited cell is shown
  as it was until it is read again, so an edit doesn't flicker.
- [x] The worker gives a drawing's cells in space, and what was edited (`space`, `spaceEdits`; 2026-12-21). Both are in the page's `NEVER_EDITS`: without that, looking at a drawing in 3D would count as a possible edit.
- [x] The page shows them in a 3D window, with M1's stage, cameras and exports (2026-12-21, D24 "As built").
- [x] S9 in the browser, with made-up drawings as heavy as the largest (2026-12-21).
- [x] Heights shown larger (×2, ×5, ×10), colour by height with its scale (2026-12-21).
- [x] A project's 3D: drawings with one coordinate system at their own coordinates, a place, height and turn by hand for the others; what is stored for it (D27, D33; 2026-12-21). A time for a case's settings (F28)
  moved to M4.
- [x] *Extrude* and *3D face* (D25; 2026-12-21).
- [x] Texts in three languages, commands, E2E, browser check (2026-12-21).

**M3** (worked out 2026-12-21, on branch `feat/911-mercator-cuts-3d`)
- [x] S7: cut faces in `view3d`, exact while dragging (2026-12-21, D20 "As built").
- [x] `view3d`: a ray that sees the cut (what is gone is not hit, a cut face is, with its direction); a drag along a line; what is never cut; a cut under exaggerated heights; a look straight at a plane.
- [x] The stage: *Section*, a box, the list, handles and numbers; the same on a phone (D34).
- [x] A cut kept with a camera, in the page and on the server, and in its pictures (D21). The window remembers its last cut.
- [x] Bodies that aren't closed are named (D20).
- [x] Command, icons, search words, texts in three languages.
- [x] E2E: a board cut, dragged, a camera's picture with the cut, the same after a reload (`MercatorPcb3dTests`). Looked at in the browser too, at 1440 and 390 px (§11).

**M3b** (worked out 2026-12-25, on branch `feat/911-mercator-marks-sections`)

One pull request, with this file in it, and M3c too (owner, 2026-12-25). The order puts the loss of data first. `V/` is `ClientApp/src/app/viewer/`.
- [x] **Saves that erase nothing** (D37; 2026-12-25, tried with two tabs on one project): `revision` out and in, 409, joining by id; the list of sections is kept when it is left out (with the sections). `DrawingImageSetupService.cs`, `V/images/image-setup.store.ts`, `.service.ts` and
  `image-setup-merge.ts`. *Check:* two copies of a project each
  add a camera, and both are there.
- [x] **F34** (2026-12-25): seen and fixed, with a design of two boards. From the picture of everything, turned, with its parts apart and cut, through a camera of the board alone and back: angle, distance, gap and cut were the same. The other way round too.
  A design in an enclosure uses the same picture, and was not tried.
- [x] **The defects of F33** (2026-12-25). Tried in the browser on a board: a rename keeps the chosen cut and "off"; a camera taken from a camera while the cuts are off has none; leaving brings the window's cuts back; "off" is there again after a reload.
  Not tried by hand: the PNG through a camera with the cuts off. The specs are in `scene-cuts.spec.ts` and CI runs them; `Stage3dComponent` has no spec of its own yet. The rules go in `SceneCuts` (`V/cuts/scene-cuts.ts`), which needs no WebGL to be tested:
  - `follow(cuts)` beside `show(cuts, off)`: for a camera that is looked through already. Cuts that are the same leave the chosen one and "off" alone. `followCamera` in `stage3d.component.ts` uses `show` for another camera only.
  - `rememberCuts` and `rememberedCuts` keep "off" too, and so does `before`, the window as it was.
  - `exportPng` through a camera takes the camera's own cuts, not the window's active ones. `placeHere` from a camera takes the active ones.
  - In short: "off" becomes a part of the window's state that a rename and an undo leave alone, and that a reload remembers. Looking through a camera with the cuts off says so, and its PNG button gives the camera's
  picture, as D7 says. *Check:* the first spec of `Stage3dComponent`, which has these cases by name.
- [x] **Sections, stored** (D36; 2026-12-25, the server and its tests compile, CI runs them): `SceneSection` and `ImageSetup.Sections` in `Entities/DrawingImageSetup.cs`, the rules on the server and in `V/images/image-setup.ts`, `Empty()` in `MercatorAccountHooks.cs`. *Check:* .NET tests for saving, refusals, a
  stranger's 404, deletion, and a download with nothing but sections. They run on PostgreSQL in CI too.
- [x] **Sections in the window** (2026-12-25; `V/cuts/scene-sections.ts`). Tried in the browser on a board alone: kept as A, moved and renamed as two steps, both undone, put off and on, there again after a reload, a loose copy in a camera, and removed. A project, an enclosure, an
  ordinary drawing and dragging by the handles were not tried yet.
  - Each cut of a window knows which section it is, or none. The browser remembers that with the cuts. When the section is changed elsewhere or by an undo, the cut follows; when it is gone, the cut stays as a loose one, so nobody's picture changes by itself.
  - A window lists the sections in its own numbers: the same `board`, and those of a drawing only where drawings are shown. `SceneView.scene()` says both, so no window needs anything new.
  - While a camera is looked through, *A* gives it a loose copy. Who may not change the drawing can show sections; moving one there makes it loose.
  - *Built with:* *Keep as section*, the list with a name, on and off, and *Remove*; moved by its handles as one undo step; *Use section* in a camera. `V/cuts/`, and `SceneView` says which sections a window sees.
- [x] **S20, then the layer *Marks*** (2026-12-25). Tried in the browser on a board: every cut has its mark and its name, a press on a name puts a section off and on and looks through a camera, nothing is marked while a camera is looked through, *Fit* takes the marks in, and the PNG is the
  same byte for byte. With marks off the chosen cut keeps its handles.
  - **As built, other than D35 says:** a name beyond the nearest 20 doesn't come back when it is pointed at. It is in the list.
  - **S20, with 40 cameras in a ring and 10 sections round one small board:** at first it failed. The lines round what the cameras see hid the board, and it took 2 ms more a frame. Now, above 20 cameras and with their list closed, each has short lines, and only the nearest 20
    have a body. That took 1.0 ms more in the middle (0.6 to 1.6 ms), so just at the limit, and 1.6 ms more at 95%. Measured on the owner's laptop, one run.
  - **Not seen yet:** 390 px (another window lay over it), and the other three windows. They are in the last step of M3b.
  - As planned (D35): `V/stage3d`, `cut-marks.ts`, `camera-marks.ts`, `camera-names.ts`. *Check:* every active cut has a mark, also after a reload; a picture with marks on is the same as with marks off.
- [x] **Pictures of a view** (D38, 2026-12-25): the source `view` in the export's rows, on the page and on the server, *Keep view*, the preview. Views are a list of their own in the setup, beside the cameras and the sections, with a name and a scale in pixels a millimetre (empty: as large as it fits).
  A save that leaves the list out keeps it, as for sections. The look is `lookOfView` in `libs/mercator/view3d/src/view-look.ts`. A cut takes something away from the picture, and doesn't move the rest.
  - **Checked in the browser** on a board alone, seen from above at 10 pixels a millimetre, as a PNG of 1920 × 1080 made with the dialog. What is 68.8 × 244.2 pixels large by its measures was 70 × 244 in the file, in the middle to the pixel. The views were there after a reload.
  - **Two defects found by that, both fixed:** the preview, which is smaller than the picture, drew at the scale of the picture, so the view was far too large in it. And with views alone the dialog said that there was nothing to make images from.
  - **Not tried by hand:** a view of a drawing with heights, of a point cloud, of a project, and the background colour, which has no field yet. The cube of the plan's check is in `view-look.test.ts`, which CI runs.
- [x] Commands, icons and search words (2026-12-25): `KEEPVIEW`, tried as it is typed, and words for sections with a name. Texts in three languages (Mercator has no golden file of them); no route changes.
- [x] E2E, written on 2026-12-25 and **not run yet** (CI does): a section kept with a name, hidden with *Marks*, there again after a reload; a view from above of a board of 40 by 30 mm that gives 400 by 300 pixels, and its scale after a reload.
  - *Not in it:* an enclosure and a project. They were tried by hand (the next line).
- [x] A look in the browser at 1440 and 390 px (2026-12-25): a section kept, marked and dragged by its handle, and a view kept, in the picture of everything and on a project's page. F45 was found by it.
  - **Not seen:** an ordinary drawing's window (the account for these checks has none), and at 390 px the picture of the design, whose 3D window lies behind another tab there. They use the same component.

**M3c, the strip section** (outline of 2026-12-25; files in `v3-10-strip-3d.md` §7 and `v3-11-strip-2d.md`)
- [x] The answers to Q8 to Q11 (2026-12-25).
- [x] S22 (2026-12-25), on 61.7 million real points of ten SX10 scans, in 2,983 tiles on the disk, in Node and one thread (`tmp/views-3d/harness/s22.ts`). **Passed:** far under the 5 s and the 512 MB. The ten scans lay over each other, each in its own
  system, which gives more points in a strip, not fewer. The largest job (185 million) and a browser weren't measured.

  | Strip | Points in it | Tiles read | Time | Cells of 5 mm | Memory of the whole program |
  |---|---|---|---|---|---|
  | Upright, 20 m, 6 cm thick | 444,757 | 162 | 1.3 s | 94,554 | 171 MB |
  | Upright, 20 m, 40 cm thick | 164,751 | 36 | 0.2 s | 106,935 | 160 MB |
  | Upright, 100 m, 1 m thick | 290,302 | 37 | 0.2 s | 133,410 | 151 MB |
  | Level, 40 × 40 m, 6 cm thick | 906,660 | 407 | 2.4 s | 81,176 | 230 MB |
- [ ] S23, which needs a surveyor.
- [x] S24: the snapping, the opening and the frames a second passed.
- [x] The strip: a box from two points and two sides, and back; *Flip*, *Previous*, *Next*. `view3d/src/strip.ts`, `V/cuts`. *Check:* 0.1 m before and 0.3 m behind the line keeps exactly those points, and moving one side leaves the other.
- [x] *Strip* and *Floor plan* in the 3D window, wherever a point cloud is shown (2026-12-25). Tried in the browser on a made-up house at 1400 and 390 px: two presses at one height give a turn of 0, the front side stays at −911.37 mm while the back is dragged.
  - **As built, and other than D43 said:** no mark on the kept section. Any box is a strip through its thinnest side (`stripOf`), so *Flip*, *Previous*, *Next* and *Look straight at it* work on every box in a window with a cloud. Since F49 a box that is drawn as a strip keeps its kind (`level`); only another box is guessed.
  - Both ends of the line are taken at one height. "From above" is a hair off vertical, so a roof and a floor under two presses turned the line by 0.13°.
  - *Along the wall* (2026-12-25): a button on an upright strip. It takes the places with points above each other within 0.3 m of the strip (so no floor or ceiling), tries every small turn, and counts how much of the line has a wall; then it lays a line through that wall. The nearer face of a wall wins. A strip thinner than 15 cm also moves onto the wall; a thicker one keeps its distance. Where walls are only crossed it says that there is none.
    Seen in the browser: the facade's strip, turned 2° by hand, stands at 0° again after 0.5 s. A fit alone was not enough: with the line 3° off it laid its line from one face of the wall to the other.
  - To take a roof away while drawing, a level plane from *Section* does it; the strip's points don't mind that plane.
- [x] Collecting: thinned points and the picture (`cloud/src/strip.ts`). **On the page, not in a worker:** S22 shows some 6 ms a tile, and between two tiles the page goes on. A worker would need the cloud's place, bend and moves a second time. *Check:* a made-up wall with a window, held against a count of every point.
- [x] The section's drawing (2026-12-25): x along the line, y the height, the points on their layer, the plane kept with it, *Make again*. `cad/src/strip-section.ts`, `projects/project-strips.ts`, `V/cuts/strip-tools.component.ts`. Tried in the browser on the made-up house:
  a cross-section, and the front with its picture; a drawn line stays after *Make again* and lies over the points and the picture.
  - **As built:** the page makes it, not the server. The drawing has the plane in a record (`MERCATOR_STRIP`), which a DXF keeps. The kept section says which drawing is made of it and how the strip stood then (`made`), so the 3D window says that it is out of date;
    the drawing itself doesn't say so yet. *Make again* takes the drawing for editing first, and leaves a snapshot.
  - **Times** in the development build, beside a 3D window: a cross-section 1.8 s, the front (1.2 million points, 85,000 kept, a picture of 2,129 × 1,292) 4.5 to 18 s. The browser's own PNG encoder waited 7 s for the page to be idle, so `PngEncoder` does it.
    **Still open:** reading and writing the drawing holds the page for 2 to 5 s with that many points. A worker would take that away.
  - Not seen yet: a changed cloud (only a changed strip is noticed), a phone.
- [x] Drawn corners before cloud points (`snap/src/cell-snaps.ts`, `LayerFilter.behind`): what is drawn has its own turn first. A point of the cloud goes before a mere place along a line. What is hidden takes no place among the nearest any more either.
- [x] *Fit a line* (`FITLINE`) along a stroke, or an arc through a third place (`fit/src/stroke.ts`, `snap/src/strip-commands.ts`). It is as long as the stroke, and the command line says through how many points it goes and how far they lie beside it.
- [x] *Remove the points* (`STRIPREMOVE`, 2026-12-25). One step to undo; the drawn lines stay, and *Make again* brings the points back. Seen in the browser: 85,000 points and the picture of a facade are gone and saved in 3.6 s. It brought F46 and F48 to light.
- [x] The library of *Find the lines* (D48), `libs/mercator/fit`, which knows no drawing. S25's plan and S27's faults are its tests, with a fixed seed.
- [x] *Find the lines* (`FINDLINES`) in the drawing (2026-12-25), in a worker, with *Stop*. The proposals are blue; the doubtful ones are amber and dashed, and are left out until they are clicked. A click also says how well a line fits. *Keep* draws them as one undo step.
  - **Seen in the browser** on a cross-section of the made-up house: all walls, the floor and the roof in 0.4 s, each one line, 8 of 8 sure. Kept, taken back and drawn again. At 390 px too.
  - **Each point keeps its depth in the strip,** as its `thickness` (DXF code 39), which nothing in Mercator draws. The roof of the house slopes through the strip; without the depths it came apart into 17 pieces, 12 of them doubtful.
  - *A facade* has no lines to find: its points fill it. That takes some 6 s for 86,000 points and then says so. There the picture is what is drawn over. Finding the edges of windows in it is another problem.
  - **A new section starts at 1:50** (it was the 1:500 of a site plan). There a pen of 0.25 mm covers 12 cm of wall, so the lines hid the points they were laid through.
  - A section from before this day has no depths, or isn't known as a strip at all: *Make again* puts that right for the first kind.
- [x] *Copy to the plan* as 3D polylines (`STRIPCOPY`, 2026-12-25). The lines go on the clipboard at their place in the project, and *Paste at original coordinates* puts them in any drawing. Arcs and circles become chords within 1 mm. *Check:* the copied wall of the made-up house lies 0.2 mm from the real one (mark: 5 mm). Pasted in another drawing: 8 of 8, and in the project's 3D window they stand upright at the place of the section.
- [x] The level strip for a floor plan, which stands at its own coordinates (2026-12-25). Seen in the browser on the made-up house: *Floor plan*, *Make a drawing* (2.2 s), *Find the lines*: 14 of 14 walls, with the gaps of the windows. The corners are at 150,000.000 and 170,008.000, within 0.5 mm of the made-up ones. *Copy to the plan* gives them the height of the section.
  - The drawing itself is flat, so in the 3D window it lies at height 0, as every plan does. Its copied lines are at the right height.
  - One proposal left out by a click and taken again; the click says how well it fits. A drawn corner snaps before the cloud under it.
  - **Fixed on the way:** a dimension on a new section was ten times too large. The section was given its 1:50, but its dimension styles were still those of 1:500 (`setDrawingScale`).
- [x] A side view of an ordinary drawing as loose lines (D46; `SIDEVIEW`, 2026-12-25). Choose shapes, a line on the plan and a depth. It looks across the line to its left, so the line's start is on the left. The shapes go on the clipboard with the distance along the line as x and the height as y, and *Paste at point* puts them down in any drawing. What lies before the line, beyond the depth or past the ends is cut off.
  - Lines, polylines, arcs, circles, 3D polylines and points. Anything else (texts, dimensions, blocks, hatches) is counted as left out. Curves become chords within 1 mm.
  - *Check:* the upright lines of section F, pasted in the floor plan before, seen from the side: 8 of 8, the walls at 0, 0.3, 4.9, 5.1, 9.7 and 10 m and the ground floor at height 20.000. Pasted beside the plan and undone.
  - *All* takes only what is drawn as lines at that moment (`mercator_shortcuts_PRD.md` D34), so in a large drawing that is zoomed out it misses shapes. This holds for every command.
  - **Fixed on the way:** a paste at a point said "pasted at the same coordinates" when there was no coordinate system.

**M4a** (outline; the steps and files are in `v3-7-views.md` §6, 4.1 to 4.4)
- [ ] S16 and S17, and S8 for two tabs.
- [ ] From a scene to bodies. The page can make a scene without a window (`CameraStudio`), so a view starts there. Double lines go, and pieces in line become one.
- [ ] The lines in a worker, which can be stopped.
- [ ] The block, its insert and its description, on layers of their own. One Ctrl+Z removes it.
- [ ] *Model view*: the direction and the scale; from *Keep view* of M3b too; the same on a phone. Read-only, and made again after a change (D40).
- [ ] Dimensions that lost their place: red, listed, and asked about before a plot (D40).
- [ ] E2E: the front of an enclosure on a sheet, plotted at 1:2 and measured. Then its wall gets thicker: the view changes, a line over it stays, and the dimension is marked.

**M6, M4s, M4b, M5 and M7** are worked out when their turn comes, after their spikes. The first outlines are in `v3-7-views.md` §6 and `v3-8-sections-profiles.md` §5.

## 9. Out of scope

- Point clouds themselves (Stage 7) and the terrain model, contours and volumes (Stage 6).
- Solid modelling beyond *Extrude* and *3D face*; faces of ACIS solids.
- A camera without perspective, or a view with it (D6, D11).
- Following ISO 128 to the letter (D23).
- What is marked "Out" in §7.1.

## 10. Risks

- **A dimension that measures the wrong edge** is worse than none, and every program struggles with this (F24). S6 has no tolerance for it, and there is a smaller plan if it fails.
- **Lines that are wrong or missing** in a drawing that someone makes something from. F13's probe looked only for wrong ones. S3 looks for both.
- **Built for clouds that aren't there.** Too much and M1 is never finished; too little and it is done again. S10 is the measure: the types have to fit, nothing more is built.
- **Models from the internet** are often not closed. They are drawn, named and never filled wrongly (D20, S5).
- **Two kinds of "view" in one program:** a sheet's window on the drawing, and a view of a model. The words (D28) and different icons must keep them apart. The owner sees them first in M4.
- **A large drawing in 3D** can take the browser's memory. It is loaded by place and budget; S9 measured the largest one, and the window keeps 6 million corners at most.
- **Views in many places at once** make every change of a board slower. They are made again a moment after the last change, in a worker, and only those on an open sheet.
- **M2, M4 and M5 are large.** M1 and M3 are useful without M4 and M5.
- **Views come late.** S3 and S6 are done early for that reason; if S6 fails, D17's smaller plan is known before anything is built on it.

- **Marks that hide the model.** They are on at first, in every window. S20 looks at it with 50, and one switch hides them all.
- **The setup's rules change under open tabs.** A page from before M3b sends no `revision` and no sections. It is let through as before, so it can still erase cameras until it is reloaded, but not sections (D37).

## 11. Log

- **2026-12-25, F33 put right, and real scans tried** (S27, first look). The owner left the work to Claude, with the source files (§0) and Pythagoras to compare with.
- **2026-12-25, the owner's answers on the strip section,** and D47: Mercator replaces Pythagoras and AutoCAD. Asked whether regression can find the lines and arcs: tried at once on made-up points (S25), and it can (D48).
- **2026-12-25, the strip section investigated** (D42; owner: "launch a team to investigate what I explained"). Three investigators: other programs, the 3D window and the cloud, the 2D drawing. The main session read the lines again that the design rests on. Nothing was
  built or tried, and the times and sizes in S22 to S24 are estimates until they are run.
  - **The two agents differed** on what the 2D gets, a picture or points. Both are right for another strip (D45).
  - **Corrected:** F40, which said that clouds are in one browser only.
  - **To look into apart from this:** a DXF or DWG export with a picture in it seems to leave the picture's file out (annotation PRD D25 and F44).
- **2026-12-25, coding stopped after the first step of M3b,** at commit `9b5c8684d`, to look into the strip section (D42), which the owner told of. Two tabs on one project were tried in the browser: both cameras stay, and an undo in one tab
  takes back only its own.
- **2026-12-25, the owner on the direction:** 3D is for looking (D39), and a view on a sheet is read-only, updates itself, and leaves alone what is drawn over it, but a dimension follows or is marked as not connected (D40). The order in §7 changed with it: profiles go before views.
- **2026-12-25, investigated again** (owner: "Figure out what's already implemented, what's still missing, what needs to be corrected"). Three investigators read the code, the main session looked in the browser. What came out is in
  §1.2 and §2.6. New: D35 to D38, S12 to S20, M3b, and M4 in two parts.
  - **The reports disagreed on where a section is kept:** beside the cameras (v3-6) or in the drawing's document (v3-8). Settled for beside the cameras, with the reasons in D36.
  - **One report was corrected:** a shaded picture of a view needs no new way of drawing, because `renderStill` takes a parallel look (F35). That is why pictures of views come in M3b and not with the sheets.
  - **Corrected in this file:** the status and §0 (point clouds are merged), D16, D17, D19, D21, D22, D23, D26 and D29. The Mercator PRD and plan no longer list profiles and the 3D view under Stage 6.
  - **Not run:** the second half of S5 and S12 to S20. **Not seen in the browser:** F34, and the marks in an enclosure, a project and an ordinary drawing, which share the same code.

- **2026-12-21, the cameras shown in every 3D window** (owner's question; D7, "Shown"), in the same pull request as M3. Looked at in a project with four cameras: two of a case and two of a survey of 200 m. The window steps back
  for the first two only, and a drag that starts on a camera turns the view and moves nothing.
- **2026-12-21, M3: cutting in 3D.** D20, D21 and D34, "As built". Looked at in the browser with a case and its board, a made-up survey with heights five times larger, and the project with both, in three languages and on a phone:
  - The handle of a slice could not be seen or taken hold of, because it is in the middle of the slice and the model stood before it. Handles, also those of cameras, are now drawn over everything.
  - What was right at once: a plane exactly on the face that was clicked doesn't flicker (one colour from six sides), and a level plane keeps its height when heights are exaggerated.

- **2026-12-21, a camera's picture after a reload:** the same but for rounding. A shape that was drawn since the drawing was opened is counted from another origin than the same shape in the drawing's cells, so one pixel of two
  million was one step of 255 off. `MercatorDrawing3dTests` therefore compares the pixels and not the files: nothing may stand anywhere else, and at most 200 pixels may be rounded otherwise.
- **2026-12-21, M2: *Extrude* and *3D face*.** D25 "As built". Looked at in the browser: a wall and a roof of two faces, a rectangle that became a body and flat again, a roof's corner moved by its grip, undo, the plan's
  layers in 3D, and an image through a drawing's camera and through a project's. Found on the way:
  - The keymap left out `3F` without a word, so typing it did nothing. A spec that catches this existed already (`keymap-dispatch.spec.ts`), and wasn't among the ones that were run first.
  - "Not changed, no transform for: POINT" made no sense for a tool that isn't a transform. The text fits every tool now.
  - An export of a project's 3D failed once, because the dev server had lost the worker's file after a rebuild. With a freshly started app it works.
  - **As in the plan:** one symbol left at 0,0 makes the 3D window start so far away that the survey is a dot, just as the plan does. A window that starts where the plan looks would solve it.

- **2026-12-21, M2: the project's 3D shows its drawings.** D27 "As built". Looked at in the browser with an enclosure, a made-up survey, a house plan and a street in another system. That found what the specs couldn't:
  - The house plan was put in the middle of the survey. The row of drawings without coordinates now begins beside those that have them.
  - The street, in another system, hung 41 m in the air, because its heights are above the sea. It now stands as high above the sea as the rest.
  - The height of the point at 0 came out as the lowest height near the middle, which one wrong point decides. It is now the middle one of those heights.

- **2026-12-21, M2: the window for ordinary drawings.** D24 "As built", and S9 passed (§6). The hand check found two things: the shared buttons under every 3D picture spoke of "the board", and the picture was only a third of
  its window. Both are put right.

- **2026-12-21, M2 begun.** S9's count and its cost in Node are done (§6), and `drawing3d` stands (D24). Found on the way: the plan draws a circle or a text of a tilted plane at the wrong place when it also has an elevation, because
  `draw.ts` leaves the elevation out of its projection (500 tilted things in 37 of the 382 DWG files). In space they stand right.

- **2026-12-21, M1 built: cameras.** How it came out is in D7, D8 and D9, "As built". What was found on the way:
  - The images of a camera come from the model and not from the window (D8). The window's own picture would have had the window's size, and an export would have needed an open 3D window.
  - Undo and redo of a camera's place left the window behind, because the window took the camera for its own last change. It now follows whenever another change came between.
  - A window that opened while another had just changed the camera showed its own view under the camera's frame. It now always shows the camera first.
  - The camera's tools stood under the board's switches, below the fold of a small window. They stand right under the standard views now.
  - The browser check of all three windows found four more. Zoomed out, the handles were a few pixels large. The toolbar's undo and redo looked at the drawing's edits alone, so without a keyboard an image zone could never be
    undone either. A project had no undo at all. And a preview of 512 px was wider than its column.
  - The setups of a drawing and of a project have a base class now, `ImageSetup`, which is not stored itself. Spark's relational stores mapped only what a stored type declares, so on PostgreSQL every one of Mercator's
    tests failed on "CameraScene requires a primary key", and MintPlayer's media and tags (its `Subject` is such a class) were not mapped as lists of their own either, without an error. RavenDB, and so production,
    was never affected. Fixed in the framework (`SparkRelationalModel.StoredProperties`), not by repeating the properties in Mercator. The local runs were on RavenDB alone, so only the PostgreSQL job could show it.

- **2026-12-21, S3, S4 and S6 passed: M0 is finished** (§6). The judge of S3 found a real fault on the way, and so did a drawn ellipse in S4 (it became 16 arcs). S6 showed that a case with rounded corners has no edge at its
  ends, so a dimension can also hold on to a side or a limb.

- **2026-12-21, S1, S2 and S10 passed** (§6). Boards, drawings and clouds are now drawn by one renderer, through one kind of source, at any distance from the origin and at any size of picture.

- **2026-12-21, grilled.** Four questions. A view may stand in its own drawing, in another one, or become one, and stays in step everywhere (D12, D16). The model is the source of truth (D31), and a project's documents
  together are the model (D32). Point clouds and meshes are likely the next phase, so storage changes come now (D33) and the milestones were put in another order (§7). The owner then left the rest to Claude.
  - While preparing the second question, Claude found that today's links would miss a change of a case's settings (F28).

- **2026-12-21, investigated.** Five investigators read the code and other programs' help: the renderer and the exports, ordinary drawings, the document model, the calculations, and other programs with the words. The
  main session read the lines that the decisions rest on again, ran the probe a second time (the same lines and areas, up to 1.8 times slower), read Solid Edge's own help because the first report couldn't confirm it, and
  looked up the licences on npm.
  - **The reports disagreed on where a camera is kept:** in the database, or in the drawing. Settled by the owner's own rule for image zones (IMG D4) for cameras, which only make pictures. Views and sections
    make shapes in the drawing, so they are kept there (D9, D12).
  - **The owner added two things while it ran:** point clouds must be drawn by the same renderer for the entire project (D1), and a camera is perspective where a view is parallel (D6, D11). Both went to the
    investigators at once.
- **Not confirmed,** and so not relied on: the exact rules of ISO 128, how Pythagoras lays out a profile, the size of Open CASCADE's hidden-line build, and the Dutch and French words. F15's count is of 19 files from
  one corner of the folder.
