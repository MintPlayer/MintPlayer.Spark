# Mercator: images and icons from sheets (#850), absorbing Iconic — PRD and plan

**Status (2026-12-16):** built (§6.1), in pull request #861 on `feat/850-mercator-icon-export`. M1–M10 are done, and the tests
ran once (§7). M11, the check by hand, is done too, and fixed what it found, as did the pull request's first run. What is left is the
owner's (§7). Every question is answered (§4), with D1–D20 in §3. The
owner's rule for every choice left: "The most advanced experience" (§1).

## 0. Resume here

- Branch `feat/850-mercator-icon-export`, from master `51bba962d` (2026-12-15).
- **The grill is done (2026-12-16):** G1–G7 and Q2–Q6 answered, D10–D20. Animation came into scope (D13–D18), and so did the constraint
  solver (D20).
- **Building (2026-12-16), §6.1:**
  - **Merged:** M1–M8 and M9's texts (EN/FR/NL), each sub-agent's commit cherry-picked onto the branch. In the main thread:
    - `ImageSetupStore`, whose changes reach the page's one Ctrl+Z ledger;
    - the history depth, so a refused edit is no undo step;
    - the hook that restores the animation on import;
    - image-formats in Mercator's deploy filters.
  - **M10 and the test run are done** (§7): every touched spec, the four libraries, the server classes and both E2E tests pass.
  - **M11 is done** (§7): five fixes from the check by hand. The owner's checks are listed there.
  - **PR #699 and `feat/iconic`:** they close and go only on the owner's word (D20).
- Draft pull request opened 2026-12-15 at the owner's request ("create the draft pull-request").
- Iconic's code exists only on `origin/feat/iconic` (PR #699). Take what §3 D9 lists before that branch goes.

## 1. Goal, in the owner's words

- Issue #850 (2026-12-14): "The user should already be able to position a print-sheet (dimensions, position, orientation). We can allow
  several print-sheets. Since that's implemented anyways, we can allow the user to point to such a sheet and save the underlaying image
  into an icon-file with multiple sizes. We should probably also allow multiple sheets into a single icon-export."
- 2026-12-15: "What can we do already? export images, multi-image icons, several sizes, ..."
- 2026-12-15: "I think we're going to toss away Iconic entirely, since it can be more or less absorbed by Mercator, which will offer an even
  more advanced feature-set/experience."
- 2026-12-15: "Just like we can already position a sheet onto the drawing, we can use the same feature to let the user specify what area
  needs to be turned into an image or icon. Main question is: how will we let the user specify in what different resolutions the image or
  icon should be created. Icons should be able to have multiple images of the same zone."

- 2026-12-16, in the grill, on animation: "We should probably be able to let the user add animations to the shapes, and the animated
  images that come from it are generated consequently", "I just think Mercator shouldn't be dwg-centric", and, as the rule for every
  choice that is left: **"The most advanced experience"**.

So: a user draws an icon or an image in Mercator, puts a sheet over the part to export, says at which sizes, and gets an `.ico` (or a
cursor, or PNGs) with one image per size. One icon may take images from several sheets.

Since the grill of 2026-12-16 the user can also animate the shapes in named clips, and export a clip as an animated cursor or image
(D13–D18).

## 2. What exists

### 2.1 Mercator's printing (Stage 4, merged in #852 and deployed on 2026-12-15)

- **The path.** The plot dialog calls `PlotController.start` (`viewer/plot/plot-controller.ts:326`), which hands the job to the plot worker.
  `runPlot` (`worker/plot/plot-run.ts:189`) writes PDF, SVG or PNG. A PNG is drawn by `plotPng` (`libs/mercator/plot/src/plot-image.ts:71-112`)
  through `CanvasSink` on an OffscreenCanvas, and encoded by `PngEncoder` (`libs/mercator/plot/src/png.ts:56-119`).
- **Pixels come from a DPI.** Pixels = round(mm × dpi / 25.4) (`png.ts:44-46`). The DPI comes from a fixed list of 72 to 600
  (`plot-settings.ts:23`), clamped to 36–1200 (`:92`). An exact size such as 16 × 16 px is only reachable by passing a computed DPI, which the
  dialog cannot do, and 16 px from a 32 mm sheet is 12.7 dpi, below the clamp.
- **Always white, no alpha.** `plotPng` paints white (`plot-image.ts:97-98`; `sheet.ts:63` forces the light theme), and `PngEncoder`
  writes RGB (colour type 2), dropping alpha (`png.ts:88,113`). An RGBA encoder already exists in Mercator: `encodePng`
  (`libs/mercator/underlay/src/png-encode.ts:106`, colour type 6).
- **Lines at small sizes.** Lineweights are in millimetres on the paper, scaled by the canvas. The thinnest line is 0.05 mm
  (`plot-image.ts:30`, `plot-sink.ts:280-282`), with no floor in pixels, so lines fade at icon sizes.
- **Several sheets.** The dialog plots the open sheet, some, or all (`plot-settings.ts:132-140`). A PDF is one file of several pages; SVG
  and PNG give one file per sheet (`plot-run.ts:198-222`), each downloaded on its own (`plot-controller.ts:70-77, 385-388`). There is no
  zip writer.
- **Sheets.** A sheet's paper is A0–A5 or a free width × height in mm, with an orientation (`libs/mercator/snap/src/sheet-plans.ts:42-86`),
  stored as a `User_(…_MM)` paper name (`:104-107, :154-158`). The library takes a 32 × 32 mm paper when the margins fit (`:128`), but the
  form offers only the A sizes and their long variants, not a free size (`paper-form.ts:8-65`). Sheets show as buttons beside Model
  (`drawing-viewer.component.html:620-635`). A view (viewport) on a sheet shows a part of the model at a scale; AROUND (D47 of the Stage 4
  PRD) shows what lies around the page while the user places it.

### 2.2 Iconic (PR #699, branch `feat/iconic`, never merged)

- An editor of its own: shared and derived points, snapping, a constraint solver (`libs/node_packages/constraint-solver`, Apache-2.0, not on
  master), text as opentype.js outlines, layers, one drawing rendered at many sizes with a stroke mode per size (its D1/D17; sizes 16 to
  256, default 16/32/48/256), a cursor hotspot scaled per size, point and layer-opacity animation tracks, a touch loupe. Server: projects,
  patches, snapshots, quotas, sharing (`IconicEndpoints.cs`, `ProjectService.cs`). All encoding ran in the browser.
