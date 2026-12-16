# Mercator: PCB design (#851) — PRD and plan

**Status (2026-12-16):** research done, design proposed, grill not started. Five agents investigated Mercator's editor, its server-side
document kinds, its binding decisions, the PCB tools on the market, and the formats and licences (§2). The design in §3 is Claude's
proposal. The owner answers §4 before any spike runs. The spikes are in §5 and the stages in §6. Every choice left open is decided by
the owner's rule from #850: "The most advanced experience".

## 0. Resume here

- Branch `feat/851-mercator-pcb`, from master `0d755a5ce` (2026-12-16).
- **Done:** research (§2) and this PRD.
- **NEXT:** the owner answers §4, in a grill, one question at a time. Then P0: spikes S1–S6 and S12 (§5) decide D3, D4, D11 and D12
  before any feature is built.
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

There is no simulation.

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

## 3. The design (Claude's proposal; the owner's answers in §4 come first)

- **D1 (proposal): a "PCB" program-unit group, beside "Drawings".**
  - Group "Drawings": My drawings, Code libraries (and Reports, for admins), as today.
  - Group "PCB":
    - **PCB projects**: not in the owner's list, so Q2 asks;
    - **Schematic symbols**;
    - **Footprints**;
    - **Components**.
  - Each unit is a `My_*` query with its own alias (`my-pcb-projects`, `my-symbols`, `my-footprints`, `my-components`).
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
- **D3 (proposal; S1 decides): PCB data is Mercator's own typed data, inside Mercator's model.** This follows #850 D15 for animations.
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
- **D4 (proposal; S2 decides): one project is one document, kept consistent: the EAGLE and LibrePCB model, not KiCad's.**
  - **The document:** a PCB project is a `Drawing` of a new kind, `PcbProject`. It holds every schematic sheet, the board, one netlist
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
    (P5).
  - S2 decides how a sheet is held: as a paper-space layout (a sheet has a size and a title block, and the plot path comes free) or as a
    block record. The board is model space, in mm.
- **D5 (proposal): a project keeps copies of the parts it uses, as a drawing keeps its code rows (code library D16).**
  - Placing a component copies it into the project, with its symbol and footprint, the library id and a revision.
  - A library change never moves a finished board.
  - "Update from library" shows what changed and applies it as one undoable step.
  - Deleting a library part never breaks a project.
- **D6 (proposal; S12 checks the cost): one document per symbol, per footprint and per component, grouped by a library name.**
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
- **D7 (proposal): our own footprint wizard and our own starter parts.**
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
- **D8 (proposal): no third-party part library is shipped.**
  - KiCad's libraries are CC-BY-SA: designs that use them are free, but shipping the collection is not, which conflicts with D1's
    permissive-only shipped data.
  - SnapEDA, Ultra Librarian and LCSC have terms of their own.
  - So users import parts they downloaded themselves (KiCad `.kicad_mod`/`.kicad_sym`, EAGLE `.lbr`; P6), and Mercator never mirrors
    them.
- **D9 (proposal): the layer stack is in the model with N copper layers from day one.**
  - Each layer has a role:
    - copper (top, inner *n*, bottom);
    - silkscreen, solder mask, paste and fabrication (top and bottom);
    - courtyard, board outline, keep-out, and user layers.
  - Presets give 1, 2, 4 and 6 copper layers from P3. Blind and buried vias come in P5.
  - A footprint flipped to the bottom swaps its layers by role and mirrors.
