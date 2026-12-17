# Mercator PCB: the follow-ups from the production demo (#876–#901) — PRD and plan

**Status (2026-12-17):** investigated; decisions proposed; the owner's questions are in §4. No code yet.

- **Where it comes from:** the PCB unit (#851, `docs/mercator_pcb_PRD.md`) is merged in full (P0–P8, #864–#875). On
  2026-12-17 Claude demonstrated it on production, from a schematic to the board in 3D. Every problem and missing feature
  the demo met became one issue: #876–#901 (§2).
- **Investigation:** six read-only agents, one per area (Update from library, the packs' 3D models, the 3D view, the router
  and the board's tools, the library and parts, the editors' UI). Their causes, with file and line, are in §2. The main
  thread checked the central claims in the code; those are marked "checked".
- **Delivery (owner, 2026-12-17: "We'll now pick them all up in a single pull-request"):** one pull request,
  `feat/851-pcb-followups`, that closes all 26 issues. It starts with the spikes in §5, then the milestones in §6.

## 0. Resume here

- **NOW:** waiting for the owner's answers to §4. Then the spikes (§5), then M1–M7 (§6), on `feat/851-pcb-followups`.
- The demo's own notes (screenshots, the models it used, what it left on production) are in the git-ignored
  `tmp/pcb-demo/` (`attention.md`, `findings.md`). Nothing from there enters the repository.

## 1. Goal, in the owner's words

- After the demo: "This looks awesome. Can we also include the component 3D models? Currently they're just black cubes. Any
  other observations that came to your attention in the demo run can also be included in the next phase."
- "Isn't there a considerable set of 3D models available online somewhere?" (LibrePCB's, §2.1, and KiCad's.)
- "Create an issue for each problem/feature that still needs addressing, We'll now pick them all up in a single
  pull-request. Launch a team to investigate, then create a new PRD/Plan file which may include several spikes."

## 2. The issues and what the investigation found

Sizes: S under half a day, M about a day, L more. "Spike" names the spike in §5 that must answer first.

### 2.1 3D models (the owner's ask)

| Issue | What | Cause | Size | Spike |
|---|---|---|---|---|
| #876 | Ship the libraries' 3D models with the packs | The readers read no model: `librepcb.pg:31` lists "3D models" as left out; `PackFootprint` (`pack.pg:173-185`) has no body; no `packages3D` pin in `pins.txt`. D20 of #851 ("KiCad's 3D models are STEP and come with its pack") was never built. | L | S3, S4 |
| #877 | Wizard footprints get a body that looks like the part | The wizard writes only `bodyX`, `bodyY`, `bodyHeight` (`wizard.pg:74-78`); BOARD3D draws a box. | M | — |

**Evidence (from the demo):**
- LibrePCB_Base at the pinned commit (8dd1ef2) holds 746 STEP models for 717 packages: 36.5 MB, median 37 KB, the
  largest 210 KB. Master has 751. They are CC0.
- In LibrePCB, each package lists `(3d_model <uuid> (name "..."))` and each footprint names one `(3d_model <uuid>)`. The
  file is `pkg/<package uuid>/<model uuid>.step`.
- Six of them were taken by hand and attached with BODY3D on production: 0805 R and C, SOT-23-3, SOD-123, a 5 mm LED and a
  1x02 pin header. They loaded through the existing STEP path (`occt-import-js`) and looked right. Two needed a turn
  because our own footprints are drawn differently: SOT-23 by 90° about z, SOD-123 by 180°.
- KiCad's `kicad-packages3D` is CC-BY-SA-4.0 with the same exception for designs as its footprints. Each KiCad footprint
  names its model (`(model ${KICAD…_3DMODEL_DIR}/X.3dshapes/Y.wrl (offset) (scale) (rotate))`). The repository is several
  GB (not measured: the public API call timed out).

### 2.2 Update from library breaks a board

| Issue | What | Cause | Size | Spike |
|---|---|---|---|---|
| #878 | Nets lost, then renumbered; pours and tracks keep stale nets | Three causes, below. | M–L | S1 |
| #879 | Footprints renamed "X (2)" | `pcb-library-sync.ts:133` (checked): `taken = new Set(blocks)` holds every block the design has, so the update must pick a free name. The update op (`worker/pcb-modify.ts:245-289`) repoints the parts to the new names; the old blocks stay. | M | S1 |
| #880 | DRC names a net by its number | `drc.pg:660-666` (checked): `netNameOf` returns `"${net}"` for a net without a name. | S | — |

**#878's three causes:**
1. **The board sync is swallowed.** `boardFollowers` (`worker/pcb-followers.ts:175-206`, checked) wraps the sync in
   `catch { return command; }`. It plans against the old `document.header.pcb`, not the update's refreshed components,
   and `applyBoardPlan` appends a second header write built from the stale design (`pcb-board.ts:225-227`). Either the
   exception or the second header write loses the sync. That is why the Board window said "follows the schematic" while
   Freeze showed "8 waiting" (`pcbBoardState`, `pcb-board.ts:159`, computes the plan only when frozen).
2. **Nets are matched only through the pads' old nets.** `pcb-board-sync.ts:97-140` matches a net to its old id through
   `oldNetOfPad`, from the board footprints' `padNets`. The update skips the board footprints (`pcb-modify.ts:270`), so their
   pad nets are stale. Matching then falls to the name (only while `design.nets` still lists it) and then to fresh ids.
3. **Nothing remaps copper.** `BoardSyncPlan` has no old-to-new map. Tracks, vias and zones keep their `net`, which no
   longer exists: hence "A short between 55 and Net-(C1-2)". The vanished fill (#878's first symptom) follows from it: a
   zone without a known net fills nothing.

### 2.3 The router and the board's tools

| Issue | What | Cause | Size | Spike |
|---|---|---|---|---|
| #882 | AUTOROUTE leaves SMD pads to a pour on the other layer | The ratsnest makes a pour an item of its net; a line to it ends at the pour's anchor, the middle of its bounds (`connectivity.pg:264-320`, `:656`). `ratsnestConnections` (`worker/pcb-probe.ts:150-172`, checked) maps both ends to the nearest pad, and drops the line silently when both map to the same pad. "8 of 8" counted only the survivors. The router has no pour target (`autoroute.pg:608`). | M–L | S5 |
| #893 | Tracks zig-zag | The router steps on a grid in 8 directions with a wrong-way cost (`autoroute.pg:18`). The only post-pass, `simplify` (`:1533-1565`), drops duplicate and collinear points. | M | — |
| #884 | No rip-up; no PCB types in Quick select | A track is an `LwPolyline` with a `PcbShape` (`pcb.net`, made in `worker/pcb-board-edits.ts:77-95`); a via a `PcbVia` (`pcbentities.pg:86-97`); a zone a `Hatch` with `pcb.zone`. `QUICK_SELECT_TYPES` comes from the geometry names only (`snap/src/properties.ts:699`). | M | — |
| #881 | Clicking a check doesn't go to it | The row (`pcb-checks-panel.component.html:38`) has no click handler; only its "show" button does (`:70`). `showMarker` (`drawing-viewer.component.ts:2528`) draws no mark, and returns silently when the marker has no owner. | S | — |
| #894 | A bottom pour is drawn over the top tracks | Pour fills are not drawn by the renderer but by an SVG overlay above the whole drawing (`drawing-viewer.component.html:73-92`, `pcb-board-overlay.ts:51-58`). | S–M | — |
| #892 | PLACEBOARD doesn't name the part | `placeBoardCommand` (`snap/src/pcb-place.ts:644-675`) asks `pcbPlaceBoardAt` ("Place the footprint on the board"); the part is known by then. | S | — |

### 2.4 The 3D view

| Issue | What | Cause | Size | Spike |
|---|---|---|---|---|
| #885 | No copper pours in 3D | Not found by reading. The data path is the fab's (`pcb-fab.ts:62`, `:283-287`), which the Gerbers prove right. Suspect: a full-board pour is one polygon with hundreds of clearance holes; `board-3d.ts:312-317` unions the strips from `holeFreePieces` (`pours.ts:266-286`), whose cuts abut, and earcut (`view3d/src/mesh.ts:180`) or `normaliseLoops` (`:92-103`) can give up on such rings. No test covers it: `board-3d.test.ts:47` uses `regions: []`. | M | S2 |
| #886 | Copper under the mask barely shows | `board-3d.ts:96`: `lighter()` is a 30 % tint of the mask colour, at almost the mask's height (`Z_COVERED = 0.018`, `:322`), under a mask at 0.9 alpha (`:326`). | S–M | — |
| #900 | No maximise for the 3D window | The panel has only the view and fit buttons (`pcb-board3d-panel.component.html:26-32`). The dock, `@mintplayer/ui-core/dock` 1.20.0, has no maximise. | S–M | S6 |

### 2.5 The library and parts

| Issue | What | Cause | Size | Spike |
|---|---|---|---|---|
| #887 | An empty MPN prints "{MPN}" (schematic, silkscreen, BOM) | `lpPlaceholders` (`librepcb.pg:208-245`, checked) turns `{{MPN or DEVICE}}` into a literal `{MPN}`; only `{Designator}` and `{Value}` are understood downstream (`design-drawing.ts:170`, `kicadwrite.pg:654`, `:996`). The BOM's Comment is `fabjob.pg:185`. | M | — |
| #897 | Copy to my parts copies every package variant | `librepcb.pg:1163-1206` gives the component a `PackFootprintChoice` for every footprint of its package; the service (`pcb-parts-library.service.ts:148-152`, `:170`) copies each with one `find` and one `own`, one after the other: 45 for the LED, about 40 s. | M | — |
| #901 | KiCad symbols without a footprint can't go on a board | `KicadPacks.cs:12-14` joins symbols and footprints by name only; the symbol reader (`kicad.pg`, about `:1166-1178`) keeps no `ki_fp_filters`. | M | S8 |
| #895 | A LibrePCB symbol's texts overlap it | `lpTextShape` (`librepcb.pg:465-487`) reads position, rotation, height and align (`lpAlign`). Suspects: the vertical sense of `lpAlign`, the y flip, the rotation. | S–M | S7 |
| #883 | Wizard footprints use the font "txt" | The new drawing takes the CAD default style (`snap/src/text-styles.ts:38-41`, checked: `Standard`, `txt.shx`). Every SHX font is replaced by Newstroke and reported (`text/src/font-set.ts:233-246`, checked). | S | — |
| #890 | The wizard's symbol preview is always "Symbol" | `new-pcb-component-dialog.component.html:183-184` (checked): the caption and label are the fixed key `app.pcbNewSymbolPreview`; the footprint's are its name (`:187-188`). | S | — |

### 2.6 The editors and the app

| Issue | What | Cause | Size | Spike |
|---|---|---|---|---|
| #889 | The footprint editor stops drawing after a layer's mode changes | Hypothesis: `setLayerMode` (`view.worker.ts:2341`) applies the edit with no owners, so neither the tiles nor the edit layer are rebuilt (`buildEdits(owner)`, `:3002`); the page only re-uploads the layer table (`renderer.setLayers`, `renderer.ts:410`). A mode that moves entities between the baked tiles and the edit layer then shows neither. | M | S9 |
| #891 | PCB layers all white and thick | `FOOTPRINT_LAYERS` (`pcb/src/pack-drawing.ts:46-59`) has no colour or line weight; `addLayers` (`:116`) gives white. The board's own table (`board-document.ts:65-79`) has colours. | S | — |
| #896 | No silkscreen check in the footprint editor | The silk passes (`drc.pg:964-1007`, `silkToPad = 0.15` at `:206`) run on a `Board`; `pcb-check.ts` has no footprint path. | M | — |
| #898 | Rename a drawing from the editor | The default names are constants (`NewPcbDrawing.cs:53`, `:65`, `:77`); rename is only on the list pages. | S–M | — |
| #899 | Toggle navigation doesn't collapse the sidebar on a wide screen | Hypothesis: ng-spark's `spark-shell.component.ts` starts `isSidebarVisible = signal(false)` (`:190`) and learns the state only from `bs-shell`'s `stateChange` (`:199`); on a wide screen the sidebar opens while the signal says closed, so the first click "opens" it. | S | — |
| #888 | An aborted read of a style drawing is logged as an error | `style-library.service.ts:118` logs every failure of its `load()` loop. | S | — |

## 3. Decisions (proposed; the owner overrides)

- **D1 (#878): a net keeps its identity through an update.** The sync matches nets by the pins they join (pin sets), the
  name only breaking a tie. `boardSync` returns an old-to-new map, and `applyBoardPlan` rewrites `net` on every track, via
  and zone it covers. A net that no longer exists becomes 0 (copper without a net, which DRC then reports in words, D4).
  Ids stay stable where the pins do.
- **D2 (#878): the board follows inside the update's own command.** The sync plans against the refreshed design, writes
  the header once, and is undone with the update. `boardFollowers` never swallows an error again: it logs it and the
  command line says the board could not follow, and why. Evidence: §2.2, cause 1.
- **D3 (#879): an update replaces the design's copy under its own name.** The updated components' own block names are
  left out of `taken`. The block is redefined in place, in one undoable command; S1 decides the mechanism (redefine, or
  rename the old block aside first).
- **D4 (#880): DRC names what it found, never a number.** A net without a name is called after its first pad, as KiCad
  does (`Net-(U1-2)`); net 0 is "copper without a net". The messages stay translated.
- **D5 (#882): a pad reaches a pour on the other layer through a via.** `ratsnestConnections` carries a pour end as a
  target and never drops a line silently; the router places a via beside the pad, inside the pour's fill and clear of
  everything else, and the count says what was left unrouted. S5 settles the via search and its clearance to the fill.
- **D6 (#893): the router pulls its tracks tight.** A deterministic pass after routing replaces a run of points by the
  farthest straight or 45° leg that still passes `trackOk`, and merges zig-zag pairs. It never trades a clearance for a
  shorter track.
- **D7 (#884): RIPUP, and the board's items in Quick select.** RIPUP removes the tracks and vias of the whole board, of a
  net, or of the picked items, in one undoable step, and leaves zones and parts alone. Quick select gets Track, Via and
  Zone as types, and Net as a property.
- **D8 (#885): pours in 3D, proven by a test.** S2 reproduces it in a unit test with a full-board pour full of clearance
  holes; the fix follows the cause. The test stays.
- **D9 (#886): covered copper reads like a real board.** Covered copper is drawn copper-toned under the mask (a blend of
  the mask colour and copper), slightly raised, with a lower mask alpha over it, so tracks and pours show as lighter ridges
  under every mask colour. Checked by eye under green, matte black and white.
- **D10 (#900): the 3D window can be maximised.** Where it lives is Q3.
- **D11 (#876): LibrePCB's models ship with the packs.** The reader keeps each footprint's model (id, name, and the
  footprint's offset, rotation and scale). The pack build copies the model files beside the packs (content-addressed,
  served compressed like the packs). "Copy to my parts" copies the model as a file of the user's footprint drawing and
  sets its BODY3D, so a copied part needs nothing from the pack afterwards and the viewer stays as it is (Q2). D20 of
  #851 is amended: LibrePCB is the first source (CC0, already downloaded, 36.5 MB). KiCad's models are Q1.
- **D12 (#877): the wizard's footprints get generated bodies.** D20 of #851 already says so ("Our own gap parts get
  generated 3D bodies"). The wizard stores its family and dimensions on the footprint; BOARD3D builds the body from them:
  a chip with its end terminals, SOT, SOD and SOIC with gull-wing leads, QFN with its pads, a THT LED with dome and legs,
  a pin header with its pins. No file, nothing to download.
- **D13 (#887): a placeholder without a value prints nothing.** An unknown or empty field renders empty, on the sheet, the
  silkscreen and every output. LibrePCB's `{{MPN or DEVICE}}` keeps all its names and takes the first one with a value.
  The BOM's Comment is the value, else the MPN, else the component's name (JLCPCB's Comment is the value).
- **D14 (#897): Copy to my parts copies the variant the user wants.** The parts page shows a component's footprints and
  copies the one chosen (the one shown by default); the others stay in the pack. The copies run batched, not one at a
  time (Q4).
- **D15 (#901): a KiCad symbol without a footprint offers the ones that fit.** The reader keeps `ki_fp_filters`; copying
  such a symbol (or choosing it in the wizard) lists the KiCad footprints the filters match with the right pin count, and
  the user picks one. S8 measures how well the filters match.
- **D16 (#883): what Mercator generates uses a font Mercator has.** The wizard's footprints, the packs' drawings and new
  PCB drawings get a text style on Newstroke, the font KiCad itself uses. The notice stays for drawings from elsewhere.
- **D17 (#891): PCB layers get colours and line weights.** Footprint layers take the board's colours
  (`board-document.ts:65-79`), and silkscreen and fabrication lines a thin line weight (0.12 mm), the courtyard thinner
  (0.05 mm). The user can still change them.
- **D18 (#896): the footprint editor runs the footprint's checks.** DRC's footprint-level passes (silkscreen to pad,
  silkscreen width, the courtyard around the pads) run on a footprint drawing through a one-footprint board, in its Checks
  window.
- **D19 (#881): a click on a check goes to it and marks it.** The whole row is clickable; the place gets a highlight that
  stays until the next click; a marker without an owner is fixed at the source.
- **D20 (#894): pours draw below the tracks.** The overlay with the fills moves under the tracks, the active side on top.
- **D21 (#892): PLACEBOARD names its part.** "Place C1 (Demo capacitor 0805) on the board, 3 more waiting", in the three
  languages.
- **D22 (#890): the wizard's symbol preview carries the symbol's name.**
- **D23 (#898): a drawing is renamed from the editor.** A click on its name in the toolbar edits it, through the same
  server path as the list's Rename; also a RENAME command.
- **D24 (#899): the sidebar toggle works at every width.** The fix belongs in ng-spark's `spark-shell` (a published
  package: a minor release).
- **D25 (#888): an aborted read says nothing.** The style library's reads take an `AbortSignal` tied to the page; an abort
  is not logged, a real failure still is.
- **D26 (#889): a layer's mode change redraws what it moves.** After S9 confirms the cause, the change rebuilds the tiles
  and edit layers of the owners with entities on that layer.
- **D27 (#895): LibrePCB's texts sit where LibrePCB puts them.** After S7 finds which of align, flip or rotation is wrong.

## 4. Questions for the owner

| # | Question | Recommendation |
|---|---|---|
| Q1 | **KiCad's 3D models too, or LibrePCB's only?** KiCad's are several GB (STEP and WRL); LibrePCB's are 36.5 MB and cover the common packages. | **LibrePCB now; KiCad's for the footprints our KiCad pack ships that no LibrePCB model covers, as a measured subset** (S4). The trap: KiCad footprints in the pack stay boxes until S4's subset lands. |
| Q2 | **Does a copied footprint get its own copy of the model, or refer to the pack's?** | **Its own copy** (D11): the part is self-contained, works if the pack changes, and the viewer stays as it is. The cost is storage, about 37 KB per copied footprint. |
| Q3 | **Maximise the 3D window: in the dock (`@mintplayer/ui-core`, every tool window gets it) or in the 3D panel only?** | **In the dock**, since it is generic (the rule "generic code in its own library"). The trap: a second repository in the same task, and a ui-core release before this pull request can use it. |
| Q4 | **Copy to my parts: the one footprint shown, or let the user pick several?** | **The one shown, with a picker to choose another**; nobody wants 45. |
| Q5 | **The sidebar fix (#899) goes into ng-spark in this pull request?** It is in a published package, not in Mercator. | **Yes**, one pull request per task; a minor release of ng-spark follows. |

## 5. Spikes

Each spike answers one question, records the answer here with its evidence, and leaves a test where it can.

- **S1 (#878, #879): Update from library, reproduced.** A failing worker spec (`pcb-followers.spec.ts`): a routed board with
  a zone, a library update of its components. Answers: does `boardFollowers` throw, or does the second header write
  overwrite the first? Can a block be redefined in place in one undoable command with its inserts live? Which entities
  carry `net`, and are zone fills stored or derived?
- **S2 (#885): pours in 3D, reproduced.** A unit test that builds `board3d` from a fab board with a full-board pour and
  many clearance holes, counting the pieces and triangles that reach the mesh. Answers: where the pour is lost.
- **S3 (#876): the models in the packs.** Measure LibrePCB's models across every pinned library (Base, Connectors, the
  vendor libraries): count, size, compressed size, how many footprints name one. Confirm the footprint's model transform
  against BOARD3D (the demo's turned SOT-23 and SOD-123 were our footprints, not LibrePCB's).
- **S4 (#876, Q1): KiCad's models.** The size of `kicad-packages3D`, how many models the KiCad pack's footprints name, and
  how many of those LibrePCB already covers; the `(model ...)` transform in KiCad's axes, checked on a rendered part.
- **S5 (#882): a via into a pour.** Where the router may place it (beside the pad, inside the fill, clear of the rest), and
  how the fill's thermal relief and clearance treat it.
- **S6 (#900, Q3): what the dock offers.** Whether `@mintplayer/ui-core/dock` can set a pane's bounds or has a layout API;
  what a maximise there costs.
- **S7 (#895): LibrePCB's LED, converted.** Convert the LED symbol and compare each text's place with LibrePCB's own
  drawing of it.
- **S8 (#901): footprint filters.** How many KiCad symbols name no footprint, and how often their `ki_fp_filters` with the
  pin count give a short, right list.
- **S9 (#889): the footprint editor's redraw.** Reproduce it in the browser and find which mode change drops the tiles.

## 6. Milestones (one pull request)

- **M1, Update from library (#878, #879, #880):** S1; D1–D4. Tests: the worker spec from S1 passes; a `pcb-board-sync`
  test keeps net ids and remaps copper; DRC wording tests.
- **M2, the router and the board's tools (#882, #893, #884, #881, #894, #892):** S5; D5–D7, D19–D21. Tests: autoroute with
  a pour on the other layer routes every connection; pull-tight keeps clearances; RIPUP all / net / picked; Quick select
  finds tracks, vias, zones.
- **M3, the 3D view (#885, #886, #900):** S2, S6; D8–D10.
- **M4, 3D models (#876, #877):** S3, S4; D11, D12. The pack build reads and checks the models; Copy to my parts gives the
  footprint its model; the wizard's families get bodies. A test per body family; the pack checks fail on a model that
  doesn't resolve.
- **M5, the library and parts (#887, #897, #901, #895, #883, #890):** S7, S8; D13–D16, D22, D27.
- **M6, the editors and the app (#889, #891, #896, #898, #899, #888):** S9; D17, D18, D23–D26.
- **M7, the whole:** the model sync and security verify if the model changed; translations in three languages; E2E for the
  update (#878) and the 3D models (#876); then push, the checks, and ready for review. Afterwards on production: the
  demo's design updated from the library keeps its board.

## 7. Plan

- [x] The demo on production (2026-12-17); its findings in `tmp/pcb-demo/attention.md`.
- [x] One issue per finding: #876–#901 (2026-12-17).
- [x] Six agents investigated (2026-12-17); causes in §2, the central ones checked.
- [x] This PRD and plan, on `feat/851-pcb-followups`.
- [ ] The owner's answers to §4.
- [ ] Spikes S1–S9 (§5).
- [ ] M1–M7 (§6).

## 8. Risks

- **The board sync is the riskiest change** (M1): it runs on every edit of a schematic with a board. D2 makes its errors
  visible instead of swallowed, which may surface failures that were silent before. The tests of P3 (#868) must stay
  green.
- **Model files grow the app image** (M4): LibrePCB's are about 36.5 MB before compression. S3 measures the real number;
  if it is too large, the models can be fetched once at first use instead of shipped.
- **KiCad's model licence** (CC-BY-SA-4.0 with the design exception) needs its notice beside the footprints' on the
  attribution page. LibrePCB's are CC0.
- **One pull request for 26 issues** is a large review. The milestones are separate commits so it can be read in parts.

## 9. Log

- **2026-12-17:** the demo on production, from schematic symbols and footprints to the board in 3D with LibrePCB's models
  attached by hand. Update from library then broke the routed board (#878), which a freeze, rip-up and route repaired.
- **2026-12-17:** issues #876–#901 filed; six agents investigated; this file written.