- Its format writers (`apps/Iconic/Iconic/ClientApp/src/app/editor/core/formats/`), each taking plain RGBA:
  - `ico.ts` (138 lines): entries smallest first, each a PNG or a 32-bit BGRA DIB (height doubled, rows bottom-up, a 1-bit AND mask where
    alpha < 128); 256 always PNG; larger sizes dropped; CUR puts the hotspot in the planes and bit-count fields; it can also read an ICO.
    Its default was PNG for every entry.
  - `png.ts` (177, its own RGBA encoder), `ani.ts` (55, RIFF ACON without `rate`/`seq`), `gif.ts` (68, gifenc, MIT), `apng.ts` (40),
    `webp.ts` (57, packs the browser's WebP frames; Safari cannot).
  - Tests: `formats.spec.ts`, 9 cases, no golden images. Its spike S4: a 16 px render differs between Chrome and Firefox in 148 of 256 pixels.

### 2.3 The formats (sources in the investigation notes; checked again in S2 where a decision rests on them)

- **ICO.** Windows picks the exact size, or the next larger one scaled down. Microsoft's minimum set is 16, 24, 32, 48 and 256; small UI
  also uses 20, 40 and 64 (learn.microsoft.com, "App icon construction"). PNG entries work since Vista; Microsoft advises PNG only for 256
  and BMP below it, for old readers, and warns that "simply scaling down from the 256x256 size does not work" (learn.microsoft.com,
  "Icons", UX guide). Width and height are one byte each, so 256 is the largest entry.
- **CUR** is an ICO of type 2 with the hotspot in place of planes and bit count. Browsers take `.cur`, PNG and SVG in CSS `cursor:`, cap
  a cursor at 128 px, and ignore `.ani`.
- **The web set:** `favicon.ico` (16 + 32), an SVG icon, `apple-touch-icon` 180, and a manifest's 192, 512 and 512 maskable (a safe circle
  of 40 % radius).
- **How icon tools do it:** Axialis and IcoFX draw at 256, generate every size, then let the user redraw each small one. Figma gives a frame
  several export rows. Affinity's slices take several formats × sizes. Inkscape exports pages at a DPI per size. Worth copying: a separate
  drawing for the small sizes, and a preview at 100 % on light and dark.

## 3. The design (Claude's proposal; the owner's answers in §4 come first)