- **D10 (proposal): units and grids per pane kind.**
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
- **D13 (proposal): ERC and DRC are commands with a marker window.**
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
- **D14 (proposal): routing in stages.**
  - **P3, the interactive router:**
    - a 45° or 90° posture with a mitred corner;
    - highlight-collisions and walkaround modes;
    - a via on a layer switch;
    - the track width from the net class;
    - drag a track with its neighbours kept.
  - **P5:** our own push-and-shove (KiCad's PNS router is GPL, so it is a reference by concept only), differential pairs and length
    tuning.
  - **The autorouter:** Q10.
- **D15 (proposal): manufacturing output is written in the browser, in a worker.**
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
- **D16 (proposal): the PCB code lives in its own places.**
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

## 5. Spikes

Each spike answers one question with numbers, before the decision it serves is built on. Spike code stays as tests or benchmarks in the
library that owns it, and spike pages are dev-only (D31).

| # | When | Spike | Question | Done when | No-go fallback |
|---|---|---|---|---|---|
| S1 | P0 | **PCB data in Mercator's model** (D3) | Can the CAD library carry a typed PCB member on an existing entity (a track's net, on a polyline) and a new Mercator object type (a pad with its stack, a via, a net)? It must work end to end: records and their golden, operations and undo, cells, render through the one `DrawSink` path, snaps, copy and paste, and a DXF/DWG round trip that keeps them. | A synthetic board with 1,000 pads, 2,000 tracks and 50 nets survives every step above, unchanged. | A separate typed model with an adapter to the renderer (§3 D3, *Rejected*). |
| S2 | P0 | **The project's shape** (D4) | One `PcbProject` drawing holds two schematic sheets and a board as panes of one session. Is a sheet better as a paper-space layout or as a block record? Does one undo step span a sheet and the board? Can selecting a net in one pane highlight it in the other within a frame? | Two panes edit one document, one undo reverts a cross-pane change, and a cross-probe draws in the next frame. | Separate sheet documents under one project record, with a sync service. |
| S3 | P0 | **Live connectivity** (D11) | Incremental union-find in the view worker, on a synthetic schematic (2,000 parts, 5,000 wires) and a board (10,000 tracks, 2,000 vias): what does one edit cost? Do wires stay attached while a symbol is dragged, at 60 fps (a pin-to-wire-end index, after `associativity.ts`)? | p95 per edit < 4 ms in the worker; dragging stays at 60 fps on desktop. | A full rebuild, debounced, if it costs < 50 ms. |
| S4 | P0 | **Precision** (D10, D12) | `clipper2-ts` at 1 nm and 10 nm scales on a 300 × 300 mm board: are results exact, and what does the `BigInt` path cost? Float32 GPU offsets per tile at 0.001 mm on a 500 mm board: any visible error? What epsilon does DRC need? | The scale and epsilon are chosen; no false DRC hit on touching shapes across 10,000 random cases. | A coarser scale (10 nm) with a documented limit. |
| S5 | P0 | **Pours in the worker** (D12) | One zone of 100 × 100 mm minus 2,000 obstacles inflated by their clearance, with thermal spokes and island removal: TS against WASM Clipper2. Render through hatch and earcut with holes. | A refill takes < 100 ms on that board and < 1 s on a 4-layer 200 × 200 mm board. | `clipper2-wasm` (BSL-1.0); a refill on demand for very large boards. |
| S6 | P0 | **The interactive router** (D14) | 45° posture plus walkaround against 5,000 obstacles: how long does one pointer move take? What does push-and-shove look like (design note only)? | p95 per pointer move < 8 ms on desktop. | Highlight-collisions mode only in P3; walkaround in P5. |
| S7 | P4 | **Fab output** (D15) | A 2-layer test board written as Gerber X2, Excellon and `.gbrjob`: read back with an independent reader on CI (`@tracespace/parser`, MIT; `gerbv`, GPL, as a CI-only test tool as D1 allows); the owner uploads the zip to a fab's viewer. Also checks each Q16 fab's current minimums. | Every layer lines up, the drills match the pads, and the fab's viewer shows the board as drawn. | — (a must for P4) |
| S8 | P1 | **The footprint wizard** (D7) | Do the wizard's pads match manufacturers' recommended land patterns from their datasheets (not KiCad's files), for 0402–1206, SOT-23, SOIC-8, QFN-32 and DIP-8? | Within 0.05 mm of each datasheet's pattern, or a recorded reason. | Presets only, typed from datasheets. |
| S9 | P5 | **Freerouting** (Q10, if allowed) | DSN out, SES in, on the test board, against the Docker image on a CI runner: does it route, and how long does it take? | A routed board passes our DRC. | No autorouter; our own later. |
| S10 | P3 | **Phones** (D5) | Placing and routing on a phone in the dock's phone layout, with aim and the loupe. | The owner routes the test board on their own phone. | View and light edits on phones for PCB (an owner decision). |
| S11 | P6 | **KiCad import** | Do KiCad 10 `.kicad_mod` and `.kicad_sym` files a user downloaded map to our parts, read clean-room from the docs? | 20 user-supplied parts import and pass ERC and DRC in a test project. | Footprints only. |
| S12 | P0 | **The cost of a part per document** (D6) | 500 symbol and footprint `Drawing`s: list, open, and place one from a picker. How long does each take, and how many bytes does each cost on the server? | Listing < 300 ms, placing < 200 ms, and < 20 KB stored per part. | Part libraries as one drawing holding many (the StyleDrawing shape). |

## 6. Stages

A stage is one pull request (Q1), merged and usable on its own. P0–P4 make the MVP: design a 2-layer through-hole or SMD board and get
it made.

- **P0 — Foundations and spikes.**
  - Spikes S1–S6 and S12.
  - The `libs/mercator/pcb` library skeleton.
  - The `PcbProject`, `PcbSymbol` and `PcbFootprint` drawing kinds and the `Component` entity, with access, quotas, deletion, personal
    data and the PCB program-unit group.
  - The decisions D3, D4, D6, D11 and D12 are revised from the spikes' results.
- **P1 — The library.**
  - **The symbol editor:** pins with type, number, name, length and orientation, on the mil grid; text placeholders; a "pins on grid"
    check.
  - **The footprint editor:**
    - through-hole and SMD pads with their shapes and per-layer stacks;
    - mask and paste expansion;
    - silk, fab, courtyard and the pin-1 marker.
  - **The footprint wizard** (S8).
  - **The component editor:** gates, footprint variants, the pin-to-pad table with previews, and fields.
  - **Starter parts** (D7).
  - **Library tools:** library-name grouping, search, and copy-to-mine.
- **P2 — The schematic.**
  - **Sheets:** sheets with a size and a title block; several sheets joined by global labels.
  - **Placing parts:** place a component from a picker, which copies it into the project (D5); rotate and mirror.
  - **Wiring:** wires with auto-junctions and rubber-banding; local and global labels; power symbols; no-connect flags.
  - **Designators and values:** automatic and manual annotation; editing values.
  - **Checks:** ERC (D13).
  - **Output:** PDF and SVG prints.
  - **Library updates:** "Update from library".
- **P3 — The board, kept in step.**
  - **Live sync:** live sync and the unplaced tray (D4); cross-probing.
  - **The board:** the outline, from Mercator geometry too; the layer stack (D9) with the 1/2/4/6 presets.
  - **Placing parts:** placement, including flipping to the bottom; the ratsnest.
  - **Routing:** the interactive router (D14) and through vias.
  - **Pours** (D12).
  - **Rules:** net classes and rules; DRC (D13); fab presets.
  - **Board graphics:** silkscreen text and graphics; mounting holes.
  - **Grids:** mm and mil grids with pad snapping.
  - **The phone check** (S10).
- **P4 — Manufacturing.**
  - **Files:**
    - Gerber X2, Excellon and `.gbrjob`;
    - the BOM and pick-and-place CSVs, with rotation offsets;
    - the zip.
  - **Verification:** S7.
  - **Other output:** DXF and DWG of the board; PDF of chosen layers.
  - **Release:** the E2E tests at the three viewports; deployment.
- **P5 — Advanced layout.**
  - **Routing:** push-and-shove, differential pairs and length tuning; teardrops.
  - **Board features:** blind and buried vias; keep-out areas; dimensions; images to silkscreen.
  - **Schematic:** pin and gate swaps with back annotation; multi-unit placement; hierarchical sheets; buses.
  - **Projects:** design variants.
  - **The autorouter** (Q10, S9).
  - **A 3D view:** WebGL2, an extruded board, parts as boxes or as glTF/OBJ models.
- **P6 — Interchange.**
  - **Import:**
    - KiCad import and export (S11);
    - EAGLE `.lbr`, `.sch` and `.brd`, for the community left behind by EAGLE's end of life;
    - a user's own EasyEDA files.
  - **Export:** IPC-2581 and IPC-D-356; Gerber X3.
  - **Sharing:** shared part libraries, once #849 has landed.

**Out of scope:**

- simulation (SPICE, Multisim);
- signal and power integrity, and thermal or EM analysis;
- rigid-flex and HDI build-ups;
- panelisation, which the fabs do;
- ordering from inside Mercator;
- ECAD-MCAD round trips beyond DXF/DWG (D15).

## 7. Plan

- [x] Research by five agents (2026-12-16): the editor, the server's document kinds, Mercator's binding decisions, the PCB tools,
  and the formats and licences (§2).
- [x] PRD and plan written (this file).
- [ ] Grill: Q1–Q19 (§4), with the answers recorded as D-entries.
- [ ] P0: S1, S2, S3, S4, S5, S6 and S12; revise D3, D4, D6, D11 and D12 from them; the foundations (§6).
- [ ] P1: the library (with S8).
- [ ] P2: the schematic.
- [ ] P3: the board and live sync (with S10).
- [ ] P4: manufacturing (with S7), the E2E tests, deployment.
- [ ] P5: advanced layout (with S9 if Q10 allows it).
- [ ] P6: interchange (with S11).

## 8. Risks

- **The model (S1).** D3 adds PCB types to the CAD library that every Mercator drawing uses. A defect there reaches survey drawings
  too. The records golden and the DXF/DWG conformance tests guard it. S1 runs them before anything builds on it.
- **Scope.** The MVP alone is P0–P4. Each stage ships something usable, so the work can stop after any of them.
- **Live sync on big projects.** S3 sets the budget; a project with thousands of parts must not make each schematic edit slow.
- **Fab acceptance.** A board that a fab misreads costs the user money. S7 and the owner's upload check guard P4. The fab presets carry
  the date they were checked.
- **Touch.** Routing on a phone may be too fine for a finger. S10 decides, and D5 stands until it does.
- **Licences.** Every third-party format and library item above is listed with its licence. **[U]** items are checked before they are
  used.

## 9. Log

- 2026-12-16:
  - The owner asked for a PCB unit "More or less like Eagle or Ultiboard, but without any simulation" (#851), then proposed the
    program units (§1).
  - Five agents investigated in parallel; their findings are §2.
  - The PRD and plan were written on `feat/851-mercator-pcb`, with design D1–D16 (all proposals), questions Q1–Q19, spikes S1–S12 and
    stages P0–P6.
  - **NEXT:** the grill (§4).
