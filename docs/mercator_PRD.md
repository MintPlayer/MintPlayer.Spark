# Mercator: a CAD for land surveyors in the browser, on Spark: PRD

Status: research and grill done (2026-11-29). Next: Stage 0 (spikes and skeleton). Progress and log: [mercator_plan.md](mercator_plan.md).

## 1. Goal

Mercator is a free, public web application for land surveyors (landmeters, géomètres-experts). It offers what desktop
CAD tools such as AutoCAD and the Belgian package Pythagoras offer: drafting, coordinate geometry (COGO), point and
line styles, annotation, plotting, terrain models, GIS backgrounds and the official Belgian deliverables. It reads
and writes DWG and DXF. It runs on desktop, tablet and phone, online.

The name honours Gerardus Mercator (1512–1594), the Flemish cartographer from Rupelmonde (D8).

**Done means:** a Belgian surveyor can do a complete job in Mercator. That covers importing field points, drawing the
plan, computing and dividing parcels, plotting a PDF, delivering a GRB as-built DXF that passes Digitaal
Vlaanderen's control, and exchanging DWG/DXF with colleagues who use AutoCAD or Pythagoras. Each stage in §6
delivers a usable part of that on its own.

## 2. Where we start from (research, 2026-11-29)

Three research agents searched the web on 2026-11-29. Points marked **[U]** were not verified from a primary source
and must be checked before anything depends on them.

### 2.1 What Pythagoras offers beyond generic CAD

