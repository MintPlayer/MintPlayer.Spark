# Mercator: PCB design (#851) — PRD and plan

**Status (2026-12-17):** researched and grilled. P0 (#864), P1, the library (#866), P2, the schematic (#867), P3, the board
(#868), P4, the outputs (#869), P5, projects and links (#870), P6, advanced layout (#872), and P7, the board in 3D (#873), are
merged. P8, interchange, closes the stages.
P0:
- spikes S1–S6 and S12 are done (§5.1); S2's in-app checks on real sheets move to P2 and P3;
- foundations F1–F8 are done and tested (§5.3).
- **Research:** five agents investigated Mercator's editor, its server-side document kinds, its binding decisions, the PCB tools on
  the market, and the formats and licences (§2).
- **Grill:** done the same day. Every question is answered (§4.1), and D1–D24 are in §3, with D25 (the flag as a right) added in
  P0. Where a decision says "owner", it is the
  owner's answer; the others are Claude's, open to the owner's override.
- **Delivery:** spikes in §5, and stages P0–P8 in §6, one pull request each.
- **Tie-break:** every choice left open is decided by the owner's rule from #850, "The most advanced experience".

## 0. Resume here

- **NOW: the follow-ups from the production demo** (2026-12-17), issues #876–#901, in one pull request from
  `feat/851-pcb-followups`. Their PRD and plan: `docs/mercator_pcb_followups_PRD.md`. P0–P8 are all merged; P8 as #875
  (`78a2efc53`).
- **P8, interchange**, merged as #875; it was on `feat/851-mercator-pcb-p8`, rebased onto master after P7 merged (`fbe278e3f`). Its steps I1–I8 are
  §5.11. I1, I2–I3, I4 and I5 came from agents, each in its own worktree; I6 and I7 are the main thread's.
- **D26, PLACE on the board** (the owner's report from production, 2026-12-17): its own pull request, #874, from
  `fix/851-pcb-sheet-tools`. D26 itself is in §3 there.
- **P7, the board in 3D**, merged as #873 (`fbe278e3f`). Its steps T1–T9 are §5.10.
- **P6, advanced layout**, merged as #872 (`08bbc436e`). Its steps A1–A12 are §5.9. It replaced #871: rebased onto master after P5
  merged, it went out under a new branch name rather than by a force-push.
- **P5, projects and links**, on `feat/851-mercator-pcb-p5`, rebased onto master after P4 merged (`98d156084`). Its steps J1–J9
  are §5.8.
  - **P5's progress (§5.8):** J1–J8 are written, with the decisions in §5.8, "P5's decisions". J1–J3 and J4 came from two agents;
    J5–J7 from the main thread: `snap/document-link-commands.ts` (XREF, TIE), `snap/link-shapes.ts` (OUTLINE's Drawing option),
    `worker/reference-links.ts` and `worker/document-links.ts` (the worker's side), and `viewer/links/` (the page's side: updates, the
    picker, the Links window, the question before an output). Next: the gates' results, J9's hand check, then P5's pull request.
- **P4, manufacturing and the MVP live**, on `feat/851-mercator-pcb-p4`, rebased onto master after P3 merged (`530e74fc8`).
  Its steps F1–F10 are §5.7. P0 merged as #864, P1 as #866, P2 as #867, P3 as #868 (the owner, 2026-12-17: a pull request per
  stage, each squashed into master).
  - **P4's progress (§5.7):** F1–F10 are written and the hand check is done. It found that a placed part lost its attributes on a
    reload (every part since P2, every INSERT with attributes since #852), fixed in `numberInsert` and the PCB followers (§5.7,
    "The hand check"). Next: P4's pull request, then P5.
- **P3, the board kept in step**, on `feat/851-mercator-pcb-p3`, rebased onto master after P2 merged (`8eb243ab0`). Its steps
  B1–B11 are §5.6.
  - **P3's progress (§5.6):** B1–B9 are written; the decisions taken while writing them are in §5.6, "P3's decisions".
    - B1, B2: the stack and the outline, the live sync, FREEZE, PLACEBOARD and the Board window, as before.
    - B3: `worker/pcb-probe.ts` (`pcbProbe`), drawn by `viewer/pcb/pcb-board-overlay.ts` in each pane's overlay.
    - B4: FLIP (`worker/pcb-board-edits.ts`), and the ratsnest from the board's connectivity (`worker/pcb-board-view.ts`).
    - B5: ROUTE and DRAG in `snap/pcb-route.ts`, over B5's router kernel. Drag p95 fixed: walkaround drag 9.4 ms, shove drag 13.1 ms,
      shove nudge 11.1 ms, through a bus 11.7 ms (the agent's benchmark, on a loaded machine). **Open:** the 16-track bus cascade
      (the walk goes the long way round nested hulls; the second pushed track grows 44 mm; the fix is likely in `walkCore`, stopping
      the boundary walk at the exit point) and the zero-margin neck. The fuzz is unchanged: 776 of 960 routed, 0 clearance faults.
    - B6: ZONE with its dialog, the fill cached per zone (`PourCache`) and drawn by the page; `holeFreePieces` cuts a fill with holes
      into solid pieces for DRC. The 100 × 100 mm benchmark's 627–773 ms (a loaded machine) is still to measure idle.
    - B7: DRC with ERC in the Checks window; RULES' dialog with the fabs' dated presets (`snap/pcb-rules.ts`), the net classes and
      which nets are in them, and "Save as my preset" in the user's settings (`MercatorUserSettings.PcbPresets`, D13).
    - B8: HOLE, a loose non-plated pad on the outline layer.
    - B9: the board's grid (50 mil, presets 25/10/5/1 mil and 0.1/0.05 mm) and the design's display unit (mm, mil or in), both
      stored in `PcbDesign` and set in the Board window; `mil` joined core's units, outside the surveyors' list.
    - B10, the hand check (2026-12-17), in the running app on desktop and at 390 × 844: it found three defects, fixed (§5.6,
      "P3's decisions"). B11's gates are run; the E2E runs first on CI.
  Everything below this line is P0's record.
- P0's branch was `feat/851-mercator-pcb`, from master `0d755a5ce` (2026-12-16).
- **Done:** research (§2), this PRD, and the grill (§4.1).
- **Terms:**
  - a **PCB design** is the one document holding a design's schematic sheets and its board (D4);
  - a **Project** is the .sln-like grouping of documents of any kind (D21).

  §3's early proposals and §4's question table say "PCB project" for the PCB design; they are kept as written.
- **P0, merged as #864.** State in §5.1.
  - **Done:**
    - S1: the model, drawing, storage, transforms, and the kernel tools' PCB side;
    - S2: the reading, and undo across owners by a test;
    - S3: connectivity, met;
    - S12: a part's cost, missed as documents, so the built-in packs become static files (D6 revised);
    - S4: precision, met. Integer 1 nm for pours and DRC, coordinates rounded to 1 nm on write, a DRC epsilon of 1e-7 mm on f64;
    - S5: pours, missed. An edit refills only the zones it meets, debounced, with the old fill shown meanwhile (D12 revised);
    - S6: the router, merged into this branch. Walkaround is met, and shove is met but for two pushes into a dense bus, which P3
      fixes (D14 holds).
  - **Foundations done (§5.3):** F1–F8 are written, synchronized and tested:
    - Spark's `rights` on program units;
    - the PCB kinds, actions, lists and menu;
    - `PcbComponent`;
    - the folder scope;
    - the guard by document kind, which closes S1's open item.
    The tests ran once, all green:

    | Suite | Result |
    |---|---|
    | Spark, program units | 41 |
    | Mercator: drawings, folders, components, access | 82 |
    | Libraries: core, snap, pcb (with `tsc`) | green |
    | The app's tool spec, through Nx | green |
  - **Polyglot wishes:** filed as one issue, MintPlayer/MintPlayer.Polyglot#111 (owner, 2026-12-16). Two of §5.2's eleven were
    our own gaps and were dropped. Two were merged. §5.2 says which.
  - **S2's browser checks:** the three-pane frame time was measured, and D25 was checked in the running app. The in-app checks on
    real sheets move to P2 and P3 (§5.1, S2).
  - **The app compiled cleanly in the host's dev server.** The one warning (NG8102) is ng-spark's language selector, from before
    this work.
  - **The spikes' agents are done.** Their notes are in the scratchpad's `pcb-research/`, and their results in §5.1.
  - **Next:** P0's pull request goes ready for review. P1, the library, starts on its own branch once P0 is merged.
- The research notes in the session's scratchpad are summarised in §2, with their sources. Nothing else from them is needed.

## 1. Goal, in the owner's words

- Issue #851, "Support PCB drawing" (no body).
- 2026-12-16: "Do you think we can add a seperate program-unit to the mercator app to let users design their PCB's? More or less like
  Eagle or Ultiboard, but without any simulation stuff (so excl MultiSim) - So now we have a "drawings" and "code libraries" program unit,
  the PCB stuff would become a third program unit where users can draw electrical schemes, add custom pcb components (through-hole <>
  smd), which carry a symbol and a footprint design, external connections for the "wires", ..."
- 2026-12-16: "The scope can be really wide, and include at least the schema drawing + conversion/synchronization to the PCB layout +
  silkscreen stuff, ..., ..."
- 2026-12-16: "I think we should be able to reuse the CAD editor we already have, and perhaps a form of rasterization/snap-to-grid feat"
- 2026-12-16: "For example we could have these program units:
  - Drawings
    - My drawings
    - Code libraries
  - PCB
    - schema symbols
    - Footprints
    - Componets => A component could eg have a schema-symbol, footprint, ..."
- 2026-12-16: "Launch a team to investigate, then create a new PRD/Plan file, which may include several spikes."

So a user can do the following in Mercator, with the editor they already know:

- draw the parts they need: a schematic symbol, a footprint with through-hole or SMD pads, and a component that ties the two together;
- draw a schematic from those parts, with wires between the pins ("external connections for the wires");
- turn the schematic into a board, kept in step with it;
- route the board, add the silkscreen, and get the files a fab needs to make it.

There was no simulation in this plan. It came later, with a plan of its own: [mercator_simulation_PRD.md](mercator_simulation_PRD.md).

"Rasterization" is read as the Dutch *raster*, a grid: snapping to a grid in mm or mil (D10). A bitmap raster is not meant. **[confirm
in the grill]**

## 2. What exists

### 2.1 Mercator's editor and libraries (what a PCB unit reuses)

All paths are relative to the repository. "Reuse" means the code serves PCB work unchanged, or with the extension named.

| Need | What Mercator has | Fit |
|---|---|---|
| Tools | One command registry: id, group, aliases (`libs/mercator/core/src/commands.ts:1-50`, D30). Groups are a closed union (`:8`). | As is. A `pcb` group is one more member. |
| Object snaps | A Flatbush snap index: endpoint, midpoint, centre, node, insertion, intersection, perpendicular, tangent, nearest (`libs/mercator/snap/src/snap-index.ts`). | Pin ends and pad centres snap as endpoints and insertions, for free. |
| Grid, ortho, polar | F7 grid, F8 ortho, F10 polar (step 45°), `gridSpacing` and `snapSpacing` (`apps/Mercator/Mercator/ClientApp/src/app/viewer/drafting-aids.ts:27-28,70-71`). | Extend: one global number in drawing units today. It needs mm/mil presets, a grid per pane kind, and snap forced for pins (D10). |
| Symbol and footprint instances | Blocks, INSERT, attribute definitions (`snap/src/block-commands.ts`, `attributes.ts`). | Extend: an INSERT with attributes is an instance with its designator and value. Blocks have no pin or pad. |
| Layers | Per-layer colour and mode (edit, snap, frozen, hidden) in a texture the shaders read (`libs/mercator/render/src/layers.ts`). | As is for copper, silk, mask and outline. A layer needs a board *role* (D9). |
| Fills | Hatch with earcut triangulation (`render/src/hatch.ts`). | As is for pours and pads; earcut takes holes. |
| Polygon booleans and offset | `clipper2-ts` 3.0.0, BSL-1.0 (`libs/mercator/core/package.json:22`), used by `core/src/offset.ts`. | As is for pours, clearances and mask expansion. The scale needs a spike (S4): D17 uses 0.1 mm for surveys. |
| Follow-the-boundary | Associative hatches follow their boundary (`snap/src/associativity.ts`). | The pattern for wires that follow a moved pin, and for a pour that follows its outline. |
| Panes | A dock pane per sketch (layout) over one drawing session (`ClientApp/src/app/editor/sketch-panes.ts`, PRD §5.56). | The natural home for schematic sheets and the board, side by side (D4). |
| Small drawings for library items | `DrawingKind = 'Drawing' \| 'StyleDrawing'` (`ClientApp/src/app/viewer/style-protocol.ts:10`), the server's `EMercatorDrawingKind` (`apps/Mercator/Mercator.Library/LookupReferences/MercatorDrawingKind.cs:6`). Point symbols, line styles and patterns are edited as small drawings in the same viewer and written back as block records. | The precedent for the symbol and footprint editors (D6). |
| Non-DWG data in the model | #850 D15: an animation is "a typed member of the entity in the model Mercator holds", not XDATA (`docs/mercator_image_icon_export_PRD.md:180-190`; `libs/mercator/cad/src/animation*.ts`). | The precedent for nets, pads and rules (D3). |
| Plot | PDF, SVG and PNG from the display list (`libs/mercator/plot`). | Schematic prints and layer drawings. There is no Gerber. |
| Constraint solver | `libs/node_packages/constraint-solver`, brought to master by #850 (its D20). | Optional, for parametric symbols. |
| Touch | Gestures, aim, the loupe (§5.29), and the dock's phone layout (#863). | Unproven for dense boards (S10). |

**Missing:**

- **Schematic and board:**
  - a net model and ERC;
  - the ratsnest, live sync and cross-probing;
  - pins, pads and pad stacks;
  - vias and drills, an interactive router and DRC;
  - Gerber, Excellon, BOM and pick-and-place output.
- **Block editing:** there is no block edit in place (no BEDIT/REFEDIT). A block is redefined through `block-commands`, or round-tripped as a small drawing, as styles are.

### 2.2 Mercator's document kinds (server side)

- **A drawing** is metadata plus content outside the Spark model.
  - The metadata is the Spark persistent object `Drawing : IAuditable`, with `Kind`, `ContentBytes` and `FolderId`
    (`apps/Mercator/Mercator.Library/Entities/Drawing.cs:25-60`). The content is `DrawingContent`, chunks, cells, rasters and imports
    (`DrawingContent.cs`).
  - The server never parses a record (D32).
  - Edits arrive as operations at a version, through PATCH, with 409 on a stale version. Editing holds a lease, viewers follow over a
    live WebSocket, and snapshots are kept (`apps/Mercator/Mercator/Endpoints/MercatorEndpoints.cs`).
  - The lease is keyed by a string, not tied to a drawing (`Services/DrawingLeases.cs:32`). Snapshots are registered once, for
    `/api/mercator/drawings` (`Program.cs:94-98`), behind `IEditorSnapshotContent`
    (`libs/editor_hosting/MintPlayer.Spark.EditorHosting/Interfaces.cs:10`).
- **A code library** is one ordinary Spark document with embedded rows (`Mercator.Library/Entities/CodeLibrary.cs`).
  - It has no content documents, no PATCH and no lease.
  - It has a count quota of 50 (`Services/MercatorQuotas.cs:22`).
  - It has an own-or-system row filter, `IBeforeSave` checks, a copy action and seeded starters.
  - "A drawing keeps the rows it used (D16), so a change here never changes a finished drawing" (`CodeLibrary.cs:12-13`).
- **Quotas:**
  - 100 drawings, 200 folders, 50 code libraries and 500 MB of storage (`MercatorQuotas.cs:11-28`).
  - Bytes are summed per owner by the `Storage_ByOwner` view, which concatenates drawings, snapshots, files and assets
    (`Indexes/Storage_ByOwner.cs:26-34`). New heavy content that is not added there escapes the quota.
- **Access** goes through one class, `Services/MercatorAccess.cs`. A test forbids reading `CreatedBy` anywhere else. Another account's
  document answers 404, never 403.
- **Folders** belong to drawings only (`Drawing.FolderId`, `Drawing.cs:59`).
- **What a new kind touches:**
  - the entity and its `MercatorContext` query;
  - the model JSON, from `--spark-synchronize-model`, never edited by hand;
  - the actions class (row filter, `My_*` query, before-save, quota notice) and a service;
  - `programUnits.json` and the translations in EN, FR and NL;
  - `security.json`, then the security verify and its baseline;
  - the quota and `Storage_ByOwner`;
  - account deletion and personal data (`Services/MercatorAccountHooks.cs`, one contributor per kind);
  - the route snapshot and `CsrfSurfaceTests` when there are endpoints;
  - the layering goldens when the translations change;
  - store-neutral tests.

### 2.3 The tools users know

Sources were fetched on 2026-12-16. **[U]** marks what was not checked against a source.

- **EAGLE** (Autodesk) reached end of life on 7 June 2026; Fusion Electronics replaces it
  (https://autodesk.com/eagleannouncement). Its users praise its model: symbol, package and device, with the schematic and the board
  always consistent. Many of them are moving to KiCad, and the `.lbr`, `.sch` and `.brd` files stay behind.
- **NI Ultiboard** is the layout half of the NI Circuit Design Suite (Multisim does the simulation), on desktop Windows. Multisim Live,
  the browser version, ends on 15 September 2026
  (https://support.digilent.com/hc/en-us/articles/41178584173979-Multisim-Live-EOL-Letter). What Ultiboard offers alone is the owner's
  baseline: a netlist-driven layout, a ratsnest, rules, pours and Gerber output.
- **KiCad** reached 10.0.0 on 20 March 2026 (https://www.kicad.org/blog/2026/03/Version-10.0.0-Released/). It is the most capable
  free tool. Its weak points: the schematic and the board are two documents with an explicit "Update PCB from schematic" step, and a
  footprint is linked to a symbol by a name string.
- **LibrePCB** keeps one project consistent, without a netlist step. Its library has five element kinds linked by UUID, and the
  pin-to-pad map lives in the *device*, so one symbol serves many packages (https://librepcb.org/features/library-concept/).
  **Horizon EDA** does the same with its *part* (https://docs.horizon-eda.org/en/latest/pool-elements.html).
- **EasyEDA** (Std in maintenance, Pro current) is the only browser-native competitor. Its strength is LCSC/JLCPCB sourcing; its users
  complain of cloud lock-in and uneven community parts.
- **Fritzing** shows the failure mode: wires join pin to pin, with no real nets.

What users praise across these tools, and what this PRD copies:

- wires that stretch when a part moves (rubber-banding), and automatic junctions;
- cross-probing between the schematic and the board;
- a grid in mm or mil per document, with pad snapping for SMD parts that sit off the grid;
- a footprint wizard for the standard families;
- ERC and DRC with a list of markers you can walk through;
- fab presets for track width, clearance and drill.

### 2.4 Formats, licences and libraries

| Item | Licence or status | Use |
|---|---|---|
| Gerber X2 (Ucamco spec 2024.05, free PDF, https://www.ucamco.com/en/gerber) | free to implement **[U: no implementer terms found]** | **Write** X2, format 4.6 mm (1 nm, so an integer nanometre writes exactly). X3 later. |
| Gerber job file (`.gbrjob`, JSON schema published) | as above | Write. |
| Excellon / XNC drill | de facto, no known restriction | **Write**, with plated (PTH) and non-plated (NPTH) holes in separate files. |
| JLCPCB BOM and pick-and-place (https://jlcpcb.com/help/article/46-pick-place-file-for-pcb-assembly) | vendor convention | Write. Pick-and-place columns: Designator, Mid X, Mid Y, Layer, Rotation (mm, counter-clockwise positive). BOM columns: Comment, Designator, Footprint, LCSC Part #. A per-footprint rotation offset is a known pain point. |
| IPC-2581 (free PDF, open XML schema) | implementable; the consortium's validator may not be shipped | Later, export only. |
| ODB++ (Siemens) | terms for implementers not found | No. |
| IPC-D-356 netlist | paid IPC spec, widely reimplemented | Later, optional. |
| KiCad formats (https://dev-docs.kicad.org/en/file-formats/) | KiCad's code is GPL-3: write a clean-room reader from the docs, port nothing | Later: import and export. |
| KiCad libraries (https://kicad.org/libraries/license/) | CC-BY-SA 4.0 with the KiCad Libraries Exception. Designs that use them are free of obligations, but redistributing the collection is not covered. | Do not ship them; a user imports them (D8). |
| EAGLE XML (`.lbr`, `.sch`, `.brd`) | DTD licence not found **[U]** | Later: import, built from the files' structure. |
| EasyEDA JSON | terms restrict it; undocumented | Later, maybe: a user's own files only. |
| IPC-7351 land patterns | paid standard; the fillet formulas are public in secondary sources | Our own footprint generators (D7); no IPC tables copied. |
| Freerouting (autorouter) | GPL-3.0; a Docker image and an API exist | An opt-in external service only, never in Mercator's image (Q10). Bridge: Specctra DSN out, SES in, our own code. |
| `clipper2-ts` / `clipper2-wasm` | BSL-1.0 | Already a dependency (TS). WASM if S5 needs the speed. |
| `delaunator` | ISC **[U]** | Ratsnest: a minimum spanning tree over Delaunay edges. |
| `@tracespace/parser` | MIT | A test-side reader for our own Gerber output (S7). |
| `occt-import-js` (STEP) | LGPL-2.1 | No (D1). 3D models come as glTF or OBJ. |
| `three.js` | MIT **[U]** | Optional, for the 3D view. |

Precision: integer nanometres represent every value exactly in a JS `Number`, but a cross product of two board-size nm values
(about 4·10¹⁸) passes 2⁵³. `clipper2-ts` falls back to `BigInt` for wide products (seen in its bundle). S4 measures what that costs.

### 2.5 Mercator decisions that bind this work

From `docs/mercator_PRD.md` §4 (line numbers there) and the #850 PRD:

- **D1, licences (l.190):** permissive dependencies only. GPL is allowed solely as a separate test tool on CI. That rules out bundling KiCad
  code, KiCad's libraries as shipped data, Freerouting and OCCT.
- **D2 (l.191):** one pull request per stage, for Mercator; the owner lifted the one-PR rule for this app.
- **D5 (l.194):** full editing on desktop, tablet and phone, online only. That covers routing by touch.
- **D6:** NL, FR and EN.
- **D7:** our own engine in framework-free TS libraries.
- **D9 (l.198):** DWG and DXF go through our own library, written in Polyglot. Import and export run in the browser (Q21).
- **D12 and D4:** every edit is a command whose operations have inverses. One editor holds the lease, and viewers follow live.
- **D16–D18:** WebGL2 rendering, a frame gate at 100k entities (Q25), and snapping under 4 ms p95.
- **D17:** our own geometry kernel, with Clipper2 for area booleans.
- **D25:** milestones end type-checked and demoable, and the tests run once.
- **D26:** documents are private to their owner. Sharing is #849.
- **D29:** quotas.
- **D30 (l.218):** one command registry, shown three ways.
- **D31:** lab pages exist in dev builds only.
- **D32 (l.221):** Mercator's model is the CAD library's `CadDocument`.
- **D33 (l.222):** no size cap; memory follows the view.
- **#850 D15:** "Mercator shouldn't be dwg-centric". Non-DWG content is Mercator's own typed data, not XDATA (16 KB cap).
- **Production:** Mercator is production. The app is store-neutral, and stored classes are never renamed.

## 3. The design (decided in the grill, §4.1; "owner" marks the owner's answers)

- **D1 (owner, grill Q2, Q15 and the unit layout, 2026-12-16): the menu has three groups: Projects, Drawings, PCB.**
  - **The groups and their units:**

    | Group (EN / NL / FR) | Units (EN / NL / FR) | Icon |
    |---|---|---|
    | Projects / Projecten / Projets | My projects / Mijn projecten / Mes projets (D21) | `bi-collection` |
    | Drawings (as today) | My drawings, Code libraries, Reports (admins) | as today |
    | PCB / Printplaten / Circuits imprimés | PCB designs / PCB-ontwerpen / Conceptions PCB · Components / Componenten / Composants · Schematic symbols / Schemasymbolen / Symboles schématiques · Footprints / Footprints / Empreintes | `bi-cpu` |

    The owner translated the PCB group's name (Q15's B). The NL and FR words are Claude's proposal; the owner corrects them in P0.
  - **Order:** within PCB, the units follow D17.
  - **Folders:** PCB designs have their own folder tree; a folder is scoped to Drawings or PCB. My drawings shows neither designs nor
    parts.
  - **Queries:** each unit is a `My_*` query with its own alias (`my-projects`, `my-pcb-designs`, `my-components`, `my-symbols`,
    `my-footprints`).
  - The list below is the original proposal.
  - Group "Drawings": My drawings, Code libraries (and Reports, for admins), as today.
  - Group "PCB":
    - **PCB projects** (now PCB designs, D21): not in the owner's list, so Q2 asks;
    - **Schematic symbols**;
    - **Footprints**;
    - **Components**.
- **D2 (proposal): the library model is LibrePCB's, flattened to the owner's three kinds.**
  - **A symbol** holds its graphics and its pins. A pin has a number, name, electrical type, length, orientation and whether its name and
    number show. ERC reads the electrical types (D13).
  - **A footprint** holds:
    - **pads**: through-hole (drill, plated or not, slots later) or SMD;
    - **pad shapes**: round, rectangle, rounded rectangle, oblong, octagon, or a custom polygon;
    - **a pad stack** per copper layer, with solder mask and paste expansion;
    - **graphics**: silkscreen, fabrication outline, courtyard, a pin-1 marker, and designator and value placeholders;
    - **a 3D model link**, later.
  - **A component** ties them together:
    - **gates**: one or more symbols, so multi-unit parts work in the model from day one;
    - **footprint variants**: one or more footprints, each with its own **pin-to-pad map**. Several pads may join one pin, as on GND.
    - **fields**: prefix (R, C, U, J), default value, description, manufacturer, MPN, datasheet, supplier part (LCSC #), a
      pick-and-place rotation offset, and DNP/exclude-from-BOM.
  - References between them are by id (UUID-like Spark ids), never by name, so a rename never breaks a link (KiCad's weak point).
  - The pin-to-pad map lives in the component, not the symbol or the footprint, so one symbol serves many packages.
- **D3 (owner, grill Q3, 2026-12-16; S1 proves it): PCB data is Mercator's own typed data, inside Mercator's model, isolated.** This
  follows #850 D15 for animations.
  - **Isolation:**
    - the PCB types are a module of their own in the model;
    - only the PCB document kinds (project, symbol, footprint) may hold them, so a survey drawing never sees a pad;
    - generic commands that could break a PCB rule (explode, fillet, scale) either keep the PCB data or refuse on PCB shapes, inside
      PCB documents only. S1 lists which command does which.
  - **The rule:**
    - What *is* CAD geometry stays a CAD entity, carrying a typed PCB member:
      - a track is a polyline with a width and a net;
      - a board outline is a closed polyline with the outline role;
      - silkscreen is lines, arcs and text on a silk layer;
      - a pour is a hatch with a net and its fill rules;
      - a placed part is an INSERT with a component member.
    - What has no CAD counterpart becomes a Mercator object type: pads and pad stacks, vias, pins, nets, net classes, design rules and
      the layer stack.
  - **Why:**
    - The editor, its worker, render, snaps, grips, modify commands, undo, the lease, live viewers, cells, snapshots and quotas all work
      on `CadDocument` records (D32). The owner asked to reuse the editor, and this keeps every piece of it.
    - The data is still Mercator's own, not DWG constructs, so "Mercator shouldn't be dwg-centric" holds.
    - The DXF and DWG writers put the PCB members out as Mercator's own data, which AutoCAD keeps (as #850 does). Gerber and the rest
      are written from the typed data.
  - *Rejected:*
    - XDATA as the model (DWG-centric, 16 KB cap).
    - A separate typed JSON model with its own content API and an adapter to the renderer. That model is domain-pure, but it rebuilds
      the operations, lease, live, snapshots, quotas and editor adapters that the drawing pipeline already has. It stays the fallback if
      S1 is a no-go.
  - **Confirmed by S1 (2026-12-16, §5.1):** a go. The PCB members ride the records, undo, cells, render, snaps and DXF/DWG
    XRecords, and the fallback is not needed.
    - The guard by document kind is F7: a per-command `pcb` use, refused on the page and in the worker.
    - Each PCB shape is guarded in `like()` and `transformEntity` as P1–P3 add them.
- **D4 (owner, grill Q4, 2026-12-16; S2 decides how sheets are held): one project is one document, kept consistent: the EAGLE and
  LibrePCB model, not KiCad's, with a Freeze switch.**
  - Extended on 2026-12-19, not built yet: several implementations with several boards in that one document (D1 and D42 of `docs/mercator_multi_board_PRD.md`).
  - **Freeze** (the owner's): it stops the sync for a while.
    - **While frozen:** the board keeps its own netlist, and both panes show a banner with the number of changes waiting. Back
      annotation waits too.
    - **On unfreeze:** the changes are listed and applied as one undo step.
    - The frozen state is saved with the document.
  - **The document:** a PCB design (renamed from "PCB project", D21) is a `Drawing` of a new kind, `PcbDesign`. It holds every schematic sheet, the board, one netlist
    and the project's copies of its parts (D5).
  - **Panes:**
    - each sheet and the board is a pane of the dock, over one session (sketch panes);
    - a schematic and its board are open side by side;
    - selecting a part or net in one highlights it in the other (cross-probing).
  - **Live sync:**
    - an edit to the schematic reaches the board at once;
    - a new part waits in an "unplaced" tray;
    - a deleted part leaves the board;
    - a changed net redraws the ratsnest.
  - **One undo ledger** covers the whole project, so a schematic edit and its board effect are one step. There is no "Update PCB" dialog
    and no netlist drift.
  - **Back annotation** (pin and gate swaps made on the board) writes to the schematic in the same step, and comes with multi-unit parts
    (P6).
  - S2 decides how a sheet is held: as a paper-space layout (a sheet has a size and a title block, and the plot path comes free) or as a
    block record. The board is model space, in mm.
  - **Settled by S2 (2026-12-16, §5.1):** a sheet is a paper-space layout, and the board is model space, in mm.
    - Panes, the one session and the one undo history already exist (sketch panes).
    - A test proves that one command across two owners undoes at once.
    - Three panes cost 2.75 ms a frame in Chromium when they share one screen.
    - The sync runs in the worker, inside the user's command (D84 binds a command to one sketch).
- **D5 (owner, grill Q7, 2026-12-16: "that's how ultiboard does it"): a project keeps copies of the parts it uses, as a drawing keeps
  its code rows (code library D16).**
  - Anything that loses its connection after an update or a sync is drawn **red** until it is fixed, as in Ultiboard: a pad without a
    pin, a track on a pad of another net, a dangling track. Each is also a DRC marker.
  - On open, a notice says how many parts have newer library versions.
  - A part edited inside the project is marked "changed locally"; "Save to library" brings the change back, and closing the project
    reminds the user of unsaved local changes.
  - Placing a component copies it into the project, with its symbol and footprint, the library id and a revision.
  - A library change never moves a finished board.
  - "Update from library" shows what changed and applies it as one undoable step.
  - Deleting a library part never breaks a project.
- **D6 (proposal; S12 checks the cost): one document per symbol, per footprint and per component, grouped by a library name.**
  - **Revised by S12 (2026-12-16, §5.1):**
    - the built-in packs are static, read-only files, not documents;
    - a user's own parts and a design's copies are documents, as below, on a minimal template;
    - parts get their own quota.
  - **Symbols and footprints** are `Drawing` kinds (`PcbSymbol`, `PcbFootprint`), edited in the same editor:
    - each has its own tool set: pins on a 50/100 mil grid for symbols, pads on a mm grid for footprints;
    - this is the StyleDrawing precedent.
  - **A component** is an ordinary Spark document, like a code library, edited as a form:
    - a gate list and a footprint list;
    - a pin-to-pad table with a symbol preview and a footprint preview side by side;
    - "auto-map by number".
  - A `Library` text attribute groups parts in the lists, as a style item's `group$name` does. A library is not a document of its own:
    a part list stays flat, searchable and referenceable by id.
  - *Rejected:* library documents that hold many parts, as KiCad's `.kicad_sym` does. The units would then list libraries, not parts, and
    every reference would need a (library, name) pair.
- **D7 (owner, grill, 2026-12-16: "Open-source footprints have priority, for the other missing footprints we can take a look at the
  datasheets"): open-source parts first, our own from datasheets for the gaps.**
  - **The order:** LibrePCB's parts first, then KiCad's (D8). A gap check after both imports lists the families that are still
    missing.
  - **The gaps:** Claude writes those packages' dimension tables from datasheets and JEDEC outlines, with the source cited per package,
    and the wizard generates the footprints and a simple 3D body (body and leads) from them. The standard families come first, and the
    manufacturer-specific connectors after them.
  - **Why this is allowed:** a package's dimensions are facts. Only the files carry a licence, and no file is copied.
  - **Consistency:** LibrePCB, KiCad and our own parts follow different conventions, so the importers' normalisation (grid, text
    placeholders, layer roles) keeps them consistent.
  - The wizard and its formulas below stay as written; the starter list below is what the gap check works through.
  - **The wizard** covers:
    - chip R, C, L and LED, with 0402–1206 presets;
    - SOT-23 and SOT-223;
    - SOIC, SSOP and TSSOP;
    - QFP and QFN;
    - DIP and SIP;
    - pin headers 1×N and 2×N;
    - TO-92 and TO-220;
    - screw terminals.
  - The wizard computes pads from the datasheet's body, lead and pitch dimensions with the public fillet formulas (toe, heel and side,
    three densities). It uses IPC-7351's naming, but copies no IPC tables.
  - **The starter parts** are system-owned, like the code library starters: R, C, LED, diode, crystal, headers, JST, a voltage
    regulator, an op-amp and a few MCU packages. They come from the wizard, and their symbols are drawn by us.
- **D8 (owner, grill Q8+Q9, 2026-12-16: "B and C together"; revises the proposal below): LibrePCB's and KiCad's libraries are both
  built in.**
  - **LibrePCB's official libraries** are CC0-1.0 (https://librepcb.org/license/): no conditions attached.
  - **KiCad's libraries** are CC-BY-SA 4.0 with the KiCad Libraries Exception, shipped as a labelled pack:
    - designs made with them are free;
    - Mercator's converted copy is offered under CC-BY-SA 4.0 with attribution, in About and on each part;
    - a part derived from one stays CC-BY-SA if it is ever shared (#849).
  - **D1 gets an exception, for data only** (the owner): a share-alike data collection may be shipped, labelled, and never mixed into
    the code.
  - **Every part carries a source and licence tag** (Mercator, LibrePCB, KiCad, own), set by the importer and kept through every copy
    and edit.
  - **The importers come in P1:** LibrePCB's format (S13) and KiCad's (S11). The KiCad importer also gives users "import my own KiCad
    parts".
  - **Overlap:** where both libraries hold the same part, search shows both with their source.
  - The text below is the original proposal, kept for the record.
  - KiCad's libraries are CC-BY-SA: designs that use them are free, but shipping the collection is not, which conflicts with D1's
    permissive-only shipped data.
  - SnapEDA, Ultra Librarian and LCSC have terms of their own.
  - So users import parts they downloaded themselves (KiCad `.kicad_mod`/`.kicad_sym`, EAGLE `.lbr`; P6), and Mercator never mirrors
    them.
- **D9 (owner, grill Q11, 2026-12-16: "A - but perhaps C in the future"): the layer stack is in the model with N copper layers from
  day one.**
  - **P3:** the 1/2/4/6 presets and a simple layer stack (board thickness, copper weight per layer, surface finish), which feeds the
    `.gbrjob`.
  - **P6:** blind, buried and micro vias, and the full stack-up editor (materials, dielectric thickness, impedance): the owner's
    "C in the future".
  - Each layer has a role:
    - copper (top, inner *n*, bottom);
    - silkscreen, solder mask, paste and fabrication (top and bottom);
    - courtyard, board outline, keep-out, and user layers.
  - Presets give 1, 2, 4 and 6 copper layers from P3. Blind and buried vias come in P6.
  - A footprint flipped to the bottom swaps its layers by role and mirrors.
- **D10 (owner, grill Q13 and Q19, 2026-12-16: "50 mils default for snap-grid - allow the users to switch between units for the
  board and layout-grid seperately"): grids per pane kind, a 50 mil default, and separate display and grid units.**
  - **Raster:** the owner's "rasterization" is this grid and nothing else.
  - **The default:** a 50 mil snap grid on the schematic and on the board. Pins always snap to the schematic grid, so imported
    KiCad (50 mil) and LibrePCB (2.54 mm) symbols connect.
  - **Finer presets for routing:** 25, 10, 5 and 1 mil, or 0.1 and 0.05 mm.
  - **Two separate settings:** the display unit (mm, mil, inch) and the grid unit. A user can route on a 50 mil grid and read mm.
  - **Exact values:** a value typed in one unit shows in that unit, so a 6 mil rule never reads as 6.0000 mil next to rounded mm.
  - The rest below stands where it does not contradict this.
  - **Units:**
    - the schematic and symbols use a mil grid (50 and 100 mil);
    - the board and footprints use mm (0.05, 0.1, 0.25, 0.5 and 1.27 mm), with mil as a display choice.
  - **Snapping:**
    - pins always snap to their grid;
    - pad centres and edges snap off the grid;
    - a modifier holds the grid off.
  - **Storage:** coordinates stay doubles in the document's unit (mm) and are rounded to 1 nm at output. DRC runs on integers at the
    scale S4 picks.
- **D11 (proposal; S3 decides the shape): connectivity is an incremental engine in a new framework-free library, `libs/mercator/pcb`
  (`@mintplayer/mercator-pcb`).**
  - The schematic netlist: union-find over wire ends, junctions, labels, power symbols and pins.
  - Board connectivity: tracks, vias, pads and pours by layer, for unrouted nets and shorts.
  - The ratsnest: a minimum spanning tree per net over Delaunay edges.
  - The engine runs in the view worker. It is pure TypeScript, tested with vitest, and has no Angular dependency, so it is versioned on its
    own.
- **D12 (proposal; S5 decides the numbers): pours are derived, never stored.**
  - The worker fills a zone from its outline, net, clearance, thermal relief, minimum width, island removal and priority, using Clipper2.
  - It fills again after each edit, debounced while dragging, and once more before every export.
  - This removes the "forgot to refill" trap that KiCad users know. The stored zone is its outline and rules.
  - **Revised by S5 (2026-12-16, §5.1):** a whole fill takes 250–440 ms for a 100 × 100 mm zone, and the < 100 ms target is
    missed. So:
    - an edit refills only the zones whose bounds it meets, debounced, in the worker;
    - the old fill stays on screen while a drag runs and until the refill lands;
    - the fill keeps KiCad's order, which is the one that holds the clearance;
    - the fill before checks and export is complete and blocking.
    - clipper2-wasm is 1.4–1.9× faster. It is kept in reserve for P3, because its points are BigInt and its handles must be
      freed by hand.
- **D11, revised by S3 (2026-12-16, §5.1):** the engine is written in Polyglot (D16) and runs as its TypeScript output in the
  worker. It is a uniform grid plus a list of large items, with union by size, and a split by a lockstep multi-front search.
  The ratsnest is Prim's tree per net, O(n²), which is fine at a net's size. Delaunay is not needed.
- **D13 (owner on the fab presets, grill Q16, 2026-12-16): ERC and DRC are commands with a marker window, and the fab presets are
  JLCPCB, PCBWay, Eurocircuits and Aisler.**
  - **Changed by the owner on 2026-12-20** (`docs/mercator_multi_board_PRD.md` D50, M8): the Checks window fills itself, once the user stops changing the
    board, and has no button to run the checks any more.
  - **Your own presets:** "Save as my preset" keeps a design's rules in the user's settings.
  - **Dating:** every preset carries the date it was checked, shown with the DRC result. A preset older than a year asks to be checked
    again, which is our upkeep.
  - **Link conflicts:** the DRC also lists the enclosure link's conflicts (D22).
  - **ERC checks:**
    - unconnected pins, unless flagged no-connect;
    - pin-type conflicts, from a matrix;
    - an undriven power input;
    - duplicate designators;
    - a component without a footprint;
    - a label that occurs only once.
  - **DRC checks:**
    - clearance, track width, drill, annular ring and hole to hole;
    - copper to edge, silk over a pad, and overlapping courtyards;
    - unrouted nets, shorts and dangling vias.
  - Rules come from net classes and from a fab preset (Q16). The marker list navigates, and a marker can be excluded with a reason.
- **D14 (owner, grill, 2026-12-16): shove from day one, and our own autorouter in Polyglot.**
  - **Shove** is in P3, the first board release (the owner: "should be included from day 1"). S6 sizes it in P0, on Polyglot's
    output and on a real-shaped board (a QFN fan-out with a dense bus), and records the failing cases. It no longer decides whether
    shove ships.
  - **The autorouter** is our own, written in Polyglot (the owner: "Write ourself, in MintPlayer.Polyglot - then anyone can have it
    shipped as c#, typescript, php, ..."), on the same kernel as the interactive router (D16).
    - Its TypeScript output runs in the user's browser, in a worker, so it costs the server nothing.
    - Freerouting is neither hosted nor bridged.
  - The staging below is the original proposal; shove moves from P5 to P3.
  - **P3, the interactive router:**
    - a 45° or 90° posture with a mitred corner;
    - highlight-collisions and walkaround modes;
    - a via on a layer switch;
    - the track width from the net class;
    - drag a track with its neighbours kept.
  - **P5:** our own push-and-shove (KiCad's PNS router is GPL, so it is a reference by concept only), differential pairs and length
    tuning.
  - **The autorouter:** Q10.
- **D15 (Claude's; the enclosure link became D22): manufacturing output is written in the browser, in a worker.** The BOM editor
  (D19) is part of P4.
  - **Files:**
    - Gerber X2, format 4.6 mm, one file per layer;
    - Excellon, as PTH and NPTH files;
    - the `.gbrjob`;
    - BOM and pick-and-place CSVs in JLCPCB's columns.
  - **Packaging:** everything goes into one zip, named the way the fab expects.
  - **Other output:**
    - PDF and SVG of the schematic and of chosen layers, through the plot library;
    - DXF and DWG of the board through the CAD library: outline, copper, silk. This is Mercator's own advantage: a board outline can come
      from a mechanical drawing, and goes back to it.
  - S7 verifies the files with an independent reader on CI and with the owner at a fab's online viewer.
- **D17 (owner, grill, 2026-12-16): the unit order and a "New component" flow.**
  - **The units:** PCB designs, Components, Schematic symbols, Footprints. Components come before symbols and footprints, because a
    component is what a user looks for and places.
  - **The lists:** each shows the user's own parts and Mercator's starters, marked.
  - **"New component" makes all three at once:**
    - pick the package in the footprint wizard (D7);
    - paste or type the pin table: number, name, electrical type;
    - Mercator generates the footprint, a box symbol with the pins on the 100 mil grid (inputs left, outputs right, power top and
      bottom), and the component with its pin-to-pad map filled in.
  - An existing symbol or footprint can be picked instead of generated. The generator never overwrites a symbol the user edited.
- **D18 (owner, grill, 2026-12-16): through-hole or SMD is a property of each pad, not of the part.**
  - **Pad kinds:**
    - plated through-hole, with a round hole or a slot;
    - non-plated hole;
    - SMD;
    - edge connector, for gold fingers;
    - aperture only, a mask or paste opening without copper.
  - **Properties on top of the kind:**
    - castellated: a plated hole cut by the outline;
    - pin in paste: a through-hole pad that also gets paste;
    - several pads may share one number, which makes them one pin.
  - **The footprint's assembly type** is through-hole, SMD, mixed or none. It is derived from the pads and can be overridden.
    Pick-and-place lists the SMD and mixed parts, and the BOM marks the through-hole ones.
  - Mixed parts such as USB-C receptacles, SMD connectors with locating pegs, QFN exposed pads with thermal vias and castellated
    modules are therefore ordinary footprints.
- **D19 (owner, grill Q6, 2026-12-16): parameters live on the placed part, and each placed part picks its footprint.**
  - **Parameters:**
    - A component declares its parameters, each with an optional default. Value is always there; others are added as needed
      (Tolerance, Power, Voltage, MPN, LCSC #).
    - A placed part holds the values. The owner: "So the value is always a parameter on the component instance".
    - The BOM editor sets a parameter for a whole group of placed parts at once (P4).
  - **Footprints:**
    - A component lists the footprints it allows, each with its pin-to-pad map, and one is the default.
    - A placed part picks one: R1 at 0603, R2 at 0805, both of type Resistor.
    - "Other footprint…" adds any footprint whose pad numbers match. It is mapped by number and shown for review, and it goes into the
      project's copy of the component.
  - **Text placeholders:** footprints and symbols carry `{Designator}`, `{Value}` or any declared parameter, on silk or fab layers. A
    placed part can move or hide its texts.
  - **Naming:** starters are named with both sizes, as `R_0603_1608Metric`, because "0603" means 1.6 × 0.8 mm in imperial naming and
    0.6 × 0.3 mm in metric.
  - **Datasheets** are links, not uploaded files.
- **D20 (owner, grill, 2026-12-16: "3D models do seem a really nice-to-have though. We will need the 3d stuff for the point-cloud
  feature too anyway"): the 3D view builds a shared 3D library.**
  - The PCB 3D view comes in P7, a stage of its own (D23), as a nice-to-have. It builds a framework-free 3D library made for boards and for large point sets
    (Mercator Stage 7); whichever comes first builds it.
  - **Models:** glTF and OBJ load natively. STEP comes through `occt-import-js` (LGPL-2.1), loaded on demand as a package of its own
    behind an interface, which D1 allows for LGPL. KiCad's 3D models are STEP and come with its pack.
  - **Our own gap parts** get generated 3D bodies (D7).
- **D16 (owner, grill Q12, 2026-12-16: C): the whole PCB core is written in Polyglot.**
  - **The `.pg` core**, which builds into C# and TypeScript:
    - the model types (which D3 puts in the CAD library, `.pg` already);
    - connectivity and the ratsnest;
    - ERC and DRC;
    - one routing kernel for the interactive router, shove and the autorouter;
    - the footprint wizard;
    - the file formats: Gerber, Excellon, the CSVs, and the KiCad and LibrePCB readers and writers.
  - **Plain TypeScript:** the UI and the rendering. Pours stay on `clipper2-ts` until Clipper2 has a Polyglot port (BSL-1.0 allows
    one).
  - **Where it lives:** `libs/mercator/pcb` in this repository, beside the CAD library, published to NuGet and npm through the existing
    versioning. PHP and Python come when someone needs them.
  - **Polyglot gaps** are filed as issues in the Polyglot repository, as #83 was.
  - The text below is the original proposal.
- **D21 (owner, grill Q20, 2026-12-16): Projects, the .sln of Mercator, and the PCB document is renamed PCB design.**
  - **The owner:** "Similar to how Visual Studio has a SLN file that groups projects, I think we also should have a Project system that
    allows users to add drawings/schemas/pcb-layouts/footprint-libraries/... However it functions properly."
  - **Nothing like it exists yet.** The only grouping in Mercator is the folder tree on My drawings (#819, drawings only).
  - **A project** is a document of its own:
    - it references documents of any kind: drawings, PCB designs, components, symbols, footprints, code libraries;
    - membership is many-to-many: a shared footprint library or a standard enclosure belongs to several projects.
  - **Opening a project** shows:
    - its members by kind;
    - the links between them (an enclosure and its board, the parts a design uses);
    - their conflicts.

    New documents can be made inside it.
  - **Folders stay** for filing. A folder is where a document lives (one place); a project is what a job uses (references).
  - **Deleting** a project never deletes its documents.
  - **When sharing arrives** (#849), sharing a project asks what to do about members the other person can't see.
  - **The rename:** the one document with a design's sheets and board (D4) is a **PCB design** (`PcbDesign`), not a "PCB project",
    so it doesn't clash with Projects.
  - **Stage:** P5.
- **D22 (owner, grill Q17, 2026-12-16: "B would be awesome"): the enclosure link runs both ways, through a generic linked reference.**
  - **Drawing to board:** closed shapes in a drawing (or a DXF/DWG file) become the board's outline, cut-outs, mounting holes or
    keep-out areas. The project keeps a copy with a link and a revision.
  - **Board to drawing:** the drawing gets a read-only **board reference**: the outline, the holes, and the connectors' positions and
    footprint outlines (part heights once the 3D view exists).
  - **Live, with Freeze, like the schematic and the board** (the owner's comparison, D4):
    - with both documents open, a change shows within a second;
    - with one closed, it catches up when it opens, with a notice;
    - the server never reads drawing contents (D32), so the browser does the updating.

    Each side's update is a step in that document's own undo, because they are two documents.
  - **Locked:** board-reference shapes can't be moved, edited or picked as an outline source. The link is two one-way links, never a
    cycle. Each side's Freeze stops only its own incoming updates.
  - **Conflicts** (the owner: shapes that "cause a "conflict" that disallows files to be "just printed out" or get a warning"):
    - a link with updates waiting;
    - a part that no longer fits the outline;
    - a drawing shape the user tied to a board feature that no longer lines up (a panel cut-out tied to connector J3).

    They show in a Links panel and in the board's DRC. Printing or exporting with conflicts asks first.
  - **A generic linked reference (xref):** the board reference is a general Mercator feature, not a PCB type, so survey drawings stay
    free of PCB data (D3). A drawing can show selected content of another document, read-only and kept up to date, as AutoCAD's
    XREF does. On DWG export it becomes a block or a real xref.
  - **Links across documents:** they point across the two folder trees and across ownership. A deleted or unreadable source shows as
    "no longer available", never as an error, and the project keeps its copy.
  - **Proof and stage:** S14 proves it, in P5.
- **D23 (owner, grill Q1, 2026-12-16): one pull request per stage, P0–P8.**
  - Mercator's D2 allows one pull request per stage.
  - P0–P3 merge behind a feature flag that hides the PCB group, and P4 turns it on. So master stays releasable without showing a
    half-built PCB app on a production site.
- **D24 (owner, grill Q18, 2026-12-16: "probably A"): quotas.**
  - **Counts:** 50 PCB designs, and 2,000 each of a user's own symbols, footprints and components.
  - **Storage:** designs and parts count their bytes in the shared 500 MB (`Storage_ByOwner`).
  - **Built-in parts** are system-owned and count for nobody.
  - **An import over a limit** says so before it starts ("this adds 3,400 footprints, your limit is 2,000"), never halfway.
  - **Settings:** the numbers live in `Mercator:Quotas`, so they change without a release.
  - **Projects' count** is Claude's: 100, like drawings, settled in P5.
- **D25 (Claude, 2026-12-16, P0; how D23's flag works): the flag is a right, not a setting.**
  - **Superseded in part (2026-12-23, #912):** the `rights` field on program units is gone. Each entry follows the right of what
    it opens, and the parts library is the type `PcbParts` with `Read/PcbParts`, at `/po/pcb-parts`.
  - **The right:** the PCB group's units and the "New PCB design / symbol / footprint" actions need the custom action rights
    `NewPcbDesign/Drawing`, `NewPcbSymbol/Drawing` and `NewPcbFootprint/Drawing`, together with the right on `PcbComponent`.
  - **P0–P3** grant them to the Administrator group alone. The owner then sees the half-built PCB app on production and
    nobody else does.
  - **P4** grants them to "Signed-in users" in `security.json`. That is the whole switch: no setting on the VPS, no deploy
    step.
  - **The server refuses too, not only the menu.** `DrawingService` makes or lists a PCB kind only for a caller who holds that
    kind's right, so a crafted request cannot create one either.
  - **Why not a setting:**
    - Spark filters the menu by rights alone (`Endpoints/ProgramUnits/Get.cs`: a unit shows when the caller may Query or Read
      its type);
    - a setting would hide the app from the owner on production as well;
    - "New style drawing" is the precedent: a custom action right on `Drawing` (`NewStyleDrawing/Drawing`).
  - **The Spark change it needs:** the PCB lists are queries on `Drawing`, which every user may query. A program unit (or a
    group) therefore names the extra rights it needs: `"rights": ["NewPcbDesign/Drawing"]`. Spark shows it only when the caller
    holds the type's right and each named right. The check fails closed, and the field is optional and generic.
- **D26 (owner, 2026-12-17, after P7: "Schematic follows"): PLACE on the board places the footprint, and the schematic follows.**
  - **The report:** on production the owner placed an op-amp twice on the Model tab, and the first one vanished. A design opens
    on the board (S2), and PLACE put the gate's symbol there. The board's sync takes every part in model space for a footprint,
    and a footprint whose part is on no sheet goes. The production drawing's records showed one symbol insert left in model space
    and none on Sheet 1.
  - **The owner's expectation:** "on the Model tab, when I place a component on the drawing, I should see the footprint
    instead of the symbol." Three answers were offered: a board-only part (KiCad's "not in schematic"), the schematic follows,
    or refusing the board. The owner chose the schematic follows.
  - **On the board:** PLACE places the component's first footprint, a new part, one click each (R turns, F sends it to the
    bottom). The part takes the next free number at once (R1, R2), so the list on a sheet tells the parts apart. Its pads have no
    net yet.
  - **The flag:** the footprint's `PcbPart.boardFirst` marks it. The sync keeps a flagged footprint while no sheet shows a gate
    of its part. PLACEBOARD's tray leaves it out, because it is on the board already.
  - **On a sheet:** PLACE's form lists the waiting parts above the components. "Place symbols" places that part's gates, one
    click each, as that part (its designator, its footprint). The first gate clears the flag in the same undoable step, and
    from then on the part is like any other: delete its gates and the sync takes its footprint away.
  - **ANNOTATE** counts a waiting part as a part, after the sheets. ANNOTATE all then never gives its number to a sheet's
    part.
  - **The schematic's other tools refuse the board** (WIRE, LABEL, GLABEL, HLABEL, SHEETSYMBOL, BUS, ADDUNIT, POWER, NC,
    JUNCTION) and say where they work. The worker refuses a gate in model space too.
  - **A component without a footprint** cannot go on the board: PLACE says so and copies nothing.
- **D16, original proposal: the PCB code lives in its own places.**
  - **`libs/mercator/pcb`:** the model types, connectivity, ERC, DRC, pours, the footprint wizard and output.
  - **The app:** the program units, entities, editors, tool sets and the pin-to-pad form.
  - **Placement of the format code:** whether the formats go in Polyglot (`.pg`, C# and TS, as D9 does for DWG and DXF) or in plain TS is
    Q12.

## 4. Questions for the owner

Claude's recommendation comes first. The grill walks these one at a time; answers become D-entries with the owner's words.

| # | Question | Claude's recommendation |
|---|---|---|
| Q1 | Delivery: one pull request per stage P0–P6 (§6), as Mercator's D2 allows, or one pull request? | Per stage. P0–P4 make the MVP ("design a 2-layer board and get it made"); each stage is usable on its own. |
| Q2 | Where do PCB projects live: a "PCB projects" unit first in the PCB group, or among My drawings? | Their own unit in the PCB group. Projects are `Drawing`s of kind `PcbProject`, so they get folders for free. |
| Q3 | PCB data inside Mercator's model (D3), or a separate typed model? | Inside, if S1 is a go: it keeps the whole editor and pipeline, and stays Mercator's own data, not DWG constructs. |
| Q4 | One consistent project with live sync (EAGLE, LibrePCB), or separate schematic and board documents with an "Update PCB" step (KiCad)? | One project, live (D4). In a web app with one stored document it is simpler, and it makes cross-probing trivial. |
| Q5 | One document per symbol, footprint and component, grouped by a library name (D6), or library documents holding many parts? | One per part, with a library name. |
| Q6 | The component model (D2): gates and footprint variants with a pin-to-pad map per variant, plus fields. Is "a component could eg have a schema-symbol, footprint, ..." more than that (a 3D model, a datasheet file, supplier links, a SPICE model for later)? | D2 as written. The 3D model link comes with the 3D view (P5). No SPICE (no simulation). |
| Q7 | Do projects keep copies of their parts, with "Update from library" (D5)? | Yes, as drawings keep their code rows. |
| Q8 | Shared or public part libraries? | Wait for #849 (sharing). Until then: your own parts plus Mercator's starters. |
| Q9 | Shipped parts: our own wizard-made starters only, and third-party libraries imported by the user (D7, D8)? | Yes. Shipping KiCad's libraries conflicts with D1. |
| Q10 | The autorouter: Freerouting (GPL-3) as a separate container on the VPS, reached over DSN/SES and never in Mercator's image (a new exception to D1); our own later; or none? | Allow Freerouting as an opt-in external service in P5, after spike S9. Running a GPL program as a separate service is not shipping it, but D1 is the owner's policy, so it is the owner's call. |
| Q11 | Copper layers: N in the model from day one, with 1/2/4/6 presets in P3, and blind/buried vias in P5? | Yes. Once the model has N layers, four layers cost little more than two. |
| Q12 | File formats (Gerber, Excellon, CSV, later KiCad and EAGLE): Polyglot `.pg` (C# and TS), as D9 does for DWG and DXF, or plain TS in `libs/mercator/pcb`? | Polyglot for the interchange formats (KiCad, EAGLE: parsers worth testing on the server too). Plain TS for the Gerber, Excellon and CSV writers, which are small and browser-only (Q21). |
| Q13 | Units: the schematic on a mil grid, the board in mm with mil as a display choice (D10)? | Yes. |
| Q14 | Phones: full editing including routing (D5), or view and light edits for PCB? | D5 holds. S10 measures routing by touch, and the owner checks it on their own phone. |
| Q15 | Names: group "PCB" with "PCB projects", "Schematic symbols", "Footprints" and "Components"? Proposed NL: Printplaten, with PCB-projecten, Schemasymbolen, Footprints and Componenten. Proposed FR: Circuits imprimés, with Projets PCB, Symboles schématiques, Empreintes and Composants. | As proposed; the owner corrects the NL and FR. |
| Q16 | Which fab presets? | JLCPCB, PCBWay, Eurocircuits (Belgian) and Aisler. S7 checks each fab's current numbers. |
| Q17 | Mercator interop: a board outline from a Mercator drawing or a DXF (an enclosure), and the board out to DXF and DWG? | Yes, in P4. It costs little, and no PCB tool does it this well. |
| Q18 | Quotas: separate counts for projects and parts, with storage in the shared 500 MB? | 50 PCB projects, 2,000 parts per kind; parts are small. Projects count bytes in `Storage_ByOwner` as drawings do. |
| Q19 | Is "rasterization/snap-to-grid" a grid snap (the Dutch *raster*) and nothing more? | Read as a grid (D10). |

### 4.1 Grill (2026-12-16)

| # | Question | Answer | Recorded |
|---|---|---|---|
| Q3 | Where the PCB data lives | **A, with isolation.** The owner leaned to C ("I was going to pick C, but if you think A is best, that's probably fine too") and asked how much the two overlap. Claude's answer: nearly all the infrastructure and most of the geometry editing; the PCB logic is new either way. Isolation keeps C's appeal: the PCB types are their own module of the model, only the PCB document kinds may hold them, and generic commands are guarded inside PCB documents. The owner: "Yes, I follow you". The owner also asked whether A allows Ultiboard-style track dragging (ends stay, the middle follows the cursor) and pushing other tracks aside. It does: that is the router's work, whatever the storage. | D3 |
| Q4 | Keeping the schematic and board in step | **One project, live, plus a Freeze switch** (owner: "we could maybe add a "freeze" button to temporarily stop the sync"). | D4 |
| Q2 | Where PCB projects show up | **Their own unit with their own folder tree;** folders are scoped to Drawings or PCB. | D1 |
| — | The owner's unit layout ("so you agree with my proposal? … if you know something even better you can make a better suggestion too") | **Agreed, refined:** the units are PCB projects, Components, Schematic symbols, Footprints, plus a "New component" flow that makes the footprint, a box symbol and the pin-to-pad map from a package and a pin table. The owner: "Yes, looks good." | D1, D17 |
| Q5 | One document per part | **Yes,** implied by the unit layout: each part is listed on its own, grouped by a library name. | D6 |
| — | The owner: "Should we only have through-hole <> smd or is there also the requirement for a hybrid of both?" | **Hybrid, cut per pad:** every pad has its own kind, and the footprint's assembly type is derived from its pads. The owner: "yes". | D18 |
| Q6 | What a component carries; where the value lives | **A: parameters on the placed part,** with the owner's sketch (R1 Resistor 12k 0603, R2 Resistor 18k 0805). Then **A again: the footprint is picked per placed part** from the component's list, with "Other footprint…". | D19 |
| Q7 | Library changes and finished boards | **A, copies with "Update from library"** ("that's how ultiboard does it"); orphaned pads are drawn red. | D5 |
| Q8, Q9 | The library a new user starts with | **B and C together:** LibrePCB (CC0) and KiCad (CC-BY-SA, a labelled pack; D1 exception for data). The owner on C: "Ultiboard doesn't have many footprints, so that's not easy to use. Eagle on the other hand has a wide range of footprints". | D8 |
| — | The owner: "what would prevent us from letting you create the footprints seed for the database?" | Nothing: dimensions are facts. Then the owner: **open-source footprints first, datasheets for the gaps.** | D7 |
| — | The owner on 3D: "a really nice-to-have", needed for point clouds too. Later: "I'm also thinking about an option to have the PCB with components 3D-rendered/previewed in the browser" | **A shared 3D library,** its own stage (P7, D23); STEP through an LGPL package behind an interface (D1 allows it). | D20 |
| Q14b | Shove in the first board release | **A, from day one.** | D14 |
| Q10 | The autorouter | **Our own, in Polyglot.** | D14 |
| Q12 | How much is written in Polyglot | **C, the whole PCB core.** | D16 |
| Q11 | Copper layers | **A,** N layers from day one, presets in P3: "A - but perhaps C in the future" (blind, buried, micro vias and the stack-up editor, P6). | D9 |
| Q13, Q19 | Units and the grid | **A,** "50 mils default for snap-grid - allow the users to switch between units for the board and layout-grid seperately". Raster = the grid only. | D10 |
| Q14 | Phones | **A,** D5 holds; S10 measures, with view and light edits as the written fallback. | — |
| Q16 | Fab presets | **A:** JLCPCB, PCBWay, Eurocircuits, Aisler, plus your own presets. | D13 |
| Q17 | The link with Mercator's drawings | **B, linked:** "B would be awesome". The owner compared it to the schematic and board link. Then **both ways** ("I was going to say C - but if you're confident we can do B, that would be great"), with locked reference shapes and conflicts that ask before printing. | D22 |
| Q18 | Quotas | **A,** "probably A". | D24 |
| Q20 | The owner: a Project system "Similar to how Visual Studio has a SLN file" | **A,** projects as their own kind, many-to-many, folders kept, and the PCB document renamed PCB design: "I'll follow you". | D21 |
| Q15 | The menu and its names | **B:** a Projects group first; the PCB group translated (Printplaten, Circuits imprimés). | D1 |
| Q1 | Delivery | **A,** one pull request per stage, P0–P8, behind a flag until P4. | D23 |

## 5. Spikes

Each spike answers one question with numbers, before the decision it serves is built on. Spike code stays as tests or benchmarks in the
library that owns it, and spike pages are dev-only (D31). Revised after the grill (2026-12-16).

| # | When | Spike | Question | Done when | No-go fallback |
|---|---|---|---|---|---|
| S1 | P0 | **PCB data in Mercator's model** (D3) | Can the CAD library carry a typed PCB member on an existing entity (a track's net, on a polyline) and a new PCB object type (a pad with its stack, a via, a net), in the isolated PCB module? It must work end to end: records and their golden, operations and undo, cells, render through the one `DrawSink` path, snaps, copy and paste, and a DXF/DWG round trip that keeps them. It must also list, for each generic command, whether it keeps the PCB data or refuses on PCB shapes. | A synthetic board with 1,000 pads, 2,000 tracks and 50 nets survives every step above, unchanged. A survey drawing refuses PCB types. | A separate typed model with an adapter to the renderer (§3 D3, *Rejected*). |
| S2 | P0 | **The PCB design's shape** (D4) | One `PcbDesign` drawing holds two schematic sheets and a board as panes of one session. Is a sheet better as a paper-space layout or as a block record? Does one undo step span a sheet and the board? Can selecting a net in one pane highlight it in the other within a frame? Is Freeze's waiting list cheap to keep? | Two panes edit one document, one undo reverts a cross-pane change, and a cross-probe draws in the next frame. | Separate sheet documents under one design record, with a sync service. |
| S3 | P0 | **Live connectivity** (D11) | Incremental union-find in the view worker, on Polyglot's output, on a synthetic schematic (2,000 parts, 5,000 wires) and a board (10,000 tracks, 2,000 vias): what does one edit cost? Do wires stay attached while a symbol is dragged, at 60 fps (a pin-to-wire-end index, after `associativity.ts`)? | p95 per edit < 4 ms in the worker; dragging stays at 60 fps on desktop. | A full rebuild, debounced, if it costs < 50 ms. |
| S4 | P0 | **Precision** (D10, D12) | `clipper2-ts` at 1 nm and 10 nm scales on a 300 × 300 mm board: are results exact, and what does the `BigInt` path cost? Float32 GPU offsets per tile at 0.001 mm on a 500 mm board: any visible error? What epsilon does DRC need? Do 50 mil grid values and mm values typed by users stay exact through storage and display? | The scale and epsilon are chosen; no false DRC hit on touching shapes across 10,000 random cases. | A coarser scale (10 nm) with a documented limit. |
| S5 | P0 | **Pours in the worker** (D12) | One zone of 100 × 100 mm minus 2,000 obstacles inflated by their clearance, with thermal spokes and island removal, on 4 layers with an inner ground plane: TS against WASM Clipper2. Render through hatch and earcut with holes. | A refill takes < 100 ms on that board and < 1 s on a 4-layer 200 × 200 mm board. | `clipper2-wasm` (BSL-1.0); a refill on demand for very large boards. |
| S6 | P0 | **The router with shove** (D14) | On Polyglot's output, on a real-shaped board (a QFN fan-out with a dense bus) with 5,000 obstacles: the cost of one pointer move in walkaround and in shove, chained pushes included, and dragging a segment with its neighbours' angles kept. Record every case that misbehaves (oscillating pushes, tracks shoved off grid or into a pad's neck). | p95 per pointer move < 8 ms in walkaround and < 16 ms in shove on desktop; the failing cases are listed with their fixes planned. | Shove ships in P3 regardless (the owner). A miss means making the kernel faster before P3 (Polyglot fixes, a WASM build), not moving shove to a later stage. |
| S7 | P4 | **Fab output** (D15) | A 2-layer and a 4-layer test board written as Gerber X2, Excellon and `.gbrjob`. They are read back with an independent reader on CI: `@tracespace/parser` (MIT), and `gerbv` (GPL) as a CI-only test tool, which D1 allows. The owner uploads the zip to a fab's viewer. The spike also checks each Q16 fab's current minimums and file naming. | Every layer lines up, the drills match the pads, and the fab's viewer shows the board as drawn. | — (a must for P4) |
| S8 | P1 | **The datasheet gap seed** (D7) | After S11 and S13, which families are missing? For the gaps, do the wizard's pads match each manufacturer's recommended land pattern (from the datasheet, not KiCad's files)? | Within 0.05 mm of each datasheet's pattern, or a recorded reason; every gap package cites its source. | Presets only, typed from datasheets. |
| S9 | P6 | **Our autorouter** (D14) | A Polyglot autorouter on the routing kernel, in a browser worker: does it route a 2-layer test board with 40 parts completely, and how long does it take? | The test board routes 100 % in under 2 minutes in a worker and passes our DRC. | It routes what it can and leaves the rest as ratsnest for the user. |
| S10 | P3 | **Phones** (D5) | Placing, routing and shove on a phone in the dock's phone layout, with aim and the loupe. | The owner routes the test board on their own phone. | View and light edits on phones for PCB (written down, Q14). |
| S11 | P1 | **KiCad import** (D8) | Do KiCad 10's official `.kicad_sym` and `.kicad_mod` libraries map to our parts, read clean-room from the docs? How many parts, how long, and what does normalisation (grid, placeholders, layer roles) have to fix? Are the licence tags set on every part? | Every part converts or is listed with a reason; 50 sampled parts pass ERC and DRC in a test design. | Footprints only; symbols through LibrePCB and our own. |
| S12 | P0 | **The cost of a part per document** (D6) | About 30,000 system parts (the two packs) plus 2,000 of a user's own: list, search, open, and place one from a picker. How long does each take, and how many bytes does each cost on the server? | Listing and search < 300 ms, placing < 200 ms, and < 20 KB stored per part. | System packs served as read-only static data, with a document only for a user's own parts and copies. |
| S13 | P1 | **LibrePCB import** (D8) | Does LibrePCB's library (symbol, package, component, device) map onto ours (symbol, footprint, component) without hand work? How many parts convert cleanly? | Every part converts or is listed with a reason; 50 sampled parts pass ERC and DRC in a test design. | The parts that need hand work are left out of the pack. |
| S14 | P5 | **The two-way enclosure link** (D22) | Pick closed shapes in a drawing as the outline, then change them. Does the board update, live with both open, and on open otherwise? Does the board reference show in the drawing, locked? Does the loop guard hold? Are conflicts listed, and does printing ask first? | All of the above on a real enclosure drawing and a 2-layer board. | One-way, drawing to board (Q17's A). |

### 5.1 S1 and S2, in progress (P0, 2026-12-16)

- **Draft pull request #864** carries P0, the owner's word on 2026-12-16 ("yes, yes").
- **S1, the model (the main thread):** the PCB types are written in Polyglot, and the generator accepts them (`generate` green, 3.9 s).
  - **The data, `libs/mercator/cad/Mercator.Cad/pg/pcb/pcb.pg`:**
    - `PcbLayer` (role and copper index), `PcbZone`, `PcbPart` (id, component, designator, gate, footprint, bottom, parameters,
      pad nets), `PcbShape` (net, zone, part, locked);
    - `PcbNet` and `PcbNetClass`, `PcbRules`;
    - `PcbGate`, `PcbPinPads`, `PcbFootprintChoice` and `PcbComponent`, which carries its source and licence (D8);
    - `PcbDesign` (kind, nets, net classes, rules, components, next id, frozen).
  - **The entities, `pcb/pcbentities.pg`:** `PcbPad` (D18's kinds and shapes, drill and slot, bottom, mask and paste, castellated,
    pin-in-paste, per-layer shapes), `PcbVia` (from and to copper) and `PcbPin` (number, name, pin type, length, rotation). Their
    `objectType` is UNLISTED.
  - **Members**, as #850 did for animation: `Entity.pcb: PcbShape?`, `Layer.pcb: PcbLayer?` and `CadHeader.pcb: PcbDesign?`. The
    data file imports nothing from the entities, so `entity.pg` can import it without a cycle. Both files are exported from
    `src/index.ts`.
  - **Ids:** nets, components and placed parts are named by integer ids, as animation clips are. Entities in different cells (D33)
    then hold no cross-cell references for them.
  - **Pad nets:** a pad's net is on the placed part (`PcbPart.padNets`), not on the pad. The pad lives in the footprint's block,
    which every instance shares.
- **S1b, drawing (done, 12 tests green):**
  - Pads, vias and pins draw through the one draw path (`render/src/draw.ts`, three branches at the end of `draw()`, with helpers
    before `mline`). Tiles, bounds and snaps therefore follow with no change to the snap package.
  - **Pad:**
    - The outline goes through `polyline`, so round corners and ends are true arcs.
    - It is filled, with the drill as a hole in the fill; a slot is a stadium of `slotLength`.
    - A `Hole` pad draws only its drill, and an `Aperture` pad only its outline.
  - **Via:** two circles and a ring fill.
  - **Pin:** one segment, whose free end snaps as an endpoint.
  - **Centres:** a pad's and a via's centre go out through `sink.point` and snap as a node. That also draws a dot.
  - Tests: `render/src/draw-pcb.test.ts`.
  - **Later:**
    - colours by layer role, and per-copper-layer pad shapes, `bottom` and the mask and paste expansions (P1/P3);
    - a via's span (P6);
    - the pin's name and number text (P1);
    - a PCB centre snap without the dot.
- **S1c, storage (done, 20 tests green; verdict: go for D3):**
  - **Records:** nothing refused the new classes. `records.ts` reflects over the library's exports, so the PCB classes are stored with no
    code. The golden gains 239 lines and loses none, and `recordSchema` stays 3. Edits, cells and the entity stream took them too.
  - **Edits and undo:** adding, changing and deleting a pad and a track (an `LwPolyline` with a width and `pcb.net`) restore through
    their inverses.
  - **DXF and DWG, `cad/src/pcb-xrecord.ts`, on the animation's pattern:**
    - `Entity.pcb` and `Layer.pcb` travel as `MERCATOR_PCB` XRecords, and `CadHeader.pcb` as `MERCATOR_PCB_DESIGN` in the root
      dictionary.
    - Pads, vias and pins are lowered on export: a pad becomes a closed polyline outline and a drill circle, a via two circles, a pin
      a line. The placeholder keeps the entity's handle and layer, and a `MERCATOR_PCB_ENTITY` XRecord holds its own members.
    - `restorePcb` (`content.ts`, after `restoreAnimations`) raises them again and drops the placeholders.
    - Wired in `export.ts`: a separate handle range is reserved only when `header.pcb` is set.
    - The round trip of a board is tested through DXF (two versions plus binary) and DWG (two versions), in cells of 1 and 100. The
      board has nets, a pad, a via, a pin, a track, a pour, a placed part and PCB layers.
    - A survey drawing gets no `MERCATOR_PCB` text and keeps its handle seed.
  - **The shared XRecord helpers** (`textRecord`, `jsonOf`, attach, detach) moved to `cad/src/xrecord-json.ts`. The animation and the
    PCB data both use it.
  - **Limits:**
    - PCB members are written only when `header.pcb` is set. That is the isolation D3 asks for.
    - Import trusts the XRecord, so a placeholder edited in another CAD tool falls out of step (P8's interchange).
    - A pad's slot is not drawn in the placeholder.
  - Tests: `cad/src/pcb.test.ts`. Notes: the scratchpad's `pcb-research/s1c-records-dxf.md`.
- **S1, the PCB side of the kernel tools:**
  - `like()` (`snap/src/kernel-edits.ts`) carries the net and the lock, as a copy, so a trimmed or broken track stays on its net. It
    drops a zone or a part.
  - The flat polyline piece keeps an `LwPolyline`'s constant width. That also fixes a survey polyline that lost its width when trimmed.
  - Tests in `kernel-edits.test.ts`.
- **S1, the transforms (done):**
  - `transformEntity` (`cad/src/transform.ts`) now takes pads, vias and pins.
  - Move and rotate carry their place and turn. A mirror reflects a pad's place and turn, and flips a custom outline across the pad's
    own x axis.
  - One rule, central: a PCB entity, or any shape with a PCB side, is never scaled (`TransformRefused`, "on a PCB keeps its size").
    So scale, and an array or a grip with a scale, refuse them everywhere, with no per-command code.
  - A placed part's flip to the bottom (D9) is its own command (P3), not the generic mirror.
  - Tests at the end of `cad/src/pcb.test.ts`.
- **S1d, the command inventory (done):**
  - **How #850 kept animation:** one hook in `transformEntity` (`cad/src/transform.ts:189-190`). Move, rotate, mirror, scale, copy,
    array and grips all go through it. Copy and paste work on records, so the member travels with them too.
  - **Unknown classes:** `transformEntity`'s `refusal()` (`transform.ts:162`) throws `TransformRefused` for a class it has no rules
    for, so pads, vias and pins are refused until they are added there. Every caller already handles the refusal: the grip
    (`grips.ts:196`) returns false, `more-modify.ts:433` skips the shape, and `kernel-edits.ts:556` returns null. No command
    corrupts a PCB entity; the worst case is "refused".
  - **The gap:** every kernel tool builds its pieces with `like()` (`snap/src/kernel-edits.ts:102`): offset, trim, extend,
    fillet, chamfer, break, join, explode, lengthen, divide and measure. `like()` copies the owner and the look only, so a trimmed
    track would lose its net. Animation is lost the same way today.
  - **Design:**
    - `like()` carries the PCB member: a piece of a track keeps its net and its lock. It does not carry a zone or a placed
      part, because a piece of a pour or of a part is neither.
    - `transformEntity` learns pads, vias and pins. Move and rotate pass. A mirror flips the side: a part goes to the bottom,
      and its layers swap by role (D9). Scale is refused on PCB shapes.
    - One guard, by document kind, at the worker's modify dispatch (`view.worker.ts`, about 1111-1212), so a survey drawing
      never meets it. A per-command flag in `core/src/commands.ts` (`pcb: allow | refuse | guarded`) greys commands out up
      front.
    - **Refused in a PCB design:** scale, fillet and chamfer on copper, explode of a placed part, block create from PCB shapes,
      divide, measure and overkill.
    - **Kept as they are:** match properties and undo.
    - **Kept with work:** copy and paste, which must resolve designator and net clashes (P2/P3).
  - Notes: the scratchpad's `pcb-research/s1d-command-guards.md`.
- **S2, the design's shape: met (2026-12-16); the in-app checks on real sheets move to P2 and P3.** The proposal is that the **sheets are paper-space layouts and the
  board is model space**, in mm. The reading found no hard blocker.
  - **Panes:**
    - A pane shows one layout, and model space and a paper layout can be open together (`editor/sketch-panes.ts:5-25`, PRD §5.56
      D80/D81).
    - All panes share one worker, one lease, one undo history and one save queue. One WebGL renderer draws them, with copies in
      the inactive panes (D85).
    - Nothing limits the number of panes.
  - **Sheet as a layout:**
    - Drawing straight onto paper space already works, because `draw` takes the layout's block record as owner
      (`view.protocol.ts:143`, `view.worker.ts:962`).
    - `SketchView.sheet` and `extent()` give the sheet's size for free (`sketch-view.ts:41,94`), and the plot path is reused.
    - Cells are keyed per owner block record (`view.worker.ts:619`, `sketch-view.ts:105`), so each sheet has its own tree (D33).
    - A pane shows only layouts. A sheet as a plain block record would therefore need new tab, worker and cell plumbing.
  - **Undo:** one `EditHistory` per session (`view.worker.ts:324,975`). A command is a list of operations that may span records,
    as `joined` (`view.worker.ts:968`) and the associative planes (`view.worker.ts:1261`) already do. The sync's board edit can
    therefore join the schematic edit's command, and one Ctrl+Z undoes both.
  - **Selection:**
    - It belongs to the session and is drawn only in the active pane (`drawing-viewer.component.ts:884`, D83, D89).
    - Changing the active sketch clears it.
    - **Cross-probing is new work.** It needs a probe set that every visible `SketchView` draws and a pane change keeps.
  - **Risks:**
    - A user command is bound to one sketch (D84), so the sync must run in the worker, inside the same command.
    - Four 1080p panes measured 17.85 ms on Chromium (`mercator_PRD.md` §5.56), above the 16.7 ms frame. Two sheets and a board
      are three panes.
    - A paper pane behind a tab releases its tiles (D90).
  - **Undo across owners, proven by a test:**
    - The test is in `cad/src/edits.test.ts`, "one command can edit model space and a paper layout together".
    - One command adds a wire to a paper layout and a line to model space. `ownersOf` names both owners.
    - One undo takes both back, and one redo puts both back.
    - The app has two copies of the same `joined` helper (`styles-host.ts:72`, `layer-mode-edit.ts:19`). The sync reuses that
      one.
  - **The browser checks (2026-12-16): S2 is closed.** The frame-time risk is retired, and the rest moves to P2 and P3, where
    real sheets and the sync exist.
    - **Frame time of three panes, measured.** The method is S18's page (`apps/Mercator/spikes/s18/index.html`, served
      locally). It draws 30,000 lines a frame, a generous stand-in for a 10k-entity board, with the app's copy mode (`draw2d`).
      The device is an Intel Iris Xe. The cost is a whole frame, the GPU's work included.

      | Browser | Three 640 × 1080 panes (one 1080p screen split in three) | Three 1920 × 1080 panes (three screens) | One 640 × 1080 pane, direct |
      |---|---|---|---|
      | Chromium | 2.75 ms | 13.23 ms | 0.26 ms |
      | Firefox (with a window) | 6.37 ms | 15.93 ms | – |

      - Firefox gives the unpaced burst only (`frames: 0`): its paced loop stalled, because `requestAnimationFrame` waits while
        the window is not in front.
      - A copy costs by its pixels, as S18 found. Three panes that share one screen cost about one full-HD copy.
      - The 17.85 ms of §5.56 was four full-HD panes of 100,000 lines. The design's shape (two sheets and a board) fits a 60 Hz
        frame in both browsers, even with three full-HD panes.
    - **D25, checked in the running app:**
      - anonymous callers and a signed-in user without the rights get no PCB group from `/spark/program-units`;
      - `GET /api/mercator/drawings?kind=PcbDesign` answers 400 `drawing.kind`.
    - **Moved to P2:** how long a sheet's tab takes to show and hide, measured on real sheets.
    - **Moved to P3:**
      - a draw on a sheet and on the board, each redrawn in the other pane, with one Ctrl+Z each;
      - the sync's one command across two owners, undone at once;
      - what the cross-probe highlight costs.

      Each needs those stages' sheets or sync. Measured now on an empty layout, the numbers would say nothing about a
      schematic. What is known already:
      - the model's half is proven by `edits.test.ts`;
      - `MercatorSketchPanesTests` proves that model space's edit shows at once in a layout's pane.

      Each stage ends with an E2E of its part on a real design.
  - Notes: the scratchpad's `pcb-research/s2-design-shape.md`.
- **S6, the router: walkaround met, shove missed on the two pushes into a bus (2026-12-16).**
  - **Built:** `libs/mercator/pcb/Mercator.Pcb/pg/router.pg` (1,360 lines of Polyglot):
    - octagonal hulls and an octilinear head;
    - walkaround both ways round;
    - a push queue with limits that fails over to walkaround;
    - a segment drag that keeps the neighbours' angles.
    - A result is returned, and only `commit()` applies it.
  - `generate` took it at the first try, and `dotnet build` compiled it to C# with 0 errors.
  - **Correct:** 13 tests and a seeded fuzz pass. Every result, the benchmark's included, was checked by brute force, and none breaks
    the clearance. The router refuses; it never violates.
  - **Measured** in Node, 4,575 obstacles, a QFN-48 fan-out and a 16-track bus (the machine was busy, so runs vary 20–30%):

    | Case | p95 | Target |
    |---|---|---|
    | Walkaround, every path | ≤ 2.4 ms | < 8 ms: met |
    | Shove, dragging a bus segment | 3.9 ms | < 16 ms: met |
    | Shove, free paths | < 0.02 ms | met |
    | Shove, pushing up into the bus (257 moves) | 14.2 ms | met, narrowly |
    | Shove, nudging the bus (148 moves) | 17–24 ms over 4 runs | missed |

  - **The cases that fail** (each with a planned fix in the notes):
    - a head that crosses the bus drags each crossed track round its end, and the 12 mm growth cap then refuses 176 of 257 moves,
      which fall back to walkaround;
    - pushes cascade through all 16 tracks at the 0.4 mm pitch and hit the push or walk limit;
    - a stub whose end sits on its pad cannot be shoved;
    - dragging a bus segment in walkaround mode fails when it must get round all the other tracks;
    - random dense boards hit the walk limit on 80 of 480 shove moves.
  - **Decision (D14 holds):** shove ships in P3 on this kernel. P3 brings the shove's p95 under 16 ms and fixes the cases above.
    The candidates are in the notes.
  - Files: `router.pg`, `src/router.test.ts`, `src/router-bench.ts`. Notes: the scratchpad's `pcb-research/s6-router.md`.
- **S4, precision: met (2026-12-16).**
  - **Clipper2 (clipper2-ts 3.0.0) is exact:**
    - Union, difference and miter inflate give exactly the hand-computed vertices at 1 nm and at 10 nm, axis-aligned and at 45°.
      A 45° miter inflate lands within one unit of the ideal.
    - **The BigInt path** starts once a coordinate difference reaches 94,906,265 units: 94.9 mm at 1 nm, and never at 10 nm. Its
      cost is nil: 600 long tracks unite in 844 ms at 1 nm and 885 ms at 10 nm.
    - **A union of 2,000 inflated tracks** takes 413 ms at 1 nm, 380 ms at 10 nm and 370 ms at 1 µm. The scale is therefore not
      the lever for S5's pour speed.
  - **GPU float32:** a tile is 512 units, with float32 offsets from a float64 origin. The worst error on a 500 mm board is about
    30 nm (1.5e-5 mm for the offset plus the same for the origin), against the 1 µm resolution, at 1 unit = 1 mm.
  - **DRC epsilon (10,000 random cases):**
    - A track end on a pad edge reads 2.6e-13 mm off touching, and two tracks at exactly the clearance read 1.8e-13 mm off.
    - At an epsilon of 1e-7 mm, a gap 1 nm too close or 1 nm too clear was misjudged 0 times.
  - **Storage and display:**
    - JSON round-trips every double.
    - A computed `k × 1.27` differs from the typed decimal in 68 of 801 cases (−395 × 1.27 = −501.65000000000003). Rounding to
      1 nm on output fixes all 68.
    - Four decimals round-trip 20,000 of 20,000 values in the unit typed. In the other unit they do not: 19,785 of 20,000 mil
      values fail in mm, although common ones such as 6 mil = 0.1524 mm survive.
  - **Decisions (D10, D12):**
    - pours and DRC work in integer **1 nm**, which is exact and about 8% slower than 10 nm. 10 nm stays the fallback past 900 mm;
    - on f64 mm, a violation is `distance < clearance − 1e-7 mm`;
    - every coordinate a command writes is **rounded to 1 nm**;
    - a value is **shown in the unit it was typed in**, to 4 decimals (D10's "typed values show in their own unit" holds).
  - Test: `libs/mercator/pcb/src/spikes/precision.test.ts`. Notes: the scratchpad's `pcb-research/s4-precision.md`.
- **S5, pours: (a) missed, (b) borderline, so the fallback is taken (2026-12-16; D12 revised).**
  - **Setup:** clipper2-ts at 10 nm, arc tolerance 0.01 mm, vias as 12-gons.
  - **Pipeline:** other-net obstacles are inflated by clearance and subtracted. A same-net pad gets a thermal relief: a ring of the
    gap, then 4 spokes. Islands without a same-net item are removed. The minimum width deflates and re-inflates the fill.

    | Case | Target | p50 / p95 | Split (ms) |
    |---|---|---|---|
    | (a) 100 × 100 mm, 2,000 obstacles, 100 thermal pads | < 100 ms | 254 / 357 ms | inflate 27, difference 36, thermals 54, islands 30, min width 140–170 |
    | (b) 4 layers, 200 × 200 mm, 8,200 obstacles | < 1 s | 973 / 1,036 ms | inflate 45, difference 87, thermals 123, islands 85, min width ~630 |

    - Fill (a) has 20k vertices in 92 polygons with 281 holes.
    - A first version took 961 ms. It came down by a coarser arc tolerance and facet count, and by inflating the obstacles once.
  - **Render:**
    - Each polygon of Clipper's tree (an outer loop and its holes) maps 1:1 onto `triangulateFill` (`render/src/hatch.ts`): one
      earcut call each, with the boundary first and then the holes.
    - Earcut takes 40–51 ms at p50 and 55–67 ms at p95 for (a)'s 20k triangles.
  - **The minimum width is 55–65% of the time.**
  - **Second round, KiCad's order:** deflate the outline, inflate the obstacles by clearance plus half the minimum width,
    subtract, then inflate once.

    | Case | KiCad's order, p50 / p95 | The first order, same run |
    |---|---|---|
    | (a) | 261 / 436 ms | 276 / 396 ms |
    | (b) | 966 / 1,058 ms | 997 / 1,270 ms |

    - **Speed:** no real gain. The final inflate and the rebuild of Clipper's tree over ~20k vertices dominate, not the
      outline's deflate.
    - **Correctness: KiCad's order wins.** Its fill keeps the clearance to within 0.01 mm at the 0.01 mm arc tolerance, and to
      within 0.002 mm at 0.0005 mm. The first order's miter re-inflate overshoots past 0.01 mm. The grid is 1e-5 mm, so 1e-6 mm
      cannot be asked.
    - A 0.0005 mm arc tolerance makes (a) about 4× slower (1.16 s).
    - The two orders give different fills: 11 polygons, 167 islands removed and 6,064 mm² against 92, 120 and 6,331 mm². This is
      not explained yet; P3 finds out why.
  - **clipper2-wasm 0.4.0** (BSL-1.0), timed in a scratch folder outside the repository:
    - (a) in 156 / 188 ms against clipper2-ts's 224 / 348 ms, so 1.4× at p50 and 1.9× at p95;
    - 214 KB of wasm plus 54 KB of glue;
    - it loads its wasm through `new URL(…, import.meta.url)` and supports workers, but was not run in a browser;
    - its points are BigInt, and its handles must be `.delete()`d.
  - **Decision, the fallback (D12):**
    - refill only the zones whose bounds meet the edit, debounced in the worker, with the old fill shown meanwhile;
    - KiCad's order;
    - a complete, blocking refill before checks and export;
    - clipper2-wasm kept in reserve for P3.
  - **Limits:** island removal tests anchor points, not the whole geometry; pads are not rotated; there is no zone priority; the
    benchmark's inner planes hold only vias.
  - Files: `libs/mercator/pcb/src/spikes/pours.ts` and `pours.test.ts`. Notes: the scratchpad's `pcb-research/s5-pours.md`.
- **S12, a part's cost: missed as documents, so the fallback is taken (2026-12-16).**
  - **Measured:** JSON of the records, the new-drawing template included.

    | Item | Records | JSON | Gzip |
    |---|---|---|---|
    | Empty new-drawing template | 49 | 31,604 B | 4,174 B |
    | SOIC-8 footprint | 71 | 35,699 B | 4,751 B |
    | 8-pin symbol | 64 | 34,024 B | 4,616 B |

  - **The template is the cost:** a part's own share is only 4,095 B (footprint) or 2,420 B (symbol), and the template is 88–93%
    of every part.
  - **As drawings:**
    - About 35 KB a part, so the < 20 KB target is missed 1.7×.
    - 32,000 parts would be about 1.1 GB in about 600k documents (a Drawing, a `DrawingContent` head, chunks and cells each).
    - A user's 2,000 own parts would be about 70 MB, 14% of 500 MB.
  - **Estimated from the code, not run:**
    - Listing and search through a paged Spark query: probably < 300 ms. But `Drawing` is owner-only, so system parts would need
      their own visibility path.
    - Placing a component with its symbol and footprint: about 57 reads, over the session's 30-request cap. That needs batching,
      and puts the 200 ms target at risk.
  - **Decision (S12's planned fallback; revises D6 and D8):**
    - **The system packs are static, read-only data.** There is one file per library (`/packs/<library>.json.gz`), with each part's
      entities stored without the template, plus a small index (about 1 MB gzip) searched in the browser.
    - They count toward nobody's quota (D24), and need no visibility path.
    - **A user's own parts and a design's copies stay documents** (D5, D6).
    - Part kinds get a **minimal template** (no survey styles, blocks or layouts), so an own part costs its ~3–5 KB plus a few
      KB.
    - `MaxDrawings` (100) does not cover parts: D24's 2,000 a kind becomes its own quota.
  - **Not verified:** whether a tiny drawing writes cell documents, and the history or revision cost of a drawing.
  - Test: `libs/mercator/pcb/src/spikes/part-cost.test.ts`. Notes: the scratchpad's `pcb-research/s12-part-cost.md`.
- **S3, connectivity: met, by a wide margin (2026-12-16).**
  - **Measured** in Node 24 (the V8 of Chromium), on the Polyglot output, 1,000 edits a kind, each edit an item taken out and put
    back (twice: shifted 0.05 mm, then in place):

    | Design | Items | Full build | p95 per edit (p50) |
    |---|---|---|---|
    | Board: 10,000 tracks, 2,000 vias, 2,000 pads, a ground pour with 200 vias, 3+1 layers | 14,201 | 35–43 ms | track 0.041 (0.011), via 0.013, pad 0.007, pour 0.53 (0.31), ground via 0.002 ms |
    | Schematic: 2,000 parts on 4 sheets, about 5,000 wires, 500 global VCC labels | 9,760 | 28–41 ms | pin 0.005, wire 0.033, label 0.061 ms |

    - The target was p95 < 4 ms. Every kind is below 0.6 ms.
    - A full rebuild is also under the 50 ms fallback criterion, but the incremental engine needs no fallback.
    - The max values (2–10 ms) are single garbage-collection or JIT outliers.
  - **What the first version got wrong, and its fix:**
    - The split search started from one neighbour. When a wire was taken off the VCC net, the search could walk the whole net
      (about 4,000 items, through every label clique) before it found the pin cut off: wire p95 was 18.7 ms.
    - Now a front starts at every neighbour, and the fronts step in turn and join where they meet (a union-find over the fronts).
      The side that runs out first, the smaller one, becomes the new cluster.
    - A label's name is a hub that a search expands once. A removed label hands the split one representative of its name, not
      all of them: 1,000 fronts had made label edits 6.6 ms.
  - **Correctness:**
    - 20 tests in `libs/mercator/pcb/src/connectivity.test.ts`.
    - One of them is randomised: 600 adds and removes of tracks, vias, pads and labels, and every 50 steps each pair is checked
      against an engine built afresh.
  - **Rubber-banding:** `neighbours(id)` names the wire ends on a pin in microseconds, so a dragged symbol takes its wires along.
    The 60 fps drag is the editor's work (P2), not the engine's.
  - **The C# build compiles too** (`dotnet build Mercator.Pcb.csproj`, 0 warnings). The library is registered in the workspace: npm
    workspaces and the lock file, `tsconfig.base.json` path `@mintplayer/mercator-pcb`, the slnx, `.gitignore`,
    `.gitattributes`, `.editorconfig` and CLAUDE.md's list of twins.
  - **Run it:** `MERCATOR_BENCH=1 MERCATOR_BENCH_OUT=<file> npx nx run @mintplayer/mercator-pcb:test -c local --skip-nx-cache --
    -t "measures S3"`.
  - **D11 holds, with one change:** D16 puts the engine in Polyglot, not in pure TypeScript.
  - **The engine:** the `libs/mercator/pcb` Polyglot library (`Mercator.Pcb/pg/connectivity.pg`) holds one engine for sheets and
    board.
    - **Items:** capsules (tracks, vias, round pads, pin ends, junctions), polygons (pads, pours) and wires (joined at their ends
      only), in spaces (0 = the board, 1 and up = sheets) with layer masks.
    - **Labels** join by name: a local one on its sheet, a global one or a power symbol everywhere.
    - **Index:** a uniform grid of `Map<i53, List<i32>>`, with large items such as pours in a list that every query checks.
    - **Adding** merges the touched clusters into the largest.
    - **Removing** searches from the removed item's neighbours, all at once, and stops as soon as they meet. Only a real split
      relabels, and only the smaller part.
    - **Reads:** clusters, nets per cluster, shorts, and a ratsnest per net (Prim's tree, O(k²) per net).
  - Hot paths use dense slot arrays and no `Map.remove`, because `Map.remove` is O(n) on C#'s `OrderedDictionary`.

### 5.2 Polyglot transpiler wishes (to file as ONE issue)

The owner asked on 2026-12-16 that every change we want in the transpiler (`C:\Repos\MintPlayer.Polyglot`) be collected and filed
as one detailed issue on its GitHub repository. The list grows while the Polyglot spikes run (S3–S6). The issue is filed when they
are through. Each item is checked against Polyglot's SPEC before it is listed.

**Filed on 2026-12-16 as MintPlayer/MintPlayer.Polyglot#111**, after checking each item against SPEC.md and the prelude at
Polyglot's `5e560a6` (its master then; Spark pins `MintPlayer.Polyglot.MSBuild` 0.10.11):

- **Dropped, both our own gaps:**
  - item 9: SPEC §4.1 already has a top-level `const`, a compile-time scalar. `router.pg`'s `let hullShrink` could be one.
  - item 10: `--origin-info` already writes a Source Map v3 sidecar for TypeScript. It is opt-in, and our generate step does not
    pass it.
- **Merged:** item 11 into item 2.
- **Reframed:** item 8. SPEC §4.2 refuses mutable value types on purpose, and "`struct` may return post-v0.1 if a real need
  appears". The issue reports the router's measured need. Tuples exist; they are a `ValueTuple` on C# and an array on TypeScript.
- **Confirmed as written:** items 1–7. Item 5's template is `((a, b) => (a <= b ? a : b))($0, $1)` in the TypeScript plugin, 8 times
  in `connectivity.ts`.

1. **An unordered map with O(1) remove on every target.**
   - `Map<K, V>` is C#'s `OrderedDictionary`, whose `remove` is O(n) (SPEC §4, "Costs").
   - A hot structure therefore cannot remove from a map. `connectivity.pg` keeps its id-to-slot map growing with every id ever
     used (`slotOf.set(id, -1)`), and its grid cells as lists.
   - Wish: a `HashMap<K, V>` (C# `Dictionary`, TS `Map`, Python `dict`) for code that needs no order.
2. **`List<T>` has only `add`, `clear`, `removeAll` and `removeAt`** (the std prelude in `compiler.cpp`).
   - Wish: `removeLast()` (or `pop()`), `insert(i, x)` and `indexOf(x)`, all common in kernels.
   - Today's workarounds: `removeAt(count - 1)`, and a hand-written swap-remove (`removeValue` in `connectivity.pg`).
3. **No sized or filled construction of a list or an array.**
   - A `T[]` comes only from a literal (SPEC §4).
   - Prim's tree in `connectivity.pg` fills three lists with a loop of `add`s.
   - Wish: `List<T>.filled(n, value)`, or `T[](n, value)`, emitted as `new T[n]` plus a fill on C# and `new Array(n).fill(v)` on
     TS.
4. **A rounding that is the same on every target.**
   - `Math.round`'s own comment in the prelude says its halfway cases differ: C# and Python round half to even, JS rounds half up.
   - S4 rounds every written coordinate to 1 nm, in Polyglot code that runs as C# on the server and as TS in the browser. The two
     must agree bit for bit.
   - Wish: `Math.roundHalfAwayFromZero` and `Math.roundHalfEven` (or a `MidpointRounding` argument), identical on every target.
5. **`Math.min` and `Math.max` are emitted as an arrow function called on the spot:** `((a, b) => (a <= b ? a : b))(x, y)`, at
   every use, inside hot loops such as `connectivity.pg`'s bounds.
   - Wish: a module-level helper, or `Math.min`/`Math.max` for floats where NaN and -0 agree (or a ternary over temporaries).
6. **A wide product of two `i64`.**
   - Clipper2's exactness rests on 128-bit cross products (C# `Int128` or `Math.BigMul`). A Polyglot port of Clipper2 (D16) needs
     them.
   - On TS, `i64` is `bigint`, which makes every integer coordinate slow, and `i53` throws past 2^53. A cross product of 1 nm
     coordinates on a 300 mm board reaches 9e16.
   - Wish: `Math.bigMul(a: i64, b: i64)` (or an `i128`), emitted as `Math.BigMul` on C#. On TS, a plain-number fast path while
     the product is safe, and `bigint` only past it, as clipper2-ts does by hand.
7. **A grid key costs a checked `i53` in the hottest loop (S3, S6).**
   - `(cx + 33554432) * 67108864 + (cy + 33554432)` becomes nested `__pgCk53(...)` calls in every query of `connectivity.pg` and
     `router.pg`. SPEC says `i53` is checked by design.
   - Wish: a documented unchecked fast path (an `unchecked { }` block, or an `i53` op that wraps), or a built-in pair key
     (`Map<(i32, i32), V>`).
8. **Value types (S6).**
   - Every point or hull edge as a class costs an allocation, so the router keeps flat `List<f64>` and reuses one `Clip` object for a
     two-value result.
   - Wish: a `record struct` (C# `struct`, a plain object or a tuple in TS), or a tuple return.
9. **`const` for an f64 (S6).** A top-level `let hullShrink: f64 = 0.000001` becomes `export let` in TS, so it is mutable there.
   - Wish: `const`, emitted as `export const` and C# `const` (or `static readonly`).
10. **A source map (S6).** A CPU profile names the generated TS lines, not the `.pg` lines.
    - Wish: a source map from the TS output back to the `.pg` source, if none exists.
11. **List helpers, again (S6):** besides item 2, `addAll` (`AddRange`), `removeRange` and a copy constructor. The router copies its
    paths with loops and removes a vertex with two `removeAt` calls.

### 5.3 P0's foundations: the steps (2026-12-16)

Each step is checked off here as it lands. Tests are written with the code, and the app's own suites run once at the end (CI is
the sweep).

- [x] **F1, Spark: a program unit names extra rights (D25).**
  - `"rights": ["Action/Target", …]` on a program unit and on a group, in `ProgramUnit`, `ProgramUnitGroup` and
    `schemas/programUnits.schema.json`.
  - `Endpoints/ProgramUnits/Get.cs` shows a unit only when the caller holds its type's right and each named right. A group's
    rights gate all its units.
  - A Spark test covers it.
  - **Done:**
    - the loader and `--spark-verify-model` refuse a right that is not `Action/Target`;
    - the endpoint fails closed on one;
    - `GetProgramUnitsEndpointTests` and `ProgramUnitsLoaderTests` cover both.
- [x] **F2, the drawing kinds.**
  - `EMercatorDrawingKind` gains `PcbDesign`, `PcbSymbol` and `PcbFootprint`, appended so the stored values keep their meaning.
  - Each gets the lookup's three languages (D1's words).
  - `GET /api/mercator/drawings?kind=` takes them, but only for a caller with the kind's right.
  - My drawings lists neither designs nor parts (D1).
  - **Done:** `PcbKinds` (`Services/PcbKinds.cs`) holds each kind's right, quota and count.
    - A list without a kind lists drawings and style drawings.
    - A PCB kind without its right answers 400 `drawing.kind`, as an unknown kind does.
- [x] **F3, making one.** The custom actions `NewPcbDesign`, `NewPcbSymbol` and `NewPcbFootprint` on `Drawing`, as
  `NewStyleDrawingAction`:
  - each kind's quota (D24): `MaxPcbDesigns` 50, `MaxPcbSymbols` 2,000 and `MaxPcbFootprints` 2,000, in `MercatorQuotas`;
  - `MaxDrawings` keeps counting drawings and style drawings only;
  - the storage quota covers them all;
  - `DrawingService.MakeAsync` refuses a PCB kind without its right (D25).
  - **Done:** `CustomActions/NewPcbDrawing.cs`.
    - Spark's own New refuses a PCB kind: it comes from its action alone.
    - Each list withholds the making actions of the other kinds. The grid hides a withheld custom action and a withheld New.
    - Each test container now registers the caller's rights (`HeldRights`), because `DrawingService` asks `IPermissionService`.
- [x] **F4, the lists.**
  - `My_PcbDesigns`, `My_PcbSymbols` and `My_PcbFootprints` are custom queries on `Drawing`, and `My_PcbComponents` is one on
    `PcbComponent`, with D1's aliases.
  - The PCB group in `programUnits.json` carries D25's rights.
  - The model synchronize writes the model JSON, and the translations follow.
  - **Done:** the queries are in `Drawing.json` and `PcbComponent.json`, and the menu group in `programUnits.json`.
- [x] **F5, `PcbComponent`, a Spark entity, as `CodeLibrary`.**
  - **Fields:** name, prefix, description, library (D6's grouping text), gates (name, symbol drawing id), footprints (name,
    footprint drawing id, pin-to-pad rows) and parameters.
  - **Behaviour:**
    - the owner's alone (the row filter);
    - the quota `MaxPcbComponents` 2,000;
    - account deletion removes them, and the personal data export lists them.
  - Its form is P1's.
  - **Done:** `PcbComponentTests` covers it.
    - The deletion and the export go page by page, a session per page: 300 components in the test.
    - `MercatorAccessTests` allows the two component files: they read a component's owner, not a drawing's.
- [x] **F6, the PCB folder tree.**
  - `Folder` gains a scope, Drawings or Pcb. An absent scope reads as Drawings, so the stored folders need no migration.
  - A drawing is filed only into a folder of its own scope.
  - **Done:**
    - A folder is made in its parent's tree, and its scope never changes.
    - Names are unique per tree.
    - A move keeps to one tree (400 `move.scope`).
    - My folders is the drawings' tree.
    - `Folder.Scope` is read-only and hidden (`showedOn: None`). L8 makes it writable, posted on a create: no PCB folder could be
      made otherwise (§5.4 L8).
    - The PCB tree's own page, which makes a top-level PCB folder, comes with P1: L8's file manager on the PCB lists.
- [x] **F7, the guard by document kind (S1's open item).**
  - A per-command `pcb: allow | refuse | guarded` in `core/src/commands.ts` greys out the commands a PCB kind refuses.
  - The worker's modify dispatch refuses them as well.
  - **Done, following S1's design:**
    - **`refuse`:** scale, divide, measure and overkill. The survey group refuses by default (`pcbUseOf`).
      - The page greys them out and logs `app.messagePcbRefused`.
      - The worker refuses a refused modify command as well.
    - **`guarded`:** mirror, trim, extend, fillet, chamfer, break, join, explode and makeBlock. They run, and P1–P3 guard each
      PCB shape in the CAD library (S1: `like()`, `transformEntity`).
- [x] **F8, the gates.**
  - The model, security and translations synchronize; the translations golden; the route snapshot if an endpoint moves.
  - `--spark-verify-security`.
  - **Done:**
    - The model synchronize ran twice; the second run kept the hand-set `Folder.Scope` and the `My_PcbComponents` query.
    - `--spark-synchronize-security` wrote exactly the four new Administrator grants into the posture baseline, and
      `--spark-verify-security` passes.
    - Mercator has no translations golden, and no endpoint moved.

### 5.4 P1, the library: the steps (2026-12-16)

Branch `feat/851-mercator-pcb-p1`, from master `57645dadf` (P0 merged as #864). One pull request (D23), still behind D25's rights.
Each step is checked off here as it lands. Code and its tests are written first, and the build and the touched suites run once at
the end (the owner's workflow); CI is the sweep.

**Order.** L1 comes first, because every other step builds on its types. L2–L5 are each inside one library, so agents can write
them side by side. L6–L8 are the app's, and L9 waits for L3's and L4's gap list.

- [x] **L1, the part's own data (main thread).** In `pcb.pg`:
  - `PcbDesign` gains `part: PcbPartInfo?`, set on a symbol or a footprint drawing:
    - its source and licence (D8: `mercator`, `librepcb`, `kicad` or `own`, with an SPDX id), kept through every copy and edit;
    - its library name (D6), description and datasheet link (D19);
    - for a footprint, the mask and paste expansion its pads inherit (D18), and the assembly type, derived unless overridden
      (`PcbAssemblyType`: ThroughHole, Smd, Mixed, None).
  - `PcbComponent` (the server entity, F5) gains `Source`, `Licence` and `Datasheet`; the model synchronize writes them.
  - **The pack format**, in `libs/mercator/pcb`: a pack holds parts (a symbol's entities, a footprint's entities, or a component)
    without a drawing's template, plus an index entry per part (S12). Defined in `.pg`, so the pack builder and the browser read
    one format.
  - **Done (2026-12-16):**
    - `PcbPartInfo` and `PcbAssemblyType` in `pcb.pg`, and `PcbDesign.part`. The design's `PcbComponent` also gains a
      description and a datasheet, for the BOM. The XRecord's class map knows the new member (`pcb-xrecord.ts`).
    - `Mercator.Pcb/pg/pack.pg`: the parts as plain shapes, pins and pads, in mm with y up and angles in radians. A component
      names its symbols and footprints as `library:name`. A converter returns its library with the parts it skipped, each with a
      reason (`PackConversion`).
    - **The PCB library cannot import the CAD library's `.pg`**, so the pack format has its own enums with the same values.
      `pack-enums.test.ts` keeps each pair equal.
    - `Mercator.Pcb/pg/sexpr.pg`: the S-expression reader both part readers share, with `sexpr.test.ts`.
    - The server's `PcbComponent` gains `Datasheet`, `Source` and `Licence`. The model synchronize and their texts in three
      languages come in L10, with the records-schema golden (`SPARK_UPDATE_GOLDEN=1`).
    - The PCB library's tests and type check pass (61 passed, the 10 benchmarks skipped), and both Polyglot projects build in
      C#.
- [x] **L2, the footprint wizard (D7, D17), in `libs/mercator/pcb`.**
  - **The families:** chip R, C, L and LED (0201–2512, both sizes in the name: `R_0603_1608Metric`, D19), SOD, SOT-23 (3, 5, 6
    pins), SOT-223, SOIC, SSOP, TSSOP, QFP, QFN with an exposed pad and its vias, DIP, SIP, pin headers 1×N and 2×N, TO-92,
    TO-220 and screw terminals.
  - **The pads** come from the body, lead and pitch dimensions with the public fillet formulas: toe, heel and side, at three
    densities. IPC-7351's names are used, and none of its tables is copied.
  - **The rest of a footprint:** silk, fab outline, courtyard (rounded to 0.01 mm) and the pin-1 marker, each on its layer role,
    plus the `{Designator}` and `{Value}` placeholders.
  - **The box symbol (D17):** from a pin table (number, name, type): inputs left, outputs right, power top and bottom, on the
    100 mil grid.
  - **The pin table parser:** pasted from a datasheet or a spreadsheet, tab, comma or space separated.
  - **Tests:** every family's pads against worked examples, the symbol's pins on grid, and the parser.
  - **Done (2026-12-16, an agent in a worktree):** `wizard.pg` and `boxsymbol.pg`, with `wizard.test.ts` and
    `boxsymbol.test.ts` (36 tests).
    - **The API:**
      - `makeFootprint(WizardInput): PackFootprint`, with the presets `chipPreset(kind, size)`, `sodPreset(code)`,
        `wizardPreset(family, pins, pitch)` and `headerPreset(rows, perRow, pitch)`;
      - `parsePinTable(text): PinTable` (rows, and errors by line);
      - `makeBoxSymbol(name, rows): PackSymbol`.
    - **SMD pads** come from Z, G and X with a root-sum-square tolerance (fabrication 0.10, placement 0.05). The fillet goals
      per lead type and density are the agent's, inside the ranges that public application notes give. No IPC table is
      copied.
    - **A QFN's paste** is a grid of `Aperture` pads with the exposed pad's number. The copper pad itself gets no paste
      (`inheritPaste` false, an expansion of minus half its smaller side). Pack-drawing (L6) and the Gerber writer (P4) must
      read an aperture as paste only.
    - **Known limits:**
      - QFP, QFN and SO bodies are estimated from the pin count and pitch, and a datasheet's values override them (`bodyX`,
        `bodyY`, `leadSpan`). L9 checks them against datasheets.
      - The through-hole names follow an IPC-style pattern of the agent's own (`DIP762W46P254L959H508Q8N`).
      - The courtyard covers the body and the pads, and the pin-1 marker on silk may sit outside it.
      - There are no rectangular QFNs or QFPs yet.
- [x] **L3, KiCad's reader (S11, D8), in `libs/mercator/pcb`.**
  - An S-expression reader, and `.kicad_sym` and `.kicad_mod` mapped onto our symbol and footprint entities. It is written from
    KiCad's published file-format documentation, clean-room.
  - **Normalisation:** degrees to radians; KiCad's layers to our roles (`F.Cu` copper 0, `F.SilkS` SilkTop, and so on); its
    fields to our placeholders (`Reference` to `{Designator}`); pins kept on the 50 mil grid.
  - Every part gets source `kicad` and licence `CC-BY-SA-4.0`.
  - What does not convert is listed with a reason, never dropped silently.
  - **Tests:** fixtures we write ourselves from the documentation, never copies of KiCad's files.
  - **Done (2026-12-16, an agent in a worktree):** `Mercator.Pcb/pg/kicad.pg`, `readKicadSymbols(text, library)` and
    `readKicadFootprint(text, library)`, each a `PackConversion` that never throws; `kicad.test.ts`, 13 tests.
    - A symbol is a component. Each unit is a gate and a `PackSymbol` (`name_A`, `name_B`… or `name` for one unit), with the
      unit-0 graphics and pins copied in. `extends` resolves within the file. The default footprint's map is pin number = pad
      number.
    - **Coordinates:** footprints flip y. KiCad's footprint angles run counter-clockwise on screen, so they stay as they are
      after the flip; negating them as the brief said would have mirrored every rotated pad. Symbol libraries are y-up. A
      KiCad pin's `at` is its free end, and its angle points towards the body: `PackPin` x, y is `at + length·dir(angle)`, and
      its rotation is `angle + 180°`.
    - **Assumed where the documentation is silent, to check against the real library in L5's report:**
      - a trapezoid's `rect_delta` narrows one edge and widens the opposite one by the delta;
      - `solder_paste_margin_ratio` times the pad's smaller side;
      - a custom pad's anchor is dropped, and its one polygon becomes the outline.
    - **Listed, the part kept:** an old-form arc, a zone, a text box, a dimension, a group. **Listed, the footprint left
      out:** an unknown pad type or shape, a custom pad with no polygon or with several primitives.
    - **Open for P2:** a hidden pin keeps its place with name and number hidden. KiCad's hidden power pins join a net by their
      name, which is schematic work (P2) and may want a `hidden` member on `PackPin`.
- [x] **L4, LibrePCB's reader (S13, D8), in `libs/mercator/pcb`.**
  - LibrePCB's `.lp` files: symbol, package, component and device, mapped onto symbol, footprint and component. A device's
    pad-to-signal map becomes the component's pin-to-pad map.
  - Source `librepcb`, licence `CC0-1.0`. Unconverted parts listed with a reason.
  - **Tests:** our own fixtures, as in L3.
  - **Done (2026-12-16, an agent in a worktree):** `librepcb.pg`, with `librepcb.test.ts` (23 tests, among them two libraries
    referring to each other).
    - **The API:** `LibrepcbReader` takes each element with the library it came from: `addSymbol`, `addPackage`, `addComponent`
      and `addDevice`, each `(text, library)`, returning `""` or why not. Its `finish()` returns one `PackConversion` per
      library fed. References are `library:name` into whichever library holds the target, and a UUID in a library that was not
      fed is listed with the UUID.
    - **Devices:**
      - A device whose component is in its own library adds a footprint choice to that component, one per footprint of the
        package.
      - A device whose component is elsewhere (Diodes Incorporated's, on LibrePCB Base's components) becomes a component of
        its own library, named after the device, with the component's gates, prefix and parameters.
      - The map runs from a device pad to its signal to the gate pins on that signal. A pad with no signal stays out of the
        map.
    - **Names:** LibrePCB's identity is the UUID, so each kind's elements are sorted by UUID, the first keeps its name, and
      the later ones get ` (2)`, ` (3)`. A package with several footprints gives `<package>_<footprint>`.
    - **Pins:** LibrePCB symbol pins have names, not numbers. `number` is the pin's name (`name#k` when it repeats, `?i` when
      it is empty), the number is hidden, and the component's map uses the same numbers. LibrePCB's pin position is its free
      end, as KiCad's is.
    - **As the real files have it, not as the brief guessed:**
      - there is no `tht` side, and a pad with a hole is through-hole;
      - `roundrect` with a radius covers rect, round, oblong and rounded rect;
      - stop mask or paste `off` becomes an expansion of minus half the pad's smaller side, since the pack format has no "off";
      - names go on SilkTop and values on FabTop;
      - zones become keep-outs.
    - **Not read yet:**
      - a gate's position;
      - a signal's role, so LibrePCB's pins stay Passive (P2's ERC will want it);
      - a device's manufacturer parts and attribute overrides;
      - translations.
    - **Listed and left out:** a slot that is neither along x nor along y, a curved slot, a hole off the pad's centre, and a pad
      with more than one hole.
- [x] **L5, the built-in packs (S12, D8)**, the attribution page excepted (L8).
  - **The pack builder** reads each upstream library at a pinned version, with its archive's SHA-256 checked, converts it with L3
    and L4, and writes `packs/<source>/<library>.json.gz` and the index.
  - **Built, never committed** (the repository's rule on generated files):
    - an Nx target writes them under the app's `wwwroot/packs`, gitignored, for development;
    - a stage of the Mercator image builds them from the same pins, cached by Docker while the pins hold.
  - **The attribution page:** each pack's source, version, licence and link. KiCad's pack is labelled CC-BY-SA 4.0 in About and on
    each part (D8).
  - **The gap list:** the builder writes which of the wizard's families neither pack covers; L9 works through it.
  - **S11 and S13's check, revised:** their "50 parts pass ERC and DRC" needs ERC (P2) and DRC (P3). P1 checks instead that
    every part converts or has its reason, pins sit on the grid, and each component's pin-to-pad map names pads that exist. ERC
    and DRC on 50 sampled parts move to P2 and P3.
  - **Built so far (2026-12-16):** `libs/mercator/pcb/Mercator.Pcb.Packs`, a C# console on the PCB library's C# side.
    - **The pins** (`pins.txt`): KiCad's symbols and footprints at tag 10.0.9, as GitLab's zips of the tag's commit (31 MB and
      29 MB), and LibrePCB's 39 official libraries at the commits that LibrePCB's own library API lists (43 MB). Each line
      names the content hash, the URL and the home page for the attribution.
    - **A pin is the SHA-256 of the archive's content, not of its bytes:** the SHA-256 of the lines `sha256sum` prints for
      every file below the archive's top folder, sorted by path. The first full build failed: GitHub's zip of
      CUI_Devices.lplib no longer matched the SHA-256 that LibrePCB's own API publishes for it, while 8 others did. GitHub
      and GitLab make a commit's zip on request and may zip it again differently, but the commit's files cannot change.
      - A different content hash is a different archive. The builder names every mismatch in one run, and keeps the archive
        under its own hash, so checking it and pinning it costs no second download.
      - `fetch.sh` only downloads, and the builder checks every archive (`--offline`) before it reads one.
    - **The archives are never unpacked to disk.** The builder reads each zip's entries in memory, so a path in an archive
      cannot write outside the cache.
    - **KiCad's same-named libraries merge.** KiCad has a `Connector` symbol library and a `Connector.pretty` footprint
      library. They become one pack library, because a reference (`Connector:...`) is resolved by what it refers to.
    - **LibrePCB's libraries are read together:** most reference LibrePCB Base's elements by UUID. "Diodes Incorporated" has 26
      devices and no packages of its own. One reader takes every library, then returns each with its own elements.
    - **The checks, after conversion:**
      - a symbol or footprint with a number that is not finite is left out, with its reason;
      - a component whose gate's symbol is missing is left out;
      - a footprint choice whose map names a missing gate, pin or pad is left out of its component, with the reason;
      - a pin whose free end is off the 1.27 mm grid is reported, and kept.
    - **The gap list:** a name probe per wizard family and common size, in KiCad's naming or IPC-7351's. A probe that matches
      no footprint is a gap. Names are a proxy, and L9 checks each gap.
    - **The output:**
      - `<source>/<library>.json.gz`, with the library's name made safe for a file name;
      - `index.json.gz`, with every file (source, library, licence, version, path, part count, home page) and every part;
      - `report.json`, with the counts, every skip with its reason, the off-grid pins and the gaps.
      - Numbers are rounded to six decimals. The folder is built beside the target and swapped in whole, and the builder
        refuses to replace a folder that is not a packs folder.
    - **Served at `/packs` from `apps/Mercator/Mercator/packs`, not `wwwroot/packs`** (`MercatorStaticFiles.UsePacks`). The Web
      SDK's static web assets would otherwise fingerprint and compress every pack on each build. Without the folder, or for a
      file that is not there, `/packs` answers 404, never the SPA's index.html.
    - **Development:** `npx nx run Mercator.Pcb.Packs:packs` downloads into the gitignored `.cache` and writes the folder.
    - **The image:** a `packs` stage copies `pins.txt` and `fetch.sh` first, so Docker keeps the downloads while the pins hold.
      It then restores the two projects from nuget.org alone (`packs.nuget.config`), runs the builder `--offline`, and the
      final stage copies `/packs`. The builder sets `SparkApplication` false: `Directory.Build.targets` takes every Exe for a
      Spark app.
    - **The first full build (2026-12-16), in 41.5 s:**

      | Source | Libraries | Symbols | Footprints | Components | Listed |
      |---|---|---|---|---|---|
      | KiCad 10.0.9 | 356 | 28,197 | 15,226 | 22,937 | 972 |
      | LibrePCB (39 libraries) | 39 | 743 | 2,521 | 1,621 | 29 |

      - The packs are 22 MB, and the index is 0.98 MB gzipped. Every pin ends on the 1.27 mm grid.
      - The gap list has 2 entries: chip capacitors in 2010 and 2512. They are rare parts, and L9 decides whether the wizard
        makes them or the gap is closed with a reason. (L9: closed. They are resistor cases, which the probe gave capacitors
        too.)
    - **What the real libraries showed:**
      - **KiCad 10 keeps its symbols as `.kicad_symdir` folders**, one file per symbol, and a derived symbol extends a parent
        in another file. The first run therefore read 0 symbols. `kicad.pg` gained `readKicadSymbolFiles(texts, library)`,
        which reads a folder's files together.
      - **KiCad, footprints:**
        - 246 footprints are left out, because a custom pad made of lines, arcs or circles, or of several primitives, has no
          single outline;
        - 221 footprints keep everything but their zones, and 37 everything but their groups.
      - **KiCad, footprint choices:**
        - 238 choices name a footprint that is not in the pack, mostly the left-out ones above;
        - 222 choices name a pin that lands on a pad the footprint lacks. These are KiCad's own data: MC9S08AC128xFGE has 44
          pins, among them pins 45 to 47, while LQFP-44 has pads 1 to 44.
      - **LibrePCB:** a footprint may leave a package pad out (TO-220AB's TAB has no pad in any of its footprints). The reader
        now maps a footprint choice only to the pads that footprint has. Before that, 24 choices were dropped.
    - **Left for L8:** the attribution page, from the index's files. Each file carries its source, version, licence and home
      page.
- [x] **L6, the symbol and footprint editors (D6), in the app**, the E2E excepted (L10).
  - **A part's template:** a PCB part drawing starts from a minimal template (S12): no survey styles, blocks or layouts, in mm,
    with the layers of its kind by role (a symbol's Schematic layers; a footprint's copper, silk, fab, courtyard, mask and paste,
    top and bottom).
  - **The tool sets,** shown by the drawing's kind as a style drawing shows its own (`toolShown`):
    - **A symbol:** the Pin tool (number, name, type, length, orientation) on the 50 mil grid; line, rectangle, circle, arc and
      text; the placeholders; a "pins on grid" check.
    - **A footprint:** the Pad tool with every kind, shape and stack (D18); mask and paste expansion; silk, fab and courtyard
      drawing; the pin-1 marker; a mm grid.
  - **Properties** of a pin and of a pad in the properties window; the CAD library guards each PCB shape under F7's guarded
    commands (mirror, explode, and so on).
  - **Built (2026-12-16):**
    - **The CAD library:** `PcbDraft`, a pin, pad, text or marker at a point, put on the layer of its PCB role whatever the
      current layer is (`layerOfRole`, `pcbDraftLayer`).
    - **The PCB library:** `pack-drawing.ts`:
      - `partTemplate`;
      - a pack's symbol or footprint to a drawing and back (`symbolToDrawing`, `footprintToDrawing`, `drawingToSymbol`,
        `drawingToFootprint`).
    - **The snap library:** the commands PIN, PAD, PLACEHOLDER and PIN1, and the property rows of a pin and a pad.
    - **The app:**
      - the tools shown by the drawing's kind (`toolShown`), with the survey group hidden in a PCB drawing;
      - the pin and pad dialogs;
      - "Pins on grid", which the worker answers (`pcbPins`).
    - **The model:**
      - MercatorShape's 23 pin and pad attributes, with labels in en, fr and nl;
      - the lookups MercatorPcbPinType, MercatorPcbPadKind and MercatorPcbPadShape, one file each;
      - `PcbComponent.Source` and `Licence` read-only (D8). See L8: the server sets them.
  - **The check by hand (2026-12-16)**, on a local Administrator account, found four defects, all fixed:
    - **A part opened at 1:500.** The new-drawing template keeps no scale, and none reads as 1:500 (styles PRD D29). A line's
      printed width is then 500 times as wide in the model, so a 2.54 mm pin showed as a disc 12 cm across. `partTemplate` sets
      1:1 through the drawing scale's own command (`drawingScaleCommand`).
    - **A part was typed in the user's survey units.** In metres, "0,-2.54" placed a pin 2.54 m away.
      - A PCB drawing is now typed and shown in mm and degrees.
      - Its status bar has no coordinate system, plot scale, second system or drawing-unit menu.
      - P3 adds mil and the board's own display unit (D10).
    - **A pad showed a pen's width larger than its copper.** Its outline, drawn so its edges snap, took the entity's pen. Pads
      and vias now outline their copper and drill as hairlines, and the fill keeps the entity's style.
    - **The tool titles named their alias twice** ("(PIN) (PIN)"). The toolbar adds it itself.
  - **Checked by hand:**
    - a new symbol and a new footprint open on their templates, in mm at 1:1, with their layers by role;
    - the Pin and Pad dialogs open and place on the grid;
    - pins go on Schematic and pads on F.Cu (hiding F.Cu hides the pads);
    - "Pins on grid" reads "All 2 pins end on the 50 mil grid";
    - the property sheet shows a pad's number, kind, shape and size.
  - **Left:** the E2E for both editors (L10). The part layers are all white; the board's layer colours come with P3 (D9).
- [x] **L7, components (D17, D19), in the app**, the E2E excepted (L10).
  - **The component editor:** a form with the gates, the footprints with a pin-to-pad map each, the parameters with defaults, a
    symbol preview beside a footprint preview, "auto-map by number", and the review of "Other footprint…".
  - **"New component":** the wizard's package, a pasted pin table, and out come the footprint, the box symbol and the component
    with its map filled in. An existing symbol or footprint can be picked instead, and the generator never overwrites a symbol the
    user edited.
  - **How (2026-12-16):** Spark's own form, with three additions, rather than a page of its own.
    - **The pickers:** a gate's `Symbol` and a package's `Footprint` are references to Drawing through the queries P0 made,
      `My_PcbSymbols` and `My_PcbFootprints`. Spark's reference picker then lists the user's own parts, and a deleted one is
      hidden as any unreadable reference is.
    - **The default footprint is the first** (D19). The list is `[Sortable]`, so it is reordered by dragging, and no flag can
      disagree with the order.
    - **The map has a panel of its own:** "Pins and pads", a detail panel (`withDetailPanels`) on a component's page.
      - `PinPads` is `showedOn: None` in the model, so the form never shows it as a grid. The form still sends it back as
        loaded.
      - For the package chosen, the panel shows the symbols beside the footprint, and the table: gate, pin, name, type and
        pad.
      - Pointing at a row marks its pin and its pad in the previews.
      - It lists the pins with no pad, the pads with no pin, and the rows that name a pin, pad, gate or package that is gone.
      - "Map by number" fills each pin without a pad with the pad of its number, and keeps what was mapped by hand.
      - It saves through Spark's update, with the etag it loaded.
      - The previews are SVG, drawn from the parts read back from their drawings (`drawingToSymbol`, `drawingToFootprint`).
        The PCB library's `symbolPreview` and `footprintPreview` give the shapes, so L8's lists can use them too.
    - **A new component is the user's own:** a before-save interceptor sets `Source` to `own` on a create, since the form
      cannot write it (D8). L8's copy sets the pack's source and licence on the server.
    - **"New component"** is a button on the components list: a dialog with the name, the prefix, the package and the pins.
      - **The package:** the wizard (family, preset, density), or one of the user's footprints.
      - **The pins:** a pin table to paste, filled in for the family (1 and 2 for a resistor, K and A for a diode), or one of
        the user's symbols.
      - Both previews update as the values change.
      - **Create** makes the new drawings first (footprint, then symbol, each on its template), then the component with
        one gate, one package and the map by number.
      - If a step fails, it deletes the drawings it made, so nothing is left halfway (D24).
      - It only ever makes new drawings, so it can never overwrite a part the user edited.
  - **Built (2026-12-17):**
    - **The PCB library:**
      - `component-map.ts`: `checkMap`, `mapByNumber`, `compareNumbers` (pin and pad numbers in natural order) and `padNumbers`;
      - `part-preview.ts`: `symbolPreview` and `footprintPreview`, the shapes by preview layer;
      - `new-component.ts`: `prefixFor`, `defaultPinTable` and `newComponentParts` (the footprint, the box symbol and the map);
      - the pin table takes "power in", "power input", "power out" and "power output" as types, written as a datasheet does.
    - **The CAD library:**
      - `writeDocumentDxf` writes a whole document with Mercator's own members as XRecords, as `exportDrawing` does. The bare
        generated `writeDxf` writes only what has a DXF code, so a part written in memory lost its pins, pads and layer roles.
        It also covers L6's template. A document with neither PCB data nor an animation is written byte for byte as before.
      - `StreamedRestore` restores those members as the app's streaming import reads the parts: the design and the layers at
        the head pass, each entity as it comes. `restorePcb` and `restoreAnimations` were split into head and entity halves
        for it, and `readCadFile` still uses them whole.
    - **The app:**
      - the "Pins and pads" panel (`withDetailPanels`), its pins in number order per gate;
      - "New component" (`withQueryListActions`), a button and a dialog;
      - `makePcbPart`, which writes a part drawing through `writeDocumentDxf`, as every in-memory drawing now is;
      - `rowTypeResolver` and `failureText` (`pcb-component-rows.ts`, `pcb-parts.ts`).
    - **The server:** a before-save interceptor that makes a component created in the form the user's own (`Source` `own`, no
      licence).
    - **The model:** the two references, `[Sortable]` footprints, `PinPads` hidden (`showedOn: None`), and the four row grants
      below.
  - **The check by hand (2026-12-17)**, on a local account, found nine defects, all fixed:
    - **An AsDetail row sent as a plain dictionary was stored as null.** Rows travel as nested persistent objects
      (`dictToNestedPo`).
    - **Every list was stored empty, with no error.** A row type is not in `/spark/types`; it travels in its parent's
      `detailTypes`. `rowTypeResolver` looks there first, then in the catalogue, as Spark's own form does.
    - **The create was refused with a 404,** "Authorization DENIED for New/PcbComponentFootprint". P0 granted the component but
      none of its four row types, and a new, edited or dropped row needs `New`, `Edit` or `Delete` on its own type. The
      component's group (D25) now has `EditNewDelete` on `PcbComponentGate`, `PcbComponentFootprint`, `PcbComponentPinPad` and
      `PcbComponentParameter`, as QnA grants `QuestionTranslation`.
    - **A delete answered "Failed to fetch".** Spark answered 204 with a JSON body, which the browser cannot read once it is
      compressed. A #803 follow-up in Spark: a 204 with no result and no client operations is a bare 204, and one with
      operations is a 200. The .NET client reads a create's 200 with no result as cancelled too.
    - **A failure read "[object Object]".** `failureText` reads Mercator's refusal body and Spark's error body.
    - **"power in" was an unknown type, and the table's notes blocked Create.** The new type words above; the notes are
      warnings now, and Create needs a name and a complete map only.
    - **The parts came back without pins or pads, and their layers as "other":** the bare `writeDxf`, fixed by
      `writeDocumentDxf`.
    - **Then they came back the same way still.** The app's import streams a file (D33) and restored no XRecord at all, so
      every PCB part, and every animation of #850, came in as inert records. Fixed by `StreamedRestore` in the import worker.
    - **The panel listed the pins in the symbol's order** (inputs, then outputs), so a datasheet could not be followed down it.
      It lists them by number now.
  - **Checked by hand:**
    - "New component" on the components list, for a SOIC-8 op-amp from a pasted table: the previews, the prefix U, Create,
      and `?lang` kept on the way to the new component;
    - the component's page: 8 pin rows, "Every pin has a pad, and every pad a pin.", the symbol beside the footprint with
      pins and pads on their layers;
    - a pin on two pads saved and stored as 9 rows, with the gate, the footprint, the Value and `Source` `own` kept;
    - a pad that does not exist is marked invalid with the three alerts, and "Undo changes" puts the map back;
    - the edit form's reference pickers list the user's own symbols ("Select Symbol"), and its save sends `PinPads` back as
      loaded;
    - a second component from one of my symbols and one of my footprints makes no new drawing;
    - a delete answers a bare 204.
  - **Open:** the pin table's notes are English: they are the PCB library's own strings, not the app's texts.
  - **Left:** the E2E for "New component" and the panel (L10).
- [x] **L8, the library tools.**
  - **Lists:** grouped by library name; search across own and built-in parts (the index, searched in the browser); each list marks
    the built-in parts and shows their source.
  - **Copy to mine:** a built-in part becomes the user's own documents, with its source and licence kept (D8).
    - `PcbComponent.Source` and `Licence` are read-only in the model (L6), so the server refuses a posted value. The copy, the
      import and L7's wizard therefore set them on the server, in a custom action or the component's save hook, never through
      the form.
  - **"Import my own KiCad parts":** L3 in the browser. Over a quota it says so before it starts, never halfway (D24).
  - **The PCB folder tree's page,** which makes a top-level PCB folder (F6's note).
  - **How (Claude, 2026-12-17):**
    - **"Parts library", a page of Mercator's own** (`/pcb/parts`, a `url` unit of the PCB group under the component right).
      Spark's lists neither group nor reach the static packs, so the three lists stay for managing one's own documents, and
      this page holds both kinds of part.
      - **Tabs:** components, symbols and footprints.
      - **What it lists:** the built-in index (`/packs/index.json.gz`, loaded once a session and unpacked with
        `DecompressionStream`), the user's components, and the user's symbols and footprints.
      - **The search** matches every word against the name, description, keywords and library. A source filter offers All,
        Mine, KiCad and LibrePCB.
      - **Grouping:** by library, collapsed with a count; a search that leaves three groups or fewer opens them. A group shows
        100 rows, then "Show more", since KiCad's largest libraries hold thousands.
      - **A row** shows its name and description, and whether it is copied; the group's heading carries the source badge, and
        the selected part its licence.
      - **The selected part** shows its preview, its library, source, licence and version, and a link to the attribution.
        One of mine opens; a built-in one is copied.
    - **A user's own symbol or footprint is grouped by `Drawing.Library`** (D6's `Library` attribute).
      - It is set at the create, from the library the part's info names, and changed on the parts page ("Library…", through
        the drawing's update). The server never reads a record (D32), so it is a column of its own, as the entity count is.
      - Inside the app, `Drawing.Library` is the part's library. The part's info in the content keeps the library it was made
        with, for a file; P6's part export writes the column's value into it.
      - The lists show it, and the drawing's form does not: Spark has no per-object visibility, and a survey drawing has no
        library. The file manager leaves out each list's meaningless columns: My drawings has no Library column, and a PCB
        list has no coordinate system, linework or kind (built below).
    - **Copy to mine** (D8):
      - The browser makes the drawings, each part's info carrying its source, licence, upstream name and library. A part copied
        before, with the same upstream name, is reused rather than made twice.
      - The component then names the built-in part it copies in `Upstream` (`source/library:name`). Its before-save hook looks
        that part up in the server's own copy of the index, and sets `Source` and `Licence` from the index's file. An unknown
        part is refused, and `Upstream` never changes after the create.
      - A KiCad component often has no footprint (KiCad's generic `Device:R`): the copy then has its symbol and no package.
    - **"Import KiCad parts…"** on the page: `.kicad_sym` and `.kicad_mod` files, or a `.pretty` folder's files, through L3's
      reader in the browser. The parts are the user's own (`own`): their licence is whatever the files came with. The counts
      it would add are checked against what the user has and may have before the first part is made.
    - **The attribution** is a section of `/licenses`, beside the other data Mercator ships: each pack's source, version,
      licence and home page, read from the server's index. `/about` names the two libraries and links to it (D8: "in About
      and on each part"), and the parts page links each built-in part to it.
    - **The PCB folder tree:** the file manager of My drawings also serves the three PCB lists, which share the PCB folders
      (`My_PcbFolders`). Each list shows its own kind in them.
      - F6 made `Folder.Scope` read-only, so no PCB folder could be made at all: a new folder always got the drawings' scope,
        and a subfolder of a PCB folder then failed its parent's check.
      - `Scope` is now posted on a create and stays hidden on the form. F6's rules hold: a folder's scope is its parent's,
        and never changes after the create. A PCB folder also needs the right of a PCB kind (D25).
      - An upload into the PCB tree is not offered: an upload makes a drawing, which a PCB folder never holds.
  - **Built (2026-12-17).** Beyond the plan above:
    - **Server:**
      - `GET /api/mercator/library/pcb-usage` answers each part kind's count and limit, for the checks before a copy or an import.
        Without a PCB right it answers 404 (D25).
      - `PcbKinds.MayAnyAsync`, the right of any PCB kind, guards the PCB folder tree: `My_PcbFolders` lists nothing without
        one, and a PCB folder's create is refused.
      - The drawing list answers each drawing's `folderId`.
      - `PcbComponent.Upstream` shows in the component list ("Copied from"), so the page knows which built-in components the
        user has copied. The form still never shows it, and its save sends a field it does not show back as loaded
        (`spark-po-edit` `onSave`), so an edit keeps it.
    - **The file manager on the PCB lists:**
      - A folder's delete takes every drawing in the tree, of every kind, but a PCB list shows its own kind. The confirmation
        therefore counts the other PCB kinds in the folders too, read from the drawing list's `folderId`.
      - A PCB kind's quota (2,000) is above one request's 1,000 rows (`QueryReadPath.MaxTake`), so its list reads page by page.
      - The plans and the parts share Drawing's query columns, and each list leaves out what means nothing to it: a part has
        no coordinate system or linework, a PCB list holds one kind, and a plan has no part library.
    - **The copy:**
      - A component's symbols and footprints are found first; one the packs do not have refuses the copy before anything is
        made.
      - Its packages are named by their footprints; two of one name, from two libraries, take " (2)". A pin on several pads
        is a row per pad.
      - The copy then shows among the user's parts, selected.
    - **The user's own component** opens on its page and has no preview: its parts are drawings, shown on its own page (L7).
    - **The import** shows what it made: its tab, the user's parts, no search, and its libraries' groups open. The files it
      cannot read are listed apart.
  - **Checked by hand (Claude, 2026-12-17)**, as the check account, with the app on the local host:
    - **The page:**
      - "Parts library" is in the PCB menu.
      - The page lists 24,560 components, 28,944 symbols and 17,749 footprints, grouped by library with their source
        badges.
      - A search for "lm358" counts each tab and opens the one group it leaves.
      - In French it reads fully, with no raw keys.
    - **A KiCad component:**
      - `Amplifier_Operational:LM358` shows its licence, version, source, credits, datasheet and first gate's symbol.
      - The copy made its three gate symbols, each with its library and upstream name, and the component, which the server
        gave source `kicad` and licence `CC-BY-SA-4.0`.
      - An edit of its description on its own page saved, `Upstream` kept.
      - A second copy is offered as "Show my copy" and makes nothing (4 components before and after).
    - **A LibrePCB component:** "Adafruit VEML7700 Breakout" shows its symbol from "LibrePCB Integrated Circuits" and its
      footprint from "Adafruit". Its copy made both footprints, and its pins panel reads "Every pin has a pad, and every pad a
      pin", pins 1–5 on Vin, 3Vo, GND, SDA and SCL.
    - **"Library…"** moved a copied symbol to "Op-amps", and the page showed it there, selected.
    - **The import:**
      - A footprint written for the check (two pads), with a text file beside it, made the footprint, in no library, with
        its preview.
      - The text file is listed as unreadable.
      - Imported a second time, the footprint was named "CheckPads_2 (2)".
    - **`/licenses#pcb-libraries`:** it lists each pack file, and the page's links open it in a new tab.
    - **The PCB folder tree:**
      - A folder made in the symbols list shows in the footprints list's tree, and never in My drawings.
      - A footprint moved into it (Cut, Paste) is counted by the folder's delete from the symbols list ("0 folders and 1
        drawing").
      - The PCB lists offer no upload, and My drawings still does.
    - **Found and fixed by the check:**
      - "Library…" called `PUT /api/mercator/drawings/{key}` (405): the update is `/{key}/meta`.
      - "1 parts imported." now reads "Parts imported: 1.".
      - The import left the page on the tab and search it had, out of sight of what it made.
      - A part showed a coordinate system and linework, and a plan an empty Library column.
- [x] **L9, the datasheet gap seed (S8, D7).**
  - For each family on L5's gap list, the dimensions come from the manufacturer's datasheet or the JEDEC outline, with the source
    cited per package, and the wizard makes the footprint.
  - Each is checked against the datasheet's recommended land pattern: within 0.05 mm, or the reason is recorded.
  - Standard families first, then the manufacturer-specific connectors.
  - **Done (Claude, 2026-12-17): both gaps are closed with a reason, and nothing is seeded.**
    - **The gaps:** L5's list named chip capacitors in 2010 and 2512. They are thick-film resistor cases, and no capacitor in
      either was found:
      - Neither pack has one. Both cover capacitors from 0201 to 3640, KiCad by name (0201–1210, 1808, 1812, 1825, 2220, 2225,
        3640) and LibrePCB in IPC-7351's names (01005–1210, 1808, 1812, 1825, 2220, 3640).
      - [Kyocera's recommended land patterns](https://ele.kyocera.com/en/product/capacitor/ceramic/mlcc-handling/mounting-01),
        one row per MLCC case, end at 1210 (3225).
      - The case lists of [Knowles](https://blog.knowlescapacitors.com/blog/eia-mlcc-case-sizes-past-and-future) and the
        [Passive Components Blog](https://passive-components.eu/mlcc-case-sizes-standards-explained/) name neither.
      - A Samsung Electro-Mechanics file named "MLCC 2512" turned up in a search. Beside "MLCC 2408", it reads as a catalogue
        edition (year and month), not a case.
    - **The cause:** the probe gave every chip kind the resistor's cases. `PackGaps` now probes capacitors in their own large
      cases (1808, 1812, 1825, 2220, 2225); resistors, inductors and LEDs keep 2010 and 2512. The packs build then reports 0
      gaps.
    - **The connectors:** the probe gained 16 manufacturer connector families in KiCad's naming:
      - JST PH, XH, SH and GH;
      - Molex PicoBlade, Micro-Fit 3.0 and KK 254;
      - the IDC box header;
      - USB-C, Micro-B and Type-A;
      - RJ45, the DC barrel jack, the 3.5 mm jack, microSD and SMA.

      Each has footprints, from 6 (microSD) to 149 (Micro-Fit 3.0), so a pack update that loses one reports it.
    - **A capacitor that does come in such a case** still has the wizard. Its chip preset makes a 2010 or 2512 capacitor with
      the resistor case's dimensions, which the part's own datasheet then corrects.
    - **Not checked:** the wizard's land patterns against Kyocera's table. The table's a, b and c are defined by a drawing that
      could not be read, and S8 asks the check of the gaps only.
- [x] **L10, the gates.**
  - The model, security and translations synchronize (en, fr, nl).
  - The touched suites run once: the pcb library, Mercator's tests, and the app's specs through Nx.
  - The E2E for the two editors and "New component".
  - The PRD and the log are brought up to date.
  - **Done (Claude, 2026-12-17):**
    - **Synchronize:** the model and security synchronize, and the security verify, pass with L8's model (the translations are
      not part of the model's hash). *Corrected in P2:* the records-schema golden does exist
      (`libs/mercator/cad/conformance/records-schema.golden.txt`, checked by `records.test.ts`); P1 added no stored member, so it
      did not move. P2 renames one and moves it (C9).
    - **The touched suites, run once:**
      - Mercator's touched classes passed (96 tests), and the route snapshot gained `GET /api/mercator/library/pcb-usage`;
      - the app's three touched specs passed through Nx;
      - the packs build reports 0 gaps.

      The full suites are the pull request's checks.
    - **The E2E,** `MercatorPcbLibraryTests`, one Administrator user per test (D25):
      - **A symbol:** PIN places two pins typed in mm, the drawing saves, and "Pins on grid" reads "All 2 pins end on the 50 mil
        grid.";
      - **A footprint:** PAD places two pads, and the drawing list's entity count rises by two;
      - **New component:** a 0603 chip resistor from the wizard. Its page shows the complete map, flags a pad left without a pin,
        undoes it, and saves a swap that a reload shows.
      - **The parts page:** a KiCad footprint written for the test, with a text file beside it. The import makes the
        footprint and names the text file; Library… files it, and Open takes it to its editor. The built-in packs are not in a
        checkout, so the test uses the user's own parts.

      They were written without a local run: the pull request's E2E job is their first run.

### 5.5 P2, the schematic: the steps (2026-12-17)

> **Amended** by `docs/mercator_command_ui_PRD.md` (2026-12-18): a design opens on its schematic (D1, D4 there), the parts are a window beside it
> instead of PLACE's form (D44), and PLACE numbers a part at once (D51).

Branch `feat/851-mercator-pcb-p2`, from P1's head while #866 waits in the queue; it is rebased onto master once #866 merges
(`rebase --onto`). One pull request (D23), still behind D25's rights. The owner (2026-12-17): a pull request per stage, each
squashed into master through `/queue` once the stage is fully built. Code and tests first; the build and the touched suites run
once at the end; CI is the sweep.

**What exists to build on** (a survey of the editor, 2026-12-17):
- **Sheets:** a layout per sheet with its own paper block record, `newSheetPlan` and `renameSheetPlan` (`sheet-plans.ts`),
  NEWSHEET and the sheet forms, `PAPER_SIZES` and page setups, title blocks (`title-block.ts`, the plain sheet templates), and a
  dock pane per layout (`sketch:<paper block handle>`).
- **Blocks:** `makeBlockPlan`, `buildInsert` and the worker's `addInsert`; ATTDEFs and ATTRIBs (`fillNewInsert`, `syncInsert`).
- **The page:** the dialogs a command asks (`io.dialog`), the worker's reads (`annotation.ask`), the properties panel's rows
  (`properties-pcb.ts`), and the plot to PDF, SVG and PNG (`plotPdf`, `plotSvg`).
- **Not there:** nothing moves a line's end when the shape it touches moves (only hatches and dimensions follow), and there is no
  marker window (the plot check is a modal list with zoom).

**Order.** C1 comes first, because the commands draw its entities. C5 and C7 are inside `libs/mercator/pcb` and need nothing
else, so an agent writes them beside C1–C4. C2–C4, C6 and C8–C9 are the app's and the snap library's, in the main thread.

- [x] **C1, the schematic's own entities (main thread), in the CAD library.**
  - `pcbentities.pg` gains `PcbJunction` (a dot where wires join), `PcbNoConnect` (the flag on a pin left open on purpose) and
    `PcbLabel` (a net's name at a point: local to its sheet, global, or a power port with its glyph: ground, bar, arrow or
    circle). Each is UNLISTED, as `PcbPin` is.
  - `PcbShape.wire` marks a LINE on a sheet as a wire. A plain line there stays a drawing.
  - Each new entity is drawn (`draw.ts`), moves, turns and mirrors (`transform.ts`), is lowered to plain geometry with its
    XRecord for DXF and DWG (`pcb-xrecord.ts`), and has its rows in the properties panel. `PcbDraft` gains them.
  - Tests: the XRecord round trip, the transform, the drawing.
  - **Done (2026-12-17):** the three entities and `PcbShape.wire` (`pcbentities.pg`), their marks (`pcb-schematic-marks.ts`: a
    label's text stays upright, so one pointing left or down is turned half round and ends at its point), the transform, the
    XRecord lowering, the drawing, and their rows in the properties panel. Tests: `cad/src/pcb-schematic.test.ts`.
- [x] **C2, a design's template and its sheets (app).**
  - A new design opens on its template (`startNewDrawing` gains the design, as the parts have theirs): mm, the schematic's
    layers and the 2-layer board's (D9), the design's `PcbDesign`, and "Sheet 1", an A4 landscape layout with a frame and a title
    block. The board is model space (S2).
  - NEWSHEET in a design makes a sheet the same way. The schematic tools act on a sheet; in model space they say so.
  - The tools a design shows (`PCB_DESIGN_TOOLS`): Place, Wire, Label, Global label, Power, No-connect, Junction, Annotate, ERC.
  - *Done so far (2026-12-17):*
    - `designTemplate` (pcb, `pack-drawing.ts`): the layers are `DESIGN_LAYERS`, the symbol's "Schematic", then "Wires" (Schematic role
      too), the footprint's 12 and "Edge.Cuts".
    - `firstSchematicSheet` and `addSchematicFrame` (snap, `schematic-sheets.ts`) make "Sheet 1" from the template's Layout1;
      `pcbDesignTemplate` (app) builds the DXF; and `startNewDrawing` takes it for `PcbDesign`.
    - The worker's NEWSHEET (`sheet-modify.ts`) uses `newSchematicSheetPlan` when `isPcbDesign`. The title block's labels are the
      language the design was made in (the block is made once). "In model space they say so" is dropped: the board is model space,
      and P3's tools act there.
    - `recordValueOf` (cad, `records.ts`) encodes a header member, such as the design a command changes, for `headerCommand`.
- [x] **C3, placing parts (D5, D19).**
  - PLACE asks for a component in a picker of the user's components (search; the parts page copies a built-in one first).
  - The page reads the component with its symbols and footprints, and the worker copies it into the design once (D5): a
    `PcbComponent` with its library id and revision, a block per gate's symbol and per footprint. `{Designator}` and `{Value}`
    become ATTDEFs, so each placed part moves or hides its own texts (D19).
  - Each click places a part: an INSERT with `PcbPart` (a new id, the prefix with `?`, the gate), its gates one after another.
    R turns it 90° and M mirrors it while it follows the cursor.
  - Rotate, mirror, move, copy and erase are the editor's own commands.
  - The footprint per placed part is a choice in the properties panel (D19).
  - *Done so far (2026-12-17):*
    - PLACE's form (`pcb-place-dialog`) lists `My_PcbComponents`; a choice reads the component and its part drawings (`placeChoice`,
      `place-component.ts`): one `partBlockPayload` per drawing (a symbol two gates share is one block) and each gate's outline.
    - The command sends op `component` first, then one `place` per click. The worker (`worker/pcb-modify.ts`) copies the component
      once (`host.payloadBlocks`, the paste's block creation, then a header command with the design), and places an INSERT with its
      `PcbPart` on the Schematic layer. The edits run in order, so a place finds the copy.
    - The copy keeps the library component's `ModifiedAt` (`libraryModified`, which replaces P0's `libraryRevision`: a Spark document
      has no revision number, and C9 compares the times).
- [x] **C4, wiring.**
  - WIRE draws wires on the 50 mil grid (D10), at right angles with the corner side switchable, or at any angle. It snaps to pin
    ends and wires, and ends at Enter or on a connection.
  - LABEL, GLABEL, POWER, NC and JUNCTION place the C1 entities.
  - **Junctions keep themselves:** after every command on a sheet, a junction is added where three or more ends meet or a wire
    ends on another wire's middle, and removed where it no longer joins anything (C5's `junctionsNeeded`).
  - **Rubber-banding:** when a placed part, a label or a junction moves, turns or mirrors, the wire ends on its connection points
    follow in the same command, as dimensions follow their shapes.
  - *Done so far (2026-12-17):* `worker/pcb-followers.ts`, called first in `withAssociates` (every modify) and in the draw path. It
    reads the sheet read-only (`sheetItems`: the cells without what the edit layer stands for, and the edit layer), puts the command's
    records on top, and tracks only what it changes (`readShapes(…, true)`). The junction rules act only where the command changed
    something: a dot is added where `junctionsNeeded` lists one, and a dot goes when it is not needed and fewer than two wires cross
    through it (the user's dot at a crossing joins them, and stays). A failure returns the command alone.
- [x] **C5, the netlist (agent, `libs/mercator/pcb`, Polyglot).** `schematic.pg` over the connectivity engine (D11):
  - In: a design's sheets as plain items: wire segments, pin ends (part, designator, gate, number, name, type), junctions, labels
    (local, global, power) and no-connect flags.
  - Out: the nets with their pins, wires and labels; a net's name from a power port, a global label or a local label, in that
    order, else `Net-(R1-2)` from its first pin; the wire ends that touch nothing; and where junctions are needed.
  - The page asks the worker for it to highlight a net, and ERC reads it.
  - **Done (2026-12-17):** `schematic.pg` and its tests, with shared helpers in `schematic.testing.ts`. The worker reads it for
    ERC (C7) and for the red ends (C9).
- [x] **C6, designators and parameters (D19).**
  - ANNOTATE numbers the parts per prefix, sheet by sheet, top to bottom and left to right: all of them, or only those still `?`.
    The gates of one part share its number (U1A, U1B).
  - The properties panel edits a placed part's designator, its value and the component's other parameters. The ATTRIBs follow.
  - **Done (2026-12-17):** ANNOTATE (`pcb-annotate.ts`) says how many placed gates it numbered ("{0} placed gates numbered.").
    The panel's part rows (`PCB_PART_ROWS`) edit the designator, whose gate suffix stays, and the footprint; the attributes follow
    through `numberInsert`. The rows' labels are new `MercatorShape` attributes (PartDesignator, PartFootprint, and the C1
    entities' seven), hand-added as P1 added its own, with two lookups (`MercatorPcbLabelKind`, `MercatorPcbPowerStyle`).
- [x] **C7, ERC (D13; agent for the checks, main thread for the window).** `erc.pg` checks:
  - unconnected pins, unless flagged no-connect, and a no-connect flag on a connected pin;
  - pin-type conflicts, from a matrix of our own;
  - a power input without a power output or a power port on its net;
  - duplicate and unannotated designators;
  - a part without a footprint;
  - a wired pin without a pad on its part's footprint (`pinNoPad`, an error, 2027-01-02): the board would miss that connection and show nothing. It goes by
    `pinPads`, as the sync does, for the footprint of each implementation, and is also said when a part is placed on a board or gets another footprint;
  - a label whose name occurs only once, a net with two names, and a wire end that touches nothing.

  The app's marker window is a dock window ("Checks", which P3's DRC shares): the markers by severity, a click shows the marker
  on its sheet, and a marker can be excluded with a reason, kept in the design.
  - *Done so far (2026-12-17):* the worker's `pcbErc` read (`worker/pcb-check.ts`) builds every sheet's items into one `Schematic`
    (`addSheet`, `worker/pcb-sheet.ts`), runs `netlist` and `erc`, and gives each marker its sheet, the handles it is about and its
    key (code, sheet, place to a thousandth of a mm, arguments). `CHECKS_PANE` is a list window of designs only, opened by ERC and
    the Windows menu, with no toggle in the top bar. An exclusion is op `exclude` (one undoable change of the design's
    `exclusions`); the list shows it at once.
- [x] **C8, prints.** The plot's PDF and SVG print a design's sheets, PCB entities included; checked on a sheet with every C1
  entity.
  - **Done (2026-12-17):** the plot draws through render's `drawEntity`, which knows the C1 entities, so nothing in the plot
    changed. `plot/src/pcb-schematic.test.ts` plots a sheet with a wire, a junction, a no-connect, a local label and a ground
    port, and finds each one's strokes and texts.
- [x] **C9, library changes (D5).**
  - On open, a notice says how many of the design's components have a newer library version; "Update from library" shows what
    changed and applies it as one undoable step.
  - Red: a wire end that touches nothing is drawn red until it is fixed (C5's dangling ends).
  - A component whose blocks were edited in the design is "changed locally"; "Save to library" writes it back to the user's
    library, and leaving the design reminds of unsaved local changes.
  - **Done (2026-12-17):**
    - **A library version** is the latest `ModifiedAt` of the component and of its part drawings (`libraryVersion`,
      `place-component.ts`): editing a symbol changes the drawing alone. The copy keeps it as `libraryModified`, which replaces
      P0's `libraryRevision`. That is a stored member removed, so the records schema moves to 4, with a migration that drops the
      old member (the copy then looks older than its library once, and the design offers the update).
    - **Update from library** (PCBUPDATE, a dialog of the design's copies: newer, changed locally, gone) sends op `update` with
      every chosen component at once: new blocks, the copy refreshed with its id kept (`refreshComponent`), and each placed part
      moved to its gate's new block, keeping its attribute values and its footprint by index. One undoable step.
    - **Changed locally:** an edit inside a copy's block marks the copy (`pcb-followers.ts`, in the same command).
    - **Save to library** (PCBSAVELIB) needs the drawing's lease. It exports each block to its own part drawing's DXF, the
      `{Designator}` and `{Value}` ATTDEFs turned back into placeholder texts (`attributeToPlaceholder`), and imports it over the
      library drawing; then op `saved` records the new version. Leaving the page asks while a copy is changed locally.
    - **Red ends:** the worker's `pcbDangling` read gives the active sheet's loose wire ends, redrawn after every edit and on a
      sheet change, as red rings in the measure overlay.
- [x] **C10, the gates.** Translations (en, fr, nl), the touched suites once, the E2E (place, wire, annotate, ERC; and S2's
  measurement of how long a sheet's tab takes to show and hide), and the PRD and the log.
  - **Done (2026-12-17):**
    - **Translations:** 131 keys in en, fr and nl (commands, prompts, options, the dialogs, the Checks window, the ERC codes, the
      messages and the panel's labels). Mercator has no translations golden, so the layering goldens did not move.
    - **The touched suites, once:** the cad, pcb, snap, render and plot libraries through Nx. The first run failed three tests,
      each fixed by its cause: a test that assumed a copy's id, a label-mark test that expected a downward label to read upside
      down, and the records schema (above). The app's spec build found what no other check sees, the worker's types (the dev
      server does not check the worker bundle): the netlist and the rubber-banding read a wire's ends as `start` and `end`, which
      a CAD `Line` does not have (`startPoint`, `endPoint`), so every wire would have joined at nothing; and a version string went
      to the import as its number. Both fixed, then the specs ran.
    - **The model:** the nine new `MercatorShape` attributes move its hash; `--spark-synchronize-model` wrote `modelHashes.json`
      and left the JSON and the translations as they were.
    - **The E2E,** `MercatorPcbSchematicTests`: a wizard resistor placed on Sheet 1, a loose wire with its two red ends,
      ANNOTATE, ERC in the Checks window with one marker excluded, and the library dialog with nothing to update. It times each
      sheet tab switch and writes it to the test output (S2). Written without a local run: the pull request's E2E job is its first.

### 5.6 P3, the board kept in step: the steps (2026-12-17)

> **Amended** by `docs/mercator_command_ui_PRD.md` (2026-12-18): the board's layers have a meaning, so what stands on copper is copper and what
> closes on the outline layer is the edge (D32–D37 there). Tracks start at a pad and may join two nets (D39, D42, D48), parts move by
> dragging (D43), and the board lists what is left, with Place all and Autoroute (D45).

Branch `feat/851-mercator-pcb-p3`, from P2's head (`a4da89804`) while #867 waits in the queue; rebased onto master once #867
merges (`rebase --onto`). One pull request (D23), still behind D25's rights.

**What exists to build on:**
- **The model (P0):**
  - layers with roles and copper indices (`PcbLayer`);
  - nets, net classes and rules (`PcbNet`, `PcbNetClass`, `PcbRules`);
  - a placed part's `bottom` and `padNets` (`PcbPart`), a zone's rules (`PcbShape.zone`);
  - `PcbPad`, `PcbVia`, and a track as an `LwPolyline` with a width and `pcb.net`;
  - the design's `frozen` flag.
- **The pcb library (P0, P2):**
  - `connectivity.pg`: board connectivity and the ratsnest (S3);
  - `router.pg`: walkaround, push and segment drag (S6), with its failing shove cases listed in §5.1;
  - `schematic.pg`: the netlist (C5);
  - `spikes/pours.ts`: the pour fill on clipper2-ts (S5), with its limits listed in §5.1.
- **The app (P2):**
  - the design's board is model space, its sheets are layouts, and each is a dock pane over one session (S2);
  - a component's copy holds its footprints as blocks;
  - `pcb-followers.ts` runs inside every command, which is where the sync goes (D4);
  - the Checks window takes DRC's markers too (C7).

**Identity:** a part is one id across the design. Its gates on the sheets and its footprint on the board are INSERTs whose
`PcbPart` carries the same `id`. The board's insert is the footprint block the part chose (D19), with `padNets` from the netlist.
A net keeps its `PcbNet.id` across edits: the new netlist's nets are matched to the old ones by the pads they share, most first,
so a track keeps its net while a label is renamed or a pin moves.

- [x] **B1, the board and its stack (main thread, app and snap).**
  - The design's template gets the board's layers from a preset: 1, 2, 4 or 6 copper layers, each with its silkscreen, mask, paste,
    fabrication and courtyard layers by side, the outline (Edge.Cuts) and the user layers (D9).
  - BOARDSETUP: a dialog with the copper preset, the board's thickness, the copper weight per layer and the surface finish (D9).
    Changing the preset adds or removes inner layers; a layer that still holds anything is kept, and the dialog says so.
  - OUTLINE draws the board's edge, a closed polyline on the outline layer; a rectangle is the default answer.
- [x] **B2, the live sync (main thread, worker; D4).**
  - After every command in a design, a follower compares the schematic's parts and netlist with the board, in the same command:
    - a part with a footprint and no board insert waits in the **unplaced tray**, a list window (no insert until it is placed);
    - a part deleted from the schematic leaves the board;
    - a part's new footprint choice swaps its block, keeping its place, rotation and side;
    - changed nets rewrite the board inserts' `padNets`, and `design.nets` follows (matched by shared pads, above).
  - **Freeze:** while `design.frozen`, the follower changes nothing on the board; each pane shows a banner with the number of
    changes waiting. UNFREEZE applies them as one command (D4).
  - **Place from the tray:** PLACEBOARD (or a click on a tray row) places a waiting part's footprint at a point, R turning it and
    F flipping it, as PLACE does on a sheet.
- [x] **B3, cross-probing (main thread).** Selecting a placed gate, a pin or a wire on a sheet highlights its part or net on the
  board, and the other way round, through a worker read (`pcbProbe`) drawn in the other pane's overlay. The E2E measures it.
- [x] **B4, placement and the ratsnest (main thread).**
  - FLIP sends a placed footprint to the other side: mirrored, with its layers swapped by role (D9), as one command.
  - The ratsnest: the worker builds the board's connectivity after every edit and returns each net's missing links (Prim's tree,
    D11), drawn as thin lines in the board pane's overlay. A net's links follow a dragged part.
- [x] **B5, the interactive router (agent for the kernel, main thread for the command; D14).**
  - **Kernel (agent, `router.pg`):** the shove's failing cases from S6, each with its test, and its p95 under 16 ms on the benchmark.
  - **ROUTE (main thread):** from a pad or a track end, a head follows the pointer at 45° or 90° with a mitred corner
    (`/` switches); modes Highlight collisions, Walkaround and Shove (the option, or a key); V puts a via and goes on, on the
    other layer of the pair; the width is the net class's; Enter or a click on a pad of the same net ends.
  - The page asks the worker's router for each head position and draws the proposal; the click commits it as one command.
  - DRAG moves a track segment with its neighbours' angles kept (the kernel's segment drag).
- [x] **B6, pours (agent for the fill, main thread for the rest; D12).**
  - **The fill (agent, `libs/mercator/pcb/src/pours.ts`, from the spike):** zone priority, rotated pads, thermal spokes, island
    removal on the geometry, and the reason the two fill orders differed (S5).
  - **ZONE (main thread):** draws a zone's outline on a copper layer and asks its net and rules. The fill is derived, never stored:
    the worker refills only the zones an edit meets, debounced, with the old fill shown meanwhile, and refills all of them,
    blocking, before DRC and before export.
- [x] **B7, rules and DRC (agent for the checks, main thread for the window).**
  - **`drc.pg` (agent):** clearance, track width, drill, annular ring and hole to hole; copper to edge, silk over a pad, and
    overlapping courtyards; unrouted nets, shorts and dangling vias (D13). In: the board as plain items, as `schematic.pg` takes the
    sheets.
  - **Net classes:** a dialog edits the classes and which nets are in them.
  - **Presets:** JLCPCB, PCBWay, Eurocircuits and Aisler, each with the date it was checked (a year old asks to be checked again);
    "Save as my preset" keeps the rules in the user's settings (D13).
  - DRC runs as ERC does and fills the same Checks window, exclusions included.
- [x] **B8, board graphics (main thread).** Text and graphics on the silkscreen layers are the editor's own tools on those
  layers. HOLE places a mounting hole: a non-plated pad with no net, its drill and its keep-out.
- [x] **B9, grids (main thread; D10).** The board's default grid is 50 mil, with 25, 10, 5 and 1 mil and 0.1 and 0.05 mm presets.
  The display unit and the grid unit are separate settings of the design. Pads snap by their centres and edges, off the grid.
- [x] **B10, the hand check (S10; 2026-12-17).** In the running app, on a new design: a part placed on Sheet 1 and from the tray
  onto the board, the outline, two routes (one Undo took a whole route back), DRC (536 ms; "copper 0.075 mm from the edge, the rule
  asks 0.3 mm"), a pour (one piece on F.Cu), RULES with JLCPCB and "Save as my preset" (stored and read back from the settings),
  FREEZE and Unfreeze, the grid at 25 mil and the unit at mil (the status bar followed, the design saved). At 390 × 844 the rules and
  zone forms and the Board window fit, after one fix. **Not done:** routing and placing by touch on the phone; the three-viewport
  E2E of P4 takes them.
- [ ] **B11, the gates.** Translations (en, fr, nl), the touched suites once, the E2E (S2's three: a draw on a sheet and on the
  board each redrawn in the other pane with one Ctrl+Z each, the sync's command undone at once, and the cross-probe's cost; then
  place from the tray, route a track, pour a zone and run DRC), and the PRD and the log.

**P3's decisions (2026-12-17, taken while writing B1–B9):**

- **The router runs in the page, inside the command.** A command's preview is synchronous (`io.point`'s `preview`), so a round trip to
  the worker per pointer move cannot answer it. ROUTE and DRAG read the board once at their start (`pcbRouteBoard`: tracks, vias, pads,
  the nets' classes) into a `Router` of their own; the worker writes what they commit.
- **A route is one undoable command**, from its start to Enter or its end pad, not one per click: a click keeps the head's committed
  part in the command's preview, and Ctrl+Z after Enter takes the whole route back. Tracks are LWPOLYLINEs with a constant width and
  `pcb.net` on a copper layer, merged per layer run; a via is a `PcbVia`. The pair layer of a via is top↔bottom, and an inner layer's
  is the top.
- **DRC is one check with ERC.** "Check" (ERC or DRC) runs both and fills the same Checks window; a board marker names no sheet, and
  its owner is model space, where "Show" goes. Its texts are `app.ercCode<Code>`, as ERC's.
- **A pour's fill is derived, cached and drawn by the page.** The worker's `PourCache` keys each zone by JSON of the zone, the copper
  near it, the other zones on its layer and the board's edge, and refills only the stale ones. The page asks for the board's view
  150 ms after the edits stop and keeps the old fill meanwhile (D12). The zone's own hatch draws only its outline.
- **Cross-probing matches a part by its id and a net by its name**, the board's names being the netlist's (B2).
- **HOLE is a loose `PcbPad`** (kind Hole, round) on the outline layer: no net, so no ratsnest, and DRC checks its hole to hole and
  its copper to edge.
- **A footprint on the bottom:** FLIP mirrors the insert (its X scale and rotation negated) and swaps its fab layer; the board's reader
  swaps each pad's and each graphic's side by role. **Known gap:** the drawing does not yet swap the block's own layers, so a flipped
  footprint's silkscreen still draws on the top silkscreen layer's colour. P4's fabrication outputs read the reader's sides, so they
  are right; the drawing follows in P4.
- **The fabs' presets carry their sources and the date they were checked** (`snap/pcb-rules.ts`, checked 2026-12-17 against
  jlcpcb.com/capabilities, pcbway.com/capabilities.html, eurocircuits.com's design guidelines, and Aisler's "2 Layer 1.6mm HASL"
  rules). Where a fab gives two values (a via's and a component hole's), the stricter goes in, so DRC never passes what the fab
  refuses. Proposed, not stated by the fab: PCBWay's silk to pad (0.15), Eurocircuits' copper to edge (0.25, from its legend page).
- **A user's own presets are a typed member of their settings** (`PcbPresets`: at most 20, a name of 1 to 40 characters unique
  without case, each minimum between 0 and 10 mm, a `yyyy-MM-dd` date), stored, returned and exported with the rest.
- **`mil` is a length unit of core**, offered only by a PCB design (`BOARD_UNITS`: mm, mil, in), never in a surveyor's list; a PCB
  drawing shows a micrometre or finer (`BOARD_DECIMALS`: mm 3, mil 1, in 4), where a survey shows a millimetre.
- **The grid a design snaps to is the board's on the board and 50 mil on a sheet;** F7 shows it and F9 snaps to it, as before. An
  object snap comes before the grid's, so a pad's centre (a node) and its edges' corners and midpoints snap off the grid: the pad's
  drawing gave them already.
- **The dock lays the windows out by the buttons a drawing shows** (`shownTree`), not the whole tool set: the board's eleven tools
  in the Draw window pushed a plain drawing's windows into three columns (the spec of annotation PRD D30's two columns failed), though
  no plain drawing shows them. The bars were already filtered by `toolShown`; only the default layout's estimate of a bar's height
  counted every button.
- **The hand check's three fixes (B10).**
  - **Enter ends ROUTE, DRAG and HOLE at their first prompts** (`enter: true`). The prompts said "[Enter to finish]" and took no
    Enter. ROUTE now reads the board again before each route, so the next one meets the tracks the last one laid and shoved.
    `pcb-route.test.ts` drives the three commands the way the page does; no test drove them before.
  - **A new zone takes the current copper layer**, as KiCad's form does, not the bottom. A pour removes the islands its net's copper
    does not reach, so on a board of surface-mount parts a bottom pour came out empty, with nothing said.
  - **The rules form's class table scrolls on a phone** (`bs-table [responsive]`; it was 474 px in a 326 px form), and its name
    column is 7 rem wide ("Default" showed cut).

**Order.** B2 comes first: the board's parts and nets come from it. B5's kernel, B6's fill and B7's checks are inside
`libs/mercator/pcb` and need nothing else, so agents write them beside B1–B4 in the main thread; the commands that use them come
after.

### 5.7 P4, manufacturing and the MVP live: the steps (2026-12-17)

P4 makes the files a fab needs, and opens the PCB app to every signed-in user (D23, D25). The fab files are written in the browser,
in the worker (D15); their formats are Polyglot (D16). Agents write F1, F2, F6's library half and F7; the main thread the rest.

- [x] **F1, the fab writers (agent; D15, D16).** `gerber.pg`, `excellon.pg` and `fabjob.pg` in `libs/mercator/pcb`:
  - Gerber X2: format 4.6 in mm, the file attributes (`.FileFunction`, `.FilePolarity`, `.GenerationSoftware`, `.CreationDate`),
    the aperture attributes (pads, conductors, via pads, profile), pads flashed, tracks and strokes drawn, pours as regions;
  - Excellon: plated and non-plated holes in two files, metric, with the X2 attributes as comments;
  - the `.gbrjob` (JSON): the board's size, layer count, thickness and finish, and each file's function;
  - the BOM and the pick-and-place (CPL) CSVs, in the columns JLCPCB asks for.
- [x] **F2, the fab set (agent).** `fab.ts`: a `FabBoard` (plain items, `fab-board.ts`) becomes the files of each layer, named
  as the chosen fab expects (JLCPCB, PCBWay, Eurocircuits, Aisler, or plain X2 names). The CPL takes a rotation offset per
  footprint. S7's read-back runs in the tests: every Gerber parsed by `@tracespace/parser` (MIT, a dev dependency), each pad's
  flash where the pad is, each drill where its hole is, every layer inside the profile. The agent checks each fab's current
  naming and CSV columns on the fab's own pages, with the date.
- [x] **F3, the board as a fab set (main).** The worker reads the board (`readBoard`), each pour's fill cut into solid pieces
  (`holeFreePieces`, one region each, so no region has a hole), and the silkscreen through the renderer with texts drawn as
  strokes (designators, values, arcs and circles included), into a `FabBoard`.
- [x] **F4, FAB (main).** A command and its form: the fab, the layers, the BOM and CPL, the rotation offsets of the footprints
  used (kept in the design). DRC runs first and its errors are said, without stopping the files. One zip is downloaded.
- [x] **F5, the BOM editor (main; D19).** BOM: the placed parts grouped by component, value, footprint and parameters, each
  group's designators; a parameter set for a whole group at once (an LCSC number for every 10k 0603), as one step.
- [x] **F6, the board as a drawing (agent and main).** `board-document.ts`: the `FabBoard` as a CAD document, one layer per board
  layer (the outline, each copper layer, mask, paste, silk, and the plated and non-plated drills). BOARDEXPORT writes it as DXF
  or DWG, or plots the chosen layers to PDF through the plot library.
- [x] **F7, a footprint on the bottom draws on the bottom's layers (agent).** The renderer swaps a flipped footprint's layers by
  role (top silk to bottom silk, copper k to the mirrored copper), which P3 left open (§5.6). The fab set reads the same.
- [x] **F8, the flag comes off (main; D25).** `security.json` grants the PCB rights to signed-in users; the model synchronize and
  the security verify.
- [x] **F9, the E2E at three viewports (main).** The board flow on desktop, tablet and phone (`Devices`), routing by touch on
  the phone, the zip's file names, and S2's timings of a redraw in the other pane and of the cross-probe.
- [x] **F10, the gates.** Translations (en, fr, nl), the touched suites once, the PRD and the log. Deployment is master's:
  merging P4 deploys it. The owner's upload of a zip to a fab's viewer is S7's last check, after the merge.

**Order.** F1 and F2 first, by an agent, beside F7 and F6's library half by a second; meanwhile the main thread writes F3–F5 and
F8 against `fab-board.ts`. F9 and F10 come last.

**P4's decisions (2026-12-17).**
- **The fabs' names,** read on each fab's own page on 2026-12-17 (the sources are in `fab.ts`'s header):
  - JLCPCB and PCBWay take Protel names (`.GTL`, `.GBL`, `.GTS`, `.GTO`, `.GKO`; inner `.G2L` at JLCPCB, `.G1` at
    PCBWay); Eurocircuits and the plain set take KiCad's X2 names (`-F_Cu.gbr`); AISLER takes `<name>.toplayer.ger`.
  - The drills are `-PTH.drl` and `-NPTH.drl` everywhere but AISLER (`drills_pth.xln`, `holes_npth.xln`).
  - **Gaps, open:** JLCPCB's page names `.XLN` drills and its KiCad article answered 404, so `.drl` rests on KiCad's flow,
    which JLCPCB documents; JLCPCB says nothing of a bottom part's turn, so the CPL gives the turn as seen from the top plus the
    footprint's offset; AISLER's paste and silk ids are guessed by its pattern, and it asks for inch drills where ours are metric.
    The owner's upload of a zip to each fab's viewer after the merge is the check (F10).
- **What the files leave out:** slots, and blind or buried vias (a via is a full-depth plated hole); the fab and courtyard
  layers are drawn (BOARDEXPORT) but not sent to a fab.
- **The CPL's turn is the footprint insert's own,** not the placement matrix's: a part on the bottom is mirrored, so the
  matrix's angle is off by 180°.
- **FAB's fab and turns stay in the design:** `PcbDesign.fab` and `rotationOffsets` (`PcbRotationOffset`). Both have
  defaults, so the records schema gains them without a migration; the golden moves.
- **BOM's edit is one op on every copy** (`parameters` in `pcb-modify.ts`): a part's gates on the sheets and its footprint on
  the board, as one step; Value also sets the VALUE attribute, and an empty value drops the part's own.
- **BOARDEXPORT** writes the `FabBoard` as a drawing (`board-document.ts`). The CAD library gained `writeDocumentDwg` beside
  `writeDocumentDxf`; the PDF is a zone sheet of the plot library at the board's real size, one model unit to one millimetre.
- **F7, found in review:** the agent's swap covered the footprint's block, but a part's designator and value are its INSERT's
  attributes, drawn outside the block, so they stayed on the top silk. They swap too now, with a test.
- **The touch route and S2's timings are the hand check's,** not the E2E's: a tap needs the view's transform, which the page
  does not expose, and S2's cross-probe needs two panes side by side. The E2E types its points on every viewport.
- **#869's CI found three faults, fixed in #869:**
  - **The E2E expected a plated drill file** from a board with only the 0603's surface pads. FAB writes a drill file per kind of
    hole the board has (the unit test "leaves out … the NPTH file when there is no such hole", and the hand check's zip had none),
    so the E2E now expects no `.drl` there.
  - **The production build emitted pdf-lib as a script that nothing loads** (`production-build.test.mjs`), its shared scripts
    removed by the chunk optimizer. The page imports some worker modules (`annotation-modify.ts` among them, through
    `sheet-modify.ts` and `scale-change.ts`), and `annotation-modify.ts` imported `pcb-fab.ts`, which brings the plot and PDF
    libraries; the PDF writer's dynamic import of pdf-lib then made esbuild emit it for the page too, with no loader once its
    caller was shaken out. esbuild's metafile (`--statsJson`) showed the chain. `pcb-fab.ts` now answers its four questions itself
    (`answerPcbOutputs`), and only the worker's entry (`view.worker.ts`) imports it.
  - **BOM's Close button said `common.close`,** a key no translations file holds; it has its own text now (`app.pcbBomClose`).

**The hand check (2026-12-17).**
In the running app, on B10's design, at 1520 × 860 and at 390 × 844:
- **BOM** listed the part's line; an LCSC number set on it showed its own column and saved as one step. The row's toggle has no
  box of its own (its host is 0 × 0): its label takes the click, which the E2E now does.
- **FAB** with JLCPCB and a turn of −90° for the SOIC: a zip of 12 files in 137 ms (`.GTL .GBL .GTS .GBS .GTP .GBP .GTO .GBO .GKO`,
  `.gbrjob`, `-BOM.csv`, `-CPL.csv`; no NPTH file, the board has no such hole). The checks ran first and said so ("11 errors,
  5 warnings … the files are made all the same"). The CPL gave the turn 270 (0 plus the offset), the BOM the LCSC column
  (`LCSC Part #`), and the job its size (40 × 30), layer count and finish. The fab and the turn came back in the next FAB.
- **BOARDEXPORT:** DXF in 114 ms, on KiCad's layer names (`Edge.Cuts`, `F.Cu`, `F.Mask`, `F.Paste`, `F.SilkS`, `F.Fab`,
  `F.CrtYd`); DWG (AC1032, 17 kB) in 71 ms; PDF, one page, 7.7 kB, in 972 ms.
- **The phone:** ROUTE by taps. The first tap showed its point, a tap on it held it, the next tap was the corner, and Enter twice
  ended it; the track saved and the pour opened around it (undone after). Floating windows kept from the desktop's layout covered
  the command line's toggle at 390 px until closed by hand: the dock's, not P4's.
- **S2's timings,** with Sheet 1 beside the board: the cross-probe of a footprint picked on the board drew its marks in both panes
  28 ms after the click, painted 47 ms after it. BOM's Value set on a part is one command on its sheet copy and its footprint: the
  other pane (the sheet) redrew 58 ms after the click, and one Ctrl+Z took it back from both, the sheet redrawn in 46 ms.
- **Found and fixed: a placed part lost its attributes.** The designator and value were on no sheet, on no board and in no silk
  Gerber. `numberInsert` gave a new insert's attributes the insert's owner (the layout) as theirs. `PartEncoder` keeps a record
  with an entity only when the entity owns it, so it wrote them as bare typed references and their records were never saved:
  after a reload they were blank stubs (no tag, no value, owner 0). This hit every part placed on a sheet or the board, and
  since #852 (2026-12-15) every block with attributes placed by INSERT.
  - Fix: the insert owns its attributes and its SEQEND, as DXF's ATTRIB does and as the title blocks always did.
  - That brought out a second fault: the PCB followers decoded each record of a command alone, and a new insert's record names
    its attributes by handle, so PLACE stopped on "Record B5 is referred to, but missing". The followers now decode a record
    with the parts the command holds of it, by their owner.
  - Checked: a new part's DESIGNATOR (`U?`) and VALUE (`LM358`) came back after a reload; its footprint's designator drew on
    the top silk Gerber (26 strokes above it). `number-insert.spec.ts` holds the encoding.
  - A survey point's labels and a comment's attribute have no handle and are written inside the insert's record: not affected.
  - Inserts placed before the fix keep their blank attributes. The values were never saved and cannot come back.

### 5.8 P5, projects and links: the steps (2026-12-17)

> **Amended** by `docs/mercator_command_ui_PRD.md` (2026-12-18): the enclosure has a tab of its own beside the board and 3D (D56 there), and what
> is tied moves along instead of only giving D22's warning (D57).

P5 groups a job's documents in a project (D21) and links documents to each other (D22): a generic reference that shows another
document's content read-only, and the board's outline taken from a drawing. The server never reads a drawing's content (D32), so the
browser does every update, and states the links a document holds on each save, as it states the entity count. S14 is the proof.

**The shape of a link.** A link is one-way and pulls: the document that shows the content holds the link, and updates itself. The
enclosure link of D22 is two of them: the board holds a link to the drawing's shapes (its outline), the drawing holds a reference
to the board. Neither reads what the other copied: a link copies only its source's own content, never the content of a reference in
it, so no content goes round (the loop guard), whatever links the documents hold. A copy keeps its source's modified time; a newer
source means updates are waiting.

- [x] **J1, projects on the server (agent; D21, D24).**
  - `Project` (Mercator.Library): name, description and members. A member row names one document: a drawing of any kind (a
    drawing, a style drawing, a PCB design, a symbol, a footprint), a component or a code library, each through its own typed
    reference. The owner is `CreatedBy`, as for a drawing; administrators read every one.
  - `ProjectActions`: the row filter, `My_Projects`, and the checks before a save: every member is the caller's own and listed once,
    at most 500. The quota is 100 projects (`Mercator:Quotas:Projects`), with New disabled past it as for components.
  - Deleting a project deletes no document. A deleted document leaves its row, which the page shows as no longer available.
  - The menu's first group, Projects, with the unit My projects (`my-projects`); the rights to signed-in users in `security.json`.
- [x] **J2, the links a document holds, stated by the editor (agent; D22, D32).**
  - `Drawing.Links`: each link's source drawing, its kind (`reference` or `boardOutline`), the source's modified time the copy was
    taken at, whether it is frozen, and its number of conflicts.
  - The content save states the whole list (`ApplyOpsRequest.Links`; none sent leaves it), so undo keeps it true. A source that
    exists must be the caller's; a deleted source stays, as no longer available. At most 100 links.
- [x] **J3, the project page (agent; D21).** `/projects/:id`:
  - the members by kind, each opening its document; Add (a picker of the user's documents by kind); Remove from project, which
    deletes nothing; New drawing, New PCB design and New component inside the project, which make the document and add it;
  - the links between its members, each with its state (up to date, updates waiting, frozen, no longer available) and conflicts.
    The page reads only what the server holds: names, kinds, modified times, and `Links`.
- [x] **J4, the generic reference in the libraries (agent; D22).**
  - `DocumentLink` (cad, generic, no PCB type: D3): the source's id and name, its modified time, frozen, and what is shown (a
    drawing's layers by name, or the `board` preset of a PCB design). A block record holds it as `link`, kept in the records
    (the golden moves) and dropped by DXF and DWG export, so an export binds the reference into a plain block.
  - What a reference copies: a drawing's entities on the chosen layers, never those inside another reference; the `board` preset
    copies the outline, the holes and each connector (a designator starting with J, P, X or CN): its footprint's outline
    (fabrication, else courtyard), its origin and its designator. Units are scaled from the source's to the drawing's, at the same
    coordinates, so the reference lies on the shapes it came from.
  - DRC's `partOutsideOutline` (error, `drc.pg`): a part's courtyard, or its pads when it has none, not inside the board outline.
- [x] **J5, XREF and the update (main; D22).** As built, a reference is AutoCAD's XREF rather than a locked insert, and an update
  compares the source's entity time (the settle rule): see "P5's decisions, J5–J8" below.
  - XREF attaches a drawing or a PCB design (not itself), picks what it shows, and inserts the reference at the origin.
  - A reference is locked: its entities and its insert can't be moved, edited, exploded or picked as an outline's source.
  - The update: when the drawing opens, each link whose source is newer is updated, with a notice; while it is open, each source's
    live channel is listened to and a saved change shows within a second. Each update is one step in the drawing's own undo. A
    frozen link takes no update and says it has updates waiting.
- [x] **J6, the board's outline from a drawing (main; D22, S14).** As built, keep-out areas moved to P6 (below). OUTLINE's Drawing option: choose a drawing, and its closed
  shapes show over the board; each shape clicked becomes the outline, a cut-out, a mounting hole or a keep-out area (the first the
  outline, inner shapes cut-outs, small circles holes, by default; a keyword changes it). The design keeps the link
  (`PcbDesign.links`: the source, its modified time, frozen, each source shape's handle, role and copies), and updates as J5 does,
  as one step of the design's undo. A source shape that is gone keeps its copy and is a conflict.
- [x] **J7, ties, conflicts, and printing (main; D22).** As built, a tie keeps the connector's position rather than an offset, and
  conflicts when the connector moves (below).
  - TIE in a drawing ties one of its shapes to a connector of a board reference; the tie keeps their offset.
  - The conflicts: updates waiting; a source no longer available; a linked shape gone; a part outside the outline (the board's
    DRC); a tie that no longer lines up (more than 0.01 mm off after an update).
  - The Links window lists each link (Update now, Freeze, Detach) and the conflicts; the board's Checks window lists them too.
  - PLOT, EXPORT, the image export, FAB and BOARDEXPORT ask first when there are conflicts.
- [x] **J8, the gates.** Translations (en, fr, nl), the model synchronize, the security synchronize and verify, the route snapshot,
  the touched suites once, and the E2E `MercatorPcbLinksTests` (S14's flow on desktop).
- [x] **J9, the hand check (S14).** Done: "P5's hand check" below; a tie that stops lining up is the unit tests', the board having no
  connector. In the running app: a project with an enclosure drawing and a 2-layer board; the outline taken
  from the drawing, then changed in it, with both open and with the board closed; the board reference in the drawing, locked; a tie
  that stops lining up; the conflicts listed; PLOT asking first.

**Order.** J1–J3 by one agent (server and page), J4 by a second (the libraries); the main thread writes J5–J7 against J4's API,
then J8 and J9.

**P5's decisions, J4 (Claude, 2026-12-17).**
- **`DocumentLink` is a plain class in `cad/pg/blocks/documentlink.pg`,** next to the block record that holds it (`BlockRecord.link`, null for
  an ordinary block). Its members: `sourceId`, `sourceName`, `sourceModified` (ISO string), `frozen`, `layers` (a drawing's layer names)
  and `preset` (`board`). A drawing source and a PCB source are told apart by which of the two is filled, so no PCB type enters the CAD
  library (D3). The records golden moved by additions only (`BlockRecord.link`, the class `DocumentLink`), so `recordSchema` stays 4.
- **No DXF or DWG code on `link`,** so both writers leave it out: an exported reference is a plain block with its entities, and the
  XRef block flags and path stay empty (a real xref would need the source file beside the export). Tests write a document through
  `writeDocumentDxf` and `writeDocumentDwg` and read it back.
- **`cloneEntity` (cad) is a reflective deep copy,** not a records round trip: the worker holds entities, not records, and a fresh
  entity must have handle 0 also for what travels with it (an insert's attributes). It copies what the entity owns and shares what it
  only refers to (layer, line type, block); the extension dictionary and reactors are dropped.
- **A drawing source (`drawingReferenceEntities`)** takes the source's model space entities as an argument, since the worker reads them by
  cell. Layers match by name, ignoring case; a layer the target lacks puts the copy on its layer "0". Nothing is expanded: an insert
  stays an insert of the target's block of that name; an insert of another reference, or of a block the target lacks, is left out and
  listed in `skipped` (kinds `reference`, `block`, `scale`), so J5 can tell the user. Scaling uses `unitFactor(source, target)`; a
  unitless side keeps the numbers.
- **The `board` preset (`boardReference`, pcb)** reads the board's entities and the footprint blocks, not a `FabBoard`: the FabBoard's
  strokes carry no designator, so a connector's outline could not be told from the rest. It reads each part's outline from the
  block (fabrication layers, else courtyard) and places it with the insert's matrix, mirrored for a part on the bottom (`xScale` -1, as
  the flip makes it). The holes are the board's own pads with a drill and each footprint's `Hole` pads. The origin and text are on a layer
  named in `BOARD_REFERENCE_LAYERS`, which J5 creates in the drawing first. It also returns the connectors' designators and origins, in the
  drawing's unit, for J7's TIE.
- **`partOutsideOutline`** takes the outline of the largest area as the board's edge and the others as cut-outs (as the fab reader does). A
  part is outside when a courtyard corner is outside the material, or a courtyard side properly crosses an outline side (so a notch
  between two inside corners is caught); touching is inside. A part with no courtyard uses its pads (a round pad as four points). One
  marker per part, with no layer. No outline, no check (as `copperToEdge`).

**P5's decisions, J1–J3 (agent, 2026-12-17).**
- **`Project`** is its own collection, owned through `CreatedBy` as a drawing is; the members are typed references, one list per kind
  of document. `ProjectActions` refuses a member that is not the caller's, one listed twice, and more than 500; the quota is
  `Mercator:Quotas:Projects` (100), New disabled past it.
- **The page's three endpoints** (`ProjectService`): `GET /api/mercator/projects/{key}` (the members, with each one's name, kind, modified
  time and links, and the links' states), `GET …/candidates` (the user's documents by kind, for Add) and `POST …/members` (Add, Remove,
  and New inside the project). The page reads no content (D32).
- **`ApplyOpsRequest.Links`:** absent leaves the stored links; a list replaces them. It is refused with `links.count` (over 100),
  `links.shape` (an unknown kind or an empty id), `links.self` (a link to the drawing itself) and `links.source` (a source that exists and is
  another user's). A save with links and no operation is refused (`ops.empty`), as before: the links always come with the change that moved them.

**P5's decisions, J5–J8 (Claude, 2026-12-17).**
- **The settle rule: a link compares its source's `EntitiesModifiedAt`, not `ModifiedAt`.** The server sets it on a save with a cell
  operation, an upload and a restored snapshot, and lists it (`entitiesModifiedAt`, falling back to `modifiedAt`). A link's own
  bookkeeping (the time it copied at, its digest, a tie) is head data, so it never makes the other side look changed. A reference keeps a
  digest (FNV-1a over the copied records, normalized without handles, plus the anchors), and an update whose digest is the same writes only
  the time. The board's outline compares each copy with the shape (`sameEdge`, `sameHole`) and writes only the changed ones. So a drawing
  that shows a board whose edge comes from that drawing updates each side at most once, and the two then settle. The live watcher reads a
  source again only for a save with a cell operation or a restore.
- **A reference is AutoCAD's XREF, not a locked insert.** Its insert moves and turns like any insert; its content, the block, is read-only:
  the reference blocks are left out of the user's blocks (no INSERT of them, no block edit, which Mercator has no command for anyway), and
  EXPLODE leaves a reference whole and says why (`explodeReference`). J5's "locked insert" would have kept a user from placing the board in
  the enclosure where it goes.
- **What a reference shows** is chosen once, at XREF: a drawing's layers (all checked to start with), or a PCB design's `board` preset. The
  reference's layers are made in the drawing first, with the source layer's colour and line weight; the board's three layers get colours 3, 1
  and 5. The insert goes at the origin on the current layer, so the reference lies on the shapes it came from.
- **TIE keeps where the connector was** (`DocumentTie`: the shape's handle, the anchor's name and position at the tie). A tie conflicts when
  that anchor moved since (by more than 1e-6 drawing units) or is gone. Reading the tied shape back to measure its offset would have meant
  reading a cell per tie at each save; the anchor's move is what makes the shape stop lining up, and tying again clears it.
- **Keep-out areas moved to P6:** OUTLINE's Drawing option takes the edge, cut-outs and holes (C and H choose); keep-outs belong with the
  copper rules P6 brings.
- **The conflicts' surfaces:** the Links window (each link's state, worst first: source gone, frozen, updates waiting, conflicts, up to date;
  Update now, Freeze or Thaw, Detach, with the lease only); the Checks window counts the links that need a look and opens the Links window;
  PLOT (which holds the image export), EXPORT, FAB and BOARDEXPORT ask first, with "Show the links" and "Go on".
- **Where an update runs:** on the page, which reads the source's records (D32) and hands the worker the copy: for the outline, the shapes as
  the source has them now; for references, the source's records once per source. Opening a drawing with the lease updates every unfrozen
  link whose source is newer; without the lease the links only show that updates wait.
- **The links' reads never reject.** The page starts a refresh, an update and an edit's re-read without waiting for them, so a list of the
  user's documents that fails to come (offline, a restart of the server) keeps the rows as they were, and the next edit or save reads them
  again; the source picker closes, answers the command as dismissed, and says `linkSourcesUnreadable`. Nothing runs once the drawing
  closed. Found by `document-links.spec.ts`, whose freeze and detach left a refresh that outlived the test's `fetch`.

**P5's hand check (J9, 2026-12-17).** In the running app, at 1520 × 860, as the check account:
- **The project:** "Sensor enclosure" made from My projects, then New drawing and New PCB design on its page, each made and listed by
  kind; a member opens its document with `?lang` kept.
- **The outline from the drawing:** in the enclosure drawing (metres), a 60 × 40 mm rectangle, a 1.6 mm hole at 5,5 and a 10 mm
  cut-out. In the board, OUTLINE's Drawing option listed the drawing; a click inside the rectangle, then in the hole and the cut-out,
  gave the board its edge, cut-out and mounting hole, saved, and the Links window said "Up to date".
- **Changed with both open:** the cut-out moved 3 mm in the drawing's tab; the board's tab followed by itself (its copy took the
  drawing's save time, and the cut-out stood at 27.9–38.0 mm, from 25–35).
- **Changed with the board closed:** the hole moved 2 mm, 1 mm; on opening, the board updated itself ("The board's edge follows the
  drawing"), as one step of its undo.
- **The settle rule:** XREF of the board in the drawing moved the drawing's entity time; the open board took only the time (its
  `modifiedAt` moved, its `entitiesModifiedAt` stayed), so the drawing's reference stayed up to date. A line drawn on the board, off
  the reference's layers, reached the open drawing in about 1.4 s, and its reference took only the time (the digest matched): the
  drawing's entity time stayed. Nothing went round.
- **TIE** on the reference said "That is not a board reference with connectors": this board has no part. A tie that stops lining up
  is the unit tests' (`document-link-commands.test.ts`, `document-links.spec.ts`), not the hand check's.
- **The conflicts:** the reference frozen, then the board changed: the row said "Frozen" and that the source changed since; PLOT asked
  first ("These links need a look before printing: New PCB design: Frozen", with Show the links, Cancel and Go on). The board's
  outline frozen, then the drawing changed: the Checks window said "1 link(s) need a look", with Show the links.
- **Found and fixed:**
  - **The page dropped every reference change.** A change that names no shape goes to the worker only when `addsWithoutShapes`
    lets it; `pcb` was there, `link` was not, so XREF's attach (and an update, a freeze, a detach and a tie of a reference) ended
    without a word. The outline worked because its changes are `pcb`. `DocumentLinks`' spec fakes `modify`, and the E2E had not run
    yet. `link` is let through now, with a spec.
  - **A frozen link did not say that its source changed** (J5: "says it has updates waiting"): the row shows it now
    (`linkFrozenWaiting`).
  - **DRC's summary said "Electrical check"** (P2's ERC text, which DRC shared since P3): DRC has its own two now.
  - Not a fault: the project's `/po/project/new` opened from `?lang=en` without it, because a page in the default language carries
    no `?lang` (`SparkUrlSerializer`, #604 D4); another language keeps it on every link.
- The drawing made in a project is a survey drawing at 1:500, so its 0.25 mm pens draw 125 mm wide over a 60 mm enclosure: the canvas
  showed one colour. The geometry was checked through the commands and the board's view.

### 5.9 P6, advanced layout: the steps (2026-12-17)

P6 brings what a dense or fast board needs, on the board and in the schematic (§6): our own autorouter (D14, S9), blind, buried and
micro vias with the full stack-up (D9's "C in the future"), differential pairs, length tuning, teardrops, keep-out areas, dimensions and
images on the silkscreen; and in the schematic, pin and gate swaps with back annotation, units placed later, hierarchical sheets, buses
and design variants.

The kernels are the pcb library's, as before: Polyglot where the code is the PCB core (D16), plain TypeScript where it is geometry on
clipper2-ts (as the pours are). A generic piece goes in a generic library: the bitmap tracer is core's, not the pcb library's.

- [x] **A1, the model (main; D3, D9, D13).** In `pcb.pg` and `pcbentities.pg`, the records golden moves (additions only):
  - **The stack-up:** `PcbStackup` with its `PcbStackLayer`s, top to bottom: copper, prepreg, core, solder mask, each with its
    material, thickness, relative permittivity (εr) and loss tangent. `PcbDesign.stackup`; null takes the copper preset's (§5.6 B1).
  - **Vias:** `PcbVia.fromCopper` and `toCopper` (P0) name the span; `PcbRules` gains whether blind and buried vias and micro vias are
    allowed, and the micro via's diameter, drill and the most layers it may span (1). `PcbNetClass` gains the micro via's size.
  - **Impedance:** `PcbNetClass` gains a target impedance (Ω, 0 = none) and a differential target; its track width may follow the
    stack-up's answer.
  - **Differential pairs:** `PcbDiffPair` (positive and negative net, width and gap, 0 = the class's), `PcbDesign.diffPairs`.
  - **Length tuning:** `PcbLengthGroup` (nets, a target length or "match the longest", a tolerance), `PcbDesign.lengthGroups`; a pair's
    skew is its own group's tolerance.
  - **Keep-outs:** `PcbKeepOut` on a closed polyline or a hatch on the keep-out layer: no tracks, no vias, no pours, no parts, each a
    flag, on a set of copper layers. `PcbShape.keepOut`.
  - **Teardrops:** `PcbShape.teardrop`, set on the copper hatch TEARDROPS makes.
  - **The schematic:** `PcbShape.bus` on a LINE that is a bus; `PcbLabelKind.Hierarchical` (a sheet's port); `PcbSheetSymbol`, the
    block on a parent sheet that stands for a child sheet (the child's layout name, its size, and its pins, each a name and a point on
    its edge); `PcbPart.pinSwaps`, the pin pairs swapped on this part.
  - **Swaps:** `PcbComponent.swapGroups`: per gate, the pins that may swap with each other (D2); gates of a component that show the
    same symbol may swap.
  - **Variants:** `PcbVariant` (a name, and per part whether it is fitted and the parameters it overrides), `PcbDesign.variants` and
    the active one (empty: none, every part fitted).
- [x] **A2, the autorouter (agent W1; D14, S9).** `autoroute.pg` on the router kernel, in a worker:
  - a maze router on a grid of the clearance's pitch over every copper layer, A* with a cost per via and per wrong-way step, and
    negotiated congestion (rip up and reroute, PathFinder's way) until no two nets share a cell or the passes run out;
  - each net's path becomes octilinear tracks and vias, checked by the kernel's walkaround before it is kept; what it cannot route
    stays as ratsnest;
  - progress per pass and a stop that keeps what is routed;
  - **S9:** a generated 2-layer test board with 40 parts routes 100 % in under 2 minutes and passes DRC.
- [x] **A3, differential pairs and length tuning (agent W2; D14).** In the kernel:
  - `routePair`: the pair routed as one, two lines at the pair's gap, walked round and shoving as one line; the pair splits round a
    pad and joins again;
  - `tune`: an accordion (or trombone) meander on a track's segment up to a target length, with the amplitude and the spacing the
    clearance allows, never crossing another net's hull;
  - the length of a net (tracks, plus the via's span through the stack-up) and of a pair's two sides.
- [x] **A4, the stack-up and the via spans in the files (agent W3; D9, D15).**
  - `stackup.pg`: the stack-up's height and order; impedance from IPC-2141's closed forms (microstrip, stripline, edge-coupled
    microstrip and stripline), and the width for a target (bisection); generic FR-4 stack-ups for 2, 4 and 6 layers. A fab's own
    stack-up is the user's to type: the product codes change.
  - The `.gbrjob`'s `MaterialStackup` from the stack-up; an Excellon file per drill span (`-PTH`, `-NPTH`, and one per blind or buried
    pair, as `Drill_1_2`), each named in the job file.
- [x] **A5, hierarchical sheets, buses and swaps in the netlist (agent W4; D4, D13).** In `schematic.pg` and `erc.pg`:
  - a sheet symbol's pin joins the wires on the parent sheet at its point, and its child sheet's hierarchical label of the same name;
    a local label stays on its sheet; a child sheet is used by one sheet symbol;
  - a bus joins nothing by itself: a wire's label that names a member (`D3` on a bus `D[0..7]`, or a member of `{SDA SCL}`) joins that
    member's net; labels that name the same member join, as any label does;
  - a part's pin swaps change which pad each pin's net goes to;
  - ERC: a sheet pin with no hierarchical label in its child (and the reverse), a child sheet used twice, a bus label whose member
    the bus does not have, a part with a gate not placed whose pins have pads.
- [x] **A6, keep-outs, teardrops and the new rules in DRC (agent W5; D12, D13).**
  - DRC: a track, a via, a pour or a part inside a keep-out it forbids; a via whose span the rules do not allow (a blind via not from
    an outer layer, a micro via over more layers than allowed, a buried via when they are off); a pair's gap and its skew; a length
    group outside its tolerance.
  - The pours keep out of keep-outs that forbid pours.
  - `teardrops.ts`: the teardrop at each track end on a pad or a via, as a polygon of the track's net, sized from the pad (a share of
    its width and length, as KiCad's defaults), clipped to the pad's own copper and never closer than the clearance to another net.
- [x] **A7, the bitmap tracer (agent W6).** In core, generic: a bitmap's dark pixels (a threshold) traced into polygons with their
  holes (marching squares), simplified to a tolerance, with a pixel size in drawing units. SILKIMAGE (A8) puts it on the silkscreen.
- [x] **A8, the board's commands (main).**
  - AUTOROUTE (all, or the selected nets) with its progress in the command line and Esc to stop, as one undo step.
  - ROUTE's via kind (through, blind or buried, micro) by the layers it joins; the via's size from the class.
  - DIFFPAIR (make a pair from two nets, or from `+`/`-` and `_P`/`_N` names) and ROUTE's pair mode; TUNE on a track or a pair.
  - The Lengths window: each net and pair with its length, its group's target, and how far off.
  - KEEPOUT draws a keep-out area with its flags and layers.
  - TEARDROPS adds or removes them on the whole board.
  - SILKIMAGE: an attached raster image (IMAGEATTACH) traced onto the silkscreen at its place and size, as hatches.
  - STACKUP: the stack-up editor (each layer's material, thickness, εr, loss tangent; the total height; the impedance of a width and
    the width for an impedance).
  - Dimensions on the board measure in the design's display unit.
  - OUTLINE's Drawing option gains K, a keep-out (moved from J6).
- [x] **A9, the schematic's commands (main).**
  - SHEETSYMBOL makes a child sheet and its block on this sheet; a hierarchical label (HLABEL) on the child adds its pin to the
    block; opening the block opens the child.
  - BUS draws a bus; a bus label names its members.
  - PINSWAP and GATESWAP on the board or on a sheet, among the pins or gates the component allows; the schematic keeps the swap, so
    the board follows through the sync (back annotation).
  - ADDUNIT places a part's next unplaced gate.
- [x] **A10, design variants (main).** VARIANTS: the variants, which parts each fits and the values it changes, and the active one.
  The BOM, the pick-and-place file and the fab zip are made for the active variant; a part not fitted is crossed out on its sheet and on
  the board's fabrication layer, and stays on the board.
- [x] **A11, the gates.** Translations (en, fr, nl), the model synchronize (if the server's model moves), the library suites once, the
  touched app specs and the app's spec build, the production build and its test, the E2E `MercatorPcbAdvancedTests`.
- [x] **A12, the hand check** (in part: §9, 2026-12-17, says what was tried). In the running app: AUTOROUTE on a two-layer board; a
  4-layer board with a blind via and a pair routed and tuned; the stack-up's impedance; a keep-out and teardrops; an image on the
  silkscreen; a hierarchical sheet with a bus; a pin and a gate swap that the other side shows; a variant's BOM.

**P6's decisions, as planned (Claude's, open to the owner's override):**
- **A child sheet is used once.** A sheet used by two sheet symbols (repeated channels) needs each part numbered per use and the board
  to hold a copy per use; that is a design of its own, so ERC reports a second use.
- **A bus carries no connection.** Its labels do, as in KiCad: what a bus shows is a drawing of the wires' labels.
- **Swaps are kept on the schematic,** so the board follows through the live sync (D4): that is the back annotation. A pin swap keeps
  the symbol as drawn and changes which pad a pin's net reaches.
- **Teardrops are shapes,** made and removed by TEARDROPS, not derived on every redraw: the fab files take them as copper, and a change
  of the tracks asks for TEARDROPS again (DRC says when a teardrop no longer touches its track).
- **The stack-ups are generic.** The fabs' own stack-ups change their product codes and their numbers; the user types theirs.
- **A part not fitted stays on the board,** with its copper and paste; only the BOM and the pick-and-place file leave it out.

**P6's decisions, taken on the way (2026-12-17):**
- **SHEETSYMBOL names a sheet that exists** (NEWSHEET makes it) rather than making one. A sheet is made by the sheets' own command,
  through another worker path (its page setup, its view), and a symbol that made its own sheet would do that twice over. A name the
  design has no sheet of is refused, and so is the sheet the symbol is drawn on.
- **A sheet symbol's ports follow its child's hierarchical labels** in the command that changes them (`portFollowers`): a new label
  adds a port in the first free place at 2.54 mm pitch, down the left edge and then the right, a renamed or erased one takes its
  port away, and the ports that stay keep their place. A double click on a sheet symbol opens its child.
- **A pin swap without swap groups is allowed within one gate,** the pins of the same gate's pin map; with swap groups, only within
  a group. A swap is kept on every copy of the part (`PcbPart.pinSwaps`), and PINSWAP of the same two pins again takes it back.
- **GATESWAP trades the two copies' part objects** (designator, gate, parameters), and their DESIGNATOR attributes with them: the
  symbols stay where they are drawn, so the wires stay on their pins, and the board follows through the sync (D4).
- **AUTOROUTE runs on the page, in the command,** not in a worker of its own: the kernel works in steps (`step()`), the command yields
  between them and says each pass's progress, and Esc ends the run through a pending prompt and keeps what is routed. It routes from
  the ratsnest as the board's connectivity has it (the pours' fills included), which only AUTOROUTE asks the route board for.
- **The Lengths window is a modal form** (LENGTHS), not a docked window: it is read and closed, and TUNE is a command of the board.
- **KEEPOUT's flags are the command line's toggles** (T, V, O, A, and L for the current copper layer only), said as they change;
  a keep-out that forbids nothing is not drawn. OUTLINE's Drawing option K makes a linked keep-out with KEEPOUT's defaults.
- **SILKIMAGE reads the image's pixels in the page:** the worker says which file it is and where it lies (the unit square's matrix,
  as the picture items have it); the page downloads the file, draws it to a canvas and answers with its RGBA, and the command traces
  it with core's tracer and adds hatches on the silkscreen. Tracing at half a pixel's tolerance keeps a logo's corners.
- **A micro via's diameter is its drill plus 0.1 mm,** from the rules' smallest micro via drill; its span is the rules' most layers.
- **The variants' crosses are an overlay,** not entities: a part the active variant leaves off (or whose DNP parameter is set) is
  crossed on its sheet and on the board over its extent, and on its side's fabrication layer in the fab files. Nothing is written in
  the drawing, so changing the active variant changes no shape.
- **Board dimensions follow the display unit through the dimension styles:** a change of the unit sets every style's linear factor
  (DIMLFAC, 1/0.0254 for mil) and suffix (DIMPOST), and the dimensions are made again, in the same undo step.

### 5.10 P7, the board in 3D: the steps (2026-12-17)

P7 shows the board with its parts in 3D, in the browser (§6, D20), and builds the 3D library that the point clouds (Mercator Stage 7)
will share. It is a nice-to-have stage (D20, D23).

The pieces, and where each lives:
- **The 3D library** is generic, so it is a library of its own from day one: `libs/mercator/view3d`, `@mintplayer/mercator-view3d`.
- **The board's 3D description** is PCB knowledge, so it is the pcb library's: `libs/mercator/pcb/src/board-3d.ts`. It holds plain
  geometry only (slabs, flats, cylinders, bodies), so it needs no WebGL and its tests run in node.
- **The page** joins the two, and the worker reads the board for it as the fab files read it (`pcbFabBoard`).

Coordinates are in mm, right-handed, z up. The board's bottom is at z = 0 and its top at z = its thickness. x and y are the board's,
seen from the top.

- [x] **T1, the 3D library (agent; D20).** Framework-free, on WebGL2. Done as listed, but without quaternions: the orbit camera keeps
  a yaw and a pitch, which is all an orbit needs.
  - **Math:** vectors, 4 × 4 matrices and quaternions; bounds; a ray.
  - **Geometry:** meshes (positions, normals, indices, optional vertex colours); line sets; point chunks.
  - **Builders:**
    - a polygon with holes extruded between two heights (earcut for the caps);
    - a flat polygon at a height, facing up or down;
    - a cylinder or tube;
    - a thick stroke with round ends;
    - a box.
  - **A scene:** nodes with a transform, a colour, an opacity and visibility, which can be grouped.
  - **An orbit camera:**
    - perspective or orthographic;
    - fit to bounds;
    - the views top, bottom, front, back, left, right and iso.
  - **Controls:**
    - with a mouse, the left button orbits, the right or middle button pans and the wheel zooms to the pointer;
    - on touch, one finger orbits and two pan and pinch;
    - a double click centres on the point under the pointer.
  - **The renderer:**
    - a directional light with ambient light and depth;
    - transparent nodes drawn after the opaque ones, back to front;
    - lines;
    - points sized in pixels;
    - rendering only when something changed;
    - an image of the view (PNG).
  - **Ready for the point clouds:**
    - points come in chunks with bounds;
    - chunks outside the view are skipped;
    - a point budget draws the nearest chunks first.
- [x] **T2, models in and out (agent, with T1; D20).** The loader is a script the page adds on demand, from the app's `occt/` assets,
  rather than a chunk: the package is an Emscripten build with its own `.wasm`, and the copied files keep it out of the bundle (D1).
  - **Readers to the library's meshes:**
    - glTF 2.0, as `.glb` or as `.gltf` with its buffers embedded, in metres as the spec says, read into mm;
    - OBJ in mm, with `usemtl` colours from an MTL file when one is given.
  - **A writer of the scene as `.glb`.**
  - **STEP** through `occt-import-js` (LGPL-2.1): an interface, and a loader that imports the package on demand into a chunk of its
    own (D1, D20). The main thread adds the dependency.
- [x] **T3, the board's 3D description (agent).** `board3d(board: FabBoard, options)` in the pcb library gives what follows. A part
  with a model also keeps its body, named by the model, which the page draws while the model is not read or cannot be; such a part
  has no generated leads (the model has its own).
  - **The board:** its edge and cut-outs extruded to its thickness. The thickness is the stack-up's sum when there is one, else
    the rules' thickness.
  - **Holes:** each drill is a hole through it, and a plated hole gets a copper barrel.
  - **The outer layers:**
    - the copper: tracks, pads, pours and teardrops, a few µm above the surface and coloured by the finish (ENIG gold, HASL and
      silver or tin silver, OSP copper);
    - the solder mask, in the design's colour, with its openings over the pads;
    - the silkscreen, in its colour.
  - **Parts:** a body each, from what the caller gives per part: a model, or a generated body.
    - The generated body is the footprint's fab outline as a box of its height: the body. Its through-hole pins are cylinders through
      the board: the leads (D7).
    - A part on the bottom hangs below the board, mirrored.
    - A part the active variant leaves off is not there (§5.9 A10).
- [x] **T4, the model (main).** The records golden moves, with additions only.
  - `PcbBody3D`: a body's height (0 takes the assembly type's), the model file (the footprint drawing's key and the file's id,
    empty for none), its format, and the model's offset, rotation (degrees about x, y and z) and scale.
  - `PcbPartInfo.body` belongs to the footprint drawing; `PcbFootprintChoice.body` is the design's copy, made at placement and
    refreshed by "Update from library".
  - `PcbRules.maskColor` and `silkColor`.
- [x] **T5, model files on the server (main).** A drawing's files take 3D models: `.glb` by its magic, `.gltf` by its JSON's
  `asset.version`, OBJ by its statements and STEP by `ISO-10303-21;`. They are of kind `model`, and they are served for download
  only, like every file that is not a picture.
- [x] **T6, a footprint's body (main).** BODY3D in the footprint editor:
  - choose a model file of the drawing, or upload one;
  - set its offset, rotation and scale, or the generated body's height;
  - ~~its preview is the footprint in 3D~~: **not done.** The 3D window draws a design's board, so a footprint is seen in 3D once it
    is placed. A preview of the footprint alone is left for later.

  PLACE copies the body into the design's footprint choice, and "Update from library" refreshes it.
- [x] **T7, the view (main).** BOARD3D opens the board in a 3D pane of the dock, the "3D board" tool window. Beyond the list, the
  pane chooses the mask's and the silkscreen's colours (`PcbRules`, one undo step), and an orthographic view. The `.glb` is written
  from the pane's own scene, so it needs no WebGL; the PNG does. The parts whose model could not be read are named under the view.
  - orbit, pan and zoom;
  - the views;
  - toggles for the parts, the silkscreen, the mask and the copper;
  - the parts' models are loaded once and cached;
  - the pane follows the board's changes;
  - its exports: the view as PNG, and the board as `.glb`.
- [x] **T8, the gates.** Locally, on the branch rebased onto P6's head:
  - Translations (en, fr, nl): the translation and layer goldens unchanged (25 of 25); Mercator has no translations golden of its
    own. The records golden moved with additions only (cad, 963 tests).
  - The library suites: view3d 77, pcb 388, snap 1441.
  - The app's specs (1490 in 176 files) and their build.
  - The production build and its test (4 of 4).
  - The server's sniffer tests (`DrawingFileTests`, 17 of 17), and the model synchronize, which changed nothing.
  - The E2E `MercatorPcb3dTests`: BOARD3D shows a drawn canvas, and the `.glb` export starts with `glTF`.
- [x] **T9, the hand check.** In the running app:
  - ~~a two-layer board with SMD and through-hole parts, top and bottom~~: **partly.** The board checked had two SOIC parts on the top.
    Through-hole leads, the barrels and a bottom part are covered by `board-3d.test.ts`, not by eye.
  - the views and the toggles: top, bottom, iso, fit; the parts off; a red mask (saved as a step of the design); orthographic.
  - a footprint with a glTF model and one with a STEP model:
    - a glTF box drew on both parts after "Update from library", z-up, with no leads and no part named missing;
    - a STEP cube (300 mm in its file) loaded through `occt/`, and drew at BODY3D's scale 0.01 in the file's own colour;
    - BODY3D's "No body" took the model off again.
  - the GLB in another viewer: Khronos's glTF validator read the export with no error, no warning and no info.
  - a phone (390 × 844): the board shows in the docked pane, and the tools scroll under it.

  **What it found, all fixed in this pull request:**
  - **The picture was squashed:** a 552 × 286 drawing buffer in a 248 px box. The buffer followed the pane's host, not the canvas,
    and the notes under the stage took room from it. The canvas now fills its stage absolutely, and the buffer follows the canvas.
  - **The fit was loose:** the board filled about a third of the view. It framed the bounds' sphere; `fitCamera` now frames the
    bounds' eight corners along the camera's axes, with a 10 % margin (a test per view, projection and aspect).
  - **An empty board showed as an empty picture.** The pane now says how to start one (OUTLINE or PLACEBOARD), and the exports wait.
  - **The upload was the browser's own file input**, in the browser's language ("Bestand kiezen"). It is a button of the app now.
  - **On a phone the tools filled the pane**, and the picture was under them. The picture comes first now, and the tools under it.
  - **The pane framed the board once**, at its first size, and the dock settles its panes a frame later. The pane frames it again at
    each resize until the user turns, pans or zooms the view.

**P7's decisions, as planned (Claude's, open to the owner's override):**
- **Our own library, not three.js.** D20 asks for a framework-free library, and the point clouds need a renderer whose chunks and
  point budget we control. A board needs only lit meshes, lines and points. three.js would add about 600 kB that the page cannot
  split as finely.
- **A model file stays a file of its footprint drawing.** A design names it by the drawing's key and the file's id, and does not copy
  it, which departs from D5's copies:
  - a model is often several MB, and a copy in every design would multiply the storage each user's quota counts;
  - when the file can no longer be read (deleted, or the footprint drawing gone), the part shows its generated body, and the view
    says which parts these are.
- **STEP is read in the browser** by `occt-import-js`, loaded only when a STEP model is shown. The server never parses a model.
- **The mask and the silkscreen have a colour of the design** (`PcbRules`): the fabs offer several, and a board that is red in the
  3D view looks like the board that will arrive.

**P7's decisions, taken on the way:**
- **A model's axes.** glTF is y-up by its spec, so a glTF model is turned to z-up as it is read, and a scene to y-up as it is written
  (since 2026-12-20: before that an exported board lay on its side in every other program, and here when it was read back). OBJ and STEP come as the ECAD tools
  write them, z-up, and are taken as they are. A model that comes turned is set right with BODY3D's rotation.
- **A modelled part keeps its body as a stand-in.** `board3d` gives a part with a model both the model and its generated body, named
  by the model. The page draws the body until the model is read, and keeps it when the model cannot be read (deleted, or not a
  model), naming those parts under the view. Such a part gets no generated leads: its model has its own.
- **The 3D pane owns its scene.** The pane keeps its board in a scene node of its own, added to the viewer's root, so the `.glb`
  export reads the scene without WebGL; only the PNG needs the canvas.
- **The pane follows the design** through a count of the design's edits on the viewer (`pcbEdits`), 300 ms after the last, and draws
  only the newest answer when two overlap.
- **STEP's loader is a script tag**, not an `import()`: `occt-import-js` is an Emscripten build that finds its `.wasm` beside it, so
  the app copies its `dist` to `occt/` (with both licences) and the service worker fetches it lazily. It is never in a bundle (D1).
- **BODY3D answers in a form**, as the other PCB forms do: the model (one of the footprint drawing's files, or a new upload), the
  height, the offset, the rotation and the scale. A stored file that is not a model is refused there.

### 5.11 P8, interchange: the steps (2026-12-17)

P8 opens a design to the other tools: KiCad gets a design out, EAGLE's and EasyEDA's files come in, and the fab job gains the
formats a fab or an assembler may ask for besides Gerber (§6, §2.4). It closes #851's stages.

Where each piece lives (D16): the readers and writers are Polyglot in `libs/mercator/pcb/Mercator.Pcb/pg`, as the KiCad reader (P1)
and the Gerber and Excellon writers (P4) are. The TypeScript beside them joins them to the CAD model (`pack-drawing.ts`, `fab.ts`),
and the worker and the page join them to the editor.

- [x] **I1, KiCad export (agent).** `kicadwrite.pg`, on the S-expression code the reader has (`sexpr.pg`), writes a design as a KiCad 8
  project, zipped by the page:
  - `<name>.kicad_pro`: the smallest project JSON KiCad opens;
  - `<name>.kicad_sch`, and a file per child sheet: the symbols the design uses (`lib_symbols`), their instances with reference,
    value, footprint and fields, wires, junctions, labels (local, global and hierarchical), buses, sheet symbols and no-connects;
  - `<name>.kicad_pcb`: the stack-up and its layers, the nets and net classes, the footprints with their pads, the tracks, arcs and
    vias, the zones (their outlines; KiCad pours them itself), keep-outs, the edge and the cut-outs, text on the silkscreen;
  - the design's parts as `<name>.kicad_sym` and `<name>.pretty/*.kicad_mod`, so the project opens without our library.

  The worker reads the open design into the writer's input (`viewer/worker/pcb-kicad.ts`). KiCad's code is GPL-3: written from the
  published format docs, porting nothing (§2.4). Tested by reading the libraries back with the KiCad reader, and the board and
  sheets with the S-expression reader.
- [x] **I2, an XML reader (agent, with I3).** `xml.pg`: elements, attributes, text, CDATA, comments, the five entities and numeric
  references; no DTD, no namespaces beyond the name. EAGLE needs nothing more. A web worker has no `DOMParser`, so the reader is
  needed in the browser too.
- [x] **I3, EAGLE import (agent).** `eagle.pg` reads EAGLE's XML (6 and later; the binary files of 5 and before are refused, with
  the reason):
  - `.lbr`: symbols, packages and device sets to parts, as the KiCad import does (`PackConversion`, P1), with its report of what
    was skipped;
  - `.sch` and `.brd`: a design (`ImportedDesign`, `importdesign.pg`). EAGLE keeps the two consistent by name, so either one alone
    or both. The parts become the design's copies (D5); the sheets their sheets, with nets as wires and labels; the board its
    outline (layer 20), placed parts, signals (wires, vias, polygons as zones), holes and the design rules that map (clearances, the
    drill and ring minimums).
  - EAGLE's layers map to ours by number (1 top, 16 bottom, 2–15 inner; 21/22 silkscreen, 29/30 mask, 31/32 paste, 39–43 keep-outs).
  - `design-drawing.ts` builds a design drawing from an `ImportedDesign`, as `pack-drawing.ts` builds a part's.

  The DTD's licence was not found (§2.4), so the reader is built from the files' structure, and the fixtures are files of our own.
- [x] **I4, EasyEDA import (agent, after I3).** A user's own files (§2.4: the terms restrict the format, so no library of theirs is
  mirrored):
  - EasyEDA Standard's source JSON of a symbol, a footprint, a schematic or a board: the symbol and the footprint to parts; the
    schematic and the board to an `ImportedDesign`;
  - EasyEDA Pro's project (`.epro`), when its files can be read the same way; else refused with the reason.

  **Done:** `json.pg` and `easyeda.pg`. `easyedaKind` tells what a file is. `.epro` is refused with the reason, because only
  Standard's JSON is documented.
- [x] **I5, the fab job's new files (agent).** Each is a choice on the fab form, off by default, and listed in the job file:
  - **IPC-D-356A**: the netlist for the fab's electrical test: a 317 record per pad and via, with its net, position, side, drill and
    size; 999 at the end;
  - **Gerber X3**: a component layer per side (`%TF.FileFunction,Component,L1,Top*%`), each part flashed at its position with its
    reference, rotation, value, footprint, mount type and height (`%TO.C`, `%TO.CRot`, ...), its outline and its pins (`%TO.P`);
  - **IPC-2581 (revision C)**, with an XML writer: the stack-up, the layers' features, the drills, the parts and their packages,
    the nets, and the BOM. Export only (§2.4).
- [x] **I6, the page (main).**
  - KICADEXPORT in a design: the zip, named after the design.
  - "Import a design" on the PCB designs page: EAGLE `.sch`/`.brd` and EasyEDA files; it opens the new design with the import's
    report.
  - The parts page's import also takes `.lbr` and EasyEDA symbol and footprint files.
  - The fab form's three new choices.
- [x] **I7, the gates.** Translations (en, fr, nl); the library suites (pcb, snap); the app's specs and spec build; the production
  build and its test; the E2E `MercatorPcbInterchangeTests`: an EAGLE design of our own imported and opened, its KiCad zip's entries,
  and the fab zip with the three new files.
- [ ] **I8, the hand check.** In the running app: an EAGLE `.lbr` and a design; a KiCad export opened by `kicad-cli` (KiCad's image,
  as a separate test tool, D1), its ERC and DRC run there; the X3 file in a Gerber viewer.

  **Open, left to the owner.** This machine has no KiCad, and Docker was not running, so `kicad-cli` was not started unasked. No
  Gerber viewer read the X3 file. The E2E covers the page's side with files of our own: an EAGLE board imported and opened, the
  KiCad zip's entries, and the fab zip's three new files. Real EAGLE and EasyEDA files have not been tried.

**P8's decisions, as planned (Claude's, open to the owner's override):**
- **Formats in Polyglot, the CAD model in TypeScript.** The readers and writers are `.pg` (D16). What builds or reads a CAD drawing
  stays in TypeScript, as `pack-drawing.ts` and the worker's `pcb-fab.ts` do: the CAD model's builders are TypeScript.
- **An imported design is a new design.** It never merges into an open one; its parts are its copies (D5), and the parts page is
  not filled with them unless the user imports the library too.
- **KiCad export is the design as it is**, not a round trip: a KiCad project made here and read back by the P1 reader gives the
  parts back; the sheets and the board are checked with `kicad-cli`, by hand (I8).

## 6. Stages

A stage is one pull request (Q1, D23), merged on its own. P0–P3 merge behind a feature flag that hides the PCB group, and P4 turns it
on: P0–P4 are the MVP, design a 2-layer or 4-layer board with through-hole, SMD and mixed parts, and get it made.

- **P0: Foundations and spikes.**
  - **Spikes:** S1–S6 and S12.
  - **The core:** the `libs/mercator/pcb` Polyglot library (D16), and the PCB model types in the CAD library's isolated PCB module
    (D3).
  - **Documents:**
    - the `PcbDesign`, `PcbSymbol` and `PcbFootprint` drawing kinds and the `Component` entity;
    - access, quotas (D24), account deletion and personal data;
    - the PCB folder tree;
    - the PCB menu group (D21), behind the flag.
  - **Revisions:** D3, D4, D6, D11 and D12 are revised from the spikes' results.
- **P1: The library.**
  - **The symbol editor:** pins with type, number, name, length and orientation, on the 50 mil grid; text placeholders (D19); a
    "pins on grid" check.
  - **The footprint editor:**
    - pads of every kind with their shapes and per-layer stacks (D18);
    - mask and paste expansion;
    - silk, fab, courtyard and the pin-1 marker.
  - **The footprint wizard,** and the **"New component" flow** (D17).
  - **The component editor:**
    - gates;
    - the footprint list with a pin-to-pad map per footprint;
    - parameters with defaults (D19);
    - the review of "Other footprint…".
  - **The packs** (D8):
    - the LibrePCB and KiCad importers (S13, S11), and the two built-in packs with licence tags and the attribution page;
    - "Import my own KiCad parts";
    - the datasheet gap seed, standard families first (S8, D7).
  - **Library tools:** library-name grouping, search across own and built-in parts, and copy-to-mine.
- **P2: The schematic.**
  - **Sheets:** sheets with a size and a title block; several sheets joined by global labels.
  - **Placing parts:** place a component from a picker, which copies it into the design (D5); rotate and mirror; pick the footprint
    per placed part (D19).
  - **Wiring:** wires with auto-junctions and rubber-banding; local and global labels; power symbols; no-connect flags.
  - **Designators and parameters:** automatic and manual annotation; editing parameters.
  - **Checks:** ERC (D13).
  - **Output:** PDF and SVG prints.
  - **Library changes:** "Update from library", red orphans, "changed locally" and "Save to library" (D5).
  - **From S2:** an E2E measures how long a sheet's tab takes to show and hide.
- **P3: The board, kept in step.**
  - **Sync:** live sync, Freeze, and the unplaced tray (D4); cross-probing.
  - **From S2:** an E2E draws on a sheet and on the board, each redrawn in the other pane, with one Ctrl+Z each. It also undoes
    the sync's one command across both owners at once, and measures the cross-probe highlight.
  - **The board:** the outline; N copper layers with the 1/2/4/6 presets and a simple layer stack (D9).
  - **Placing parts:** placement, including flipping to the bottom; the ratsnest.
  - **Routing:** the interactive router with walkaround, shove and segment drag (D14); through vias.
  - **Pours** (D12).
  - **Rules:** net classes and rules; DRC (D13); the fab presets and your own presets (D13, Q16).
  - **Board graphics:** silkscreen text and graphics; mounting holes.
  - **Grids:** the 50 mil default grid and finer presets, with the display and grid units set separately, and pad snapping (D10).
  - **The phone check** (S10).
- **P4: Manufacturing, and the MVP goes live.**
  - **Files:**
    - Gerber X2, Excellon and `.gbrjob`;
    - the BOM editor, and the BOM and pick-and-place CSVs with rotation offsets;
    - the zip named as each fab expects.
  - **Verification:** S7.
  - **Other output:** DXF and DWG of the board (outline, copper, silk, drills by layer); PDF of chosen layers.
  - **Release:** the E2E tests at the three viewports; the feature flag comes off; deployment.
- **P5: Projects and links.**
  - **Projects,** the .sln of Mercator (D21).
  - **The generic linked reference** (xref) (D22).
  - **The two-way enclosure link,** with locked references, conflicts, and the print and export check (D22, S14).
- **P6: Advanced layout.**
  - **The autorouter:** our own, in Polyglot, on the routing kernel (D14, S9).
  - **Board features:**
    - blind, buried and micro vias;
    - the full stack-up editor: materials, dielectric thickness, impedance (D9, "perhaps C in the future");
    - differential pairs and length tuning; teardrops;
    - keep-out areas, dimensions, and images to silkscreen.
  - **Schematic:** pin and gate swaps with back annotation; multi-unit placement; hierarchical sheets; buses.
  - **Design variants.**
- **P7: 3D.**
  - The shared 3D library, made for point clouds too (D20).
  - The board with its components in the browser.
  - STEP through the LGPL package; glTF and OBJ; generated bodies for our own parts.
- **P8: Interchange.**
  - **Export:** KiCad export (import came in P1).
  - **Import:** EAGLE `.lbr`, `.sch` and `.brd`, for the community left behind by EAGLE's end of life; a user's own EasyEDA files.
  - **Formats:** IPC-2581 and IPC-D-356; Gerber X3.
- **Sharing** parts, designs and projects waits for #849.

**Out of scope:**

- simulation (SPICE, Multisim): it has its own plan, [mercator_simulation_PRD.md](mercator_simulation_PRD.md);
- signal and power integrity, and thermal or EM analysis;
- rigid-flex and HDI build-ups;
- panelisation, which the fabs do;
- ordering from inside Mercator;
- hosting or bridging Freerouting (D14).

## 7. Plan

- [x] Research by five agents (2026-12-16): the editor, the server's document kinds, Mercator's binding decisions, the PCB tools,
  and the formats and licences (§2).
- [x] PRD and plan written (this file).
- [x] Grill (2026-12-16): every question answered (§4.1), D1–D24.
- [x] P0: S1–S6 and S12; revise D3, D4, D6, D11 and D12 from them; the foundations (§6). Pull request #864 (2026-12-16).
- [x] P0 merged as #864 (2026-12-16, `9f1b073d5`).
- [x] P1: the library and the packs (S8, S11, S13), on `feat/851-mercator-pcb-p1`. The steps are §5.4. Pull request #866.
- [x] P1 merged as #866 (2026-12-17, `84ca26321`).
- [x] P2: the schematic, on `feat/851-mercator-pcb-p2`. The steps are §5.5. Pull request #867.
- [x] P2 merged as #867 (2026-12-17, `8eb243ab0`).
- [x] P3: the board and live sync (S10), on `feat/851-mercator-pcb-p3`. The steps are §5.6. Pull request #868.
- [x] P3 merged as #868 (2026-12-17, `530e74fc8`).
- [x] P4: manufacturing (S7), the E2E tests; the flag comes off; deployment. On `feat/851-mercator-pcb-p4`; the steps are §5.7.
  Pull request #869.
- [x] P4 merged as #869 (2026-12-17, `98d156084`).
- [x] P5: projects and links (S14), on `feat/851-mercator-pcb-p5`. The steps are §5.8. Pull request #870.
- [x] P5 merged as #870 (2026-12-17, `ee087d4c5`).
- [x] P6: advanced layout (S9). The steps are §5.9. Merged as #872 (`08bbc436e`), which replaced #871.
- [x] P7: the board in 3D. The steps are §5.10. Merged as #873 (`fbe278e3f`).
- [x] P8: interchange. The steps are §5.11. Merged as #875 (`78a2efc53`), which closes the stages.
- [x] The follow-ups from the production demo (#876–#904), merged as #902 (`a730b4873`): `docs/mercator_pcb_followups_PRD.md`.

## 8. Risks

- **The model (S1).** D3 adds PCB types to the CAD library that every Mercator drawing uses. A defect there reaches survey drawings
  too. Isolation (only PCB kinds hold PCB types), the records golden and the DXF/DWG conformance tests guard it. S1 runs them before
  anything builds on it.
- **Polyglot in hot loops (S3, S6).**
  - The PCB core is Polyglot (D16), and shove must keep up with the pointer from day one (D14).
  - Polyglot's output has never been measured at 60 fps. The DWG port's lessons (for example `copyTo` being slow on short copies)
    say to measure first.
  - Gaps found here are filed as issues in the Polyglot repository, as #83 was.
- **Two foreign libraries (S11, S13).**
  - Their conventions differ, and only the importers' normalisation keeps the parts consistent.
  - KiCad's parts carry CC-BY-SA. Their licence tag must survive every copy and edit, or a shared part breaches it later (#849).
- **Scope.** The MVP alone is P0–P4. The flag keeps master releasable while P0–P3 merge, and each stage after P4 stands on its own.
- **Live sync on big designs.** S3 sets the budget; a design with thousands of parts must not make each schematic edit slow.
- **Fab acceptance.** A board that a fab misreads costs the user money. S7 and the owner's upload check guard P4. Every fab preset
  shows the date it was checked, and one older than a year asks to be checked again.
- **Touch.** Routing on a phone may be too fine for a finger. S10 decides, with the fallback written down (Q14).
- **Licences.** Every third-party format and library item is listed with its licence (§2.4). **[U]** items are checked before they
  are used.

## 9. Log

- 2026-12-16:
  - The owner asked for a PCB unit "More or less like Eagle or Ultiboard, but without any simulation" (#851), then proposed the
    program units (§1).
  - Five agents investigated in parallel; their findings are §2.
  - The PRD and plan were written on `feat/851-mercator-pcb`, with design D1–D16 (all proposals), questions Q1–Q19, spikes S1–S12 and
    stages P0–P6.
  - **The grill, the same day** (§4.1). Every question is answered, with D1–D24 recorded:
    - **Model and design:** PCB data in Mercator's model, isolated (D3); one design kept in step live, with Freeze (D4).
    - **Parts:**
      - parts copied into the design, Ultiboard-style, with red orphans (D5);
      - pad kinds per pad (D18);
      - parameters on the placed part, and the footprint picked per part (D19);
      - LibrePCB's and KiCad's libraries built in, with datasheets for the gaps (D7, D8).
    - **Routing and code:** shove from day one; our own autorouter in Polyglot (D14); the whole PCB core in Polyglot (D16).
    - **Board:** N layers (D9); a 50 mil default grid, with separate display and grid units (D10); four fab presets (D13).
    - **Beyond the board:**
      - Projects, Mercator's .sln, and the rename to PCB design (D21);
      - the two-way enclosure link through a generic xref (D22);
      - one pull request per stage, P0–P8, behind a flag until P4 (D23);
      - quotas (D24);
      - 3D in its own stage, building the library point clouds will share (D20).
    - The spikes and stages were revised to match (§5, §6).
- **2026-12-16, P0 (pull request #864):**
  - **The spikes** (S1–S6 and S12, §5.1), several run by agents in worktrees:
    - S1 confirmed D3, and S2 settled D4's sheets as paper layouts.
    - S3 revised D11, S5 revised D12, and S12 revised D6.
    - S4 fixed the precision.
    - S6's router was merged in.
  - **The foundations** (F1–F8, §5.3):
    - D25: the flag is a right, through Spark's new `rights` on program units;
    - the three PCB kinds, their actions, lists, quotas and menu group;
    - `PcbComponent`;
    - the folder tree's scope;
    - the guard by document kind.
  - **The tests ran once, green:** Spark's program units (41), Mercator's touched classes (82), the core, snap and pcb
    libraries with `tsc`, and the app's tool spec.
  - **Outside this repository:** the Polyglot wishes were filed as MintPlayer/MintPlayer.Polyglot#111.
  - **NEXT:** P1, the library, on its own branch once P0 is merged.
- **2026-12-16, P1 starts:** P0 merged as #864 (`9f1b073d5`); #839's messaging fix merged next (#865), on the owner's word. P1's
  branch is `feat/851-mercator-pcb-p1`, and its steps L1–L10 are §5.4. S11 and S13's ERC and DRC check moves to P2 and P3,
  where ERC and DRC are built.
- **2026-12-17, P1 done (§5.4):**
  - **L1–L4:** the KiCad and LibrePCB readers, the footprint wizard and the box symbol, in `libs/mercator/pcb`.
  - **L5:** the built-in packs, built at the image's build.
  - **L6–L8, the app:** the symbol and footprint editors, components with "New component" and the pin map, and the parts library
    page, which copies built-in parts and imports KiCad files.
  - **L9:** the gap list's two capacitor gaps were resistor cases, closed with that reason; the common connectors are probed
    too.
  - **L10:** the E2E.
  - **The owner (2026-12-17):** "create a pull-request for each stage. You can already squash the pull-requests", and a stage's
    pull request is merged by commenting `/queue` once it is fully implemented. The goal: every PCB stage implemented and
    squashed into master.
- **2026-12-17, P1 merged (#866), P2 done (§5.5):**
  - **C1–C4:** the schematic's junctions, no-connect flags and labels in the CAD library; a design's template with Sheet 1; PLACE
    with the component copied once (D5); WIRE, the label tools, and the junctions and wire ends that follow their parts.
  - **C5 and C7:** the netlist and the ERC in `libs/mercator/pcb`, and the Checks window with exclusions kept in the design.
  - **C6:** ANNOTATE, and the designator and footprint rows in the properties panel.
  - **C8:** the plot prints the PCB entities through render's drawing; a test proves it.
  - **C9:** "Update from library" and "Save to library", one dialog; a copy changed locally is marked, and leaving reminds of
    it; loose wire ends are drawn red. The copy's `libraryRevision` became `libraryModified`, so the records schema moves to 4
    with a migration.
  - **C10:** 131 keys in three languages, the touched suites once, and the E2E with S2's tab timing.
  - **A correction:** P1's L10 note said no records-schema golden exists. It does
    (`libs/mercator/cad/conformance/records-schema.golden.txt`), and P2 moves it.
- **2026-12-17, P2 merged (#867), P3 built (§5.6):**
  - **B1–B9** are written (§0 lists them); "P3's decisions" in §5.6 records what was decided on the way.
  - **The agents' kernels:** B5's router (drag p95 now 9.4–13.1 ms; the bus cascade stays open), B6's fill (`pours.ts`, 16 tests)
    and B7's checks (`drc.pg`).
  - **The fabs' presets** were checked against each fab's own pages on 2026-12-17 by a research agent; its sources are in §5.6.
  - **The gates:** 106 keys in three languages; the library suites once (core 234, render 439, pcb 240, cad 945, and snap 1427
    with the two tests B10 added; all green; the records golden gained the four new fields); the touched app specs, which caught
    four worker type errors and two layout and tool-set expectations, fixed at their cause; the settings test (94 green); the E2E
    `MercatorPcbBoardTests`.
  - **B10, the hand check,** found three defects (§5.6, "The hand check's three fixes"): Enter did not end ROUTE, DRAG or HOLE;
    a new zone went to the bottom layer and came out empty on surface-mount parts; the rules form's class table ran off a phone.
  - **Not in P3's E2E:** the S2 timings of a redraw in the other pane and of the cross-probe. P4's three-viewport E2E takes them,
    with routing by touch.
  - **The production build's style budget:** a component's styles may have 8 kB (`project.json`), and the PCB overlay's rules
    took the viewer's own sheet to 8.45 kB, which only a production build checks. The drawn overlays (the axes, the PCB board's and
    the grid) moved to a sheet of their own, `drawing-viewer-overlays.scss`, as the marks had (`drawing-viewer-marks.scss`).
- **2026-12-17, P3 merged (#868), P4 built (§5.7):**
  - **F1–F10** are written; "P4's decisions" in §5.7 records what was decided on the way.
  - **The agents' halves:** F1 and F2's writers (`gerber.pg`, `excellon.pg`, `fabjob.pg`, `fab.ts`; 27 tests that read every
    file back with `@tracespace/parser`), and F6 and F7's library halves (`board-document.ts`, 7 tests; the renderer's mirror, 6
    tests, and one more after review, for the attributes).
  - **The gates:** 52 keys in three languages; the security synchronize and verify; the library suites once (pcb 275, render 446,
    cad 945 with the records golden moved by the design's two new fields, snap 1427; all green); the touched app specs (21,
    after two type errors, a `vi.mock` the runner refuses and three missing tooltips, fixed at their cause), and
    `number-insert.spec.ts` for the hand check's fix; the E2E `MercatorPcbOutputsTests` compiles and runs first on CI.
  - **The hand check** (§5.7) found that a placed part lost its attributes on a reload, and that BOM's toggle takes its click on
    its label; both fixed. It took S2's timings and routing by touch, which P3 left to P4.
- **2026-12-17, #869's CI faults fixed, P5 built (§5.8):**
  - **#869 (P4)** failed CI on three counts, fixed on its branch (§5.7, "#869's CI found three faults"), and once more on a spec
    that lists the draw bar's groups (`tool-tree.spec.ts`), which P4's Outputs group had moved.
  - **J1–J9** are written: J1–J3 by an agent (projects, the links a save states, the project page), J4 by a second (the generic
    reference in the libraries), J5–J8 in the main thread; "P5's decisions" records what was decided on the way.
  - **The gates:** 144 keys in three languages (J1–J3's project page among them), and the model's labels and texts; the model synchronize and verify; the
    security verify; the route snapshot (the three project endpoints); the records golden (additions only); the suites once:
    cad, pcb, snap (1441), the Mercator app's specs (1476, 172 files, whose build type-checks every spec and the worker), the
    production build and its test, and the touched .NET classes (140). The E2E `MercatorPcbLinksTests` compiles and runs first on CI.
  - **Two text-scan specs timed out once** (`command-prompts.spec.ts`, `text-keys.spec.ts`, 5 s) beside a `dotnet run` of the app.
    Timed: their 779 files read in 150–200 ms alone and up to 3.2 s while the build ran (44 laps); the walk itself stayed at 15 ms.
    The two runs were one after the other from then on.
  - **The hand check** (above) found that the page dropped every reference change, that a frozen link did not say its source
    changed, and that DRC's summary named the electrical check; all three fixed.
- **2026-12-17, #870's CI faults fixed, P6 built (§5.9):**
  - **#870 (P5)** failed CI on two counts, fixed on its branch: `Drawing.EntitiesModifiedAt` and `Drawing.Links` were drawn nowhere
    and writable through the edit form (`HiddenAttributesStayProtectedTests`), so both are read-only in the model, as the entity
    count is; and on PostgreSQL a project's members and a drawing's links were stored lower case, as a relational store keeps a
    reference, and as given on RavenDB (`ProjectTests`), so the service stores both lower case and the tests seed lower-case ids.
  - **A1–A10 are written:** A2–A7 by six agents (the autorouter, pairs and tuning, the stack-up and the via spans in the files,
    hierarchical sheets and buses, keep-outs and teardrops in DRC, the bitmap tracer), A1 and A8–A10 in the main thread. "P6's
    decisions, taken on the way" records what was decided.
  - **What the agents left open:**
    - A2 routes 99 % of the benchmark's connections, not all of them; a fine-pitch QFP's escape is the open case, so S9 is not
      fully met. AUTOROUTE says what it left unrouted.
    - A4's drill attributes for blind and buried spans are written as the Gerber X2 spec has them, but no fab's viewer has read them.
    - A5's `busMemberUnknown` looks at the bus the label sits on, not at the buses it joins.
    - A7's simplification may make two rings touch at a large tolerance; SILKIMAGE traces at half a pixel.
  - **The gates:** 192 keys in three languages; the records golden (`PcbVia.micro`, an addition); the library suites once (snap,
    with the 16 new tools in the design tool set; pcb, 376); the Mercator app's specs (1476, 172 files, whose build type-checks every
    spec and the worker); the production build and its test. No server model moved in P6. The E2E `MercatorPcbAdvancedTests`
    compiles and runs first on CI.
  - **The hand check (A12)**, in the running app on a two-part board:
    - **What worked:**
      - AUTOROUTE routed both connections in one pass, in about 1.5 s, as one undo step, and says "There is nothing left to route"
        on a routed board.
      - The stack-up's impedance: 0.2 mm on the outer layer is 137.7 Ω, 50 Ω asks 2.785 mm, the pair 155.1 Ω.
      - A variant that leaves U2 off crosses it out on the board and on its sheet.
      - LENGTHGROUP with `*` takes all 14 nets, and the Lengths window shows each against the target.
      - KEEPOUT and TEARDROPS (4 made).
      - NEWSHEET, HLABEL and SHEETSYMBOL; the symbol's port follows the label, and a double click on the symbol opens its child.
    - **Not tried by hand, left to their specs and the E2E:** the 4-layer board with a blind via and a pair routed and tuned, SILKIMAGE,
      a bus, the pin and gate swaps, and the variant's BOM.
    - **What it found, all fixed in this pull request:**
      - **NEWSHEET stopped in every design** ("Record 82 is referred to, but missing"), from P3 on. The new sheet's title block
        insert names its block by handle alone, and that block is new in the same command. The followers decoded the insert from the
        command without it, and outside their `try`, so the whole command failed. They now decode a record with the command's
        records it refers to, in turn (`withReferredRecords`, with a spec); and a decode failure inside them returns the command
        alone, as they document.
      - **A sheet's coordinate readout in a mil design was in mm** under the label "mil", from P3 on, while a typed point on a sheet
        is read in the design's unit. A design's sheet now reads in its unit.
      - **The forms:**
        - The stack-up form was too narrow to read its kinds and numbers; it is the widest modal now.
        - The variants' "fitted" toggle looked the same on and off; it is a switch.
        - The Lengths window is wide and scrolls.
    - **Left as it is:** a sheet symbol is picked by its outline, as every shape is, so the double click that opens the child is on its
      border, not inside it.
- **2026-12-17, the PCB E2E faults behind #870's red shard, fixed in P6's pull request:** E2E 2/2 failed three PCB tests twice on
  P5's head (run 50018871920 and its re-run), and P6's shard failed the same way. The queue's own run then passed, and P5 merged
  (ee087d4c5) while the faults were being located, so the fixes ride here. Three faults, located from the logs and two local runs
  with CI's browser coverage:
  - **The page lost a line typed while a command waited on it.** Between two prompts (`request` null), and at a request the page
    answers itself (a form, or a question to the worker: ROUTE asks for the board before each track), a typed line was not the
    command's:
    - Enter ran the last command again, since a dialog request ignores Enter. ROUTE then waited at "Start at a pad or at the end of a
      track" for good: the desktop failure.
    - A typed point was an unknown command.

    The prompt shown is the request's, so the test, and a user, type at it. P5 asks the worker more after each edit (the links), which
    made that wait long enough to hit. **Fixed in the page:** a line typed there is held (`type-ahead.ts`, with a spec) and answers the
    command's next prompt; what is left when the command ends is the page's input, but an empty line left over is dropped, since it
    answered the command and would run the last command again; Escape drops them all. AutoCAD keeps type-ahead the same way.
  - **`MercatorPcbAdvancedTests` found HLABEL's prompt where it waited for SHEETSYMBOL's end** (its line 110, "Place the label"), on
    CI only, on P6's first head and again with the type-ahead (#872). **Located, a race in the test:**
    - Two local runs passed, one of them with the browser's CPU slowed six times (CDP). The test then recorded each change of the
      command line and its prompt (`RecordCommandLinesAsync`), and a command that does not end puts the last 24 in its failure.
    - CI's next failure (run 50038963638) showed HLABEL ending, then "Hierarchical label" again where the test typed SHEETSYMBOL. The
      typed text was gone, and the empty line ran the last command (an empty line at the idle prompt repeats it).
    - Before SHEETSYMBOL the test clicked the "Sheet 1" tab: a press outside the strip while no command runs hides the strip. The
      strip only hides at the page's next render, and a strip that hides lets go of what was typed. Read before that render, the strip
      still looked shown: the test typed into it, the render cleared the field, and Enter sent an empty line.

    **Fixed in the test:** `CommandAsync` reads the strip only after two animation frames (`RenderedAsync`), by when Angular's zoneless
    scheduler has rendered what the last press changed. A user does not meet this: a key typed outside the field shows the strip and
    lands in it.
  - **The test helper for the action bar decided once.** The bar's priority nav measures again after its first layout, so "More" can
    show at first and go once every button fits. The helper then waited 30 s for a "More" that never came back: the local tablet
    failure (line 65, both local runs). It now decides again until a click lands.
  - **The command strip's button left the strip hidden**, on CI only, on the tablet and the phone, right after a layout switch (line 82
    of the outputs test, line 84 of the board test). **The cause is not located.**
    - Ruled out: the viewer's state (a layout switch keeps it `ready`, so the strip stays in the page), the strip's own
      outside-press handler (it leaves the button alone), a second viewer (the editor has one), and the dock's long press (touch
      pointers only; Playwright's clicks are mouse events).
    - Three local runs with coverage did not show it.

    The helper now presses again only while the strip stays hidden (never hiding a shown one), up to three times. If it still fails,
    its message carries the strip's state (buttons, strips, prompt, status, focus) for the next look. These failures came right after
    a layout tab's press too, so the strip's late hide (the HLABEL case above) may be their cause as well; `RenderedAsync` covers both.
- **2026-12-17, P7, the board in 3D, written (§5.10, T1–T9):**
  - **The pieces:**
    - `@mintplayer/mercator-view3d`, our own WebGL2 library;
    - the board's 3D description in the pcb library;
    - `PcbBody3D` and the mask's and silkscreen's colours in the model;
    - model files on the server;
    - BODY3D, and the BOARD3D window.
  - **The decisions taken on the way** are in §5.10.
  - **The hand check** found five faults in the window, all fixed in the pull request: a squashed picture, a loose fit, an empty board
    drawn as an empty picture, the browser's own file input, and a phone's pane full of tools (§5.10 T9).
  - **A check-only lesson:** after a template's hot update, the pane's viewer still holds the old canvas, so the picture stays blank
    until the page is loaded again. The production build has no hot update.
- **2026-12-17, P8, interchange, written (§5.11, I1–I7; I8 open):**
  - **The pieces:**
    - in the pcb library's Polyglot: `kicadwrite.pg` (the KiCad 8 project), `xml.pg`, `eagle.pg`, `json.pg`, `easyeda.pg`,
      `importdesign.pg` (the imported design), `ipc356.pg` and `ipc2581.pg`, and the Gerber X3 component layers;
    - `design-drawing.ts`, which builds a design drawing from an imported design;
    - KICADEXPORT, "Import a design…" on the PCB designs list, the parts import's `.lbr` and EasyEDA files, and the fab form's three
      new choices.
  - **Decisions taken on the way:**
    - **One format per import:** when EAGLE's files are among those picked, EasyEDA's are left out, and the report names them.
    - **A file sent to the wrong page says so.** An EasyEDA part given to "Import a design…" names "Import parts…". An EasyEDA design
      given to the parts import names "Import a design…".
    - **`.epro` is refused** with the reason: only EasyEDA Standard's JSON is documented.
  - **The first production build failed its 2 MB budget:** the initial bundle had grown from 1.64 to 3.44 MB.
    - **The cause:** the "Import a design…" action is drawn on the app's first page. It imported its service and `pcb-parts.ts`
      statically, and they pull in the CAD and render libraries.
    - **The fix:** the action now loads both on first use, and the initial bundle is 1.65 MB. The E2E host builds the production
      bundle too, so the same budget failed both interchange tests before any test step ran.
  - **What the agents assumed and nothing has checked yet**, for the owner's look with real files:
    - **EasyEDA's frame:** a part's shapes are about its origin and unrotated, with the part's rotation applied to the placement.
    - **EasyEDA's design rules:** which `DRCRULE` keys the reader maps.
    - **IPC-2581:** the file has not been validated against the standard's XSD.
    - **IPC-D-356A:** the 317 record's columns follow the standard's description; no fab's test reader has read the file.
  - **The owner's report from production, the same day:** a second op-amp placed on the Model tab removed the first. That fix is its
    own pull request, #874, with its decision, D26: PLACE on the board places the footprint, and the schematic follows.