- **D1 (owner, 2026-12-15): Iconic is dropped; Mercator absorbs it.** Mercator already has a far richer editor (layers, snapping, styles,
  text, blocks, undo, sharing to come in #849). What Iconic adds is the export, and that comes over (D9). Closing PR #699 and deleting its
  branch wait for the owner's word, after D9's parts are taken.
- **D2 (owner, 2026-12-15): the zone is placed like a sheet.** The owner: "Just like we can already position a sheet onto the drawing, we
  can use the same feature to let the user specify what area needs to be turned into an image or icon." A zone is a page the user
  places on the drawing, moves and turns as a sheet's page; what it covers becomes the image. How it is shown and edited: grill G2.
- **D3 (owner, grill G1, 2026-12-15): the sizes live in named exports.** A drawing holds a list of exports, such as `app.ico`,
  `favicon.ico` or "web icons". Each export has a format and rows; a row is a size in pixels and the zone it is made from. So several
  images of the same zone are several rows with the same zone, and one icon from several zones is rows that point at different zones:
  the owner's "multiple images of the same zone" and #850's "multiple sheets into a single icon", in one table.
  - Presets fill the rows from one zone: **Windows icon** 16, 20, 24, 32, 40, 48, 64, 256; **Favicon** 16, 32; **Web app** 180, 192, 512;
    **Cursor** 32, 48, 64. The user adds, removes and re-points rows, and types any size from 1 to 1024 (256 at most in an icon or a
    cursor). A size appears once per export; a second row of the same size is refused.
  - Exporting again is one click. The plot dialog's plain PNG stays as it is, for a single image without a named export.
  - A row whose zone was deleted shows as missing, and the export refuses to run until it points at a zone again.
  - *Rejected:* (A) a list of sizes on each zone: one zone usually feeds several outputs, and one list cannot say which sizes go in which
    (Claude's first proposal). (C) only in the export dialog, per browser: the setup is part of the design and must travel with the
    drawing to another browser and, with #849, to whoever it is shared with.
- **D4 (owner, grill G1, 2026-12-15): zones and exports are kept in the database, not in the drawing's file.** The owner: "The page
  position, exports and sizes don't need to be stored in the dwg, just in the database." So an image zone is not a DXF layout: it is a
  page placed on the drawing (centre, width, height, turn) and kept beside the drawing in Mercator's database, with the exports. A
  DXF or DWG download carries none of it. The plot sheets stay the file's own layouts (Stage 4 D9); only the image zones and their
  exports are new, and they go with the drawing's delete, the account's delete and "Download my data", as the drawing's files do.
  An icon or cursor needs square images: a zone that is not square is centred on a transparent square.
- **D5: exact pixels, with transparency.** `plotPng` gets a target size in pixels instead of a DPI, and an option for a transparent
  background (on by default for icons and cursors). The RGBA encoder that exists (`encodePng`) writes it; `PngEncoder` stays for the
  banded plots at print sizes.
- **D6: lines that stay visible.** At image sizes a line is at least 1 px wide, and its weight follows the image (a 0.5 mm line on a
  100 mm sheet is 0.5 % of the image at every size). S1 measures whether that reads well at 16 px, or whether a sheet needs its own pen
  table for its small sizes.
- **D7: the export lives in the plot dialog.** Its formats gain **Icon (.ico)** and **Cursor (.cur)**, and PNG gains "at the sheets' image
  sizes". The sheet ticks, the pen tables, the preview and the worker are reused. The preview shows each size at 100 %, on light and on dark.
  A cursor takes a hotspot, picked on the sheet with a click (as a point is picked today) and scaled to each size.
  - *Revised by the grill (2026-12-16):* the dialog runs a named export (D3) in one click, and an animated one from a clip (D16, D18).
    A clip's preview plays at 100 %. Several files arrive as D19 says.
- **D8: an image-formats library of its own** (*revised by D18, 2026-12-16:* it was ICO and CUR only). Generic code gets a library from
  day one: `libs/node_packages/image-formats` (`@mintplayer/image-formats`, no Angular, plain semver), with Iconic's tests and new ones.
  - It holds the ICO, CUR and ANI writers and readers, the APNG writer, the GIF writer over gifenc (MIT), and the animated WebP writer
    (a mux of WebP frames, with the WebAssembly encoder of S6 where the browser has none).
  - It is **not published** until the owner says so (publishing cannot be undone), like the Tiles library (2026-12-15).
- **D9: what comes over from Iconic, and what stays behind** (*revised by D13 and D20, 2026-12-16*).
  - Over:
    - the ICO, CUR and ANI writer and reader, and the GIF, APNG and WebP writers, with their test cases;
    - the size presets;
    - the hotspot scaled per size;
    - the animation's rules: tracks with easing presets, every frame from the rest pose (Iconic's D19, D27);
    - the constraint solver, as a library of its own (D20).
  - Behind: the editor, the text outlines (Mercator has its own text), the touch loupe (Mercator has its own), the server and its storage,
    and the deploy files. The timeline UI is Mercator's own (D17), in its dock.
- **D10 (owner, grill G2, 2026-12-16): page frames on Model, for plot sheets and image zones alike.** A toggle on Model shows where each
  sheet's view falls on the drawing, as a frame with the sheet's name, and each image zone as a frame with its own name. A drag moves a
  frame, and grips turn it and change its scale.
  - For a plot sheet this is the edit that moving the drawing through the view does today (`viewEdit`), so the DXF layout stays the
    file's own (Stage 4 D9) and the plot matches what the frame shows. A sheet with several views shows one frame per view.
  - An image zone is the same frame, made by a new command with two corners and kept in the database (D4).
  - Today's way, going inside a view on the sheet's tab, stays (Claude's reading: the owner chose a new way, not the removal of the old).
  - *Rejected:* (B) frames for image zones only, which leaves two ways to place an area and keeps the sheets' hidden flow; (C) a tab per
    zone, which makes the hidden flow the only one.
- **D11 (owner, Q2, 2026-12-16): the formats are ICO, CUR, PNG and the web set.** PNG at exact pixel sizes with a transparent
  background; the web set is `favicon.ico` (16 + 32), `apple-touch-icon` 180, the manifest's 192, 512 and 512 maskable, with the
  `<link>` and manifest lines to paste (M5). *Rejected:* ICNS (Apple's own container, with quirks in app bundles; few users make Mac
  apps), and leaving the web set to be made by hand from PNGs.
- **D12 (owner, Q3, 2026-12-16): each image in an icon or cursor has its own format, BMP or PNG.** The owner: "The user should be able
  to specify the format for each image in the icon". So an export's row is a size, a zone and, in an ICO or CUR, a format.
  - Claude's default for a new row, open to the owner: Microsoft's advice, BMP (32-bit with alpha and its AND mask) below 256 and PNG
    at 256. A BMP at 256 is valid but about 256 KB, so the row says so.
  - The presets (D3) fill their rows with that default.
  - *Rejected:* one choice for the whole icon (Claude's recommendation), and a fixed rule with no choice.
- **D13 (owner, Q4, 2026-12-16): animation is in this pull request, made on the shapes.** The owner: "Now, in this PR. We should
  probably be able to let the user add animations to the shapes, and the animated images that come from it are generated
  consequently". So the user animates shapes in the drawing, and an animated export (an `.ani` cursor, an animated image) samples
  that animation frame by frame. Claude recommended later, in its own issue. What can be animated, where it is kept, the timeline, the
  editing and the formats: grill G3 onwards (§4.1). Iconic's design for it is in `docs/iconic_PRD.md` on `origin/feat/iconic` (D5,
  D19, D27, S6, S7): keyframe tracks, frames evaluated from the rest pose, gifenc, its own APNG writer, a WebP mux.
- **D14 (owner, grill G3, 2026-12-16): what can be animated.** Per shape: move, rotate and scale about a base point, colour and opacity.
  Per layer: opacity, so a flipbook is layers that fade in and out. And per vertex: each vertex of a line, polyline or hatch can be keyed,
  so a shape can change its form. Each is a keyframe track with easing. Claude recommended leaving the vertex keys for later; the owner
  took them now. As in Iconic (D19 there), every frame is evaluated from the shapes as drawn (the rest pose), never from the frame
  before, so scrubbing, playing and every export give the same pixels.
- **D15 (owner, grill G4, 2026-12-16): the animation is part of the shape, in Mercator's own model; each export carries what its format
  can.** The owner: "I was gonna say 'on the shape' - exports can still include the animations that are compatible for that type ----
  But if you think they should be persisted on the dwg-data, fine --- I just think Mercator shouldn't be dwg-centric".
  - Claude's design, within that: a shape's tracks are a typed member of the entity in the model Mercator holds (`CadDocument`, Mercator
    PRD D32), and a layer's opacity track a member of its layer. They are stored in the entity's record as every other member is. So undo,
    copy and paste, delete and blocks carry them through the edits that exist.
  - They are not encoded as DWG constructs in the model. The DXF and DWG writers put them on the entity as Mercator's own data, which
    AutoCAD keeps, and the readers take them back, so a round trip through AutoCAD keeps the animation. Animated exports sample them (D13).
    A still export (PDF, PNG) draws the shapes as drawn.
  - *Rejected:* XDATA or an XRECORD as the model itself (DWG-centric, and XDATA is capped at 16 KB per entity, too little for vertex
    keys); the database beside the zones (a download loses the animation, and undo, copy and delete need their own handling).
  - How the generated CAD library takes the member, the records' golden and the DXF/DWG round trip: spike S5.
- **D16 (owner, grill G5, 2026-12-16): time is organised in named clips.** A drawing has named clips ("spin", "blink"), each a timeline
  of its own in seconds, with its own keys. A shape's tracks (D14) are therefore per clip, and a shape can take part in several clips.
  An animated export picks a clip, and gives its frame rate and whether it loops. Claude recommended one timeline per drawing with a span
  per export; the owner chose clips.
  - Claude's design, within that: the list of clips (name, duration, loop) is a typed object of the drawing in Mercator's model, as D15
    keeps the tracks, and goes into DXF and DWG as Mercator's own data. A shape that has no track in a clip stands still in it, as drawn.
  - *Rejected:* one timeline with a span per export (Claude's recommendation); a timeline per image zone, which gives a shape seen
    through two zones two animations.
- **D17 (owner, grill G6, 2026-12-16): an Animate mode and a Timeline window.** The Timeline is a tool window of the dock: a clip
  picker, a scrubber, play, and one row per animated shape and layer with its keys as diamonds, which a drag retimes; each key has its
  easing (linear, ease in, ease out, ease in-out, step, as Iconic's D27). An "Animate" toggle: while it is on, an edit at the current
  time with the usual tools (move, rotate, scale, a vertex's grip, a colour or an opacity in Properties) becomes a key in the clip, and
  the drawing as drawn stays as it is. While it is off, edits change the drawing as today.
  - *Rejected:* typing every key's values in Properties; an Animate mode with only a scrubber.
- **D18 (owner, grill G7, 2026-12-16): the animated formats are ANI, GIF, APNG, animated SVG and animated WebP.**
  - ANI for Windows cursors: RIFF `ACON` with one `.cur` per frame, each frame with the export's sizes and formats (D12).
  - GIF with one palette over all frames, a transparent index and a matte colour for soft edges (Iconic's S6).
  - APNG with full transparency.
  - The plot's SVG export gains the clip as SVG animation: transforms, colours, opacity and, since a vertex key keeps the vertex count,
    the path's own shape.
  - WebP with full transparency. The owner asked for "the most advanced experience", so Claude's design does not hide WebP in Safari,
    whose canvas cannot encode it. Where the browser cannot, the worker encodes with libwebp built to WebAssembly (BSD licence,
    permissive). Spike S6 sizes it.
  - *Rejected:* the same without WebP (Claude's recommendation), and raster formats only.
- **D19 (owner, Q5, 2026-12-16): several files come as one zip, or straight into a folder.** Everywhere, an export of several files
  (sizes, the web set, clips) is one `.zip`. Where the browser can write to a folder (the File System Access API: Chromium on a
  desktop), "Save into a folder" writes them there, and the export remembers the folder, so exporting again updates the files in place,
  such as a web project's icon folder. Each file can also be downloaded on its own from the list of results.
  - The zip comes from fflate (MIT), already in the workspace through `@cantoo/pdf-lib`; Claude's choice, to reuse it rather than
    write a zip writer. It becomes a direct dependency of the library that uses it.
  - *Rejected:* a zip only; one download per file, as the plot does today.
- **D20 (owner, Q6, 2026-12-16): the constraint solver comes over, then Iconic goes.** This pull request moves
  `libs/node_packages/constraint-solver` from `origin/feat/iconic` to master as a library of its own, with its tests, not published.
  The parametric constraints (Mercator PRD D19, S11), which waited for #699, can then take it; they stay work of their own. Once this
  pull request has taken the writers (D9) and the solver, PR #699 is closed and `feat/iconic` deleted, on the owner's word at that
  moment.
  - *Rejected:* closing #699 and keeping the branch for the solver; dropping the solver.

## 4. Questions for the owner

| # | Question | Claude's recommendation |
|---|---|---|
| ~~Q1~~ | **Answered in G1 (D3, D4).** ~~Where are the sizes kept: **(A)** on the sheet, in the drawing (D3); **(B)** only in the export dialog, per browser? | **A**: the sheet says what it is for, on every device. |
| ~~Q2~~ | **Answered 2026-12-16 (D11): as recommended.** Which formats now: ICO, CUR, PNG at exact sizes with transparency, the web set (favicon.ico, 180, 192, 512, maskable, with the `<link>` and manifest lines to paste), ICNS? | ICO, CUR, PNG and the web set; no ICNS (Apple's own format, with quirks in app bundles, and few users make Mac apps). |
| ~~Q3~~ | **Answered 2026-12-16 (D12): a format per image.** Inside an ICO: BMP below 256 and PNG at 256 (Microsoft's advice, larger files), or PNG for every size (Iconic's default, smaller)? | Microsoft's, with "PNG for every size" as an option. |
| ~~Q4~~ | **Answered 2026-12-16 (D13): now, with animations on the shapes.** Animated cursors and images (ANI, GIF, APNG) from a series of sheets, now or later? | Later, in its own issue: Mercator has no timeline yet. |
| ~~Q5~~ | **Answered 2026-12-16 (D19): a zip, and "Save into a folder" where the browser can.** Several PNGs at once (several sizes or sheets): one download each, or one zip? | One zip; a small zip writer (store only, no compression) is about 100 lines. |
| ~~Q6~~ | **Answered 2026-12-16 (D20): yes, after the constraint solver comes over.** Close PR #699 and delete `feat/iconic` once this pull request has taken what it needs? | Yes. |

### 4.1 Grill (2026-12-15)

- **G1, where the sizes are kept:** (A) on each zone, (B) named exports in the drawing with rows of size and zone, (C) the export dialog
  per browser. Claude recommended B. The owner: "B looks good. The page position, exports and sizes don't need to be stored in the dwg,
  just in the database." Recorded as D3 and D4.
- **G2, how an area is placed on the drawing: answered 2026-12-16, A (D10).** Claude first offered (A) a frame on Model for image zones, (B) a tab per zone,
  (C) both. The owner asked back: "can you explain how a user should today position a sheet on his drawing? I can only find the panel
  to add or remove sheets, but I can't seem to place them on top of the drawing".
  - **How it works today (read in the code, `viewer/sheets/sheet-views.ts`, `sheet-overlay.component.html`):** Mercator follows
    AutoCAD, not Pythagoras: the page is never on top of the drawing. On the sheet's tab, a double click in a view (or a click on its
    frame, then "Work inside this view" in the bar) goes into it; there a drag moves the drawing through it and the wheel zooms; the bar
    has the scale, a quarter turn and "Lock the view"; Escape or a double click outside leaves it. Dragging the frame moves the window on
    the paper, not what it shows. The Model tab shows no sheet at all, and the bar shows only after a click right on the frame.
  - So "the same feature" the owner meant (Pythagoras' page placed on the drawing) does not exist yet. The question, revised:
    - **(A) Page frames on Model, for sheets and image zones alike.** A toggle shows where each sheet's view falls on the drawing, as
      a frame with the sheet's name; a drag moves it, grips turn it and change the scale. It is the same edit as moving the drawing
      through the view today (`viewEdit`), so the DXF layouts stay right. An image zone is the same frame, kept in the database (D4),
      placed with two corners by a new command.
    - **(B) Frames on Model for image zones only;** sheets stay as today.
    - **(C) Tabs for everything;** an image zone gets a tab and is placed as a sheet is today.
  - **Claude recommends A:** it builds what the owner expected, and only then is it "the same feature". *Against B:* two ways to place
    an area, and sheets keep the hidden flow. *Against C:* it makes the hidden flow the only one. **The trap:** the pull request grows
    (plot sheets get a new way to be placed); a sheet with several views shows several frames on Model, each needing its sheet's name,
    and the toggle must be easy to find; turning a frame must stay the same as turning the view, or the plot no longer matches.
  - **The owner, 2026-12-16: A**, "frames on Model". Recorded as D10.

### 4.2 Grill (2026-12-16)

Each question was asked with Claude's recommendation first. The answers, with the owner's own words where there were any:

| # | Question | Answer | Recorded |
|---|---|---|---|
| G2 | How an area is placed on the drawing | A, page frames on Model, for plot sheets and image zones (recommended) | D10 |
| Q2 | Which formats | ICO, CUR, PNG and the web set, no ICNS (recommended) | D11 |
| Q3 | BMP or PNG inside an ICO | "The user should be able to specify the format for each image in the icon" | D12 |
| Q4 | Animation now or later | "Now, in this PR. We should probably be able to let the user add animations to the shapes, and the animated images that come from it are generated consequently" | D13 |
| G3 | What can be animated | Transform, colour, opacity and layers, plus vertex keyframes (more than recommended) | D14 |
| G4 | Where the animation is kept | "on the shape" … "I just think Mercator shouldn't be dwg-centric"; the mechanism left to Claude | D15 |
| G5 | How time is organised | Named clips (more than recommended) | D16 |
| G6 | How keys are made | Animate mode and a Timeline window (recommended) | D17 |
| G7 | Animated formats | ANI, GIF, APNG, animated SVG and WebP (more than recommended), then: "The most advanced experience" | D18 |
| Q5 | Several files | A zip, and "Save into a folder" where the browser can (recommended) | D19 |
| Q6 | Iconic's PR and branch | The constraint solver comes over first, then #699 is closed and the branch deleted (recommended) | D20 |

## 5. Spikes (after the answers, before the milestones)

- **S1 — exact pixels at icon sizes.** Render a square sheet with thin and thick lines, a hatch and text at 16, 24, 32, 48 and 256 px
  through `plotPng` with a target size and transparency; Chrome and Firefox. Verdict: does D6's 1 px floor read well at 16 px, or does a
  small size need its own pen table? Evidence: the images (kept out of the repository) and what they show.
  - **The code half (M3, 2026-12-16).** `plotPng` takes `sizePx` (the exact size, scaled per axis without rounding), `minLinePx` (the
    floor, off by default) and `background: 'transparent'` (RGBA colour type 6). `plotPixels` returns the pixels for the writers of
    M1. `renderIconSample` in `libs/mercator/plot/src/icon-sample.ts` draws the sample at the five sizes, with and without the floor,
    for the check by hand.
  - **Open for that check:** a zone's page is 1 model unit to 1 mm. A pen's weight therefore scales with the drawing's units, and
    the look shows whether that needs another mapping.
  - **By hand (M11, 2026-12-16):** the 1 px floor reads at 16 px, and no own pen table is needed.
    - **The sample:** a circle in an image zone, exported at 16, 32 and 256.
    - **The dialog's preview:** every row at 100 % on a light and a dark checkerboard.
    - **The 16 px ring:** a 1 px antialiased line. Its strongest pixel has alpha 242, and 24 of its 80 pixels have alpha 200 or more.
    - **Colour 7:** plotted black, as on paper. On the dark checkerboard it nearly disappears, which is what that preview is for: the
      plot's colour choices apply.
- **S2 — the ICO in real readers.** Write one ICO with BMP entries and PNG at 256, and one with PNG everywhere. Read each with the library's
  reader, in Chromium and Firefox as a favicon and an `<img>`, and in Windows Explorer and the taskbar (the owner's PC, on the owner's word).
  Verdict: both kinds of entry read everywhere, since each image chooses its own (D12); an `.ani` from M1 in Explorer too.
  - **Verdict in the browsers (M11, 2026-12-16): both kinds read in Chromium and Firefox.** The file was an ICO of 16 and 32 (32-bit
    BMP) and 256 (PNG), exported from the dialog.
    - **The whole file:** both browsers take the 256 entry, 256 × 256, with a transparent corner and the same 1,116 drawn pixels.
    - **Each BMP entry on its own,** as a one-entry ICO: Firefox decodes 16 × 16 and 32 × 32 with their alpha.
  - **Open, the owner's:** Windows Explorer and the taskbar.
- **S3 — the cursor's hotspot.** A `.cur` from a sheet with a hotspot, used through CSS in Chromium and Firefox at 100 % and 200 %
  scaling: does the hotspot land where it was picked? (Iconic's S3 never checked this by hand.)
  - **Verdict in the file (M11, 2026-12-16): the hotspot is where it was picked.**
    - **The pick:** "Pick on the drawing" hides the dialog. One click at a quarter of the zone across and down set it (the dialog
      says "At 25 % across and 25 % down the zone"), and the dialog came back in its Images mode.
    - **The file:** the 32 px CUR has hotspot 8, 8, and Chromium decodes it.
    - **Open, the owner's:** where the pointer lands under Windows' own cursor, at 100 % and 200 %.
- ~~**S4 — the size list in DXF.**~~ Dropped by G1: zones and exports are kept in the database, not in the file (D4).
- **S5 — the animation in the model (D15).** Add a track member to an entity and to a layer in `libs/mercator/cad` (its `.pg` sources and
  generated twin), store and load a drawing with vertex, transform and colour keys, and write it to DXF and DWG and read it back. Verdict:
  the members, the records' golden, the stored size of a realistic animation, and whether AutoCAD keeps the data on a save.
  - **Verdict (M6, 2026-12-16): typed members, as R1 proposed.**
    - **The classes:** `animation.pg` holds `AnimationKey`, `AnimationTrack`, `EntityAnimation`, `LayerAnimation` and
      `AnimationClip`. They are the `Entity.animation`, `Layer.animation` and `CadHeader.animationClips` members.
    - **The clips are in the head,** not a root XRecord. The head is always loaded, and `headerCommand` already edits it with undo.
    - **The records:** the golden changed by additions only, so `recordSchema` stays 3, with no migration. A shape without animation
      stores nothing more. The C# twin builds.
    - **The size:** a polyline of 20 vertices with 10 keys each, plus three transform tracks (23 tracks, 230 keys), stores 22.8 KB in a
      24.1 KB record. That is more than XDATA's 16 KB, so the files carry it as XRecords.
    - **The files:** `exportDrawing` writes `MERCATOR_ANIMATION` XRecords into each entity's and layer's extension dictionary, and
      `MERCATOR_ANIMATION_CLIPS` into the root dictionary. `readCadFile` puts them back into the members, so every import gets them.
      A round trip keeps them in DXF (ASCII and binary) and in DWG, at AC1032 and AC1015.
    - **Not checked:** whether AutoCAD keeps them on a save, and Insert attributes. Measurements: `libs/mercator/cad/S5-verdict.md`.
- **S6 — WebP everywhere (D18).** Encode an animated, transparent WebP of 64 × 64 × 60 frames with libwebp in WebAssembly in the plot
  worker, in Chromium, Firefox and WebKit. Verdict: the package (licence, size, loaded only when WebP is chosen), the time, and that the
  file plays in all three.
  - **Verdict, the encoder half (M1, 2026-12-16): `@jsquash/webp` 1.5.0 works.** Apache-2.0, with libwebp BSD-3-Clause inside. Its
    only dependency, `wasm-feature-detect`, is MIT. The encoder's wasm is 281 KB plus 38 KB of glue. It is imported only on the first
    WebP image, so a build that never makes one never loads it. 60 frames of 64 × 64, lossless with alpha, took 150 ms in Node (about
    2.5 ms a frame) and made 6.5 KB. Loading the module took 130–200 ms the first time.
  - The package's own `init()` cannot load in Node, because it fetches a `file:` URL. `createWasmWebpEncoder` therefore calls the
    Emscripten factory itself, with the wasm's bytes or its URL. A SIMD build is 25 % faster and 64 KB larger, and is not used.
  - The encoder stays behind `WebpStillEncoder`: the app passes the browser's own encoder where it has one, and the WebAssembly one
    where it has not (Safari).
  - **Still open, for the main thread:** that the file plays in Chromium, Firefox and WebKit, and that the wasm loads in the app's
    worker. Measurements: `libs/node_packages/image-formats/S6-verdict.md`.
  - **Verdict, the playback (M11, 2026-12-16): it plays in Chromium and Firefox.**
    - **The file:** a 256 px WebP of a 2 s clip at 10 fps, made in the dialog in 470 ms.
    - **Both browsers (`ImageDecoder`):** 20 frames, looping forever, 100 ms each. The frames change up to the clip's last key at
      1 s and then hold.
    - **The encoder:** Chromium (and Firefox) encode WebP themselves, so the worker uses the browser's own and loads no wasm. The
      wasm is Safari's path. The app serves `/webp/webp_enc.wasm` as `application/wasm` (281 KB), and it validates.
    - **Open:** WebKit, which plays the file and loads the wasm in the worker. Neither was checked here.
- **S7 — a sheet's frame on Model (D10).** From a sheet's viewport, draw its frame on Model; move, turn and scale it through the edit that
  moves the drawing through the view today (`viewEdit`); plot the sheet. Verdict: the plot shows exactly what the frame covered, after a
  turn too, and a sheet with two views shows two frames that move on their own.
  - **Verdict (M4, 2026-12-16): holds, by the plot's own matrices.**
    - **The frame:** a view's frame on Model has `centre = view.centre`, `size = box × view.scale` and `angle = −view.twist`.
    - **The evidence:** the plot library's `viewportMatrix` maps its four corners onto the view's box corners to 9 decimals, for a plain,
      a scaled, a twisted, and a twisted and scaled view. After a move, a scale by a corner and a turn, the `viewEdit` the frame sends
      maps them onto the same box again, to 7 decimals.
    - **Two views:** a sheet with two views gives two frames, and an edit of one leaves the other unchanged.
    - **Open for the check by hand:** the look in the browser, and that `applyViewEdit` keeps the DXF layout the file's own.
    - **The look, by hand (M11, 2026-12-16):** an image zone shows as a green frame with four corner grips, a turn grip on a stem and
      a centre grip, and its name and delete button below.
      - **Fixed:** the name was centred on the top edge, where the turn grip's stem crossed it. It now reads from the top left corner.
      - **Fixed:** IMAGEZONE's two clicks, the plot's window and a cursor's hot spot are picks the page asks for itself. They now say
        what they want on the command line, which opens for them ("Image zone: drag a rectangle, or click two corners. Escape
        cancels."), and they show their own tool pressed. Before, only the zoom window's button lit up, and no word said what to click.
      - **Still open:** `applyViewEdit` and a sheet's frame were not checked by hand.
- **S8 — animated SVG (D18).** One clip with a move, a turn, a colour, an opacity and a vertex key, written as SVG animation with its
  easing, in Chromium, Firefox and WebKit. Verdict: the elements and attributes that play alike in all three, and how a vertex key's path
  keeps its command structure.
  - **Verdict (2026-12-16): SMIL plays alike in all three.** The test was Playwright 1.64.1's Chromium, Firefox and WebKit on Windows.
    It sampled one looping clip of 2 s with `pauseAnimations`/`setCurrentTime` at 0, 0.5, 0.999, 1, 1.5, 1.999 and 2.5 s. At every time,
    all three gave the same box, matrix, path length, stroke, fill and opacity to two decimals, and the values matched the easing curves
    worked out by hand. An `<img>` of the same file plays in all three.
  - The structure that works is nested groups, one transform per group, applied from the rest pose:
    - the move: `animateTransform type="translate"`;
    - the turn about the base point: `type="rotate"` with `values="a bx by"`;
    - the scale about the base point: `type="scale"` between two static groups, `translate(bx by)` and `translate(-bx -by)`;
    - the vertex keys: `animate attributeName="d"`, every value with the same commands;
    - colour (`stroke`, `fill`) and `opacity`: `animate`.
  - Easing is `calcMode="spline"` with one `keySplines` per interval (ease in-out is `0.42 0 0.58 1`). A step is a duplicate key 0.1 ms
    before the next one; `calcMode="discrete"` would apply to the whole track.
  - For M8: a path keeps its commands across keys when the vertex count stays the same. An arc whose sweep or large-arc flag changes
    between keys cannot be interpolated, so that path is written as discrete frames at the export's fps. The sample and its runner were in
    the scratchpad (`s8/`).

## 6. Milestones (one pull request)

*Rewritten after the grill of 2026-12-16; the earlier M1–M8 are in the history of this file.*

- **M1 — `@mintplayer/image-formats`** (D8): the ICO, CUR and ANI writers and readers from Iconic's `ico.ts` and `ani.ts`, the APNG
  writer, the GIF writer over gifenc, and the animated WebP writer with S6's encoder; Iconic's test cases and new ones (entry order, the
  256 case, BMP masks, the hotspot, ANI chunks, GIF loop and transparency, APNG chunks, the WebP mux). Not published.
- **M2 — the constraint solver on master** (D20): `libs/node_packages/constraint-solver` from `origin/feat/iconic`, with its tests and
  bench, not published. Nothing uses it yet.
- **M3 — exact pixels** (D5, D6): `plotPng` with a target size, a transparent background, RGBA output through `encodePng`, and the line
  floor; library tests.
- **M4 — frames on Model** (D10, S7): the toggle; a frame per sheet view and per image zone, with its name; a drag, grips to turn and
  scale; the command that makes a zone from two corners.
- **M5 — image zones and named exports** (D3, D4, D12): rows of size, zone and format; the presets; stored in Mercator's database beside
  the drawing, deleted with the drawing and the account, listed in "Download my data"; server tests of the save, the reload, the owner
  check (Mercator PRD D26: only the drawing's account) and the deletes.
- **M6 — the animation in the model** (D14, D15, D16, S5): clips, tracks per clip on entities and layers (transform, colour, opacity,
  vertices, layer opacity), easing, every frame from the rest pose; stored in the records; through DXF and DWG and back.
- **M7 — Animate mode and the Timeline window** (D17): keys from the usual tools at the current time, the rows and diamonds, retiming,
  easing per key, play, and a clip picker with new, rename and delete.
- **M8 — the export** (D7, D11, D12, D18, D19): ICO, CUR and PNG at sizes, the web set with its lines to paste, ANI, GIF, APNG, animated
  SVG and WebP from a clip; the hotspot pick; the preview at 100 % on light and dark, playing for a clip; the zip, "Save into a folder"
  with the folder remembered, and each file on its own.
- **M9 — texts** in English, French and Dutch.
- **M10 — tests.** App specs for the dialog, the Timeline and Animate mode. E2E: draw a shape, place a zone, make an export of 16, 32 and
  256, export an ICO and read it back with the library's reader (three entries, square, alpha where nothing was drawn); animate the shape
  in a clip, export an APNG and an ANI, and read back their frame counts and delays.
- **M11 — the check by hand** in the browser (and S2's Windows check by the owner), the docs, and then, on the owner's word, PR #699
  closed and `feat/iconic` deleted (D20).

### 6.1 How it is built (2026-12-16)

The owner: "you can run the spikes, optionally do another round of grilling and implement all milestones", with sub-agents. Four
investigators mapped the code first (Mercator's plot path, the CAD model, the edit flow and server storage, the sheets and tool windows).
Their maps are in the scratchpad's `i850/` notes; what a decision rests on is below.

- **Waves.** Sub-agents write the code and tests, each in a worktree of its own and inside one library, because a worktree resolves
  `@mintplayer/mercator-*` to the main checkout's sources. The main thread merges them, then builds and tests once (the owner's workflow
  of 2026-12-03).
  - Wave 1, independent libraries: M1 (`image-formats`, with S6), M3 (`mercator-plot`, with S1's code half), M5 (the server and its
    client service), M6 (`mercator-cad`, with S5). M2 is done in the main thread.
  - Wave 2, the app on top of them: M4 (frames on Model, with S7), M7 (Animate mode and the Timeline, with S9), M8 (the export, with
    S8).
  - Then the texts (M9), the E2E (M10) and the check by hand with S1's look, S2 and S3 in the browser (M11).
- **The spikes run inside their milestone,** first, with their verdict written into §5 before the milestone's code. A verdict that
  goes against a decision stops that milestone and comes back to the owner.
- **Unpublished libraries are `"private": true`** in their `package.json`: npm refuses to publish them, and the versioning engine reads
  the flag (`NpmProjectReader.cs:92`).

Claude's refinements, from the investigation (open to the owner):

- **R1 (D15): the animation is a `.pg` member.** `Entity` and `Layer` get an `animation` member of Polyglot classes (tracks with keys),
  so the records store it by reflection (`records.ts` stores nested library classes in place). The generated DXF/DWG writers only write
  members with DXF codes, so `libs/mercator/cad` converts the member to an XRecord in the entity's extension dictionary on export,
  and back on import. Copy, paste, delete and blocks already carry an entity's records whole (`copiedPayload`, `eraseCommand`,
  `blockCreateCommand`). The clips (D16) are a drawing-level object: S5 chooses between a member in the head and an XRecord of the root
  dictionary, the pattern `rootRecord` already uses for drawing-level data.
- **R2: an animation follows its shape.** `transformEntity` (move, rotate, scale, mirror) transforms the entity's tracks with it, so a
  moved shape keeps its motion.
- **R3: frames in the editor.** The view draws prebuilt GPU scenes per cell, so a frame at another time than the rest pose is drawn
  another way. S9 (new) decides how: the command previews' channel, or an overlay of the animated shapes with the rest pose hidden.
- **S9 — the frame in the editor's view (D17).** Draw the shapes of a clip at a time t while the rest of the drawing stays in its
  cells, scrub and play at 30 fps on a drawing of the real-survey size. Verdict: the channel, what hides the rest pose, and the frame
  time.
  - **Verdict (M7, 2026-12-16): the renderer's tile-set overlay, with no library change.**
    - **The frame:** for each frame, the worker poses a copy of each framed shape from its rest records (`animateEntity`), builds tiles
      with `buildScene`, and posts them. The page shows them as the tile set `animation-frame`, beside the edit layer.
    - **Which shapes are framed:** a shape with a track in the open clip, and every shape on a layer whose opacity the clip animates.
    - **Hiding the rest poses:** the builder's `hidden` predicate (HIDEOBJECTS' channel) takes a second set. It is set when a clip opens
      or the framed shapes change, and only the cells that held them are drawn again. A scrub or a play step redraws no cell.
    - **Snaps:** the framed shapes' snaps replace the edit layer's, so a shape is picked where the frame shows it.
    - **Opacity:** the renderer has no alpha for lines, so the editor blends a shape's colour towards the background by its opacity
      times its layer's. The exports compute true alpha.
    - **The frame time:** 60 animated shapes in a drawing of 6,000 take 1.5 ms a frame on average (7.5 ms at worst) in Node.
    - **Open:** the look in the browser. Cells shown as rasters keep their rest poses until zoomed in.
    - **The look, by hand (M11, 2026-12-16):** a 2 s clip, with every shape moved 20 units in Animate mode at 1 s.
      - **The drawing:** it stays as drawn.
      - **The frame:** with the clip open at 1.00 s, the frame shows the shapes moved, and the Timeline lists a row per shape with
        keys at 0 and 1 s.
      - **Fixed, the ruler:** it started before the tracks' labels, so a key at 1 s sat under 1.2 s. Its marks were half a label off,
        its quarter seconds read 0.27 and 0.77 at 30 fps, and at 380 px "2.00" ran into "1.80". Now the ruler starts with the lanes, a
        mark is at its time, a step is a whole number of frames, and the ruler takes only the labels that fit.
      - **Fixed:** the frame time ("1.5 ms") had no word of what it is, and now has a title.
      - **A dev-server artefact, not the app:** a template edit hot-replaced the viewer while a clip was open, and the canvas showed
        nothing until the page was reloaded.

## 7. Plan

- [x] G1 (Q1): named exports, kept in the database (D3, D4).
- [x] G2: page frames on Model, for plot sheets and image zones (D10).
- [x] Q2–Q6 and the animation (G3–G7): D11–D20, on 2026-12-16.
- [x] The code mapped by four investigators (§6.1).
- [x] M2: the constraint solver on master (8456615ea).
- [x] Wave 1: M1 (S6), M3 (S1), M5, M6 (S5), merged; S5, S6 (encoder) and S8 verdicts in §5.
- [x] Wave 2: M4 (S7), M7 (S9), M8 (S8), merged; S7 and S9 verdicts in §5. M9: the texts merged into translations.json.
- [x] M10: the E2E `MercatorImageExportTests` (an ICO of 16, 32 and 256 from a zone; an APNG and an ANI from a clip, each read back).
- [x] The tests once (2026-12-16), on the merged branch:
  - **Mercator app:** the 30 spec files the branch touches, with the texts, form-controls and command checks; 329 tests.
  - **Libraries:** image-formats 33, constraint-solver 41, plot 52, and cad's animation, edits and content tests 64.
  - **Server:** Mercator.Tests' image setup and route classes, 40 tests.
  - **E2E:** both new tests.
  - **What it found, fixed by cause:**
    - The export panel left out `BsFormControlDirective`, so its fields had the browser's look.
    - The plot library's PDF tests paid for pdf.js's first import inside their 5 s budget and timed out on a cold cache. They now
      load it in a `beforeAll`.
    - The E2E did not compile (three errors).
    - The E2E typed an ANI's frame rate before the panel showed the new export. The field still belonged to the APNG, and Angular
      then wrote the ANI's default over it. The test now waits for the new export.
- [x] M11 by hand (2026-12-16), on a fresh local account. S1, S2, S3, S6, S7 and S9 are recorded in §5.
  - **Five fixes:**
    - the page's own picks prompt;
    - an image zone's name clears the turn grip;
    - the Timeline's ruler: its start, its marks, its steps and how many labels it takes;
    - the frame time has a title;
    - the E2E checks the zone pick's prompt.
  - **Left to the owner:** Windows Explorer, the taskbar and the cursor's hotspot under Windows (S2, S3), WebKit (S6), and whether
    AutoCAD keeps the animation on a save (S5).
  - **Seen once and not reproduced:** `text-keys.spec` took 6.8 s, over its 5 s budget, on the first run after the dev server
    stopped. The same eight spec files then passed. Its walk and reads take 110 ms in plain Node (450 files, 3.2 MB). The spec
    predates this branch.
- [x] Found after the push (2026-12-16), by the pull request's first run, and fixed:
  - `tool-presets.spec` wants a tooltip for every tool. The Timeline and Animate tools had none (`cmdTimelineTitle`,
    `cmdAnimateTitle`), so their tooltips showed the key. They have one now in English, French and Dutch.
  - The cherry-picks had doubled two lines in `editor.component.ts`: the Timeline's import and its effect. Nothing else in the
    branch's diff repeats.
  - The same run failed `MercatorSketchPanesTests`' test of a window docked beside the sketches once. It isn't this branch's: it
    failed the same way on #863's first run, which has none of this branch's code, and it passed here locally (4 of 4).
    - The cause was a race in the editor, fixed in #863 (library update PRD D23, `KeptWindows`). This branch was rebased onto
      master after #863 merged, which also brings it `@mintplayer/ng-bootstrap` 22.41.1, `@mintplayer/ui-core` 1.20.0 and
      `@mintplayer/web-components` 3.16.0. Run again on top of them: `sketch-panes.spec.ts`, `tool-windows.spec.ts`, and the E2E
      classes `MercatorSketchPanesTests` and `MercatorImageExportTests`.
  - The rebased run failed `@mintplayer/mercator-underlay`'s test "writes a large flat picture much smaller" (Stage 4's PNG
    encoder, not this branch's): 5584 ms against the 5 s limit. Timed step by step: the encoding took 1043 ms with V8's coverage
    on, against 79 ms without, while making the BMP and reading the PNG back took 29 and 180 ms. `filterRow` called a closure
    with a `switch` five times per byte, and coverage counts every call. It now takes the four filters' sums in one pass with no
    call per byte, and chooses the same filter: 342 ms with coverage, 38 ms without. That also halves the app's own encoding of a
    BMP or an uncompressed TIFF.
- [x] Found in a second look by hand (2026-12-16), with the owner:
  - **Fixed:** a new SVG or WebP export started as a still ("None (still image)"), though the list names them "animated with a
    clip", and its file had no frame. Every format that plays a clip now starts with the drawing's first one, as GIF, APNG and ANI
    did; "None (still image)" still makes the still.
  - **Right as it was:** a rotation of 180 gon is keyed as 162°, and the animated SVG turns by −162° (its y runs down). The frame
    in the editor looked like a smaller turn only because the triangle was nearly equilateral.
  - **Right as it was:** the files download with their names and extensions in Firefox ("Export 1.ico"). The browser Playwright
    drives names its downloads by a GUID, without one.
- [x] The Mercator PRD and plan: the solver comes to master with this branch, so the parametric constraints no longer wait for #699
  (PRD §2.5 and its risks, plan S11), and #699 no longer adopts the Editor blocks.

- [ ] Pull request #861, marked ready; queued on the owner's word.

## 8. Log

- 2026-12-15: issue read; three investigators (Mercator's plot path, Iconic's branch, the formats and tools); this file written on
  `feat/850-mercator-icon-export`. The owner's three messages of the day are in §1.
- 2026-12-15: grill. G1 answered (D3, D4; S4 dropped, M3 rewritten). G2 open: the owner found no way to place a sheet on the drawing;
  today's flow explained and the question revised (§4.1). The owner stopped for the day and asked for a draft pull request.
- 2026-12-16: grill finished (§4.2): G2, Q2–Q6 and five new questions on animation, G3–G7, which Q4's answer brought in. D10–D20
  recorded. The scope grew: frames on Model for sheets too (D10), animation on the shapes in named clips (D13–D17), five animated
  formats (D18), a zip and a folder (D19), and the constraint solver brought over (D20). Spikes S5–S8 added, and the milestones
  rewritten as M1–M11. Iconic's own design for animation was read from `docs/iconic_PRD.md` on `origin/feat/iconic`.
- 2026-12-16: built in two waves of sub-agents, each in its own worktree. Each agent's commits were cherry-picked onto the branch.
  - **Spikes:** S5, S6 (the encoder), S7, S8 and S9 decided (§5).
  - **In the main thread:**
    - the store's link to the page's Ctrl+Z ledger;
    - the history depth, so a refused edit is no undo step;
    - the animation's restore on import;
    - the texts in English, French and Dutch;
    - the deploy filters.
  - **Tests:** M10's E2E written, then the tests run once (§7).