- **Bundles:** Pro, Survey Pro and Full; software key, USB dongle or network licence
  ([bundles](https://pythagorasbv.freshdesk.com/en/support/solutions/articles/77000582878-pythagoras-bundles)).
  - **DTM:** terrain models, contours, profiles, cross sections, volumes and 3D areas.
  - **GIS:** web services (WMS), topographic maps and data tables.
  - **DC2:** geocoding, i.e. importing coded field data and drawing it from the codes.
  - **RD:** road design.
  - **Macros:** KLIP (BE) / KLIC (NL) utility import; CM, cadastral plan import (Belgium only); GRB, GRB-compliant
    checking and export (Belgium only); SEW, sewer drafting.
  - **XL/VBA** scripting options.
- [pythagoras.net](https://www.pythagoras.net) also advertises:
  - point-cloud filtering with built-in AI, plus Pointorama for floor plans;
  - DWG and shapefile support;
  - WMS layers and total-station integration.
- **Interchange:** Pythagoras reads and writes its own `.PYT`, DWG (up to 2010, per a secondary source [U]), DXF,
  Shape and ASCII. It has imported vector PDF since 2023 [U].
  - **DWG/DXF export:** line styles go out as an SHX or are exploded, and terrain models go out as 3D faces.
  - **Coordinate lists:** imported as CSV/TXT, including from Trimble Access and Leica Captivate
    ([coordinate import](https://pythagorasbv.freshdesk.com/en/support/solutions/articles/77000583984-how-to-import-coordinate-list)).
- **No public `.PYT` specification** and no third-party reader exist. Pricing is not public.

### 2.2 Belgian deliverables and coordinate systems

- **Flemish GRB as-built plan** ([Digitaal Vlaanderen FAQ](https://www.vlaanderen.be/digitaal-vlaanderen/onze-diensten-en-platformen/basiskaart-vlaanderen-grb/veelgestelde-vragen/as-builtplannen-voor-landmeters)).
  - **File:** one DXF, not DWG, in DXF 2000 format (header `AC1015`), with exactly 4 decimals, not zipped.
  - **Coordinates:** Lambert 72 (BEREF2003), TAW heights, FLEPOS.
  - **Content standard:** the GRB-basis skeleton specification v3.0.0, with the "Template GRB-basis 3.0.0 DXF".
  - **Layers:** include `GRZ3`, `WBN1/2`, `WEGSEGMENT2`, `WEGKNOOP`, `SNM`, `HNR` and `WRI1/2`.
    - Point objects are block symbols (`ZPT` is the exception).
    - `GRZ3` and `KNW` polylines are closed, and `WEGSEGMENT2` has no bulges.
    - Snapping rules apply, and lines may not cross.
    - Objects outside the work zone go on `GRB_achtergrond`.
  - **Dimensions:** 2D or 2.5D only.
  - **Delivery and control:** delivered through a web form.
    - The control runs in stages: format, critical, then semi-automatic with a 2 % error tolerance.
    - The quality report includes a `foutengeometrie.shp`.
    - The existing GRB can be fetched as a GRBcad extract.
- **Wallonia, PICC/Waltopo** ([prescriptions](https://geoportail.wallonie.be/files/documents/prescriptions-tech-waltopo.pdf)).
  - **Format:** DXF or DWG. One example asks for DWG 2010 and SHP at 0.10 m precision, plus a technical report.
  - **Move to Lambert 2008:** the PICC moved to Lambert 2008 (EPSG:3812) in production in April 2026. Both systems
    are published from 2026 to 2028, and Lambert 72 ends after 2029
    ([FAQ](https://geoportail.wallonie.be/files/PDF/PICC/FAQ_PICC_LB72_to_LB08.pdf)).
- **Lambert 72 → Lambert 2008**
  ([technical recommendations](https://www.vlaanderen.be/digitaal-vlaanderen/van-lambert-1972-naar-lambert-2008/technische-aanbevelingen)).
  - The NTv2 grid `bd72lb72_etrs89lb08.gsb` (about 1 cm, CC-BY 4.0, in PROJ's datum grids) goes from BD72 to ETRS89.
  - The hBG18 geoid (EPSG:9909, PROJ grid `be_ign_hBG18.tif`) goes from ETRS89 to Ostend heights (TAW/DNG).
- **Still unverified:**
  - the FOD Financiën / AAPD precadastration submission format (only Lambert 72 as the cadastral reference was
    confirmed);
  - the Federale Raad van Landmeters-Experten norms for a measurement plan;
  - the Brussels UrbIS requirements.

  Spike S9 finds them.

### 2.3 File formats and libraries

| Format | Option | Licence | Coverage | Verdict |
|---|---|---|---|---|
| DWG + DXF | [ACadSharp](https://github.com/DomCR/ACadSharp) (.NET) | MIT | NuGet 3.8.35 (2026-10-28). DWG read and write AC1014–AC1032 (R14–2018). DXF read AC1009+, write AC1012+. Write fidelity of hatches, dimensions, layouts and proxies is not documented [U]. | **Use** (D9), gated by S4 |
| DWG | ODA Drawings SDK | Commercial | Full. Commercial tier $3,000 first year then $2,250/yr, "limited" commercial use; Sustaining tier $7,500 then $4,500/yr ([pricing](https://www.opendesign.com/pricing)). SaaS terms not published [U]. | Rejected: free app, no budget (D1) |
| DWG | LibreDWG and its WASM ports (`@mlightcad/libredwg-web`) | GPL-3.0 | Reads all versions; writes R2000, reliable up to R2004 | Rejected: GPL |
| DWG | Aspose.CAD | Commercial | From about $783 per developer [U]; write "partially supported" | Rejected (D1) |
| DXF | netDxf | MIT | DXF 2000–2018 | Rejected: archived October 2023 |
| PYT | none | n/a | No specification | Dropped (D3) |
| DXF spec | Autodesk DXF Reference | Published by Autodesk, free online | Official, one per AutoCAD release | The reference for generated samples (S4) |
| DWG spec | ODA "Open Design Specification for .dwg files" | Free PDF from opendesign.com; terms [U] | Reverse-engineered, R13–2018 (exact version [U]); Autodesk publishes none | The reference for generated samples (S4); ACadSharp and LibreDWG build on it |
| CRS | PROJ via SharpProj (.NET) | Apache-2.0 [U] | Full PROJ (9.5.x) with grids; native binaries per platform | **Use on the server** (D20), gated by S6 |
| CRS | proj4js | MIT [U] | NTv2 `.gsb` through `nadgrids`; no vertical geoid | **Use in the browser** for live readout (D20) |
| CRS | ProjNet | LGPL-2.1 | No NTv2; maintainers out of resources | Rejected |
| CRS | PROJ WASM builds | various [U] | `proj-wasm` 0.1.0-alpha9 (Aug 2026), experimental | Rejected for now |

### 2.4 Web CAD engines and building blocks

- **mlightcad cad-viewer** ([GitHub](https://github.com/mlightcad/cad-viewer)): MIT, three.js/WebGL, optimised for
  2D viewing. Its DWG converter (`@mlight-cad/dwg-converter`) is a private package behind a trial licence, and its
  parser builds on GPL LibreDWG. It is the closest open project, but it is a viewer. It serves as a reference only (D7).
- **vagran/dxf-viewer** is MPL-2.0 (file-level copyleft). **three-dxf** is MIT and renders text with
  troika-three-text.
- **Geometry and solvers:**
  - Clipper2 WASM is BSL-1.0, a permissive licence.
  - `@salusoft89/planegcs` declares MulanPSL-2.0, but upstream FreeCAD GCS is LGPL-2.1+, so it is treated as LGPL. We
    don't need it: Iconic's own solver exists (D19).
  - opencascade.js is LGPL.
- **Collaboration:** Yjs (per-entity `Y.Map`, `UndoManager`) and Loro (movable-tree CRDT) are the candidates if
  real-time co-editing ever comes (D4 keeps the door open).
- **Nothing open covers surveying CAD at a million entities.** The agent's survey found no candidate.

### 2.5 What the repository gives us

- **Iconic** (`apps/Iconic`, PR #699, open) settled several patterns that Mercator reuses:
  - a public app with own accounts and external logins, where anonymous users draw but don't save;
  - quotas;
  - named snapshots;
  - a framework-free TypeScript core, with Angular only as the shell;
  - command-based undo;
  - the app's own API instead of the generic persistent-object endpoints;
  - the deploy pipeline.

  Its decisions are D3, D6, D10–D12, D20–D22 and D25 in `docs/iconic_PRD.md` on `feat/iconic`.
- **`@mintplayer/constraint-solver`** (`libs/node_packages/constraint-solver`, on `feat/iconic` only, not on master
  yet) is a damped Gauss-Newton solver with conflict detection. Iconic's spike S1 measured it: 200 points with 199
  constraints in one group take a median of 7.2 ms per drag frame. Mercator's parametric constraints use it (D19),
  so Stage 3 depends on #699 merging.
- **Organisations:** `libs/organizations/MintPlayer.Spark.Organizations` already provides organisations,
  invitations and join requests. Its ordered roles are Viewer, Member, Admin and Owner (`OrganizationRole.cs:15-21`),
  and `apps/SeoTester` uses it. Mercator's offices use it (D15). There is no app-level invite-only sign-up; the
  invitations are per organisation.
- **Real-time:** Spark enables WebSockets with a same-origin guard (`libs/spark/MintPlayer.Spark/SparkMiddleware.cs:413-429`).
  The live view (D4) uses that.
- **Ports:** master uses https 5003–5017 (5017 is `apps/SqlDemo`), and Iconic uses 5019/5020. Mercator takes **https
  5021 / http 5022**.
- **Overlap with Iconic** (measured on `origin/feat/iconic` at `0aaebc0b2`, 2026-11-29). Iconic is fully implemented
  (PR #699 waits on the owner's server steps), so the overlap is with existing code, not with planned work.
  - **Shared: document hosting on the server.** About 45 % of `apps/Iconic/Iconic/Services/ProjectService.cs`
    (lines 287–563 of 615) doesn't depend on what the document contains:
    - attachments with a name allow-list, magic-byte checks (`LooksLike`) and a size cap (`CopyLimitedAsync`);
    - named snapshots, with restore that snapshots the current state first;
    - unlisted share tokens, the shared read, and Remix;
    - report by mail, and takedown.

    Mercator needs all of it (D13–D15).
  - **Shared: touch interaction on the client.** `editor/canvas/editor-canvas.component.ts` (37 KB) has one pointer
    path for mouse, pen and touch: a gesture state with `pinch` (line 19), pointer capture, the zoom and pan
    arithmetic, and the offset loupe (lines 276–451). Mercator's D5 asks for exactly this.
  - **Not shared: the engine.** Iconic's model (`core/model.ts`), Canvas2D renderer (`core/render.ts`), snapping
    without a spatial index (`core/snap.ts`), geometry in design pixels with Béziers (`core/geometry.ts`), icon
    formats, and whole-scene JSON-patch saving (`ProjectService.cs:183-286`, `core/diff.ts`) don't fit 1M entities,
    WebGL2, chunked per-entity operations and DWG (D7, D10, D13, D16). The solver is already its own package.

## 3. Domain model

- **Drawing.** A drawing holds:
  - its CRS and vertical datum (D6), units and angle settings (D10);
  - tables of layers, linetypes, text styles, dimension styles, point styles, hatch patterns and plot styles;
  - block definitions, layouts (paper space) and code tables;
  - its entities.

  Metadata (name, owner, organisation, CRS, extents, entity count, updated, thumbnail) is a Spark persistent object,
  so the generic query page lists drawings (as Iconic D10).
- **Entity.** Every entity has:
  - a stable id;
  - a layer, a colour, a linetype, a lineweight and a transparency (each can be ByLayer or ByBlock);
  - a draw order;
  - optional data attributes (GIS fields).
- **Entity kinds:**
  - **Survey point:** number, code, X/Y/Z, point style and label placement.
  - **Line, polyline** (2D with bulges, and 3D), **arc, circle, ellipse, spline**, **construction line and ray**.
  - **Text, multiline text**, and **dimensions** (linear, aligned, angular, radius, diameter, arc length, ordinate,
    coordinate label).
  - **Leader and multileader**, **hatch** (pattern, solid, gradient, with islands), **table**.
  - **Block insert** with attribute values, **raster image** (georeferenced), and **viewport** (in a layout).
  - Later stages add **surface** (TIN), **point-cloud reference** and **alignment**.
- **Node (D11).** A vertex holds its own coordinate or refers to a shared node: a survey point or an anonymous
  junction. Moving or recomputing a node moves every vertex that refers to it, as Pythagoras' point-based linework
  does. Whether snapping shares a node (linked mode) or copies its coordinate (free mode) is set per drawing.
- **Code table.** Maps a field code to a point style, a layer and line-connection rules (start, continue, close,
  arc) for automatic linework (Stage 4).
- **Organisation.** A surveying office, from `MintPlayer.Spark.Organizations` (§2.5). A Viewer reads, a Member
  edits drawings (and takes the lease, D4), an Admin manages members and invitations, and an Owner does everything. A
  drawing belongs to a user or to an organisation.
- **Lease.** Records who is editing a drawing now (D4): the holder, the expiry and a heartbeat.
- **Snapshot.** A named, restorable state of a drawing (as Iconic D22).

## 4. Decisions

| # | Decision | Source |
|---|---|---|
| D1 | **Free public app.** There is no budget for paid SDKs or services. The ODA Drawings SDK (from $3,000 a year) and Aspose.CAD are out; every dependency is free and permissively licensed (MIT, BSD, Apache, BSL, ISC). LGPL is allowed only behind an interface in a separate package, and GPL/AGPL never (owner's licence policy). | Owner, grill Q1 (2026-11-29). Rejected: commercial SaaS (that would justify ODA); one office's tool; an open engine with monetisation later. |
| D2 | **Scope: everything we can offer, in one PRD, with one pull request per stage (§6).** For this app, the owner's word lifts the one-PR-per-task rule: each stage is its own PR, merged and usable on its own. | Owner, grill Q2. Rejected: 2D only in one PR; 2D plus DTM in one PR; full parity in one PR. |
| D3 | **No `.PYT` support.** DWG and DXF are the only bridge to Pythagoras, which reads and writes both (§2.1). | Owner, grill Q3. Rejected: read-only PYT import decoded from sample files (EU law doesn't protect file formats as such, CJEU C-406/10, but it needs a licensed Pythagoras and survives no format change); full PYT read and write; asking ADW Software for the spec. |
| D4 | **One editor per drawing; others watch live.**<ul><li>The editor holds a **lease**: a heartbeat every 30 s and expiry after 2 minutes without one. A viewer can ask to take over, and the holder gets a prompt.</li><li>Viewers receive the editor's operations over the WebSocket (§2.5) and see them live, read-only. That comes with sharing in Stage 4 (D26). The lease itself comes in Stage 2, because one user can open a drawing in two tabs or on two devices.</li><li>Edits are **per-entity operations** keyed by entity id (upsert, delete, plus table edits). That granularity is what a CRDT needs, so real-time co-editing can come later without migrating drawings.</li></ul> | Owner, grill Q4. Rejected: real-time co-editing now (a CRDT at 1M entities is a memory and sync risk, §2.4); private drawings only. |
| D5 | **Full editing on desktop, tablet and phone; online only.**<ul><li>Pointer Events everywhere; pinch zoom and two-finger pan; long-press for the context menu.</li><li>On phones, panels are bottom sheets.</li><li>Touch gets an **offset loupe** for snapping, and the snap tolerance is in screen pixels per input type, as in Iconic D18.</li><li>Desktop keeps the AutoCAD-style command line and dynamic input. On touch, the command line becomes a tool palette with a numeric pad.</li><li>IndexedDB caches drawings so they reopen fast, but there is no offline editing.</li><li>The E2E suite has a phone and a tablet viewport.</li></ul> | Owner, grill Q5. Rejected: desktop first (my recommendation); offline editing as a PWA (it conflicts with the lease of D4). |
| D6 | **The core takes any coordinate system; Belgium comes first.**<ul><li>A drawing has one horizontal CRS (any EPSG code) and an optional vertical datum.</li><li>The **Belgium pack**: Lambert 72 (EPSG:31370), Lambert 2008 (EPSG:3812), NGI's NTv2 grid, hBG18 and TAW/DNG; the GRB, Waltopo/PICC and UrbIS deliverables; Belgian WMS/WMTS sources.</li><li>The **Netherlands pack** (RD New, NAP, RDNAPTRANS) comes next (Stage 9).</li><li>Only CRSs that have a pack are guaranteed, each with test points.</li><li>The UI is in Dutch, French and English.</li></ul> | Owner, grill Q6. Rejected: Belgium only; worldwide with equal priority. |
| D7 | **Our own engine, as framework-free TypeScript libraries.**<ul><li>**`libs/mercator/core`:** model, operations, commands and undo, geometry and COGO.</li><li>**`libs/mercator/render`:** the WebGL2 renderer.</li><li>**`libs/mercator/snap`:** spatial index, object snaps and tracking.</li><li>**`libs/mercator/formats`:** the client-side parsers.</li></ul>They are tested with vitest, and Angular is only the shell (as Iconic D11). They go to npm as `@mintplayer/mercator-*` once the API settles. Without an Angular dependency they get their own semver from 1.0.0 (CLAUDE.md, versioning). mlightcad is a reference only. **If S1 fails**, the fallback is building on mlightcad cad-viewer (MIT). | Owner, grill Q7. Rejected: building on mlightcad now (a viewer-oriented model; closed or GPL DWG parts); three.js under our own model. |
| D8 | **Name: Mercator**, after Gerardus Mercator (1512–1594), the Flemish cartographer.<ul><li>The app is `apps/Mercator`, the RavenDB database is `Mercator`, and the ports are https 5021 and http 5022 (§2.5).</li><li>**It is always hosted at `mercator.mintplayer.com`**, so it needs no domain of its own.</li><li>"Mercator" is also a map projection (for example EPSG:3857, "WGS 84 / Pseudo-Mercator"). The CRS picker and the code must keep the app's name and the projection apart. The app never implements projections itself; PROJ does (D20).</li></ul>*Superseded:* the name Jalon (grill Q8). | Owner, after the grill (2026-11-29): "instead of "jalon" I'd rather go for "mercator" - I'll always host it under the mintplayer.com subdomain". Q8's option had noted that other Belgian companies also use the name; the owner chose it knowing that. Rejected: Jalon (the Q8 answer), Snellius, Baken. |
| D9 | **DWG and DXF go through ACadSharp on the server.** The server Library converts between ACadSharp's document and Mercator's model, both ways. Import keeps what Mercator doesn't model (unknown entities, xdata, proxies) as opaque records and writes them back on export, so a round trip loses nothing that ACadSharp can read. Export offers the DWG versions R2000–2018 and the DXF versions. The GRB export forces DXF 2000 (D24). | Mine, from §2.3 and D1. Gated by S4. Rejected: LibreDWG (GPL); netDxf (archived); converting in the browser through .NET WASM (several MB to download, and the server already stores the drawings). |
| D10 | **Units and precision.**<ul><li>The model is in **metres**, in IEEE doubles everywhere: storage, the TypeScript core and the .NET Library.</li><li>The GPU only receives Float32 **offsets from a per-tile origin**. The world-to-screen transform stays in double on the CPU, so there is no jitter at Lambert magnitudes (x ≈ 20,000–300,000 m).</li><li>Angles are stored in radians, counter-clockwise from +X. They are displayed in **gon, degrees or DMS**, as a math angle or as a surveying bearing (from north, clockwise), set per drawing.</li><li>**The default follows the regional pack:** gon with bearings from north for Belgium and the Netherlands, degrees elsewhere. Each user can set a personal default. **The unit is always shown with the value.**</li><li>Distances can show grid and ground values (scale factor) side by side.</li></ul> | Mine. S1 measures the precision. The default angle unit is the owner's, from grill Q15. That Belgian practice is gon is unverified, and S9 checks it. Rejected: gon everywhere; degrees everywhere. |
| D11 | **The user chooses between linked and free linework.**<ul><li>**Model:** a vertex either holds its own coordinate or refers to a shared **node**. A node is a survey point (number, code, Z) or an anonymous junction.</li><li>**Linked mode (Pythagoras, the default for new drawings):** snapping to a point or to another line's vertex shares the node. Moving or recomputing the node moves every line that uses it.</li><li>**Free mode (AutoCAD):** snapping copies the coordinate.</li><li>The mode is a status-bar toggle stored per drawing. Each user also sets the default for their new drawings.</li><li>Holding Alt while snapping does the opposite of the current mode for that one point. **Detach** frees a vertex.</li><li>Switching modes never rewrites existing geometry. Two commands convert explicitly: **Connect coincident vertices** and **Detach all**.</li><li>Nodes are recomputed in dependency order, in one pass, like Iconic's derived points.</li><li>DWG/DXF export writes plain coordinates plus the node ids as `MERCATOR` xdata. Re-import restores the sharing and flags any vertex that no longer sits on its node, because another CAD edited it.</li></ul>*Superseded first proposal:* optional links to survey points only, with AutoCAD-style behaviour as the only mode. | Owner, grill Q9 (2026-11-29): "If possible, Let the user choose between both - otherwise, i would say Pythagoras is the most obvious behavior". The representation is mine. Rejected: a Pythagoras-only topology (DWG import would create a node for every vertex); AutoCAD only. |
| D12 | **Commands, operations and undo.** A command produces a list of operations together with their inverses. Undo replays the inverses, so one command is one undoable step (Iconic D12). The same operations go to the server (D13) and to viewers (D4). | Mine |
| D13 | **Storage.**<ul><li>Drawing metadata is a Spark persistent object.</li><li>The entities are stored in **chunks**: documents of up to ~1 MB, grouped by spatial tile, with an index document per drawing. RavenDB's huge-document threshold is 5 MB (Iconic D21).</li><li>Raster images, fonts, imported originals and snapshots are attachments.</li><li>Autosave sends operations, not chunks. The server applies them through fixed, parameterised patch scripts, never spliced RQL (CLAUDE.md), with a version check (409).</li></ul> | Mine. S3 decides the chunk shape. |
| D14 | **Own API `/api/mercator`.** It holds the operations, the lease, the live WebSocket channel, import and export, attachments, snapshots and share tokens. The routes are generator endpoint classes, as `EndpointConventionsTests` requires (Iconic D25). Spark still provides accounts, antiforgery, the shell and the drawing query page. | Mine, the Iconic pattern |
| D15 | **Accounts and sharing.**<ul><li>Own accounts plus Google, Microsoft and GitHub logins (`LocalCredentials.Full`, as Iconic D6).</li><li>Anonymous users can import, draw and export but not save. Their draft stays in **IndexedDB**, because drawings outgrow `localStorage`, and is offered for import after sign-in.</li><li>Drawings are private by default. Until Stage 4, only the owner's account can open them (D26).</li><li>**From Stage 4:** organisations (`MintPlayer.Spark.Organizations`, §2.5) share drawings with their members by role, and unlisted read-only share links are possible (Iconic D20).</li></ul> | Mine, the Iconic pattern. Organisations follow from Q4's answer, and the existing package provides them (`OrganizationRole.cs:15-21`; used by SeoTester). |
| D16 | **Rendering.**<ul><li>**WebGL2.** Lines are instanced quads with lineweight, and linetype dashes are drawn in the shader, continuous across vertices.</li><li>Hatches are triangulated, with patterns drawn in the shader.</li><li>A Canvas2D or DOM overlay draws grips, snap glyphs, rubber bands and the loupe.</li><li>**Text:** TTF/OTF outlines come from opentype.js (MIT, as Iconic D23). SHX fonts come from our own parser.</li><li>Autodesk's SHX, LIN and PAT files are never shipped. Mercator ships its own linetypes and hatch patterns under the ISO 128 names, plus a free stroke font for SHX fallback (Hershey [U licence]). Users can load their own `.shx`, `.lin` and `.pat`.</li></ul> | Mine, from §2.4. S1 and S7 decide the details. WebGPU rejected for now: mobile support is uneven [U]. |
| D17 | **Geometry kernel.** We write our own arc-aware geometry in `libs/mercator/core`: lines, arcs, bulge polylines, ellipses and splines, with robust predicates. It covers intersection, offset, trim, extend, fillet, chamfer, tangent constructions and area. **Clipper2** (BSL-1.0) handles area booleans and hatch islands, at an integer scale of 0.1 mm. | Mine. S8 decides where our code ends and Clipper2 begins. Rejected: opencascade.js (LGPL); JSTS (EPL/EDL [U]); turf (GIS-oriented, no arcs). |
| D18 | **Spatial index.** Each chunk has a static index (flatbush [U licence]), plus a dynamic overlay for entities edited this session, merged when idle. Snapping moves to a worker only if S2 needs it. | Mine; S2 |
| D19 | **Parametric constraints use `@mintplayer/constraint-solver`** (§2.5). Each group is solved in local coordinates around its centroid, so numerics stay well conditioned at Lambert magnitudes. | Mine. S11 confirms the scale. Depends on #699. |
| D20 | **Coordinate transformations.**<ul><li>**Server:** PROJ through SharpProj, with the grid files in the Docker image. It handles import and export, re-projection, and the vertical datum.</li><li>**Browser:** proj4js with the Belgian NTv2 grid, for the live coordinate readout in the pack's CRSs. Any other CRS asks the server.</li></ul> | Mine, from §2.3. S6 checks the results against NGI test points. |
| D21 | **Plotting.**<ul><li>Layouts with viewports, sheet sizes A4–A0 and custom sizes, and plot style tables (pen widths and colours, as CTB/STB).</li><li>Title blocks with fields, a north arrow, a scale bar and a legend.</li><li>A vector PDF is generated **in the browser** from the same display list as the screen.</li></ul> | Mine. Stage 3 picks the PDF writer (pdf-lib, MIT [U], or our own). |
| D22 | **Field data.** We write our own parsers for coordinate lists (CSV/TXT with a column mapper), Leica GSI-8/16, Trimble JobXML, Sokkia SDR33 and LandXML. Topcon formats follow if S9 finds that they matter. Leica DBX is closed; users export it as LandXML or CSV from Leica Infinity or Captivate. | Mine. The ranking (CSV, GSI, JobXML, LandXML, others) is unverified [U]. |
| D23 | **GIS formats on the server.** NetTopologySuite (BSD-3 [U]) and its Shapefile and GeoPackage readers and writers handle those formats; GeoJSON and GML are parsed in the browser. Attributes become entity data fields (§3). | Mine |
| D24 | **The GRB as-built export comes with its validator.**<ul><li>A GRB-basis 3.0.0 template sets the layers and blocks.</li><li>The validator applies the published rules before the upload (§2.2): `AC1015`, 4 decimals, the layer list, closed `GRZ3`/`KNW`, no bulges on `WEGSEGMENT2`, block points except `ZPT`, snapping and no crossings, and `GRB_achtergrond`.</li><li>Errors show on the drawing and as a list, so the surveyor fixes them before Digitaal Vlaanderen's control does.</li></ul> | Mine, from §2.2 |
| D25 | **Each stage PR is built in milestones.** Every milestone ends type-checked and demoable. The tests run once, at the end of the stage (global rule 6). Mercator gets an E2E host from Stage 1, unlike Iconic. | Mine, global rules |
| D26 | **Public from Stage 1.**<ul><li>The first deploy is the viewer, with open sign-up, on the VPS beside the other apps, through the Iconic/mintplayer.com pipeline.</li><li>**Until sharing lands in Stage 4, a drawing is visible only to the account that owns it.**</li><li>Live from the first deploy: a privacy policy (uploaded drawings carry personal data such as parcel owners' names), terms with a liability disclaimer, and deletion of an account together with all its drawings.</li><li>When Mercator deploys, CLAUDE.md gets an entry marking it as production.</li></ul> | Owner, grill Q11 (2026-11-29): "public from stage 1 - drawings are private by default and only accessible from the owner login. In a later stage we can implement sharing". Placing sharing in Stage 4 is mine. Rejected: a closed beta until Stage 3 (Spark has no invite-only sign-up, §2.5); no deploy until Stage 3. |
| D27 | **Scripting (Stage 9).** A TypeScript/JavaScript API over commands and the model runs in a sandboxed Worker with no network access, plus a macro recorder that records commands. AutoLISP and VBA compatibility are not offered. | Mine |
| D29 | **Quotas start small, enforced on the server.**<ul><li>500 MB of storage per user and 100 drawings.</li><li>1M entities per drawing, the S1 target.</li><li>100 MB per upload.</li><li>A server-wide guard refuses uploads and new drawings while free disk is below 20 %.</li><li>The editor shows usage live. A save over a limit fails with a clear message, and the work stays in the editor and in IndexedDB (as Iconic D21).</li><li>Point-cloud storage is decided at S10.</li></ul>Raising a quota later is painless; lowering one strands users who are already over it. | Owner, grill Q12 (2026-11-29). The basis is mine: the VPS disk has filled up before, and rescaling the VPS loses its grandfathered rate. ~150 bytes per entity is an estimate that S3 measures. Rejected: 1 GB / 2M entities / 200 MB (my first proposal); 5 GB / 5M entities (needs more disk, which costs money, D1). |
| D30 | **One command registry with three views.**<ul><li>Every tool is one command. It has an English id, AutoCAD-compatible aliases (`L`, `PL`, `TR`, `O`, …) and names in NL, FR and EN.</li><li>The registry is shown three ways: a toolbar grouped by task (draw, modify, survey, annotate, …); the command line with aliases and dynamic input; and a searchable command palette (Ctrl+K) that matches the localized names too.</li><li>On touch, the palette and tool sheets stand in for the command line (D5).</li><li>Both selection orders work: command then objects, or objects then command.</li><li>Mercator has its own visual design. The aliases are a functional convention other CADs share; the look of AutoCAD or Pythagoras is not copied.</li></ul> | Owner, grill Q14 (2026-11-29). Rejected: AutoCAD-style only (Pythagoras users would have to learn typed commands); toolbar only (AutoCAD users lose speed). |
| D28 | **What overlaps with Iconic becomes its own piece of work: "Editor blocks", with its own PR (§6).**<ul><li>It starts once #699 is on master.</li><li>It moves Iconic's document hosting and touch interaction (§2.5) into two shared libraries.</li><li>Iconic switches to them **without any change in behaviour**: `Iconic.Tests/ProjectServiceTests.cs` and the route snapshot stay as they are.</li><li>Mercator Stage 1 uses them.</li></ul>**Only what both apps need in the same shape moves.** The app supplies what is specific to it through an interface: the snapshot content, the copy for Remix, and the drawing into the loupe. Scene saving and the engine stay in each app (§2.5). | Owner, 2026-11-29: "If you find a large overlap between the not-yet-implemented iconic and mercator, you can split off all that work into a seperate piece of work". The extent is mine, measured in §2.5. Rejected: copying the code into Mercator (two copies of security-relevant checks: magic bytes, share tokens, takedown); sharing the engine too (different scale and model, §2.5). |

## 5. Spikes

Each spike ends with a short note in §5.1: the evidence (numbers, `file:line`, a demo) and a go or no-go. The spike
code stays as benchmarks in the library that owns it.

| # | When | Spike | Question | Done when |
|---|---|---|---|---|
| **S1** | Stage 0 | **Renderer at scale and precision** (D7, D10, D16) | Can a WebGL2 renderer with per-tile origins draw 1M mixed entities (polylines with bulges, arcs, circles, text stand-ins) at Lambert coordinates around x = 250,000 m? | <ul><li>≥ 60 fps panning and zooming on a mid-range laptop, ≥ 30 fps on a mid-range phone</li><li>no visible jitter and correct mm offsets at maximum zoom</li><li>GPU memory and load time recorded</li></ul>**No-go:** D7's fallback (mlightcad). |
| **S2** | Stage 0 | **Snapping and picking at 1M entities** (D18) | flatbush per chunk plus a dynamic overlay: how long does an object-snap query take (endpoint, midpoint, centre, intersection, perpendicular, tangent, nearest)? Does it need a worker? | p95 < 4 ms on desktop and < 12 ms on a phone for a cursor move, intersections included |
| **S3** | Stage 0 | **Storage of large drawings** (D13, D4) | What chunk shape works: spatial tiles or id ranges, documents or attachments? How long does a 1M-entity drawing take to load, cold and from IndexedDB? How big are operations? How fast does a viewer see a change over the WebSocket? | <ul><li>a measured load time (target: under 5 s from cache on desktop)</li><li>operation sizes for typical edits</li><li>the patch script with a version check, tested</li><li>viewer latency under 500 ms</li></ul> |
| **S4** | Stage 0 | **ACadSharp fidelity** (D9) | Round-trip drawings through ACadSharp → Mercator → ACadSharp. Which entities, tables and objects survive?<br>**Samples (owner, grill Q13): public plus generated, no real customer drawings.**<ul><li>**Public:** ACadSharp's and ezdxf's test files, the GRB 3.0.0 template DXF, and Belgian open-data DXF/DWG (GRB extracts).</li><li>**Generated:** one file per entity type and table in the DXF Reference. ezdxf (MIT) writes them as DXF, independently of ACadSharp, and ODA File Converter turns them into every DWG version from R2000 to 2018. Sources are the DXF Reference and the ODA DWG specification (§2.3).</li><li>LibreDWG's GPL test data is not used.</li></ul> | <ul><li>a coverage table per entity type and DWG version</li><li>the round-tripped files open in DWG TrueView and ODA File Converter (both free) without audit errors</li><li>gaps listed, with a workaround for each</li><li>a generator script committed, so the samples can be rebuilt</li></ul> |
| S5 | Stage 2 | **Touch CAD UX** (D5) | How does command-driven drafting work on a phone and a tablet: the tool palette, two-step point entry with the loupe, numeric input, osnap choice, grips? | A clickable prototype at phone and tablet widths; the owner decides. |
| **S6** | Stage 0 | **Coordinate transformations** (D20) | SharpProj in the Linux Docker image with `bd72lb72_etrs89lb08.gsb` and `be_ign_hBG18.tif`; proj4js with the NTv2 grid in the browser. | Both match NGI's published test points within 1 cm horizontally and 1 cm vertically, and the image size is recorded. **No-go:** the server does every transformation. |
| **S7** | Stage 0 | **Text, linetypes and hatches on the GPU** (D16) | Outline or MSDF text from TTF, stroke text from SHX/Hershey, linetypes with embedded symbols and text along polylines with arcs (continuous pattern), hatches with 10k boundary vertices and islands. | Output side by side with DWG TrueView on the S4 drawings, and 100k text entities at ≥ 30 fps on desktop |
| S8 | Stage 2 | **Geometry robustness** (D17) | Offset, trim, extend, fillet and intersection on bulge polylines; our arc-aware code against Clipper2 at 0.1 mm; robust predicates. | A corpus of degenerate cases passes: collinear overlaps, tangent arcs, zero-length segments, self-intersecting offsets, nearly parallel lines. |
| S9 | Before Stage 3 | **Belgian deliverables and field formats** (research, no code) | The AAPD precadastration submission format; the FRLE norms for a measurement plan; Brussels UrbIS; the latest Waltopo prescriptions; the GRB-basis 3.0.0 specification and template; which instrument formats Belgian surveyors use; the usual angle unit. | Each answered from a primary source and written into §2.2, and D22, D24 and §9 updated. |
| S10 | Before Stage 7 | **Point clouds** | Server tiling (COPC; PDAL is BSD [U], or our own) against LAZ decoding in the browser (laz-perf [U licence]); E57 import; streaming 100M points; VPS disk usage. | 100M points browsable at ≥ 30 fps on desktop, and a storage cost per point recorded |
| S11 | Stage 3 | **Constraints at CAD scale** (D19) | Does `@mintplayer/constraint-solver` hold 2,000 constraints in one group, in metres, at Lambert magnitudes? | Drag frames within 16 ms at p95 on desktop, and no drift at the mm level |
| S12 | Before Stage 6 | **Terrain model** | A constrained Delaunay triangulation with breaklines and boundaries (cdt2d [U licence] or our own); contours from 1M points. | A TIN of 1M points with 10k breaklines built in under 10 s in a worker, and contours match a reference |

## 6. Scope by stage

**One pull request per stage** (D2). Each stage merges to master once it is complete, and from Stage 1 on it deploys
(D26). Stage *n* builds on stage *n−1*; nothing in a stage waits for a later one. The Editor blocks (D28) are a separate
piece of work with their own PR; Stage 1 needs them merged.

### Editor blocks, shared with Iconic (its own PR, after #699, before Stage 1)

- **Server library** (working name `libs/editor-hosting`, final name decided in the PR), moved out of
  `ProjectService.cs:287-563`:
  - attachments: the name allow-list, magic-byte checks and capped copy;
  - per-owner quotas;
  - named snapshots with restore;
  - unlisted share tokens with the shared read, `noindex` and Remix;
  - report by mail, and takedown.

  The app plugs in its document through an interface: the snapshot content, the copy for Remix, and owner access.
- **Client package** (framework-free TypeScript), moved out of `editor-canvas.component.ts`:
  - one pointer path for mouse, pen and touch;
  - pinch zoom, two-finger pan and long press;
  - pointer capture that leaves the zoom buttons clickable (the Iconic fix of 2026-11-20);
  - the offset loupe, drawn through a callback.

  It works over a viewport interface (zoom, pan, screen ↔ world), so Iconic's Canvas2D and Mercator's WebGL2 both use it.
- **Iconic adopts both** with no change in behaviour (D28), and its tests stay green.
- Mercator Stage 0 doesn't wait for this; Stage 1 does.

### Stage 0: foundations and spikes (PR 1)

- This PRD and the plan.
- Spikes S1, S2, S3, S4, S6 and S7, with results in §5.1.
- `apps/Mercator`: host, Library, Tests and ClientApp, registered in Nx and in the CI test layout. The new test
  project joins an existing job (CLAUDE.md, 20-job limit).
- Accounts (D15), the `Drawing` persistent object with its query page, and an empty editor route.
- The `libs/mercator/*` library scaffolds with vitest.

### Stage 1: viewer (PR 2)

- **Open:** DWG and DXF (D9) and the Mercator format.
- **Render** every common entity: lines, polylines, arcs, circles, ellipses, splines, text, multiline text, blocks,
  hatches, dimensions, leaders, points, solids, images, viewports.
- **Layers panel:** on/off, freeze, lock, colour.
- **Navigation:** zoom, pan, zoom extents and window, named views, model space and layouts.
- **Measure:** distance, area, angle, point coordinates and bearing/distance (inverse).
- **Object snaps:** endpoint, midpoint, centre, node, quadrant, intersection, perpendicular, tangent, nearest.
- **CRS:** the drawing's CRS shown, with a live coordinate readout (D20).
- **Library:** the drawing list, upload, quotas, and the IndexedDB cache. Only the owner can open a drawing (D26).
- **"This file didn't open right":** an opt-in report that sends the file with the user's explicit consent, deletes
  it after 30 days, and is visible to the app admin only. Real-world quirks (Pythagoras and others) arrive this
  way, since S4 has no real drawings (Q13).
- **Legal, live at the first deploy:** a privacy policy, terms with a liability disclaimer, and deletion of an
  account together with its drawings (D26).
- **Devices:** touch navigation and the loupe (D5).
- The E2E host, deployment (D26) and the CLAUDE.md entry.

### Stage 2: 2D drafting (PR 3)

- Spikes S5 and S8.
- **Drawing tools:**
  - point, line, polyline (with arc segments), rectangle, polygon;
  - circle (centre-radius, 2 points, 3 points, tangent-tangent-radius, tangent-tangent-tangent);
  - arc (3 points, start-centre-end, start-end-radius, **tangent continuation**), ellipse, spline;
  - construction line, ray;
  - **parallel line through a point**, perpendicular line, bisector.
- **Modify:** move, copy, rotate, scale, mirror, array (rectangular, polar, path), offset, trim, extend, break, join,
  fillet, chamfer, stretch, lengthen, explode, reverse, align (two points), divide, measure, overkill.
- **Interaction:**
  - grips;
  - a properties panel;
  - quick select and selection filters;
  - match properties.
- **Input:**
  - the full object-snap set, plus extension and parallel;
  - polar tracking, ortho, object-snap tracking and a grid;
  - **the command registry (D30)**: the toolbar, the command line with aliases and dynamic input, and the command
    palette;
  - relative and polar coordinate entry.
- Draw order, groups, and hide/isolate.
- Undo and redo (D12).
- **Nodes** (D11): the linked and free modes, the Alt override, Detach, Connect coincident vertices and Detach all.
- Saving as operations, the lease (one editing session per drawing, across one user's tabs and devices, D4), and
  snapshots.
- DWG and DXF export.
- The phone and tablet UX from S5 (D5).

### Stage 3: surveying and coordinates (PR 4)

Surveying comes before annotation (owner, grill Q10). Until Stage 4, finished plans leave Mercator as DWG/DXF.

- Spikes S9 and S11.
- **Survey points:** number, code, Z; a points grid (spreadsheet view and editing); renumbering; duplicate checks.
- **Point styles:** symbols, with labels for number, code and Z, and label placement. They moved here from
  annotation (Q10), because survey points need them from the start.
- **Import:** CSV/TXT with a column mapper, GSI, JobXML, SDR33, LandXML (D22).
- **Code tables** with automatic linework from field codes, as Pythagoras DC2 does (§3).
- **COGO:**
  - polar point (bearing and distance), and intersections: bearing-bearing, distance-distance, bearing-distance;
  - perpendicular foot, chainage and offset (orthogonal survey along a base line), and inverse;
  - free station (resection) and traverse with adjustment (Bowditch, least squares);
  - **Helmert and affine transformations** from identical points, with residuals, to fit old plans;
  - **parcel division by area** (parallel to a side, through a point, perpendicular), and area reports.
- **CRS:** per drawing, with re-projection on import and export (D6, D20). Lambert 72 ↔ 2008 with NGI's grid.
  TAW/hBG18.
- Grid and ground distances (D10), and angle units and bearing conventions (D10).
- **Node-aware COGO:** recomputing a survey point moves its linked linework (D11). The node model itself and both
  modes come in Stage 2, with drafting. **Parametric constraints** (D19).

### Stage 4: styles, annotation and plotting (PR 5)

- **Linetypes:** dashes, embedded symbols and text, e.g. fence, hedge, watercourse, railway. Plus `.lin` import and
  export.
- **Hatch patterns:** `.pat` import and export, solid and gradient fills, islands.
- **Text:** text styles with TTF/OTF/SHX fonts and multiline text formatting.
- **Dimensions:** every type in §3, with dimension styles. Leaders and multileaders.
- **Tables,** including a **coordinate table** of points on the plan.
- **Blocks:** blocks with attributes (define, insert, edit, extract to CSV) and external references.
- **Rasters:** georeferenced raster images (world files, or by control points) and PDF underlays.
- **Plotting:** layouts and viewports at a scale, plot styles, title blocks with fields, north arrow, scale bar,
  legend, **PDF plot** (D21), batch plot, and SVG/PNG export.
- **Sharing** (D26; a finished plan is what people share):
  - organisations with roles (D15);
  - unlisted read-only share links, with Remix, report and takedown (the Editor blocks, D28);
  - live viewers (D4).

### Stage 5: Belgian deliverables and GIS (PR 6)

- **GRB as-built** template, export and validator (D24).
- Waltopo/PICC export, UrbIS, and the precadastration plan as S9 finds it.
- **WMS/WMTS backgrounds:** GRB, orthophotos, PICC, UrbIS and NGI CartoWeb. A server proxy is used only where a
  service lacks CORS [U].
- **GRB import** (GRBgis, GRBcad) and **CadGIS parcel import** (cadastral plans, as the CM macro does).
- **KLIP import** (IMKL utility data).
- **GIS formats:** Shapefile, GeoPackage, GeoJSON and GML import and export, with attributes as data fields (D23).
  Attribute tables.
- Vector PDF import.

### Stage 6: terrain (PR 7)

- Spike S12.
- **TIN** from points with breaklines and boundaries.
- **Contours** with labels, and spot heights.
- **Longitudinal profiles** and **cross sections.**
- **Volumes**, surface against surface or against a plane (cut and fill).
- Slope analysis and arrows.
- A 3D view.
- TIN export: LandXML surfaces and DXF 3DFACE.

### Stage 7: point clouds (PR 8)

- Spike S10.
- LAS, LAZ, COPC and E57 import into a tiled level-of-detail store.
- Views in plan and 3D, with slices and sections.
- Snapping to points and drawing on the cloud.
- Ground filtering, and points to a TIN (Stage 6).

### Stage 8: design (PR 9)

- **Road design:** horizontal alignments (lines, arcs, clothoids), vertical profiles, templates and cross
  sections.
- **Sewer design:** manholes, pipes and gradients, with the profile drawing.
- **Setting out:** stake-out lists exported to instruments (CSV, GSI, JobXML).

### Stage 9: automation and more regions (PR 10)

- Scripting and the macro recorder (D27), and batch conversion.
- The Netherlands pack (RD New, NAP, RDNAPTRANS [U licence]).
- Publishing `@mintplayer/mercator-*` to npm (D7).

**Out of scope:**
- `.PYT` (D3);
- real-time co-editing (D4; the operations are ready for it);
- offline editing (D5);
- AutoLISP and VBA (D27);
- 3D solid and mesh modelling beyond terrain;
- DWG dynamic blocks beyond keeping them on a round trip (D9).

## 7. Risks

- **Size.** "Everything AutoCAD and Pythagoras offer" is many years of work for one developer with AI help.
  Mitigation: every stage is usable and deployed on its own (D2, D26), so value arrives long before the end.
- **Rendering at scale and precision (S1).** If it fails, the engine decision (D7) changes. That is why S1 comes
  first.
- **DWG write fidelity (S4).** ACadSharp's write side is not documented per entity. A DWG that AutoCAD or Pythagoras
  rejects breaks trust at once. Mitigation: S4 audits with ODA File Converter, plus opaque round-tripping (D9).
- **No real-world samples (Q13).** Generated files are cleaner than real exports, so Pythagoras quirks surface only
  once users hit them. Mitigation: the opt-in import-problem report in Stage 1.
- **Fonts, linetypes and hatches.** Autodesk's files can't be shipped (D16), so drawings that use `txt.shx` look
  different until the user loads the font. The Hershey fallback limits the damage.
- **Full mobile editing (D5)** adds UX work to every stage, and a phone has a tighter performance budget (S1, S2).
- **Liability.** Surveyors' plans are legal documents. A wrong COGO result or a bad transformation can cause real
  damage. Mitigation: test points from NGI (S6), worked COGO examples as tests, and a disclaimer in the terms.
- **VPS disk.** Large drawings, rasters and above all point clouds (Stage 7) fill a disk that has filled up before.
  Quotas (§9) and S10's storage numbers come before Stage 7.
- **Unverified deliverables (§2.2).** The precadastration format and the FRLE norms are unknown until S9.
- **Dependency on #699.** Parametric constraints (Stage 3) need the solver package on master, and the Editor blocks
  (D28) start only once Iconic is merged. If #699 stays open, Stage 1 is blocked. The fallback is to build the
  hosting pieces in Mercator first and let Iconic adopt them later.
- **Extracting from a working app (D28)** risks regressions in Iconic. Mitigation: Iconic's existing tests and route
  snapshot don't change, and only code with the same shape in both apps moves.

## 8. Grill decisions (owner, 2026-11-29)

| # | Question | Owner's answer | Decision |
|---|---|---|---|
| Q1 | What kind of product? | Free public app | D1 |
| Q2 | Where does a pull request stop? | "Everything we can offer. One PRD. Pull-request per stage" | D2, §6 |
| Q3 | `.PYT`? | Drop PYT | D3 |
| Q4 | Several editors at once? | One editor; others watch live | D4 |
| Q5 | Devices and offline? | Full mobile, like Iconic | D5 |
| Q6 | Region? | Generic core, Belgium first | D6 |
| Q7 | Own engine or build on one? | Own engine | D7 |
| Q8 | Name? | Jalon. After the grill, the owner replaced it with Mercator, always hosted at mercator.mintplayer.com | D8 |
| Q9 | How does linework relate to survey points? | "If possible, Let the user choose between both - otherwise, i would say Pythagoras is the most obvious behavior" | D11 (a mode per drawing; linked by default) |
| Q10 | What comes right after 2D drafting? | Surveying first | §6: surveying is Stage 3, annotation and plotting Stage 4; point styles move to surveying |
| Q11 | Public from Stage 1? | "public from stage 1 - drawings are private by default and only accessible from the owner login. In a later stage we can implement sharing" | D26, D15; sharing in Stage 4 |
| Q12 | Quotas for a free account? | Start small | D29 |
| Q13 | Where do S4's test drawings come from? | "public samples + generate samples + isn't there a public specification about dwg and dxf ?" (DXF: yes, Autodesk's reference; DWG: only ODA's reverse-engineered specification, §2.3) | S4, the Stage 1 import-problem report |
| Q14 | Which way of working does the UI follow? | One registry, three views | D30 |
| Q15 | Default angle unit? | Follows the regional pack | D10 |
| — | Overlap with Iconic (the owner's own remark, during the write-up) | "you can split off all that work into a seperate piece of work" | D28, §6 Editor blocks |

## 9. Open questions for the owner

1. ~~**A public deploy from Stage 1** (D26): should the viewer go live on its own, or should Mercator wait for Stage 2?~~
   Answered in grill Q11.
2. ~~**Quotas.**~~ Answered in grill Q12 (D29).
3. ~~**Trademark and domain check for "Jalon"** before the first deploy.~~ The owner chose Mercator, always hosted
   at `mercator.mintplayer.com`, so no domain is needed (D8).
4. ~~**Sample drawings for S4.**~~ Answered in grill Q13: public plus generated samples (S4).
5. ~~**Default angle unit:** gon or degrees (D10)?~~ Answered in grill Q15: it follows the regional pack.
6. ~~**Point links (D11)** are my addition, for Pythagoras-style linework. Keep them?~~ Answered in grill Q9.
