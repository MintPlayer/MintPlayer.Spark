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
  - The hBG18 geoid (PROJ grid `be_ign_hBG18.tif`) goes from ETRS89 to Ostend heights (TAW/DNG, EPSG:5710). Its
    operation EPSG:9909 is deprecated in the registry since; the grid is unaffected.
- **The cadastral plan, the Federale Raad's norms and UrbIS** were researched by S9 (2026-12-13):
  [mercator_surveying_PRD.md](mercator_surveying_PRD.md) F5. A cadastral plan needs a coordinate file, in Lambert 72 or
  2008. No norm for a measurement plan's content was found, nor a delivery specification for UrbIS.

### 2.3 File formats and libraries

| Format | Option | Licence | Coverage | Verdict |
|---|---|---|---|---|
| DWG + DXF | [ACadSharp](https://github.com/DomCR/ACadSharp) (.NET) | MIT | NuGet 3.8.35 (2026-10-28). DWG read and write AC1014–AC1032 (R14–2018). DXF read AC1009+, write AC1012+. Write fidelity of hatches, dimensions, layouts and proxies is not documented [U]. | ~~Use (D9), gated by S4~~ **The reference for our own `.pg` library** (D9, grill Q19–Q20) |
| DWG | ODA Drawings SDK | Commercial | Full. Commercial tier $3,000 first year then $2,250/yr, "limited" commercial use; Sustaining tier $7,500 then $4,500/yr ([pricing](https://www.opendesign.com/pricing)). SaaS terms not published [U]. | Rejected: free app, no budget (D1) |
| DWG | LibreDWG and its WASM ports (`@mlightcad/libredwg-web`) | GPL-3.0 | Reads all versions; writes R2000, reliable up to R2004 | Rejected: GPL |
| DWG | Aspose.CAD | Commercial | From about $783 per developer [U]; write "partially supported" | Rejected (D1) |
| DXF | netDxf | MIT | DXF 2000–2018 | Rejected: archived October 2023 |
| PYT | none | n/a | No specification | Read since D49 of the styles PRD (D3 reversed for reading) |
| DXF spec | Autodesk DXF Reference | Published by Autodesk, free online | Official, one per AutoCAD release | The reference for generated samples (S4) |
| DWG spec | ODA "Open Design Specification for .dwg files" | Free PDF from opendesign.com; terms [U] | Reverse-engineered, R13–2018 (exact version [U]); Autodesk publishes none | The reference for generated samples (S4); ACadSharp and LibreDWG build on it |
| CRS | PROJ via SharpProj (.NET) | Apache-2.0 [U] | Full PROJ (9.5.x) with grids; native binaries for Windows only | ~~Use on the server~~ **No-go (S6)**: the browser transforms instead (D20) |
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

- **Iconic** (`apps/Iconic`, PR #699, never merged) settled several patterns that Mercator reuses. #850 absorbs it into
  Mercator (`mercator_image_icon_export_PRD.md` D20), and #699 closes on the owner's word:
  - a public app with own accounts and external logins, where anonymous users draw but don't save;
  - quotas;
  - named snapshots;
  - a framework-free TypeScript core, with Angular only as the shell;
  - command-based undo;
  - the app's own API instead of the generic persistent-object endpoints;
  - the deploy pipeline.

  Its decisions are D3, D6, D10–D12, D20–D22 and D25 in `docs/iconic_PRD.md` on `feat/iconic`.
- **`@mintplayer/constraint-solver`** (`libs/node_packages/constraint-solver`, private, not published) is a damped
  Gauss-Newton solver with conflict detection. #850 brings it to master from `feat/iconic`, with its tests and bench
  (`mercator_image_icon_export_PRD.md` D20). Iconic's spike S1 measured it: 200 points with 199 constraints in one group
  take a median of 7.2 ms per drag frame. Mercator's parametric constraints use it (D19), and no longer wait for #699.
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
| D1 | **Free public app.** There is no budget for paid SDKs or services. The ODA Drawings SDK (from $3,000 a year) and Aspose.CAD are out; every dependency is free and permissively licensed (MIT, BSD, Apache, BSL, ISC). LGPL is allowed only behind an interface in a separate package, and GPL/AGPL never (owner's licence policy). The one exception is a GPL tool that runs on CI as a separate test tool, never linked or shipped: LibreDWG's `dwgread` (D9, grill Q23). | Owner, grill Q1 (2026-11-29). Rejected: commercial SaaS (that would justify ODA); one office's tool; an open engine with monetisation later. |
| D2 | **Scope: everything we can offer, in one PRD, with one pull request per stage (§6).** For this app, the owner's word lifts the one-PR-per-task rule: each stage is its own PR, merged and usable on its own. | Owner, grill Q2. Rejected: 2D only in one PR; 2D plus DTM in one PR; full parity in one PR. |
| D3 | **No `.PYT` support.** DWG and DXF are the only bridge to Pythagoras, which reads and writes both (§2.1). **Reversed 2026-12-07 for reading:** a `.pyt` drawing and the `PYTHAGOR.LIB` symbol library are imported (`mercator_styles_symbols_PRD.md`, D48, D49, S12); writing stays out. | Owner, grill Q3. Rejected: read-only PYT import decoded from sample files (EU law doesn't protect file formats as such, CJEU C-406/10, but it needs a licensed Pythagoras and survives no format change); full PYT read and write; asking ADW Software for the spec. |
| D4 | **One editor per drawing; others watch live.**<ul><li>The editor holds a **lease**: a heartbeat every 30 s and expiry after 2 minutes without one. A viewer can ask to take over, and the holder gets a prompt.</li><li>Viewers receive the editor's operations over the WebSocket (§2.5) and see them live, read-only. That comes with sharing in Stage 4 (D26). The lease itself comes in Stage 2, because one user can open a drawing in two tabs or on two devices.</li><li>Edits are **per-entity operations** keyed by entity id (upsert, delete, plus table edits). That granularity is what a CRDT needs, so real-time co-editing can come later without migrating drawings.</li></ul> | Owner, grill Q4. Rejected: real-time co-editing now (a CRDT at 1M entities is a memory and sync risk, §2.4); private drawings only. |
| D5 | **Full editing on desktop, tablet and phone; online only.**<ul><li>Pointer Events everywhere; pinch zoom and two-finger pan; long-press for the context menu.</li><li>On phones, panels are bottom sheets.</li><li>Touch gets an **offset loupe** for snapping, and the snap tolerance is in screen pixels per input type, as in Iconic D18.</li><li>Desktop keeps the AutoCAD-style command line and dynamic input. On touch, the command line becomes a tool palette with a numeric pad.</li><li>IndexedDB caches drawings so they reopen fast, but there is no offline editing. (*Revised by D33:* the browser's private file system caches a drawing's cells and rasters, within a budget.)</li><li>The E2E suite has a phone and a tablet viewport.</li></ul> | Owner, grill Q5. Rejected: desktop first (my recommendation); offline editing as a PWA (it conflicts with the lease of D4). |
| D6 | **The core takes any coordinate system; Belgium comes first.**<ul><li>A drawing has one horizontal CRS (any EPSG code) and an optional vertical datum.</li><li>The **Belgium pack**: Lambert 72 (EPSG:31370), Lambert 2008 (EPSG:3812), NGI's NTv2 grid, hBG18 and TAW/DNG; the GRB, Waltopo/PICC and UrbIS deliverables; Belgian WMS/WMTS sources.</li><li>The **Netherlands pack** (RD New, NAP, RDNAPTRANS) comes next (Stage 9).</li><li>Only CRSs that have a pack are guaranteed, each with test points.</li><li>The UI is in Dutch, French and English.</li></ul> | Owner, grill Q6. Rejected: Belgium only; worldwide with equal priority. |
| D7 | **Our own engine, as framework-free TypeScript libraries.**<ul><li>**`libs/mercator/core`:** model, operations, commands and undo, geometry and COGO.</li><li>**`libs/mercator/render`:** the WebGL2 renderer.</li><li>**`libs/mercator/snap`:** spatial index, object snaps and tracking.</li><li>**`libs/mercator/formats`:** the client-side parsers.</li></ul>They are tested with vitest, and Angular is only the shell (as Iconic D11). They go to npm as `@mintplayer/mercator-*` once the API settles. Without an Angular dependency they get their own semver from 1.0.0 (CLAUDE.md, versioning). mlightcad is a reference only. **If S1 fails**, the fallback is building on mlightcad cad-viewer (MIT). | Owner, grill Q7. Rejected: building on mlightcad now (a viewer-oriented model; closed or GPL DWG parts); three.js under our own model. |
| D8 | **Name: Mercator**, after Gerardus Mercator (1512–1594), the Flemish cartographer.<ul><li>The app is `apps/Mercator`, the RavenDB database is `Mercator`, and the ports are https 5021 and http 5022 (§2.5).</li><li>**It is always hosted at `mercator.mintplayer.com`**, so it needs no domain of its own.</li><li>"Mercator" is also a map projection (for example EPSG:3857, "WGS 84 / Pseudo-Mercator"). The CRS picker and the code must keep the app's name and the projection apart. The app never implements projections itself; PROJ does (D20).</li></ul>*Superseded:* the name Jalon (grill Q8). | Owner, after the grill (2026-11-29): "instead of "jalon" I'd rather go for "mercator" - I'll always host it under the mintplayer.com subdomain". Q8's option had noted that other Belgian companies also use the name; the owner chose it knowing that. Rejected: Jalon (the Q8 answer), Snellius, Baken. |
| D9 | **DWG and DXF go through our own library, written in [Polyglot](https://github.com/MintPlayer/MintPlayer.Polyglot) and run in the browser.**<ul><li>The library is `libs/mercator/cad`, written in `.pg`, which Polyglot builds into TypeScript and C#. Neither build is committed (owner, 2026-12-01: generated files are gitignored). MSBuild writes the C# into `obj/`, and the Nx target `@mintplayer/mercator-cad:generate` writes the TypeScript into `src/generated`. The library's build and tests and the Mercator app's build and serve depend on that target.</li><li>**Import and export run in the browser**, in a Web Worker, on the TypeScript build. The server stores operations and never parses DWG or DXF. The C# build is compiled and tested for conformance, and Stage 9's batch conversion uses it.</li><li>The library is a rewrite of ACadSharp and follows its structure. ACadSharp is MIT (taken at `4ef6c6a`, 2026-11-25), and its notice is kept. **ACadSharp is no longer a dependency.**</li><li>Import keeps what Mercator doesn't model (unknown entities, xdata, proxies) as opaque records and writes them back on export, into the format and version they were read from (§5.7, with the links known objects hold to them).</li><li>Export offers DWG R2000, 2004, 2010, 2013 and 2018, and the DXF versions. The GRB export forces DXF 2000 (D24). DWG 2007 waits until the library can write it.</li><li>**S4's findings become requirements (§5.1):**<ul><li>Import repairs header references to a missing dimension style, text style, layer or linetype, and turns colour-book colours into true colours. *Done (§5.6). Only ezdxf-made files need the repair; the owner chose it anyway (2026-12-02).*</li><li>~~Export writes shapes and writes 2D polylines as LWPOLYLINE.~~</li><li>~~It dedupes a wipeout's closing vertex.~~</li><li>~~It explodes tables for DXF and for DWG R2000/2004, and multileaders for R2000/2004.~~</li><li>It writes an INSERT's attributes with group code 66 and SEQEND, and a POLYLINE's xdata on the POLYLINE: these are the two defects S4 found in ACadSharp's DXF writer. *Done.*</li></ul>*Superseded (2026-12-02, mine):* the struck-out items were workarounds for ACadSharp's writers, and ours don't need them (§5.6, "S4's export findings").<ul><li>Shapes are written by default (`writeShapes` true).</li><li>polyline2d, wipeout and polyface round-trip unchanged in all seven targets.</li><li>ACAD_TABLE before R2010 is written as AutoCAD's twins hold it.</li><li>A multileader in R2000/2004 loses only its text top/bottom attachment, a format limit; exploding it would lose the entity.</li></ul></li><li>**Conformance:** both builds read the S4 corpus (generated and public samples) to the same model and write it back identically.</li><li>**Independent checks** of what we write:<ul><li>On CI, ezdxf audits our DXF and LibreDWG's `dwgread` reads our DWG. Each runs as a separate test tool, never linked and never shipped. *Done (§5.8); they found two defects of ours.*</li><li>Once per stage, the owner opens a sample set in DWG TrueView and in ODA File Converter (Q23).</li></ul></li><li>**Handles are 53-bit numbers** (`i53`), not `bigint`: `bigint` reads about 20 % slower with a 22 % higher peak heap (S13, §5.2).</li><li>**It waits for Polyglot.** The features it needs are filed as MintPlayer/MintPlayer.Polyglot#83.<ul><li>Binary data, code pages and transpile-time member enumeration block the first module.</li><li>`super.m()`, several constructors, sequence operations, a 53-bit integer and build scale follow.</li><li>Stage 1 waits for them (Q20).</li></ul></li></ul>*Superseded:* ACadSharp 3.8.35 on the server, with S4's workarounds and a DXF post-processor (Q19, Q20). | Owner, grill Q19–Q21 and Q23 (2026-11-29):<ul><li>Q19: "Write/port the entire DWG/DXF library ourself in this repoistory".</li><li>Q20: "Check if we can write the ACadSharp code in Polyglot (…) and have it transpiled to c# and typescript", then, after the check, "Polyglot first, Stage 1 waits".</li><li>Q21: browser only.</li></ul>The structure and the S4 requirements are mine, and so are the `i53` handles, from S13's measurements (§5.2). Rejected:<ul><li>an upstream issue plus post-processing;</li><li>vendoring ACadSharp's C#;</li><li>a hand port to TypeScript;</li><li>a clean-room rewrite from the specifications;</li><li>LibreDWG as a library (GPL);</li><li>netDxf (archived).</li></ul> |
| D10 | **Units and precision.**<ul><li>The model is in **metres**, in IEEE doubles everywhere: storage, the TypeScript core and the .NET Library.</li><li>The GPU only receives Float32 **offsets from a per-tile origin**. The world-to-screen transform stays in double on the CPU, so there is no jitter at Lambert magnitudes (x ≈ 20,000–300,000 m).</li><li>Angles are stored in radians, counter-clockwise from +X. They are displayed in **gon, degrees or DMS**, as a math angle or as a surveying bearing (from north, clockwise), set per drawing.</li><li>**The default follows the regional pack:** gon with bearings from north for Belgium and the Netherlands, degrees elsewhere. Each user can set a personal default. **The unit is always shown with the value.**</li><li>Distances can show grid and ground values (scale factor) side by side.</li><li>**Since #804** (`docs/mercator_line_tools_PRD.md` D21–D25): a length unit (mm to miles) beside the angle unit, both chosen in the coordinate strip and kept **per user**, not per drawing. Every number typed or shown follows them. The model stays in the drawing's units (`$INSUNITS`; a file that names none is read as metres), and no setting reaches a file.</li></ul> | Mine. S1 measures the precision. The default angle unit is the owner's, from grill Q15. That Belgian practice is gon is unverified, and S9 checks it. Rejected: gon everywhere; degrees everywhere. |
| D11 | **The user chooses between linked and free linework.**<ul><li>**Model:** a vertex either holds its own coordinate or refers to a shared **node**. A node is a survey point (number, code, Z) or an anonymous junction.</li><li>**Linked mode (Pythagoras, the default for new drawings):** snapping to a point or to another line's vertex shares the node. Moving or recomputing the node moves every line that uses it.</li><li>**Free mode (AutoCAD):** snapping copies the coordinate.</li><li>The mode is a status-bar toggle stored per drawing. Each user also sets the default for their new drawings.</li><li>Holding Alt while snapping does the opposite of the current mode for that one point. **Detach** frees a vertex.</li><li>Switching modes never rewrites existing geometry. Two commands convert explicitly: **Connect coincident vertices** and **Detach all**.</li><li>Nodes are recomputed in dependency order, in one pass, like Iconic's derived points.</li><li>DWG/DXF export writes plain coordinates plus the node ids as `MERCATOR` xdata. Re-import restores the sharing and flags any vertex that no longer sits on its node, because another CAD edited it.</li></ul>*Superseded first proposal:* optional links to survey points only, with AutoCAD-style behaviour as the only mode. | Owner, grill Q9 (2026-11-29): "If possible, Let the user choose between both - otherwise, i would say Pythagoras is the most obvious behavior". The representation is mine. Rejected: a Pythagoras-only topology (DWG import would create a node for every vertex); AutoCAD only. |
| D12 | **Commands, operations and undo.** A command produces a list of operations together with their inverses. Undo replays the inverses, so one command is one undoable step (Iconic D12). The same operations go to the server (D13) and to viewers (D4). | Mine |
| D13 | **Storage.**<ul><li>Drawing metadata is a Spark persistent object.</li><li>The entities are stored in **chunks keyed by the leading hex digits of their random id** (*revised by D32:* of a hash of the handle, and every object with a handle is a record): 16, 256 or 4,096 chunks, the shallowest depth whose chunks average at most the target size. A head document per drawing holds the version, the depth and the totals. RavenDB's huge-document threshold is 5 MB (Iconic D21).</li><li>Raster images, fonts, imported originals and snapshots are attachments.</li><li>Autosave sends operations, not chunks. The server reads the head and the chunks the operations touch, merges them in memory, and writes them in one transaction with optimistic concurrency on the head. That is the version check (409). Nothing is spliced into RQL (CLAUDE.md).</li><li>**A full replace is sent gzip-compressed.** That covers `PUT .../content`, used for a new drawing and for an import (Q22).<ul><li>The server decompresses while streaming and stops past a cap on the decompressed size, derived from the 1M-entity quota.</li><li>It then merges in one transaction, as above, so an import is all or nothing.</li><li>The 100 MiB `RequestSizeLimit` (`MercatorEndpoints.cs:34`; 32 MiB for operation batches) is our own guard for the shared VPS, not a platform limit. S3 measured a 1M-entity drawing at 121 MB of JSON.</li></ul></li></ul>*Revised by D33 (2026-12-02):* entities are stored in spatial cells, and only the head is chunked by hash. An import is a session of many requests, no longer one gzip'd replace, so neither the decompressed cap nor the 100 MiB limit bounds a drawing. *Superseded by S3:*<ul><li>chunks grouped by spatial tile (a moved entity would change chunks, and the client builds its own spatial structures on load anyway; *reinstated for entities by D33:* a client that loads only the view needs them);</li><li>patch scripts (a 100-entity save took 320 ms at 100k entities, and 1,000 operations exceeded RavenDB's limit of 10,000 statements per script).</li></ul> | Mine. S3 measured it (§5.1). |
| D14 | **Own API `/api/mercator`.** It holds the operations, the lease, the live WebSocket channel, import and export, attachments, snapshots and share tokens. The routes are generator endpoint classes, as `EndpointConventionsTests` requires (Iconic D25). Spark still provides accounts, antiforgery, the shell and the drawing query page. | Mine, the Iconic pattern |
| D15 | **Accounts and sharing.**<ul><li>Own accounts plus Google, Microsoft and GitHub logins (`LocalCredentials.Full`, as Iconic D6).</li><li>Anonymous users can import, draw and export but not save. Their draft stays in **IndexedDB**, because drawings outgrow `localStorage`, and is offered for import after sign-in.</li><li>Drawings are private by default. Until Stage 4, only the owner's account can open them (D26).</li><li>**From Stage 4:** organisations (`MintPlayer.Spark.Organizations`, §2.5) share drawings with their members by role, and unlisted read-only share links are possible (Iconic D20).</li></ul> | Mine, the Iconic pattern. Organisations follow from Q4's answer, and the existing package provides them (`OrganizationRole.cs:15-21`; used by SeoTester). |
| D16 | **Rendering.**<ul><li>**WebGL2.** Lines are instanced quads with lineweight, and linetype dashes are drawn in the shader, continuous across vertices.</li><li>Hatches are triangulated, with patterns drawn in the shader.</li><li>A Canvas2D or DOM overlay draws grips, snap glyphs, rubber bands and the loupe.</li><li>**Text:** TTF/OTF outlines come from opentype.js (MIT, as Iconic D23). SHX fonts come from our own parser.</li><li>Autodesk's SHX, LIN and PAT files are never shipped. Mercator ships its own linetypes and hatch patterns under the ISO 128 names, plus a free stroke font for SHX fallback (Hershey [U licence]). Users can load their own `.shx`, `.lin` and `.pat`.</li><li>**Measured in S1 and S7 (§5.1):**<ul><li>the world is cut into 512 m tiles with Float64 origins, and the GPU gets Float32 offsets;</li><li>arcs are drawn per radius class, so each class gets its own segment count;</li><li>instances off screen are culled in the vertex shader;</li><li>text is drawn from an SDF glyph atlas until outlines land in Stage 4;</li><li>hatches are triangulated with earcut (ISC);</li><li>from 1 m per pixel, each tile is drawn as a raster made at that zoom level (an impostor). The rasters are made within a budget of 80,000 instances a frame. Until a tile's raster exists, its nearest level stands in. A ring around the view is prefetched, and the cache is an LRU of 96 MB.</li></ul></li><li>**Point symbols have one fixed size on screen**, 0.25rem by default and set per point style (Q24).<ul><li>A plot prints them at one fixed paper size, whatever the scale.</li><li>Custom-drawn point styles scale the same way.</li><li>A dense drawing therefore reads as dense at overview: the 1M lab drawing's 200k points still cover the view about twice. AutoCAD behaves the same with a screen-relative PDSIZE.</li><li><em>Added 2026-12-03 (mine, §5.18):</em> until Stage 3's point styles, a POINT shows the drawing's own `$PDMODE` symbol, and `$PDSIZE` is not used.</li></ul></li><li>**Frame budget (Q25):**<ul><li>Stage 1's exit criterion is p95 ≤ 16.7 ms at every zoom, for a 100k-entity drawing on desktop.</li><li>1M entities stays best-effort.</li><li>Building the overview rasters in a worker (OffscreenCanvas) comes in Stage 5, before GRB import makes big drawings common.</li></ul>*Revised by D33 (2026-12-02):* the gate holds at any size, since a frame draws at most T entities per tile in view. The overview rasters are stored, and the browser draws them in a worker in Stage 1: at import, and after a save.</li></ul> | Mine, from §2.4. S1 and S7 measured it (§5.1). Point size: the owner, grill Q24: "always a fixed size (eg 0.25rem) - printing should also result in a fixed size, no matter the scale. Note that we can have custom-drawn point styles, so these should also scale the same way". The frame gate: grill Q25. WebGPU rejected for now: mobile support is uneven [U]. |
| D17 | **Geometry kernel.** We write our own arc-aware geometry in `libs/mercator/core`: lines, arcs, bulge polylines, ellipses and splines, with robust predicates. It covers intersection, offset, trim, extend, fillet, chamfer, tangent constructions and area. **Clipper2** (BSL-1.0) handles area booleans and hatch islands, at an integer scale of 0.1 mm. | Mine. S8 decides where our code ends and Clipper2 begins. Rejected: opencascade.js (LGPL); JSTS (EPL/EDL [U]); turf (GIS-oriented, no arcs). |
| D18 | **Spatial index.** One static index over the whole drawing (flatbush 4.9, ISC), with Float32 boxes padded by 1.6 cm, plus a dynamic overlay for the entities edited this session, folded in when idle. **Snapping stays on the main thread**: S2 measured p95 0.4 ms at 1M entities (§5.1). | Mine. S2 measured it. *Superseded:* one index per chunk, because S3's chunks are not spatial. *Revised by D33 (2026-12-02):* one index per loaded cell, since cells are spatial and the whole drawing is no longer loaded. Snapping works where the view shows vectors. |
| D19 | **Parametric constraints use `@mintplayer/constraint-solver`** (§2.5). Each group is solved in local coordinates around its centroid, so numerics stay well conditioned at Lambert magnitudes. | Mine. S11 confirms the scale. Depends on #699. |
| D20 | **Coordinate transformations happen in the browser.**<ul><li>proj4js (MIT) and geotiff.js (MIT) apply the pack's grids: NGI's `be_ign_bd72lb72_etrs89lb08.tif` (767 KB) and `be_ign_hBG18.tif` (204 KB).<ul><li>The build downloads the grids from `cdn.proj.org` and checks a pinned SHA-256 for each (Q27).</li><li>The app serves them itself and loads them on first use.</li><li>Both grids are CC BY 4.0, so an About page credits NGI ("(c)2014-2016 Grid created by Nicolas SIMON") and hBG18 (Slobbe et al. 2018, doi:10.5880/isg.2018.003).</li></ul></li><li>Re-projecting a drawing is an editor command that produces operations (D12), so the server needs no PROJ.</li><li>A CRS outside the packs uses proj4js's definition without a grid. The UI marks it as unverified (D6).</li></ul>*Superseded by S6:* PROJ through SharpProj on the server (its native binaries are Windows-only, and the image is Linux). Proj4js's seven-parameter path alone is 11–30 cm from NGI's grid. | Mine, from §2.3. S6 measured it (§5.1). |
| D21 | **Plotting.**<ul><li>Layouts with viewports, sheet sizes A4–A0 and custom sizes, and plot style tables (pen widths and colours, as CTB/STB).</li><li>Title blocks with fields, a north arrow, a scale bar and a legend.</li><li>A vector PDF is generated **in the browser** from the same display list as the screen.</li></ul> | Mine. Stage 3 picks the PDF writer (pdf-lib, MIT [U], or our own). |
| D22 | **Field data.** We write our own parsers for coordinate lists (CSV/TXT with a column mapper), Leica GSI-8/16, Trimble JobXML, Sokkia SDR33 and LandXML. Topcon formats follow if S9 finds that they matter. Leica DBX is closed; users export it as LandXML or CSV from Leica Infinity or Captivate. | Mine. The ranking (CSV, GSI, JobXML, LandXML, others) was unverified. **Revised by S9 (2026-12-13):** coordinate lists and JobXML first, the others when there is a real file to test with ([mercator_surveying_PRD.md](mercator_surveying_PRD.md) D29). |
| D23 | **GIS formats on the server.** NetTopologySuite (BSD-3 [U]) and its Shapefile and GeoPackage readers and writers handle those formats; GeoJSON and GML are parsed in the browser. Attributes become entity data fields (§3). | Mine |
| D24 | **The GRB as-built export comes with its validator.**<ul><li>A GRB-basis 3.0.0 template sets the layers and blocks.</li><li>The validator applies the published rules before the upload (§2.2): `AC1015`, 4 decimals, the layer list, closed `GRZ3`/`KNW`, no bulges on `WEGSEGMENT2`, block points except `ZPT`, snapping and no crossings, and `GRB_achtergrond`.</li><li>Errors show on the drawing and as a list, so the surveyor fixes them before Digitaal Vlaanderen's control does.</li></ul> | Mine, from §2.2 |
| D25 | **Each stage PR is built in milestones.** Every milestone ends type-checked and demoable. The tests run once, at the end of the stage (global rule 6). Mercator gets an E2E host from Stage 1, unlike Iconic. | Mine, global rules |
| D26 | **Public from Stage 1.**<ul><li>The first deploy is the viewer, with open sign-up, on the VPS beside the other apps, through the Iconic/mintplayer.com pipeline.</li><li>**Until sharing lands in Stage 4, a drawing is visible only to the account that owns it.** (*Revised 2026-12-02, owner:* the owner is the drawing's CreatedBy, which History stamps; there is no OwnerId. Spark's New makes a drawing on the list. Past D29's quota, DrawingActions.OnDisableActionsAsync withholds New and says why above the list (Spark #735), and a create is refused with 403. Plan log, "New on the drawing list" and "the quota as withheld New plus a notification".)</li><li>Live from the first deploy: a privacy policy (uploaded drawings carry personal data such as parcel owners' names), terms with a liability disclaimer, and deletion of an account together with all its drawings.</li><li>When Mercator deploys, CLAUDE.md gets an entry marking it as production.</li></ul> | Owner, grill Q11 (2026-11-29): "public from stage 1 - drawings are private by default and only accessible from the owner login. In a later stage we can implement sharing". Placing sharing in Stage 4 is mine. Rejected: a closed beta until Stage 3 (Spark has no invite-only sign-up, §2.5); no deploy until Stage 3. |
| D27 | **Scripting (Stage 9).** A TypeScript/JavaScript API over commands and the model runs in a sandboxed Worker with no network access, plus a macro recorder that records commands. AutoLISP and VBA compatibility are not offered. | Mine |
| D29 | **Quotas start small, enforced on the server.**<ul><li>500 MB of storage per user and 100 drawings.</li><li>~~1M entities per drawing, the S1 target.~~</li><li>~~100 MB per upload.~~</li><li>*Revised by D33 (2026-12-02, owner, Q30):* no limit applies to one drawing, and the two above are gone. Storage counts what is stored, compressed: the gzip'd head and cells, and the rasters. At §5.9's 23–31 B gzip'd per entity, 500 MB holds about 15M entities before rasters, so a user's largest drawing is bounded only by their whole quota.</li><li>A server-wide guard refuses uploads and new drawings while free disk is below 20 %.</li><li>The editor shows usage live. A save over a limit fails with a clear message, and the work stays in the editor and in IndexedDB (as Iconic D21).</li><li>Point-cloud storage is decided at S10.</li></ul>Raising a quota later is painless; lowering one strands users who are already over it. | Owner, grill Q12 (2026-11-29). The basis is mine: the VPS disk has filled up before, and rescaling the VPS loses its grandfathered rate. ~150 bytes per entity is an estimate that S3 measures. Rejected: 1 GB / 2M entities / 200 MB (my first proposal); 5 GB / 5M entities (needs more disk, which costs money, D1). |
| D30 | **One command registry with three views.**<ul><li>Every tool is one command. It has an English id, AutoCAD-compatible aliases (`L`, `PL`, `TR`, `O`, …) and names in NL, FR and EN.</li><li>The registry is shown three ways: a toolbar grouped by task (draw, modify, survey, annotate, …); the command line with aliases and dynamic input; and a searchable command palette (Ctrl+K) that matches the localized names too.</li><li>On touch, the palette and tool sheets stand in for the command line (D5).</li><li>Both selection orders work: command then objects, or objects then command.</li><li>Mercator has its own visual design. The aliases are a functional convention other CADs share; the look of AutoCAD or Pythagoras is not copied.</li></ul> | Owner, grill Q14 (2026-11-29). Rejected: AutoCAD-style only (Pythagoras users would have to learn typed commands); toolbar only (AutoCAD users lose speed). |
| D28 | **What overlaps with Iconic becomes its own piece of work: "Editor blocks" (SC), with its own PR (§6).**<ul><li>**It branches from master and is written anew** (Q16, Q17). #699 is not merged, so the reference is Iconic's code on `feat/iconic`: `ProjectService.cs:287-563` and `editor-canvas.component.ts`.</li><li>**It holds all of the overlap** (Q18), and Mercator uses each piece in the stage that needs it.<ul><li>Server: attachments with magic-byte checks, quotas, snapshots, share tokens with Remix, report and takedown.</li><li>Client: the pointer path, pinch, pan, long press and the loupe.</li></ul></li><li>**#699 adopts SC** after SC merges. It rebases onto master and replaces its own copies, with no change in behaviour: `Iconic.Tests/ProjectServiceTests.cs` and its route snapshot stay as they are.</li><li>**Stage 0 rebases onto SC.** After SC merges, `feat/mercator-stage-0` is rebased onto master, which needs a force-push and the owner's word. Its own quota code then switches to SC's.</li></ul>**Only what both apps need in the same shape goes in.** The app supplies what is specific to it through an interface: the snapshot content, the copy for Remix, and the drawing into the loupe. Scene saving and the engine stay in each app (§2.5).<br>*Superseded:* starting once #699 merges, and moving Iconic's code out of it. | Owner, 2026-11-29: "If you find a large overlap between the not-yet-implemented iconic and mercator, you can split off all that work into a seperate piece of work". Then grill Q16: "First create a new pull-request from the master branch, containing the shared code (SC). Then I want to rebase the current branch onto that work (SC), after it (SC) got merged into master". Q17 and Q18 followed. The extent is mine, measured in §2.5. Rejected:<ul><li>copying the code into Mercator (two copies of security-relevant checks: magic bytes, share tokens, takedown);</li><li>sharing the engine too (different scale and model, §2.5);</li><li>stacking SC on `feat/iconic`;</li><li>waiting for #699.</li></ul> |
| D31 | **The lab pages (`/lab/render`, `/lab/snap`) exist in dev builds only.**<ul><li>Production leaves their routes out. *Built 2026-12-03 (§5.20):* every `/lab/*` route, by a file replacement, and the production build compiles only what `main.ts` reaches, with a test on the built scripts.</li><li>Phone measurements run against the dev host, reached from the phone over the LAN or through a tunnel.</li><li>S13 runs there too.</li></ul> | Owner, grill Q26 (2026-11-29). Rejected: production behind the admin role (my recommendation); public; deleting them after Stage 1. |
| D32 | **Mercator's model is the CAD library's model, and the Mercator format is its records.**<ul><li>**The editor holds the library's `CadDocument`** (its TypeScript build): every entity, table entry, block and object the library reads, typed. What the library doesn't model stays an opaque record with its source format and version (§5.7). Render, snaps, measuring and editing work on the library's classes. `libs/mercator/core` keeps what isn't CAD (CRS, angles, geometry, transforms); its hand-written `model.ts`, `ops.ts` and `synthetic.ts` go, and so do whatever depends on them.</li><li>**Records.** Every object with a handle is one JSON record: its type, its handle and its members. A reference to another object is stored as that object's handle. The document's header and version go in the head document.<ul><li>`libs/mercator/cad` writes and reads the records by reflection over its generated classes. Every member is therefore kept, with no per-type code, and a member added to the library is stored at once.</li><li>This code is TypeScript only: the server never parses records, and the C# build serves the conformance tests and file conversion.</li></ul></li><li>**Schema.** The head document records a schema number.<ul><li>A golden lists every type's stored members, so a change to the library's members fails a test until the golden is regenerated.</li><li>A rename or removal comes with a migration that upgrades older records on load.</li></ul></li><li>**Ids are handles.** An object's stable id (§3) is its handle: unique per drawing and kept by DWG and DXF. A new object takes the next handle from the header's HANDSEED, which is safe under the edit lease (D4). The server chunks records by the leading hex digits of a hash of the handle, so the spread stays as even as D13's random ids, and it never needs to know the types.</li><li>**Import** reads a file into a `CadDocument` in a Web Worker and uploads its records as one gzip'd replace (D13). **Export** writes the `CadDocument` with the library's writers, and an export into the source format and version keeps the opaque records (D9).</li><li>*Revised by D33 (2026-12-02):* the editor holds the head and the loaded cells, not every entity. Import and export stream, and the hash chunks hold the head only. A block record's entity list isn't stored: each entity carries its owner and an order key. A reference that can lead out of its cell carries its target's type. The record quota is gone.</li><li>**Proof:** the twins, the S4 corpus and the real-survey corpus go from document to records to document. The DWG and DXF files written from both must be byte-identical.</li><li>**As built (§5.9):** the proof passes on all of them. An object without a handle (some sub-objects have none in the formats) is stored in place, inside the one object that holds it. The chunk hash is FNV-1a with MurmurHash3's finalizer, and the quota counts records.</li></ul> | Owner, 2026-12-02: "Mercator's model needs to be modified/adjusted so that it can hold all relevant information. You don't need to look after backward compatibility." Asked about its shape: "you don't need to look after any form of compatibility whatsoever. Everything can be done from scratch, as long as it's done properly and doesn't choke us in the future on incompatibilities." The shape is mine. Rejected:<ul><li>keeping the original file with each entity's handle (my first recommendation): it doubles storage, and the model still couldn't hold an edit to what it doesn't model;</li><li>opaque DXF groups beside the hand-written model: DWG-only data is lost, and there are two models;</li><li>growing `model.ts` by hand: a second model of some 40 entity types, kept in step with the library forever, with two mappings per type;</li><li>the DXF group stream as the record format: DXF refers to a layer or style by name, so renaming one would rewrite every entity that uses it;</li><li>a per-type JSON serializer in `.pg`: a third writer/reader pair the size of the DXF one, for a C# parity that nothing needs.</li></ul> |
| D33 | **Drawings of any size: no drawing is capped, and memory follows the view, not the drawing.**<ul><li>**Nothing caps a drawing:** not its entities, its records, its file size or any one part of it. What stays is per user (D29: drawings, and storage counted compressed), the server's free-disk guard, and per-request sizes, which a large drawing spreads over more requests.</li><li>**Memory is bounded by the view:** in the browser for import, opening, viewing, editing and export, on desktop and on a phone, and on the server for every request. The time to a drawing's first frame doesn't grow with its size. Import and export grow linearly.</li><li>**Cells.** The entities of each block record (model space, each layout, each block definition) live in the cells of a loose quadtree over a fixed grid in drawing units.<ul><li>A node at level ℓ covers 2^ℓ units from a multiple of 2^ℓ, so a cell's key needs no extents and an import knows it at once.</li><li>An entity sits in the deepest node whose bounds, grown by half the node on each side, hold its box. A node splits past C = 4,096 entities or 2 MB of records (S15, §5.11).</li><li>A block whose records fit in 64 KB has no tree: small blocks are packed, in definition order, into pack cells of up to 1 MB (S15).</li><li>What an entity owns goes with it: its extension dictionary and what that holds, an INSERT's attributes, a POLYLINE's vertices, an IMAGE's reactor.</li><li>Everything else is the **head**: the header, classes, tables, block records, layouts, dictionaries and styles. It is chunked by the handle's hash (D32) and loaded whole. S15 measures how much of it is per entity (a dimension's anonymous block, say).</li><li>A block record no longer lists its entities. Each entity carries its owner and an order key, and a load rebuilds each list from what is loaded, in order. <em>Added 2026-12-02 (mine, from the corpus, §5.15):</em> a block record's draw order likewise; each entity it names carries its sorter.</li><li>A reference that can lead out of the head and the cell carries its target's type, `{ $h, $t }`. A partial document then holds a typed stub, filled in place when its cell loads.</li><li>A cell is stored gzip'd, as an attachment of its own document, with a version. An index lists the nodes with their counts, boxes and versions.</li></ul></li><li>**Rasters.** A node whose subtree draws more than T primitives (S16) has a stored raster of it, 256 px square. The browser draws it with the renderer itself (D16), in a worker on an OffscreenCanvas.<ul><li>A raster is two images: colour with coverage, and each pixel's layer with a ByLayer flag. The shader hides a layer that is off or frozen and recolours a ByLayer pixel, so the layers panel works on rasters too.</li><li>Only the topmost layer survives in a pixel: a hidden line leaves a one-pixel gap where it crossed a shown one.</li><li>A raster over at most R primitives is drawn from the vectors, and a bigger one is its four children's, scaled down: each 2×2 block's four pixels laid over each other, so a line keeps its one pixel. A point symbol comes out at half its size.</li><li>A cell is drawn into every square it comes within a few pixels of, so a point symbol on a seam shows on both sides.</li><li>Counts are primitives, what a frame draws: segments, arcs, points, glyphs and fill vertices. The import counts them in the walk that takes each entity's box, and an INSERT adds its block's. <em>Amended 2026-12-02 (mine, S16 measured, §5.16):</em> counted in entities, the corpus's DWG drew 18.1 primitives per entity and its DXF 1.0.</li><li>Stored as lossless WebP, or PNG where the browser writes no WebP: the colour unpremultiplied, back within one level; the layer image exact.</li><li>The import draws them all. After a save, the editor redraws those over what changed, and their ancestors.</li></ul></li><li>**Viewing.** The tiles of a view come from the level whose raster pixel matches the screen's.<ul><li>A tile over more than T entities shows its raster, and any other its vectors, loaded from the cells that reach it. A frame draws at most T entities per tile in view, whatever the drawing's size.</li><li>Snapping, picking and editing work on the loaded cells. The editor holds a partial `CadDocument`: the head and the loaded cells (D32 revised).</li><li>The cache (D5) holds cells and rasters by key and version, within a budget, in the browser's private file system (OPFS).</li></ul></li><li>**The import streams** (D13 and D32 revised).<ul><li>The worker reads the file in slices (`FileReaderSync` on `Blob.slice`): a DXF front to back, a DWG through its object map. The library's readers take a slice source, and their positions are 53-bit, so a file can pass 2 GiB.</li><li>The head is built in memory. Entities are encoded as they are read, with their boxes, into a spool in OPFS. The tree is built from the spool, then the rasters from the cells, and then everything is uploaded.</li><li>The import reads in two passes (§5.13). The head pass builds everything but the entities: a DXF's are passed over, and a DWG's are read and let go. Each entity is noted by class and handle, in 5 bytes. The entities pass then builds each entity against the head, encodes it with what it owns, and lets it go. A reference to another entity is a typed stub. An object that names an entity as its owner belongs to the entity's stub until the entity is built. <em>Revised 2026-12-02 (mine, from S14):</em> this replaces stubs for objects read later plus a table of 4 bytes per handle. The DXF's OBJECTS section comes after its entities, so one pass would have built entities against a head without its objects.</li><li>The upload is a session: the head, the index, each cell and each raster in its own request, retried on failure. A commit then swaps the content in one step. The server stores each part as it arrives and holds no import in memory.</li></ul></li><li>**Export streams too** (Stage 2): the writers take the head and then the cells one at a time, and a DWG's handle map grows by 8 bytes per object. How the draw order crosses cells is decided there.</li></ul> | Owner, 2026-12-02. The import gate (§5.10) refused a real 818 MB survey DXF, 6.85M entities, at D29's 1M. The owner: "drawing size should actually not become a hard-limit for us. Isn't there a way to resolve this problem?", "and open drawings no matter what size they are?", then "the user should be able to upload and view large drawings too. the rendered data can be rasterized to only render the data that's actually on the viewport. But capping the drawing size is a no-go". Asked, the owner chose out-of-core over the whole document in memory (Q29) and compressed storage with no cap per drawing (Q30). The shape is mine; S14–S17 measure it. Rejected:<ul><li>raising the caps (V8 gives a worker at most 4 GB of heap [U], and the 818 MB DXF peaked at 2.7 GB; a phone holds far less);</li><li>rasters made on the server (a second renderer, in .NET, kept in step with the browser's);</li><li>large files parsed on the server by the C# build (D9 keeps DWG and DXF out of the server, and its memory would grow with the file);</li><li>vector tiles simplified per level (every entity type needs its own simplification, and a dense area still overflows the frame);</li><li>the handle-hash chunks for entities too (a view would read every chunk).</li></ul> |
| D34 | **Uploads go through Spark's upload sessions, and every long step reports its progress.**<ul><li>**The generic half of D33's upload session is Spark's**, not Mercator's. `MintPlayer.Spark.Files` gets upload sessions as an opt-in feature (`spark.AddUploadSessions(…)`), and `@mintplayer/ng-spark/files` gets their client. Registering sessions doesn't bring in the file attributes' scanner requirement.</li><li>**The library** owns the session: it is bound to its user and to a kind, which names the app's handler. Its parts arrive in multipart batches, each part streamed to the handler; then come a commit or an abort. A sweeper aborts an idle session through the handler, and every request has a size limit.</li><li>**The client** batches the parts up to a target size and sends a few batches at once. It retries a batch that failed or was throttled (`429`, `Retry-After`), since a part is idempotent, and it reports the bytes and parts sent.</li><li>**The app implements a handler:** what a part is and what the commit does. For Mercator, a part is a cell or a batch of head chunks, and the commit is D33's swap to the new generation.</li><li>**Progress:** an import reports each phase as it goes. These are reading (the file's bytes, both passes), the cells (entries placed), the upload (bytes sent) and the commit. A progress model and a component that shows the phases are in `@mintplayer/ng-spark/files`, so any long upload shows its phases the same way. S17's loading of cells reports through the same model.</li></ul> | Owner, 2026-12-02: "Can we also include progress-reporting into the plan? Try to ship as much generic code as possible into the libraries (Spark core or a new file-uploads specific library)". Asked where the sessions go, the owner chose to extend `MintPlayer.Spark.Files` over a new package or Spark's core. It already is the file-uploads library: prepare, send and commit, magic-byte sniffing, the stores, and the client's upload progress. |
| D35 | **Snapshots go into the shared Editor blocks library, built in Stage 2's pull request** (changes D28's "own PR from master" for this block).<ul><li>The library holds the generic part: the snapshot documents, their endpoints and access, the restore flow and the quota. The app plugs in its content through an interface: capture, restore and delete.</li><li>Iconic's editor is built on it later; `ProjectService.cs` on `feat/iconic` is the reference for the behaviour.</li><li>D28's other blocks (attachments, quotas, share tokens and Remix, report and takedown, the client package) join the library in the stage that needs them.</li></ul>Design: §5.44. | Owner, Q31 (2026-12-03): "Shared library, but simply in this pull-request - IconEditor doesn't exist yet, but will have to be built on top of that code". Rejected: snapshots in Mercator only; deferring them. |
| D36 | **A round offset join within the tolerance of its sharp corner is that corner.** OFFSET's round join (AutoCAD's OFFSETGAPTYPE 1) puts an arc around each outside corner between two lines. When that arc would depart from the sharp corner by no more than the kernel's tolerance, the lines are extended to meet instead.<ul><li>The geometry is the same at the tolerance; the output loses the microscopic arcs.</li><li>A 10⁵-vertex contour offset outward by 0.4 m gives 100,000 vertices instead of 191,168. Its round joins were 25 µm long and 2·10⁻¹⁰ m off their corners.</li><li>Corners with an arc, inside corners and the sharp join are unchanged.</li></ul>Design and measurements: §5.47. | Owner (2026-12-03), choosing "Sharp below tolerance" over accepting the timings or leaving §5.47 open. Rejected: keeping every round join an arc (AutoCAD's literal output) at the cost of half the path. |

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
| S8 | Stage 2 | **Geometry robustness** (D17) | Offset, trim, extend, fillet and intersection on bulge polylines; our arc-aware code against Clipper2 at 0.1 mm; robust predicates. | A corpus of degenerate cases passes: collinear overlaps, tangent arcs, zero-length segments, self-intersecting offsets, nearly parallel lines.<br>**Done 2026-12-03 (§5.32): our kernel does all five, Clipper2 keeps area booleans.** |
| S9 | Before Stage 3 | **Belgian deliverables and field formats** (research, no code) | The AAPD precadastration submission format; the FRLE norms for a measurement plan; Brussels UrbIS; the latest Waltopo prescriptions; the GRB-basis 3.0.0 specification and template; which instrument formats Belgian surveyors use; the usual angle unit. | **Done 2026-12-13:** [mercator_surveying_PRD.md](mercator_surveying_PRD.md) §2, with what no primary source confirmed marked there. D24 stands: the GRB still asks for Lambert 72. |
| S10 | Before Stage 7 | **Point clouds** | Server tiling (COPC; PDAL is BSD [U], or our own) against LAZ decoding in the browser (laz-perf [U licence]); E57 import; streaming 100M points; VPS disk usage. | 100M points browsable at ≥ 30 fps on desktop, and a storage cost per point recorded |
| S11 | Stage 3 | **Constraints at CAD scale** (D19) | Does `@mintplayer/constraint-solver` hold 2,000 constraints in one group, in metres, at Lambert magnitudes? | Drag frames within 16 ms at p95 on desktop, and no drift at the mm level |
| S12 | Before Stage 6 | **Terrain model** | A constrained Delaunay triangulation with breaklines and boundaries (cdt2d [U licence] or our own); contours from 1M points. | A TIN of 1M points with 10k breaklines built in under 10 s in a worker, and contours match a reference |
| **S13** | Stage 1, first | **Our DWG reader on a phone** (D9) | Does the TypeScript build of the `.pg` library read a 1M-entity DWG in a Web Worker on a mid-range phone? Measure parse time and peak memory, with handles as `bigint` and as a 53-bit number (Polyglot#83, item 7). Run on the dev host's lab (D31). | <ul><li>Both numbers recorded on desktop and on a phone.</li><li>A 1M-entity drawing opens on the phone without running out of memory.</li></ul>**No-go:** revisit Q21, a server fallback on the C# build. |
| **S14** | Stage 1 | **Streaming import** (D33) | Do the readers, fed slices, read the corpus's largest DXF (818 MB, 6.85M entities) and S13's 1M-entity DWG into cells in OPFS within a fixed heap? | <ul><li>The worker's heap peaks under 512 MB for both, measured as S13 did, against 2.7 GB and 1.25 GB today (§5.10).</li><li>Neither takes longer than today's read plus encoding.</li><li>A phone imports the 1M DWG (owner step).</li></ul> |
| **S15** | Stage 1 | **Cells on the corpus** (D33) | What C keeps cells small and few? How deep does the tree go, and how many entities sit above the leaves? How big is the head, and how much of it is per entity? How many references cross cells? | C chosen, and the tree, the head and the crossing references measured on the corpus's large drawings. |
| **S16** | Stage 1 | **Rasters** (D33, D16) | How long does the browser take to draw the rasters of a 6.85M-entity drawing, and how many bytes do they take? Which T and R? Does a raster at the switch zoom match the vectors? | T and R chosen. Count, time and bytes recorded. A synthetic drawing's raster and vectors compared side by side at the switch zoom. |
| **S17** | Stage 1 | **Opening at any size** (D33) | How soon does the 6.85M-entity drawing show its first frame, cold and from the cache? Does panning and zooming across rasters and vectors hold D16's gate? | <ul><li>A first frame within 2 s on desktop, cold.</li><li>p95 ≤ 16.7 ms while panning and zooming over the whole drawing.</li></ul> |

### 5.1 Results (Stage 0, 2026-11-29)

All numbers come from the owner's desktop unless a spike says otherwise:
- Windows 11, Chrome, WebGL2 through ANGLE on Intel Iris Xe (D3D11), with a 1600×900 canvas;
- RavenDB is the test driver's embedded server.

The drawing is synthetic (`libs/mercator/core/src/synthetic.ts`): a survey-shaped mix at Lambert 72 magnitudes, in
blocks of 100 m:
- 35 % lines, 20 % polylines (15 % of their vertices with bulges), 10 % arcs, 5 % circles, 20 % survey points and
  10 % texts;
- plus a hatch for every tenth block (`withHatches`);
- 1,008,047 entities in all.

The Python and Node scripts, and how to rerun them, are in `apps/Mercator/spikes/README.md`.

**S1, the renderer: go on desktop; the phone is an owner step (§9).** The bench is `benchRender`
(`libs/mercator/render/src/bench.ts`), run in the app at `/lab/render`.
- **Loading:** build 1.33 s, upload 114 ms, first frame 220 ms. The scene takes 67.9 MB and the GPU 69 MB.
- **Measure:** the frame cost is a render plus a one-pixel `readPixels` (`syncMs`). The automation window throttles
  `requestAnimationFrame`, so fps cannot be read directly. Overall: p50 4.2 ms, p95 11.1 ms.
- **By zoom band (p95):**

  | Band | p95 |
  |---|---|
  | District | 6.8 ms |
  | Parcel | 5.5 ms |
  | Detail | 8.1 ms |
  | Whole drawing, warm | 25.8 ms (p50 9.8 ms) |
  | Whole drawing, cold (first frames after a load, while the rasters are made) | max 78.5–125.6 ms |

- **Against the targets:**
  - 60 fps holds at p95 from district zoom inwards.
  - At the whole drawing, it holds at p50; at p95 the warm overview is about 39 fps.
  - I accept that: the overview is a view you pass through, and drawing it as vectors costs 61 ms against 3.6 ms as
    rasters.
- **What it took (D16):** arc radius classes, culling in the vertex shader, and rasters per tile and level from 1 m per
  pixel. Before these, the frame cost overall was p50 16.4 ms and p95 132 ms.
- **Precision (`precisionChecks`):** at most 0.008 mm off at x = 250,000 and y = 700,000 m, and across a tile edge. With
  absolute Float32 coordinates, a 2 mm gap collapses to 0.

**S2, snapping: go, on the main thread (D18).** The bench is `libs/mercator/snap/src/bench.ts`, run at `/lab/snap`.
- **1M entities:** the index builds in 0.95 s. A cursor-move query with all ten snaps (intersection, perpendicular and
  tangent included) takes p50 0.1 ms, p95 0.3 ms, max 2 ms.
- **With 1,000 edits in the overlay:** p95 0.5 ms, max 3.2 ms. Folding them in (`compact()`, when idle) takes 1.7 s.
- **Against the targets:** p95 is 8× under the desktop target of 4 ms, so no worker. The phone's 12 ms waits for the
  owner's measurement.

**S3, storage: go, with id-prefix chunks and an in-memory merge (D13).** The bench is `Mercator.Tests/StorageBenchmark.cs`,
run with `MERCATOR_BENCH=1`.
- **Size:** 121 characters of JSON per entity (D29 had estimated 150).
- **At 1M entities:**
  - 4,096 chunks, median 28.8 KB, largest 35.8 KB, 115 MB in all;
  - import 5.7–6.9 s;
  - load 1.8–2.1 s (the head, then the chunks streamed into the response).
- **At 100k entities:** 256 chunks; load 0.2–0.4 s.
- **Saves:**

  | Entities saved | p50 / p95 at 1M | p50 / p95 at 100k |
  |---|---|---|
  | 1 | 12 / 17 ms | 22 / 64 ms |
  | 10 | 32 / 41 ms | 57 / 139 ms |
  | 100 | 211 / 262 ms | 348 / 463 ms |
  | 1,000 | 1.8 / 2.2 s | 0.76 / 1.0 s |

- **The patch script it replaced:** 320 ms for a 100-entity save at 100k entities, and over RavenDB's 10,000-statement
  limit at 1,000 operations.
- **Tests:** the version check (409), the chunk split and the quotas are covered by `DrawingServiceTests`.
- **Gaps:**
  - **A 1M-entity content is 121 MB of JSON**, over the replace endpoint's 100 MB limit (`MercatorEndpoints.cs:34`).
    Workaround: Stage 1 imports DWG and DXF on the server, where the upload is the file and not the JSON, and sends a
    client-side replace gzip-compressed.
  - **Not measured: the load from IndexedDB, and a viewer's latency on the live channel** (`DrawingChannels.cs`). The
    cache lands in Stage 1 and live viewers with sharing in Stage 4 (D4); each is measured in its own stage.

**S4, ACadSharp fidelity: go, with the workarounds in D9.**
- **Samples:** `spikes/s4/generate.py` (ezdxf 1.4.3) writes 42 DXF samples, covering every entity type, table and object
  that ezdxf writes. They sit at Lambert 72 magnitudes and carry xdata and an extension dictionary each. The output is
  `Mercator.Tests/Acad/s4-samples.zip` (195 KB; since Stage 1's conformance batch, `libs/mercator/cad/conformance/`),
  and ezdxf's audit passes on every sample.
- *Since Stage 1 (§5.6, "Conformance"):* `AcadRoundTripTests` runs on our library's C# build, ACadSharp's package
  reference is gone, and the golden below is our library's. The rest of this section is the spike's record.
- **Round trip:** `AcadRoundTripTests` uses ACadSharp 3.8.35. It writes each sample as DWG R2000, 2004, 2007, 2010, 2013
  and 2018 and as DXF R2000 and 2018, reads it back, and compares every entity, table entry and object property by
  property (`CadFingerprint.cs`). The coverage table is a golden (`RoundTripCoverage.golden.txt`), so an ACadSharp
  upgrade shows exactly what it changes.
- **Independent check:** ezdxf's `recover` reads all 84 written DXF files with **0 audit errors** (`spikes/s4/audit.py`).
  - Its only fixes are the stray ATTRIBs below.
  - TRACE comes back as SOLID.
- **Public samples:** ACadSharp's AutoCAD-written samples, R14 to 2018, all read.
- **Gaps:**

  | Gap | Workaround |
  |---|---|
  | DWG 2007 (AC1021) can't be written | Not offered (D9) |
  | A header names a missing dimension style (ezdxf's ISO-25), and the DWG write throws | Repaired on import |
  | An INSERT with attributes goes to DXF without group code 66 and SEQEND, and ezdxf drops the ATTRIBs | Post-process or fix upstream (§9) |
  | POLYLINE xdata lands on the SEQEND in DXF | 2D as LWPOLYLINE; 3D upstream (§9) |
  | ACAD_TABLE is lost in DXF and in DWG R2000/2004 | Explode tables |
  | MLEADER attachment changes in R2000/2004 | Explode for those versions |
  | Colour-book colours drop the entity in DWG 2004+ from a DXF source | True colour on import |
  | SHAPE is lost by default | `WriteShapes = true` |
  | A wipeout gains a duplicate closing vertex | Deduped on export |
  | Polyface faces are lost in DWG R2000; an arc dimension becomes angular in DWG | Explode when exporting to those targets |
  | Small flag drift: a hatch gains a (0,0) seed point, a frozen layer gains FrozenNewViewports, a block loses NonConstantAttributeDefinitions, plus spline Flags1, image DefaultSize and viewport StyleSheetName | None needed; recorded in the golden |

- **Not done:**
  - the DWG TrueView and ODA File Converter audits, and ODA's conversion of the samples into each DWG version
    (owner steps, §9). Until then the DWG side only shows that ACadSharp reads back what it writes;
  - the GRB 3.0.0 template and Belgian open-data extracts, which move to S9 and Stage 5.

**S6, transformations: go in the browser; SharpProj is a no-go (D20).**
- **Reference:** `spikes/s6/reference.py` (pyproj 3.7.2, PROJ 9.5.1, NGI's `be_ign_bd72lb72_etrs89lb08.tif`, accuracy
  1 cm) writes `libs/mercator/core/src/fixtures/bd72-etrs89-grid.json`: 168 points on a 20 km lattice.
- **Seven parameters:** proj4js equals PROJ's seven-parameter result within 0.16 mm. That result is 11.3 cm (p50),
  21.7 cm (p95) and 29.7 cm (max) from the grid (`grid-reference.test.ts`), too far for a surveyor.
- **With the grid:** proj4js 2.23 plus geotiff.js 3.0.5 is within **0.064 mm** of PROJ forward and 0.066 mm inverse
  (`spikes/s6/grid-check.mjs`). The grid loads in 262 ms, and a point takes 22 µs.
- **Grid sizes:** the grid is 766,519 bytes and hBG18 203,858 bytes.
- **SharpProj:** its native binaries are Windows-only, and the image is Linux.
- **Not done:** NGI's own published test points (the reference is PROJ applying NGI's grid) and the vertical datum
  (hBG18). Both are Stage 3, with the CRS work.

**S7, text, linetypes and hatches: the GPU part goes; the rest moves to Stage 4.**
- **Text:** an SDF glyph atlas (`glyph-atlas.ts`): Canvas2D glyphs in 64-pixel cells, an exact distance transform, and
  instanced quads. The S1 drawing carries 100k texts within S1's numbers, which meets the 30 fps target.
- **Linetypes:** dashes are drawn in the fragment shader, continuous across a polyline's vertices and along arcs
  (`shaders.ts:14`). A pattern under 2 pixels draws as a continuous line.
- **Hatches:** earcut triangulates a 10,000-vertex boundary with 100 islands to within 1e-6 of its area, in under a
  second (`scene.test.ts:126`).
- **Moved to Stage 4, where styles land:**
  - SHX and Hershey stroke text, and TTF outlines through opentype.js;
  - linetypes with embedded shapes and text;
  - hatch patterns;
  - the side-by-side with DWG TrueView (owner step, §9).

### 5.2 Results (Stage 1, 2026-11-30)

**S13, our DWG reader on a large drawing: go on desktop; the phone is an owner step (§9). Handles are 53-bit numbers.**
- **Drawing:** `Mercator.Tests/Acad/S13Drawing.cs` writes S1's mix, without hatches, with ACadSharp. Points are
  inserts of a block with three attributes. The R2018 file is 86.4 MB, and the R2004 file 85.0 MB. Our reader finds
  1,000,004 entities (the million, plus the point block's circle and three attribute definitions) and reports no errors.
- **Machine:** the owner's desktop (i7-11370H, 40 GB). The browser runs are Chromium 158 under Playwright, in a Web
  Worker (`/lab/dwg`'s logic on a static page). The Node runs are Node 24.15, via `spikes/s13/bench.mjs`.
- **Measured on the R2018 file:**

  | | 53-bit handles (`i53`) | `bigint` handles (`i64`) |
  |---|---|---|
  | Read, Chrome worker | 11.1–13.4 s (5 runs) | 14.5 s (1 run) |
  | Worker heap peak, Chrome | 761 MB used, 806 MB reserved | 932 MB used, 975 MB reserved |
  | Heap the document holds after a GC, Chrome | 479 MB | 506 MB |
  | Read, Node | 12.9 / 15.3 / 14.0 s | 16.0 / 16.7 / 17.9 s |
  | Smallest heap a read fits in, Node | 1,277 MB | 1,450 MB |
  | Peak RSS, Node | 2,897 MB | 3,067 MB |

  - The Chrome heap comes from DevTools (`Runtime.getHeapUsage` on the worker, sampled every 200 ms). A Chrome worker
    has no `performance.memory`.
  - Node's heap is larger than Chrome's because Node has no pointer compression.
  - The 86 MB file sits outside the JS heap, in the transferred `ArrayBuffer`.
- **Handles: `i53`, not `bigint` (Polyglot#83, item 7).**
  - With `bigint`, the read is about 20 % slower, and the peak heap is 22 % higher in Chrome and 14 % higher in Node.
  - AutoCAD hands out handles in sequence from the header's `HANDSEED`, so no real drawing comes near 2^53.
  - `i53` is range-checked, so a handle past 2^53 fails the read instead of aliasing two objects.
  - The `bigint` copy also found MintPlayer/MintPlayer.Polyglot#97: a literal after `??` on an `i64?` stays a number.
- **Memory:**
  - The document holds about 500 bytes per entity.
  - The read itself adds about 280 MB on top of that, while it runs.
  - Candidates to bring both down before the import lands. These are not yet measured one by one:
    - a `Color` object per entity, where interning the indexed colours would share them;
    - doubles in fields, which V8 boxes;
    - the read's templates and handle maps, which could be released as each object resolves.
- **The phone:**
  - Desktop Chrome gives the main thread a 4.1 GB heap limit (`jsHeapSizeLimit`). A phone's limit is lower and is
    not known here.
  - If the 761 MB peak does not fit, the steps are, in order:
    1. the candidates above;
    2. an import that converts entity by entity and keeps only what Mercator stores;
    3. only then Q21's server fallback.

### 5.3 Our DWG reader against its DXF twins (Stage 1, 2026-11-30)

**Where it stands** (`103c5560f`, not pushed; the plan lists what remains):
- **Versions:** every public sample DWG in ACadSharp's `samples` (AC1014 to AC1032, R2007 included) reads without an
  error.
- **Sections:** the file header, the page and section maps, classes, handles, the header and the objects. R2007 has
  its own file header, page map and section map, its pages compressed with LZ77 AC21 and interleaved in 255-byte
  blocks (ACadSharp's "Reed-Solomon decoding", which only de-interleaves and corrects nothing).
- **Types read:**
  - tables: the control objects and their APPID, BLOCK_HEADER, DIMSTYLE, LAYER, LTYPE, STYLE, UCS, VIEW, VPORT and
    VP_ENT_HDR entries;
  - objects: DICTIONARY, ACDBDICTIONARYWDFLT, MLINESTYLE, MLEADERSTYLE, LAYOUT, PLOTSETTINGS, GROUP, XRECORD,
    ACDBPLACEHOLDER, DICTIONARYVAR, SCALE, SORTENTSTABLE, DBCOLOR, IMAGEDEF, IMAGEDEF_REACTOR, RASTERVARIABLES,
    PDFDEFINITION and TABLESTYLE;
  - entities: TEXT, ATTRIB, ATTDEF, BLOCK, ENDBLK, SEQEND, INSERT, MINSERT, ARC, CIRCLE, LINE, POINT, MTEXT,
    LWPOLYLINE, ELLIPSE, SPLINE, SOLID, TRACE, 3DFACE, RAY, XLINE, the four heavy POLYLINEs and their VERTEXes, the
    seven DIMENSIONs and ARC_DIMENSION, LEADER, TOLERANCE, SHAPE, MLINE, VIEWPORT, HATCH, IMAGE, WIPEOUT, PDFUNDERLAY,
    MESH, REGION, 3DSOLID, BODY, MULTILEADER (with its own context) and ACAD_TABLE (the older cell format until R2007,
    the table content from R2010). The samples have no ARC_DIMENSION and no BODY, so these are the two types the
    twins do not check.
  - Any other type is read as far as its common data, as an unknown, with one NotImplemented notification per type.
    The builder drops it.

**How it is checked.** Six samples have a DXF twin that AutoCAD saved: AC1015, AC1018, AC1021, AC1024, AC1027 and
AC1032. `lz77ac21.test.ts` also checks the R2007 decompressor's branches on hand-made pages.
- `headerreader.test.ts` compares over 800 header variables with the twin's, and none differ. HANDSEED and VERSIONGUID
  are left out, because AutoCAD saved the twins a second apart.
- `objectreader.test.ts` compares field by field:
  - every entity of the types read;
  - every object reached from the tables, the block records and the root dictionary.
- The twins are not exact copies, and the test allows for thirteen things:
  - AutoCAD gave some dictionary entries new handles, so an entry not found by its handle is found by its name.
  - AutoCAD regenerated an anonymous block under a new handle: sample_AC1015's *U25 is 102F in the DWG and 1496 in the
    twin, sample_AC1024's E9E and 1318. Its entities in the twin are not compared, and a table cell's block is
    compared by name.
  - Three XRecords hold per-save data and are compared only in part: ACAD_LAST_SAVED_VERSION_INFO (300–303, GUIDs and
    the path), DWGPROPS (40, the total editing time) and ACDB_RECOMPOSE_DATA, to which the AC1024–AC1032 twins add
    their table style.
  - The viewports' ACAD_XREC_ROUNDTRIP records are compared as far as the twin goes. The AC1015 twin gave them new
    handles and kept only their SHADEPLOT. The DWG has seven more named values, up to brightness (141) and
    contrast (142).
  - A leader with a hook line (75 = 1) has one vertex more in the twin: the hook line's start, inserted before the
    last vertex, along the leader's horizontal direction. In sample_AC1015's LEADER 512 it sits 2.5 back from the
    last vertex, which is the style's arrow size. From R2010 the DWG has no annotation box (40, 41), and the twin's
    box comes from the annotation.
  - A true colour that the twin writes as an index only is not compared (the palette item below).
  - Before R2004 a DWG colour (CMC) is an index only, so a multileader colour the twin writes as RGB is not compared
    with it. sample_AC1015's MULTILEADERs B22–B24 have background index 9 against the twin's RGB 200,200,200.
  - A wipeout's polygonal boundary has one vertex more in the twin, which repeats the first to close it. In
    sample_AC1015's WIPEOUT 44D the DWG has four vertices and the twin five, the fifth (−0.5, 0.5) again.
  - The SAT header's date, the last of the header's three counted strings: every twin has it empty, while
    sample_AC1015's DWG keeps "Tue Dec  2 10:27:20 2025". The rest of that sample's three solids match byte for byte,
    once the twin's caret escapes are undone and the DWG's "\r\n" line ends are compared as "\n".
  - From AC1018 the DWG keeps binary ACIS (SAB), which AutoCAD writes into the DXF as SAT text. The test compares the
    SAB header with the SAT one (version, body count, flags, product and ACIS version), and checks that the data end at
    SAB's end-of-data marker, which is where the reader cuts them. SAB writes 0 for the record count that SAT gives.
  - From AC1027 neither file keeps the ACIS data in the entity: both keep SAB in their data storage, the DWG in
    AcDsPrototype_1b (`prototype1breader.pg`, step 3d), the DXF in ACDSDATA. The test takes the twin's ASM_Data record
    of the entity's handle and compares from the SAB's asmheader record on, as each save writes its own header: its
    date, and in sample_AC1032 the region, which the DXF keeps in R2013's ACIS format (21800) and the DWG in Shape
    Manager's (ASM 230). The lengths are equal and so is every byte after the header.
  - Tables and table styles: the twins write the older format in every version. From R2010 the DWG has the table
    content and cell styles instead, so a cell's merge is compared through the merged ranges, its text through its
    value, and its older-format flags and overrides are not compared. Three more allowances:
    - A cell's override flags (177) are a 16-bit group, so the twin has their low 16 bits only. sample_AC1015's table
      528, cell 4,2 has 0x2EEE0 in the DWG and -4384 (0xEEE0) in the twin. The R2007 twin writes all 32 bits as 91
      instead, and they are compared whole: its table 528, cell 4,0 has 91 = 419439 (0x6666F), where the R2004 twin
      has 177 = 26223 (0x666F).
    - AutoCAD leaves a cell's visibility override out of the twin. In sample_AC1015's table 528, cell 4,0 has bit 0x4000
      and no 289. The visibility is compared where the twin has it.
    - From R2010 a table style's fill of no colour is the CMC method 0xC8 (None). sample_AC1024's TABLESTYLE 87 has 46
      colours C8000000. The port reads them as index 257 (below); the twin's older-format rows write index 7.

**ACadSharp defects the reader fixes.** Each has a comment in the `.pg` file, and the twins are the evidence.
They were reported upstream on 2026-12-01, after ACadSharp master (4ef6c6a, v3.8.59) was run on its own samples and
every repro printed what the issue says:
- DomCR/ACadSharp#1434: the header rows;
- #1435: R13–R14 dimension styles;
- #1436: view and viewport mode, and the VPORT UCS;
- #1437: the multileader style's 295 and 296 (the 272 and 273 order is left out: unproven);
- #1438: the tables;
- #1439: text before R2007.

The MLINE flags were reported in #1255, closed while master still has the defect; a comment there says so. The
section and page map rows overlap the open #1343 and were not filed.

| Where | ACadSharp | Ours, and the evidence |
|---|---|---|
| Header, R2000+ flags long | casts the lineweight bits as they are, leaves ENDCAPS and JOINSTYLE unshifted, and compares the masked bits of LWDISPLAY, XEDIT, EXTNAMES and OLESTARTUP with 1, which never holds | decoded as the ODA specification and ACadSharp's own writer lay it out. The twins' $CELWEIGHT=-1, $ENDCAPS=0, $JOINSTYLE=0, $LWDISPLAY=0, $XEDIT=1, $EXTNAMES=1, $PSTYLEMODE=1 and $OLESTARTUP=0 come out. |
| Header, R2000+ DIMSD1 and DIMSD2 | stored over DIMSE1 and DIMSE2, which are lost | their own fields, as ACadSharp's own R13–R14 branch reads them |
| Text before R2007 | decoded as UTF-8 in effect | decoded in the code page the drawing names |
| R13–R14 dimension style | DIMTIH, DIMTOH, DIMSE1 and DIMSE2 each go one field off | each into its own field |
| View and viewport mode | 16 when the fourth mode bit is set | 16 when it is clear, as the ODA specification and the twins have it |
| Viewport (VPORT) | its named UCS goes into its base UCS | each into its own |
| MLEADERSTYLE, R2010+ | text attachments bottom (272) first, then top (273), where its own comments, from the ODA specification, have top first | top first. Every sample has the same value in both, so the twins don't tell which is right. |
| MLEADERSTYLE | property changed (295) before annotative (296) | annotative first: the samples' style named Annotative then reads 296 = 1 in every version |
| MLINE flags | keeps Closed alone for a closed multiline and HasVertices alone for an open one, dropping the cap bits | the short as it is: sample MLINE 3A6 reads 5 (HasVertices and NoStartCaps), as its twin's 71 has it |
| Section and page maps | loops or misreads on a zero page size, a page past its section, duplicates, a negative size | refuses the file |
| R2007 page and section buffers | sizes them through uint and int casts, which wrap past 2 GB | refuses a buffer past 2 GB. Reading past the end of the file still gives zeros, as ACadSharp's stream does. |
| ACAD_TABLE | its readers drop the templates of a value's object, a cell's style override and a content's format, so their handles are never resolved, and its content template ignores a block content's block; a content's attribute template throws when built | resolved and kept; attributes read and not kept. sample_AC1024's table A35 cells 1,3 and 1,4 hold my_block and *U25, as the twin's 340 has them. |
| ACAD_TABLE, pre-R2010 cell | its text style override is read and dropped | kept as the cell's style override's text style |
| Header handles, DIMLDRBLK | `DwgHeaderHandlesCollection.UpdateHeader` writes the leader arrow's block name into DimensionBlockName, over DIMBLK's | into `arrowBlockName`, which ACadSharp's own header maps to `$DIMLDRBLK` beside DimensionBlockName's `$DIMBLK`. No sample sets a leader arrow (its handle is 0 in all six), so none shows the difference. |

The DWG keeps TDCREATE and TDUPDATE in universal time: the DWG's TDCREATE is the twin's $TDUCREATE, an hour before
its local $TDCREATE. `cadheader.pg` says so where the dates are declared.

**The ACI palette (decided 2026-12-02).** `indexRgb` is AutoCAD's own table, and a true color's index
(`Color.approxIndex`) is the nearest of its entries 1–255 by RGB distance, the lowest index on a tie.
- **Evidence.** The six DXF twins write 11 true colors with an index (420 with 62) over 217 objects: layers, lines,
  points, circles, a DBCOLOR, MTEXT, inserts, dimensions, a PDF underlay, an XRECORD. Each RGB has the same index in
  every twin, and the 26 DXFs in ACadSharp's samples hold no other pair but VISUALSTYLE's 0,0,255 with 62 = 256, which
  is not a color's index (the model keeps no visual styles). With this table the nearest entry
  is AutoCAD's index for all 11, each by a clear margin over the runner-up (e.g. 155,66,236 → 193, 128,61,194 → 183,
  125,33,79 → 247, 226,144,0 → 42, 44,136,27 → 86); a tie picks the lowest index (0,255,255 → 4, not 130). Scratchpad
  scripts `aci-conflicts.mjs` and `aci-classic.mjs` reproduce it.
- **The table** is the classic one: per hue the levels 255, 204, 152, 127, 76 of a full and a pastel color, the grays
  51, 91, 132, 173, 214, 255 at 250–255 (51,51,51 at 250, as the PRD noted AutoCAD has). It is generated
  (`tools/gen-color-palette.mjs`) from dxf-parser's `AutoCadColorIndex.ts` at `0df7a37a` (MIT, `NOTICE.md`). ObjectARX
  keeps one table (`AcCmEntityColor`) for both directions, index to RGB and RGB to index, so the palette that gives
  AutoCAD's indices is its palette.
- **Not verified:** the third level is 152 in that source where 0.6 × 255 is 153; no twin color tells them apart.
- **ACadSharp** ports ezdxf's palette, which ezdxf documents as AutoCAD 2020's model-space *display* colors against its
  dark background (levels 255/165/127/76/38, 0,0,0 at 250, typos such as 88,19,28 at 239). Nearest over it gives 6 of
  the 11 indices; ACadSharp's ApproxIndex (the first entry whose summed channel difference is 0) gives 155,66,236 → 2.
- **What it changes:** the DXF writer's 62 and the DWG writer's CMC and ENC indices of a true color are AutoCAD's; the
  header test now compares $CECOLOR's 62, and the object reader test a true color's 62.

**Known differences, still open:**
- **A spline kept as fit data alone** is read so. AutoCAD computes control points from it and writes them to DXF:
  sample_AC1027's SPLINE 434 has 2 fit points in the DWG and 4 control points in the twin. The test checks it through
  the end points and the tangent directions.
- **An XRECORD handle given as hexadecimal text** fails past 53 bits, the largest handle both builds hold exactly.
- **The None colour method (0xC8)** reads as index 257, AutoCAD's kACInone (`Color.fromCmValue`); ACadSharp, whose
  Color has no None, reads RGB 0,0,0. The DXF twins write it so: the R2010+ round-trip cell styles' 62 = 257 where
  their DWG holds C8000000 (126 table backgrounds over the three twins). R2010+ table styles use it for a fill of no
  colour (above); their fill-on flag is not read from R2010, so a renderer that fills only when the flag is on draws
  no fill. The writers write 257 back as 0xC8 (§5.6, "Batch W1").

**Polyglot gaps** filed in MintPlayer/MintPlayer.Polyglot while porting, #89–#99, are fixed in Polyglot 0.10.9
(MintPlayer/MintPlayer.Polyglot#100, P43). The library builds on it, and the workarounds are gone:
- #89: C# dropped a literal's suffix in an if-expression. `readBitAsShort` has no cast.
- #90: where the std helper files went depended on the import graph. They are in `src/generated`, one copy.
- #91: C# read an imported module-level `let` unqualified, so a module that read one declared a `let` of its own.
  Module functions and lets are now in a static class per module (`<Stem>Module`), and the types in namespaces that
  follow the folders from the source root: `Mercator.Cad.Io.Dwg` (`"sourceRoot": "pg"`, from 0.10.10; before it, the
  `pg/` folder added a `Pg` segment).
- #92: `(Flags)(i32)(u16)x` did not parse. The classes reader casts in one expression.
- #93: `T?` was refused for a type parameter. `Table<T>` has `get(name): T?` (ACadSharp's TryGetValue), in place
  of `indexOf` then `at`.
- #94: a `std.strings` call through a type parameter was not lowered. `Table.add` reads `entry.name` directly.
- #95: union cases could not be built outside their module. The callers build them, and the one-to-one `make…`
  factories are gone. The three that pick a case by group code stay.
- #96: C# CS0136 for a pattern variable reused in one function.
- #97: TS, a literal after `??` on an `i64?` stayed a number.
- #98: a second import from the same module was ignored.
- #99: TS refused an enum member named after a global. `CadValueType` and `GroupCodeValueType` have ACadSharp's
  `String` and `Date` again.

The gaps found on 0.10.9, #101–#104 and #106–#108, are fixed in Polyglot 0.10.11 (MintPlayer/MintPlayer.Polyglot#109
and #110, P44). The library builds on it, and the workarounds are gone:
- #101: C# emitted a cross-namespace call inside a string interpolation as `{global::…}`, which C# reads as a format
  (CS0103). `dxfreader.pg` interpolates the version's name directly, and the pgconfig sets `sourceRoot` (#91 above).
- #102: an attribute that nothing queries was imported in the TypeScript output but never exported. The model's lists
  carry ACadSharp's `DxfCollectionCodeValue` (13 lists; ACadSharp's other 13 are on classes the model does not have).
- #103: each `Meta` setter inlined its case test. `dxfmaps.ts` is 243 KB minified, from 438 KB (17 KB gzipped, from
  20 KB; esbuild 0.28.2).
- #104: TypeScript kept a field narrowed to a literal across a method call (TS2367). The three readers that compared a
  local compare `reader.code` again.
- #106: a statement `match` with a `_` arm emitted C# `case _:` (CS0103). The stream writer's escape and the section
  writer's plain values match with `_` again.
- #107: `for` over a `Set` compiled on neither target; the checker now refuses it. The library never needed it.
- #108: a TypeScript narrowing cast split a binary operand: `(i16)(flags & 0xFFFF)` gave 61152 where C# gives -4384.
  The ACAD_TABLE writer's 177 found it.

### 5.4 Our DXF reader (Stage 1, 2026-12-01)

**The mapping.** ACadSharp reads most DXF groups through `DxfMap`, which reflects over its model's attributes. The port
keeps the attributes and reads them through Polyglot's `Meta.members`, as Polyglot#83's PRD designed it (its D8,
option F): `attributes.pg` declares `DxfCodeValue`, `DxfCollectionCodeValue`, `DxfSubClass` and `CadSystemVariable`, and
`io/dxf/dxfmap.pg` builds each table once, in a module-level `let`. A member's value travels as a `DxfValue` case, one
per member type, every enum as its `i32`, every reference as a `CadObject`. The alternative was a hand-written assign
function per class: about 1,200 mappings ACadSharp keeps in attributes, which the writer would need a second time.

**The object maps** (`b714efe52`). The model classes carry ACadSharp's `DxfSubClass` and `DxfCodeValue`, 894 of them,
ported by script from ACadSharp's sources and matched member by member. `dxfmap.pg` ports `DxfMap.Create` and
`DxfClassMap.Create` over `Meta.memberGroups`, and `io/dxf/dxfmaps.pg` builds the map of each of the 84 concrete
`CadObject` classes. A map is typed by its class, as Meta's getters and setters are, so a reader that picks the class
late (ACadSharp's dimension placeholder, its polyline and vertex maps built as the markers come) needs a typed design
of its own in the section readers.
- **Checked against ACadSharp's own maps.** A throwaway console dumped `DxfMap.Create<T>()` for all 84 classes. The
  subclasses, their order and the members under each are the same. The rest differs as follows:
  - Members the model does not keep: an entity's material, plot style and book colour, a dictionary's entry lists, and
    a few more.
  - List counts. A list carries no `DxfCodeValue`, since a Meta table needs a `DxfValue` case per list type.
    ACadSharp's readers take the counts in their own switches.
  - Members the readers take in code. `attributes.pg` lists them: a layout's or multiline style's name, a block scale
    in three codes, computed members.
  - ACadSharp's `DxfMap.Create` throws (`Last()` of nothing) for `UnknownNonGraphicalObject`, `AttributeBase` and
    `ViewportEntityHeader`; ours keeps the empty subclass with no members.
  - `dxfmap.test.ts` pins the rules with ACadSharp's maps of five classes.
- **Two Polyglot gaps** (#102, #103), fixed in 0.10.11 (§5.3):
  - The lists carry ACadSharp's `DxfCollectionCodeValue`, which nothing queries yet.
  - The maps are 243 KB of minified TypeScript (17 KB gzipped). They were 438 KB before the setters' case checks moved
    into one helper per case.

**What it reads so far** (`dxfreader.pg`, over `dxfstreamreader.pg`'s ASCII, binary and R12 binary readers):
- The version and the encoding from the header: UTF-8 from R2007, `$DWGCODEPAGE` before it. A version before AC1002 is
  refused, as by ACadSharp; R12 (AC1009) is read.
- The header: every variable of ACadSharp's header map, 249, through `CadHeader`'s `CadSystemVariable` attributes.
  `CadHeader` gained the 15 it lacked: `$ACADVER` (a property over the version), `$ACADMAINTVER`, `$DWGCODEPAGE`,
  `$LASTSAVEDBY`, `$MEASUREMENT`, `$TDUCREATE`, `$TDUUPDATE`, `$DIMLDRBLK`, `$DIMLTYPE`, `$DIMLTEX1`, `$DIMLTEX2` and the
  four UCS names.
- The classes.
- The TABLES section (`ee2802d09`): `dxfsectionreader.pg` ports ACadSharp's `DxfSectionReaderBase`, with the class-map
  assignment that follows `DxfProperty.SetValue`'s rules, and `dxftablesreader.pg` reads the nine tables, one function
  per table. A TABLE outside the TABLES section is recovered, with ACadSharp's warning. The document is now built
  through `DxfDocumentBuilder`.
- The BLOCKS and ENTITIES sections (step 3b): `dxfentityreader.pg` ports ACadSharp's `readEntity` with each entity
  type's reader, ACAD_TABLE and its cell values included; `dxfblocksreader.pg` and `dxfentitiesreader.pg` read the two
  sections. A type the model does not have (OLE2FRAME, ACAD_PROXY_ENTITY, the surfaces) reads as an unknown entity, as
  in the DWG reader.
- The OBJECTS section (step 3c, `a1c60f2fd`): `dxfobjectsreader.pg` reads the 18 types the model has, the DWG
  reader's set: DICTIONARY, ACDBDICTIONARYWDFLT, ACDBPLACEHOLDER, DBCOLOR, DICTIONARYVAR, GROUP, IMAGEDEF,
  IMAGEDEF_REACTOR, LAYOUT, MLEADERSTYLE, MLINESTYLE, PDFDEFINITION, PLOTSETTINGS, RASTERVARIABLES, SCALE,
  SORTENTSTABLE, TABLESTYLE and XRECORD. Any other type reads as an unknown object, which is not kept.
- The ACDSDATA section (step 3d): `dxfacdsdatareader.pg` reads its schemas and records into the data storage
  (`datastorage.pg`), and the builder's `buildDataStorage` gives each 3D solid, region and body the ACIS data of its
  record, after the document is built. The DWG reader does the same from its AcDsPrototype_1b section
  (`prototype1breader.pg`), which it skipped before; without it the R2013+ twins would differ by our own omission.
  The document does not keep the storage, as in ACadSharp. Where ours differs:
  - A schema's property ends at the next property's name (2). ACadSharp's reads on to the next 0 or 101, so the second
    property is taken into the first, which gets its type and flags.
  - A column's binary chunks are joined once, not copied whole for each chunk.
  - A data column without data is passed over, where ACadSharp's builder throws.
  - In the DWG: a record whose schema is missing, a value neither inline nor a blob, or a schema with two embedded
    records of one name gives a warning, where ACadSharp's throws and drops the whole storage.
  - ASM's SAB ("ASM BinaryFile", R2018's data storage) is binary (`isBinaryAcis`). ACadSharp knows only ACIS's
    signature, so it takes that SAB for SAT text.

**OBJECTS: where it does not follow ACadSharp** (recorded in `dxfobjectsreader.pg`):
- **TABLECONTENT, TABLEGEOMETRY and CELLSTYLEMAP are read from R2010** (`dxftablecontentreader.pg`) and applied to
  their table and table style (the table content from R2010, below). Before R2010 they read as unknown objects, as in
  the DWG reader. ACadSharp's DXF reader reads only TABLECONTENT, in every version, and runs past its object's end.
  - It reads on through the TABLEGEOMETRY, DATATABLE, DICTIONARY and ACDB_BLOCKREPRESENTATION_DATA objects that follow,
    giving over 3,000 "Unhandled … at readCell/readDataMapValue/…" notifications per file.
  - Its document then lacks those objects. In sample_AC1018 ACadSharp's own reads (the throwaway console) show
    dictionaries 75A, 760, ABE and AC9: present in its DWG document, absent from its DXF one.
  - Its six "Reactor with handle 2750/2761 not found" warnings before R2007 name ABE and AC9.
  - Nothing reads the TableContent itself: ACadSharp's template builds it as an orphan.
- **Types the model lacks read as unknown objects.** ACadSharp reads VISUALSTYLE, MATERIAL, DIMASSOC, the evaluation
  graph, the dynamic block's parameters, grips and actions, SPATIAL_FILTER, WIPEOUTVARIABLES and BLOCKREPRESENTATION
  data. Ours gives a NotImplemented notification per object instead. The dictionary entries, reactors and XRecord
  references that name them are not found.
- **Plot settings checks.** The model's fields are plain, so the reader itself refuses a scale (142, 143) of 0 or
  less and a DPI (78) under 100, with ACadSharp's setter error.

**ACadSharp's field-level defects are fixed** (owner, 2026-12-01: "fix the defects in our code"). Each fix gives the
meaning the DWG twins show; for R12, the R2000 DWG of the same drawing shows it. Each one is recorded at the code, and
the twin checks below hold with no ACadSharp allowance left. The tables fixed theirs from the start (the four below).
- **OBJECTS** (`a1c60f2fd`):
  - A table style's three DXF cell styles are its data, title and header cell styles, in that order. In them, 62 is
    the text colour; 90, 91 and 1 are the value's data type, unit type and format string; 284–289 are the borders'
    visibility. ACadSharp adds the three as unnamed other cell styles, and its map sets the visibility as IsInvisible.
  - A multiline style's 62 after an element's 49 is that element's colour. ACadSharp sets the style's fill colour.
  - An XRecord's 280–289 are bytes, as in the DWG. ACadSharp reads them as shorts.
- **ENTITIES** (`a1c60f2fd`):
  - An attribute's 280 after its tag is the lock flag. ACadSharp lets it overwrite the version.
  - A hatch: the elevation point starts no seed point, the style (75) is read, and a pixel size (47) after the last
    pattern line is kept.
  - An insert's SEQEND is set.
  - The MLEADER and MLEADERSTYLE colours (90–94) are full colour values (`Color.fromCmValue`, shared with the DWG
    reader). `DxfProperty` converts none of them.
  - A text read through the map (a tolerance's) has its caret escapes undone.
  - An MTEXT's background transparency (441) is the DWG's percentage, not an alpha value.
  - A shape's name (2) is kept (`Shape.shapeName`), not looked up as a text style.
- **The DWG reader** (`a1c60f2fd`): a colour-book colour is its DBCOLOR's colour, not ByBlock; an ENC of size 0 keeps
  the transparency ByLayer, not opaque.
- **R12** (`dxfentities.test.ts`, against sample_AC1015's DWG, below):
  - A group of a base subclass is read: an arc's centre (AcDbCircle's), a linear dimension's 13 and 14. ACadSharp
    assigns only through the entity's own subclass, so 9 such groups went unread.
  - A DIMENSION's class is its flags' low four bits, so the diameter with its text moved (131) is read. ACadSharp takes
    the whole value, finds no class and drops it.
  - A POLYLINE and its VERTEXs are in the classes their flags (70) name: a 3D polyline (8 and 32), a polygon mesh (16
    and 64), a polyface mesh (64, and 128 for its vertices and faces). ACadSharp reads every one as 2D.
  - An INSERT's ATTRIBs and SEQEND are its own. ACadSharp puts them in model space or the block.
  - The vertices, SEQENDs and attributes R12 gives no handle keep their templates, so their layer and line type are
    found.
  - A VIEWPORT's view comes from its ACAD MVIEW extended data: target, direction, twist, height, centre, lens, clips,
    snap, grid, circle zoom and status bits.
  - An entity's line type BYBLOCK or BYLAYER, which R12's LTYPE table lacks, is the document's (added when missing).
    ACadSharp warns, and leaves ByLayer for ByBlock too.
  - A DIMSTYLE's DIMBLK (5) is the block's name: the stream types 5 as a handle, so ACadSharp gives "0" for every name
    (`valueAsHandleText`). R12 names AutoCAD's arrowheads without their underscore: "BOXBLANK" is _BOXBLANK.
- **Every version:** a 2D polyline's vertex starts with the polyline's default widths (40, 41), which its own 40 and 41
  replace. AutoCAD writes a vertex's width only where it is not the default; R12's polyline 35B shows it against its
  DWG. ACadSharp leaves a missing width at 0.
- **Step 4, the whole-document check** (`dxfdocument.test.ts`, below), each with the twins' evidence at the code:
  - The DWG header: TDCREATE and TDUPDATE are universal time (the DWG's is the DXF's $TDUCREATE, an hour before its
    local $TDCREATE), so they set $TDUCREATE and $TDUUPDATE too; the local dates keep the same value, as the DWG has
    no other. The R2004+ BS after OBSCOLOR is INTERSECTIONCOLOR, not INTERFERECOLOR: the R2007+ DXFs hold both, 257
    and 1. DIMLTYPE, DIMLTEX1 and DIMLTEX2 are named from their handles, which ACadSharp leaves unresolved.
  - Two DWG sections ACadSharp reads and the port skipped: the template's MEASUREMENT (the twins are English, the
    default Metric) and the summary info's LastSavedBy, which goes into $LASTSAVEDBY as the DXF holds it (ACadSharp
    keeps it in a summary info of its own). The rest of the summary repeats the DWGPROPS XRecord and the dates.
  - The header model: $OBSCOLOR, $OBSLTYPE, $INTERSECTIONDISPLAY and $INTERSECTIONCOLOR are mapped (ACadSharp's map
    lacks them); DIMMZF and DIMALTMZF start at AutoCAD's 100, in the header and the dimension style (no DXF holds
    them, every R2010+ DWG has 100; `dxftables.test.ts` no longer skips them); a date or duration is rounded to the
    millisecond, where ACadSharp truncates and can fall a millisecond short of the DWG's value.
  - A multileader: its text rotation (42) is radians, not degrees: 0.2618, the angle of the text direction, and the
    DWG's. A leader line's path type and line weight start at straight and ByBlock: the DXF writes a line's own only
    where it overrides them, and every R2010+ DWG line holds 1 and -2 (defaults, not its multileader's: the arrow size
    is 0 where the multileader's is 0.18).
  - A table before R2010: a cell's 140 is its text height override and 144 a block cell's scale (ACadSharp reads
    both into a format text height it never uses); 170 its alignment; 177 its override flags' low 16 bits, unsigned;
    from R2007 a 91 all of them (ACadSharp takes it for the rows' count); 289, 285, 286 and 288 its borders'
    visibility. The table's 93 gives it the style override the DWG reader makes. In the DWG, a cell's visibility
    override is no longer inverted (the overridden borders hold 0 and are visible in the R2010+ twins' content), and
    the table's override bits are kept as the DXF's 93–96.
  - A date cell value's bytes (310, after its size 92) are its SYSTEMTIME, as in the DWG: 2024-11-15 in the R2007+
    twins. ACadSharp passes them over. The parse is shared (`cadDateTimeFromSystemTime`).
  - A block's has-attributes bit in the DWG is the DXF's 70 bit 2; ACadSharp reads it and drops it.

**OBJECTS: how it is checked:**
- `dxfreader.test.ts` checks the notifications in families, against the file itself:
  - ACadSharp's own notifications stay an exact, ordered list;
  - each unknown object type is reported once per object of the OBJECTS section;
  - each dictionary entry, reactor and XRecord reference not found is an object of a type the model lacks, or is not
    in the file;
  - the counts are pinned per twin, and the binary DXF gives the ASCII DXF's.
- A notification-by-notification diff against ACadSharp's own run at the pin is explained in full:
  - the TABLECONTENT run-over, as above;
  - the types the model lacks;
  - #1426's two warnings, for the shape files' text styles, which have no name;
  - the extended-data code printed as its number;
  - the defects fixed above, whose warnings ACadSharp gives: R12's dimension 131 (no subtype), its arcs' unhandled
    centres, line type BYBLOCK and arrow "0" not found, and the shape's name looked up as a style;
  - the console's decimal comma.
- `dxfobjects.test.ts`: every object reached from the root dictionary and the extension dictionaries (of the tables
  and their entries, and of the entities and their attributes), paired with the DWG's by path. The AcDsSchemas records
  pair by schema name, as their ids are per save. 1,102 objects pair over the six twins, and the known differences
  are pinned by count:
  - each save's own records (ACAD_XREC_ROUNDTRIP, the DXF's table style cell style map, the DWG's layout and view
    thumbnails, the schema ids, the last saved version's GUIDs, DWGPROPS' times);
  - the DXF's ACDB_RECOMPOSE_DATA, which also names the table style;
  - R2000's DBCOLOR, which has no colour in the DXF;
  - a table style from R2010: its cell styles are the round-trip map's, as the DWG holds them, but the DXF writes no
    table cell style (the DWG's "Table"), in the map or in the older format's rows.
- With OBJECTS read, every entity matches its DWG twin (`dxfentities.test.ts` has no "objects unread" left).

**The whole document: how it is checked** (step 4, `dxfdocument.test.ts`):
- The header, every member (258 per twin). The differences left are pinned by count: each save's own (the
  handle seed, the version's GUID, the update and editing times, the DXF saved a second after the DWG); the DWG's
  universal-only dates; and the format: the DXF header holds CECOLOR as an index only, $DIMBLK names the arrow without
  the block record's underscore, XCLIPFRAME is a bool before R2010, and the DWG has no $ACADMAINTVER (its file
  header's maintenance byte is 15, 104 and 0 where the DXF has 20, 104 and 329).
- The reach: every object the document reaches through any member is one the twin tests compare, or one its owner
  embeds: a block record's BLOCK and ENDBLK, a table's content, a multileader's context data, an image's reactor, an
  R2018 attribute's multiline text, and from R2010 a table's round-trip TABLEGEOMETRY. Those are compared here, leaf
  by leaf (492 over the six twins). What differs is format: an R2000 DWG's index for a true colour, and an
  R2000/R2004 cell's override flags past 16 bits. No R2010+ table differs.
- **The table content from R2010** (owner, 2026-12-01: "You can fix them on-the-fly. But make sure the table-fixes
  will end up on this branch eventually before we squash the pull-request"). Before this, 4,293 leaves of the three
  R2010+ twins' tables differed: cell styles, content formats, margins, merged ranges, geometry and custom data.
  - AutoCAD keeps a table's full content as round-trip data in both formats: the table's extension dictionary holds
    an ACAD_XREC_ROUNDTRIP XRecord whose ACAD_ROUNDTRIP_2008_TABLE_ENTITY names a TABLECONTENT (360) and a
    TABLEGEOMETRY (361). The DXF writes the older format's groups beside it; a table style's cell styles are a
    CELLSTYLEMAP its extension dictionary names (ACAD_ROUNDTRIP_2008_TABLESTYLE_CELLSTYLEMAP), in the DXF only: the
    DWG's table style holds them itself (sample_AC1024's DWG: class CELLSTYLEMAP, 0 instances).
  - The DWG's table holds its own content too, which differs from the round-trip one in two ways: a cell with several
    contents is one anonymous block of them (sample_AC1024's table A35, cell 1,4: two my_block contents and a text
    are `*U25`, two INSERTs of my_block and an MTEXT, as the twin's older-format groups have it), and a cell merged
    into another keeps an empty value content.
  - So both readers read the round-trip objects from R2010 and the table takes the round-trip content, embedded, with
    each cell's first content geometry (`applyRoundTripTables`, `documentbuilder.pg`). The DXF's table style takes
    the map's cell styles in place of its rows. The DWG reader reaches the round-trip objects through the XRecord's
    handles, which ACadSharp does not enqueue.
  - The DXF reader's fixes over ACadSharp's TABLECONTENT reader: each block stops at its END marker or the object's
    end; custom data is kept; a cell style (TABLEFORMAT) is read, where ACadSharp's loop reads none; a content
    format's 90/91 are its property override flags and property flags and 140/144 its scale and text height
    (ACadSharp's map has both pairs the other way round; sample_AC1024's first cell: 90 = 131, 140 = 1.0, 144 = 4.0
    against the DWG's flags 131, scale 1, height 4); a cell's TABLECELL and a content's block are read.
  - The None colour reads as 257 (above), which closes the last 126 differences.

**The typed design for a late class** (step 3b). ACadSharp reads a DIMENSION, POLYLINE or VERTEX into a placeholder and
swaps in each class its groups name, growing the entity's map as the markers come. Our maps are typed by their class, so
the reader first looks ahead over the entity's groups (`mark` and `reset` on the stream reader). Each class marker
counts, and a dimension's rotation (50) makes it linear. Before R13 there are no markers: the flags (70) pick the class,
a dimension's by their low four bits, a polyline's and a vertex's by their bits (`scanLegacyFlags`). Then it reads the
entity into that class. Before R13 a group goes to the class's own subclass, or else to the first base subclass that
has it (`tryAssign`). An entity whose groups name no class is dropped with ACadSharp's warning, its groups unread.

**Where it does not follow ACadSharp**, each recorded at the code:
- A dimension's measurement (42) is read, because the model keeps the file's (`dimension.pg`). ACadSharp computes it and
  passes 42 over.
- A table cell value's object (330) is found. The table's template builds the value's template, which ACadSharp makes
  and drops.
- An entity whose layer, line type or style is not found, or that names none, gets layer 0, ByLayer, or Standard (text
  and dimension styles). The entry is added when the document lacks it. ACadSharp's entity keeps its own default
  objects, and the document swaps them for its entries of those names (`CadObject.updateTable`). Our model's defaults
  are null, so the template does the swap.
- Proxy graphics, an entity's material and book colour, a 3D solid's history, and a viewport's ID and visual style are
  passed over: the model does not keep them.

**Reported as ACadSharp reports them**, with no field lost in the twin checks: a polyface mesh's vertex count (71), a
table's vertical cell margin (41), from R2007 a cell value's buffer (92, 310), and before R13 a TABLE's entry count
(70), a note the R13 path does not give.

**Four ACadSharp defects in the tables**, each found by comparing the twins' DXF with their DWG. Ours read the DXF as
the DWG; ACadSharp's do not:
1. **A DIMSTYLE's omitted groups.** AutoCAD's DXF leaves out every DIMSTYLE group that equals AutoCAD's own (imperial)
   default. In the six twins, 36 records omit groups, and each omitted group has one DWG value. ACadSharp starts the
   record from its model's defaults, so it reads Standard's DIMGAP as 0.625 where the DWG has 0.09, and 14 more groups
   likewise. Ours starts from AutoCAD's (`setDxfOmittedDimensionDefaults`).
2. **A layer's plot style.** ACadSharp's DXF reader sets `PlotStyleName` from 390, but its DWG reader drops the handle.
   Our DWG reader keeps it, and the twins agree.
3. **A line type segment's style (340).** ACadSharp's DXF reader passes over it, so its segments have no style where
   the DWG has Standard or the shape file's.
4. **A block record's preview.** The preview comes as 310 chunks of 127 bytes. ACadSharp's mapper sets the property
   once per chunk, so it keeps only the last: 72 of my_block_v2's 4136 bytes, which the file holds as 33 chunks. Ours
   joins them (`appendBytes`), as ACadSharp's own `readByteEntries` does elsewhere.

**How it is checked** (`dxfreader.test.ts`):
- Hand-made files: the variables it holds and skips, a point, a name left empty, a handle, a duration, a value that
  does not fit (a warning, and reading goes on), the class numbering, and the refused versions.
- Each of the six twins' ASCII DXF: every header variable the header holds is compared with the file's text, over
  1,200 values, and none differ.
- The binary twin reads as the ASCII one, except what each save writes anew: `$VERSIONGUID`, `$HANDSEED`, and the update
  dates and editing times, which differ by the second or two between the saves (2.001 s for R2007).
- The classes match the DWG's, in the same order, except where AutoCAD writes the DXF otherwise:
  - R2000's DXF names the data table class ACDBDATATABLE, as its OBJECTS section does, where the DWG has DATATABLE;
  - from R2004 the DXF leaves out the ACDBPLACEHOLDER and LAYOUT classes;
  - from R2007 it adds a DATATABLE class last, which the DWG does not have.
- The tables (`dxftables.test.ts`):
  - **Hand-made files:** an orphan TABLE, and a DIMSTYLE with omitted groups.
  - **The six twins:** every entry of the nine tables is compared with the DWG's, field by field, 632 entries in all.
    Only these differences are allowed, each inherent to the files:
    - the order in which the DWG reader adds *Model_Space, *Paper_Space, ByBlock and ByLayer;
    - ACAD_SPLINE_DATA, which only the DWGs before AC1027 register;
    - *U17 against my-dynamic-block before AC1024: the DXF names the dynamic block's record by its anonymous name, the
      true one only in its extended data (AcDbDynamicBlockTrueName), which neither ACadSharp nor ours takes as the name;
    - flag 64, which the R2000 and R2004 DWGs set on every entry;
    - DIMMZF and DIMALTMZF, which have no DXF group;
    - true colours, which a DIMSTYLE's DXF keeps as an ACI only;
    - bit 8 of a text segment's flags;
    - a null preview against no bytes;
    - 29 handles that the separate saves numbered differently, and the ENDBLK of the renumbered block *U25.
- The entities (`dxfentities.test.ts`):
  - **The six twins:** every entity of every block record is compared with the DWG's, field by field, with the
    attributes, vertices and SEQENDs it owns: 361 per twin, 2,166 in all. AutoCAD's separate saves renumbered an MTEXT
    and two INSERTs, which pair in order. No ACadSharp allowance is left; each other difference is a known case, and the
    test pins how many there are of each:
    - what AutoCAD's DXF leaves out as a default, read as ACadSharp's own: a dimension's line spacing style (72), a
      leader's arrowhead flag (71), a tolerance's direction (11);
    - what the two files hold otherwise: a disabled gradient's colours, a leader's hook line vertex, an MTEXT column's
      height, the ACIS data (SAT with LF and no date against the DWG's own copy, SAB from R2010), a fit-point spline's
      data, a table's break data from R2010, a wipeout's closing vertex, and a shape (the DXF names it, the DWG numbers
      it in its shape file);
    - each save's own: from R2013 the SAB header in the data storage, the bytes from its asmheader record on the same.
  - **R12:** no DWG before R13 is read, but sample_AC1009 is sample_AC1015's drawing saved as R12, and an entity R12
    has keeps its handle there. So each R12 entity is compared with the R2000 DWG's of the same handle:
    - 224 of the same class field by field, names compared as R12 writes them (upper case, `_` for a space or `@`);
    - the 23 LWPOLYLINEs R12 writes as 2D POLYLINEs, vertex by vertex, the constant width as the vertices' widths;
    - R12's other conversions counted (an MTEXT, hatch, multileader, table, mesh, 3D solid or region as an INSERT of
      an anonymous block, an ellipse as a 3D polyline, an XLINE or RAY as a LINE);
    - the groups R12 does not have, counted: lineweight (370), visibility (60), line type scale (48), a dimension's 3,
      42, 71, 72 and flag 32, a viewport's UCS per viewport and its status bits after R12 (the status bits R12 has must
      match).
    The counts per block record and per class are pinned (every POLYLINE in its class, the 1,090 vertices, a SEQEND per
    polyline and attributed insert). The only warnings left are what the file lacks (block record table, UCS table, root
    dictionary) and its own defects (the shape files' nameless styles, AutoCAD's R14 hatch data with a Y and Z after a
    whole point).
- The twins' notifications are those ACadSharp gives, besides the warnings of the defects fixed above.

**Found while checking:** the DXF writes `$DIMBLK` as BoxBlank, where the DWG points at the block record _BoxBlank and
the DWG reader takes its name. ACadSharp does the same, so the two reads differ there too. It is the same convention as
R12's DIMSTYLE "BOXBLANK" (above), but the header keeps the variable's text, so it stays as written.

**Upstream after the pin:** ACadSharp #1426 (after `4ef6c6a`) passes over a table entry's name (2) when it is empty
or blank, with a warning, and the table names the entry (`unnamed0`, …). At the pin, the name setter throws. Ported
(owner, 2026-12-01), with .NET's white space for "blank"; `dxftables.test.ts` checks it. The rest of the port stays at
the pin.

### 5.5 Our DXF writer (Stage 1, 2026-12-01)

**Shape.** The writer ports ACadSharp's `DxfWriter` and its section writers in the reader's layout: `io/dxf/dxfstreamwriter.pg`
(the ASCII and binary stream writers), `io/writerconfiguration.pg` (`CadWriterConfiguration`, `DxfWriterConfiguration`)
and `io/dxf/dxfwriter.pg` (`writeDxf` and the sections). A value travels as the reader's `DxfValue`, converted to its
group code's type as ACadSharp's `Convert` calls convert an object, so the maps that read a member write it too. Each
stream writer is the inverse of the reader of its kind; the binary widths are the ones our reader reads (a Byte group as
16 bits, a Bool as one byte).

**Batch 1: the stream writers, the configuration, HEADER and CLASSES.** Where ours differs from ACadSharp's:
- **Doubles** are written as Polyglot writes a number on every target (ECMAScript's `Number::toString`): the shortest
  digits that read back to the same value. ACadSharp's `"R"` writes `1E-05` where ours writes `0.00001`, and the two
  builds write the same text. With a decimal precision the value is rounded half away from zero from the double itself;
  ACadSharp rounds its 15-digit text, so a value on a half (2.0005, stored as 2.000499…) can round differently.
- **Line ends** are CR LF on every machine, as AutoCAD writes them; ACadSharp's `StreamWriter` writes the machine's
  newline, LF on Linux.
- **An empty chunk** is one empty line; ACadSharp's `First()` throws.
- **A version before R13** is refused: the sections are written in the R13 layout. ACadSharp writes them under the older
  version's name.
- **A header colour** other than `$CECOLOR` is written as its nearest index too. ACadSharp writes its index, which is -1
  for a true colour, and its reader refuses that.
- **A date the header has not set** (day 0, the model's default) is not written: no reader accepts day 0. ACadSharp's
  header defaults to the time it was made, which a deterministic library cannot.
- **The classes** are the document's own for now. ACadSharp's `UpdateDxfClasses` and `UpdateImageReactors` come with the
  OBJECTS section, which walks the objects they count.

**Evidence** (`dxfwriter.test.ts`): each sample twin's ASCII DXF, read, written as ASCII and as binary with every header
variable, and read back gives the same value for every variable the header does not ignore, and the same classes (number,
names, flags, instance count, zombie, entity), in all six versions. The ignored variables (`$ACADMAINTVER`,
`$LASTSAVEDBY`, …) are read but not written, as ACadSharp's. The stream writers' output is checked group by group, ASCII
and binary.

**Batch 2: TABLES.** `io/dxf/dxfsectionwriter.pg` ports `DxfSectionWriterBase` (an object's common groups, its
extended data, long texts) and adds `writeMap`, which writes an object's members through its class map: the inverse of
the readers' `tryAssignCurrentValue`, in AutoCAD's order of the groups. `io/dxf/dxftableswriter.pg` writes the tables
with it, and the reader's special cases by hand. Where ours differs from ACadSharp's:
- **Every group the reader reads is written.** ACadSharp's writes a viewport's corners, center, snap, grid, direction,
  target, height, aspect ratio and two flags only: no lens length, clipping, twist, view mode, UCS, elevation or
  lighting. A view leaves out its plottable flag.
- **The groups AutoCAD writes from R2007 only** (`sample_AC1018` against `sample_AC1021`) are written from R2007: a
  viewport's lighting, grid, brightness, contrast and ambient colour, a view's plottable flag, a block record's units,
  explodable and scalable flags. ACadSharp writes the block record's in every version, and the others in none.
- **A layer's plot style** (390) is its handle; ACadSharp writes 0. **A table's own extended data** is written
  (AutoCAD's VPORT table has `ACAD DbSaveVer` before R2007); ACadSharp leaves it out.
- **A line type segment's text** (9) is written only for a text segment, as AutoCAD writes it; ACadSharp writes it for
  a shape too.
- **A dimension style's arc length symbol** (90) is written when it is not the default, BeforeDimensionText. ACadSharp
  writes it unless it is AboveDimensionText, so that value reads back as BeforeDimensionText. **Its text background**
  (69, and the colour in the second 70) is written when it is not the default (no fill, ByBlock); ACadSharp writes a 70
  of 0 when there is no fill.
- **A shape file's style** (flag 1) is written with its empty name, as AutoCAD writes it. ACadSharp's name check
  refuses an empty name, so it leaves every shape file out.
- **A layer in the extended data** (1003) is written as the layer's name, which the reader reads. ACadSharp writes its
  handle under 1005, which reads back as a handle record.
- **A CMC colour** (90–94) keeps ByLayer and None (`Color.toCmValue`, the inverse of `fromCmValue`). ACadSharp's
  `0xC1` with the index's low byte reads ByLayer (256) back as ByBlock and None (257) as index 1.
- **An object without an owner** is written with owner 0, as AutoCAD writes a table's; ACadSharp's throws.
- **The reactors and the extended data's handles** are written as held. ACadSharp drops a reactor that is not in the
  document and writes 0 for a handle whose object is not; that needs a map of every object, which the model does not
  keep (document.pg).

**Evidence** (`dxfwriter.test.ts`): each sample twin's ASCII DXF is read, and our TABLES section is spliced into
AutoCAD's file in place of its own. The file then reads to the same document as AutoCAD's: every object reachable from
the document compared with its counterpart (more than 20,000 leaves per drawing), references by handle, numbers to
1e-12 relative, and the same notifications. A control changes one layer's colour and must be found. AutoCAD itself has
not read our files yet (TrueView, PRD §9 item 8).

**Pythagoras** (owner, 2026-12-01) opens the spliced R2000 and R2018 files. It asks for `ltypeshp.shx` and reports
missing external references. Those are the sample's own: AutoCAD's shape file for its complex line types (BATTING),
`test_shape.shx`, two fonts, an image, a PDF underlay, a TIFF and material textures. AutoCAD's file names the same
ones, byte for byte outside TABLES and as the same groups inside it.

Our TABLES section against AutoCAD's, group by group (R2000):
- the same records and values;
- doubles as `0` where AutoCAD writes `0.0`;
- a layer's plot flag (290) always, where AutoCAD writes it only when off;
- every dimension style group, where AutoCAD writes only those that differ from its defaults;
- no viewport 65 and 73, and no block record `{BLKREFS`, which the model does not keep;
- a different table count (70), which is a maximum, not the count.

**Batch 3a: BLOCKS and ENTITIES.** `io/dxf/dxfentitywriter.pg` writes each entity in AutoCAD's own layout, which
`writeLayout` takes from the class maps in the order the six sample twins have. Each subclass's group order was
collected over the 415 entity records of each twin (2,490 in all), version by version. A group AutoCAD leaves out at its default is left
out where the entity holds a new entity's value, which the reader then gives back. The reader's special cases are
written by hand, as in TABLES. Where ours differs from ACadSharp's:
- **The order and the defaults are AutoCAD's.**
  - ACadSharp writes each type in an order of its own, and every group.
  - The common groups come as 67 8 6 62 420 440 60 370 48. The layer is always written. There is no 62 for ByLayer,
    and a true colour is written as its index and its RGB. 67 is written in paper space only.
- **Attributes.** An attribute's version (280, from R2010) comes before its tag, and its lock flag (280, from R2007)
  after its flags. ACadSharp writes neither, and writes a 73 0 that AutoCAD does not.
- **Texts.**
  - A TEXT's vertical alignment (73) follows a second `AcDbText`.
  - The style (7) is left out when it is Standard, which the reader gives a text without one.
- **MTEXT.**
  - The background transparency (441) is the percentage the reader reads, and comes only with a background.
    ACadSharp writes an alpha value, which reads back as another transparency.
  - From R2018 the columns follow `101 Embedded Object`.
- **Dimensions.**
  - The version (280) is written from R2010. The undocumented 73 and the arrow flips (74, 75) are written from R2007.
  - A linear dimension's rotation (50) is written in `AcDbAlignedDimension`, before the empty `AcDbRotatedDimension`.
- **Polylines.**
  - A polyface mesh writes its vertex and face counts (71, 72), which ACadSharp leaves out.
  - A 2D vertex writes its widths only where they differ from its polyline's defaults, which the reader gives it.
  - A face record has no `AcDbVertex`.
  - INSERT and POLYLINE write their attributes or vertices, then the SEQEND, after their own extended data (D9).
- **A viewport** has its ID (69): its place among its layout's viewports. Its frozen layers (331) are written. Its
  R2004 and R2007 groups are written only from those versions.
- **An image or a wipeout** writes its definition (340) and reactor (360) as 0 when it has none.
- **A BLOCK** writes its xref path (1) always, after its name (3), and its comments (4) only when there are some.
- **Shapes are written** by default (D9). The clip boundary is written as held. A leader's hook line flag goes by its
  last segment's direction. A mesh's creases are always written.

**Fixed in the model and the reader**, as the twins showed them:
- **Reactors are added once.** ACadSharp adds a group to its entities' reactors when the file names it there already,
  and writes it twice.
- **Meshes.** A mesh's face list or edge list of 0 has no values after it, and its creases are as many as their own count
  says. ACadSharp reads the group after a count of 0 as a value, and takes as many creases as edges.
- **Gradients.** A gradient colour's RGB (421) is read; ACadSharp keeps the index. The DXF and DWG twins now differ in
  10 fewer gradient colours.
- **Attributes.** An attribute's 72 in its own subclass (R2018) is a flag the model does not keep. ACadSharp takes it for
  the horizontal alignment.
- **Polyface meshes.** A polyface mesh's vertex count (71) is passed over, as its face count is. ACadSharp reports it
  as unhandled.

**Evidence** (`dxfwriter.test.ts`): our TABLES, BLOCKS and ENTITIES sections are spliced into each sample twin's ASCII
DXF. The file reads to the same document, compared as in batch 2, with a line's thickness as the control. It also gives
the same notifications, less those of what is not written:
- the reactors to AutoCAD's DIMASSOC objects (0x521, 0x524, 0x9D0), which the model does not keep;
- the table's 41, which the reader did not read until batch 3c.

A multileader's context data and a table's cells are left out of the comparison until batches 3b and 3c. Group by group,
our entities match AutoCAD's sequences in all six versions, except for four things:
- MULTILEADER and ACAD_TABLE (3b, 3c);
- those reactors;
- a POINT's material (347);
- a viewport's visual style (348).

The model keeps neither of the last two.

**Batch 3b: MULTILEADER.** A multileader's context data (`CONTEXT_DATA{`), its leaders (`LEADER{`) and their lines
(`LEADER_LINE{`) are written in AutoCAD's order. The six twins have one layout per version, the same for all 15
multileaders. Its version gates:
- the version (270), a leader's attachment direction (271), and the context's and the multileader's text attachments
  (271–273) are written from R2010;
- the extension to the text (295) is written from R2013.

ACadSharp writes them in every version. The twins have no block content, block attributes, breaks or line properties.
For those, the order is the DXF reference's. ezdxf's MLEADER export (`MLeaderContext.export_dxf`,
`MultiLeader.export_entity`, read verbatim) has the same order for the column sizes, the arrowhead, the block and the
block attributes. Its block content's own export was not read; its parser takes the same codes (341, 14, 15, 16, 46, 93,
47). The text and the block groups go after 290 and 296, each only for its content, as the DWG holds them. Where ours differs from ACadSharp's:
- **ACadSharp's own values.** ACadSharp writes 1 for a leader's two flags (290, 291) whatever they hold, and the text
  groups for a block's context.
- **What ACadSharp leaves out:**
  - a context's column sizes (144) and block (341, 14, 15, 16, 46, 93, 47);
  - a multileader's arrowhead (342), its block (344) and the block's attributes (330, 177, 44, 302);
  - a leader's breaks (12, 13) and a line's breaks (90, 11, 12);
  - a line's own properties (170, 92, 340, 171, 40, 341, 93). We write them where they are not a new line's. The twins'
    DWG lines hold a new line's values, and their DXF lines have none of these groups. Their order is the DWG's, which
    no DXF sample shows.

The reader reads all of these back, as the DWG reader does. ACadSharp's DXF reader reports each as unhandled, and it
takes a block attribute's 330 for the multileader's owner. The context's block colour gets its DXF code (93), which
ACadSharp has commented out. The arrowheads (94, 345) are passed over, as the DWG reader passes them: the model does not
keep them.

**Evidence** (`dxfwriter.test.ts`):
- The splice test now compares the multileaders' context data too. Each twin's MULTILEADER matches AutoCAD's group
  sequence in all six versions.
- A second test changes two of the R2000 and R2018 twins' multileaders, splices them in, and reads them back to the same
  document with no multileader notification:
  - one gets column sizes, a leader break, two line breaks and a line's own properties;
  - the other gets a block, a block colour, the matrix, an arrowhead and an attribute.
  As a control, the attribute's text and definition are checked directly.

**Polyglot found while writing it:** a statement-form `match` with a `_` arm emitted C# `case _:` (CS0103,
MintPlayer.Polyglot#106), and `for x in set` over a std `Set` passed the checker but compiled on neither target (#107).
Both are fixed in 0.10.11 (§5.3).

**Batch 3c: ACAD_TABLE.** A table is written as AutoCAD writes it in every version:
- the insert (2, 10);
- AcDbTable:
  - the version from R2010 (280), the style (342) and block (343), the direction (11), the value flag (90) and the
    counts (91, 92);
  - the table's overrides (93–96) and their values;
  - the rows' heights (141), the columns' widths (142), and then each cell, row by row.
- A cell:
  - 171–176;
  - its override flags: before R2007, their low 16 bits in 177, signed as AutoCAD writes them (the cast that found
    MintPlayer.Polyglot#108); from R2007, all of them in 91;
  - 178 and 145;
  - a text cell's text before R2007 (1, 2);
  - a block cell's block, scale and attribute count (340, 144, 179);
  - the overrides its flags name (170, 63, 64, 283, 7, 140) and its borders' (right 275/65/285, bottom 276/66/286,
    left 278/68/288, top 279/69/289, a visibility only for an invisible border);
  - from R2007, its value (92 0, 301 CELL_VALUE, 93 90, the value, 94 300 302, 304 ACVALUE_END).

The R2010 TABLECONTENT is an object, written with OBJECTS. Decisions (owner, 2026-12-01: "Keep them"; "Derive the clear
parts, but probably create an issue to track the table progress and problems", #733):
- **The table's overrides are their flags, with their values.** 93–96 were bools, as ACadSharp has them. The twins'
  93 is 0x700018: both margins and the three rows' text heights. A bool cannot write that back, and ACadSharp writes 1
  with no values after it, which AutoCAD would read as flags without values.
  - Before R2010, both readers keep the values in the content's style override:
    - the DWG keeps all of them, those of 94–96 in the row styles' borders;
    - the DXF keeps those the twins hold: 40, 41 and the 140s (ACadSharp reports the 41, and #733 item 6 has the
      others).
  - From R2010 neither reader keeps them. The DWG has none, and the content holds them its own way. The DXF's 93 used
    to stay as the one member where the twins' DWG and DXF differ ("format: table"), so the entities test's exemption
    for it is gone.
  - The writer writes the flags it has values for and reports the rest.
- **The DXF lists the rows' text heights data, title, header, not in the order of their bits.** The DWG reads them in
  bit order: title, header, data. The twins' table 528 has the evidence:
  - its DWG's bit 20 is 0.1425, and bits 21 and 22 are 0.1026;
  - its R2010 content's title row is 0.1425, and so are its title cells' own heights;
  - its DXF's 140s are 0.1026, 0.1425, 0.1026, so the title's is the second.
  The first and third are equal, so their order is taken from the table style, whose DXF and DWG list the rows data,
  title, header (#733 item 7). The DWG and DXF style overrides are now equal in the twins, which the document test
  compares.
- **Merges are ranges in every version.** Before R2010 the builder makes the content's merged ranges from the cells'
  spans (175, 176), as R2010's content holds them. The writer gives each cell its merge (173) and span from the range.
- **A cell of R2010's content takes its older fields from the content.** The twins' tables 528 and A35 hold the same
  cells as older cells in R2007 and as content in R2010, and the derivation follows them:
  - the type: a block content makes a block cell;
  - the flags: a content's data type (0x1) gives 0x40000, its colour (0x20) gives 0x08 and 64, and its text height
    (0x80) gives 0x20 and 140. A block content gives 0x01, with its alignment. Only the contents the older cell holds
    count: A35's block cell, which also has a text, gets 1, not 0x40001;
  - a border that overrides its colour (0x8), line weight (0x2) or visibility (0x10) gives that border's bit of each,
    and its edge (172: 1 top, 2 right, 4 bottom, 8 left);
  - a block's fit (174) and scale (144) come from its content's format where it overrides AutoScale and BlockScale
    (A35's 0x108, auto scale on: AutoCAD writes 174 = 1 and 0.0059638804853486);
  - a block cell gets AutoCAD's empty string value (flags 1), and a cell with no value gets flags 7, as every empty
    cell of the twins has.

  A cell of several contents is written with its first block or value, and reported when writing before R2010.
  AutoCAD makes a block of the cell for that (#733 item 5).
- **Where ours still differs from AutoCAD's from R2010** is listed in #733: 12 of 528's 21 cells and one of A35's.
  Before R2010 the two tables equal AutoCAD's group for group, apart from the proxy graphics and the last digit of
  one insertion point (both recorded above).

**Evidence:**
- **Group by group.** tbldump over both tables in all six twins, AutoCAD's file against ours: before R2010 every cell
  line is equal, and so is the table's header without the proxy graphics. From R2010, 528 differs in 12 cell lines
  and the header's 93, and A35 in the one cell.
- **Read back the same document.** Our sections spliced into each twin read back with no differences in all six
  versions (`dxfwriter.test.ts`), the table's content now compared as well. The 41 is no longer reported, by the
  original or by ours (`dxfreader.test.ts`).
- **Write the file, read it again.** The probe, which writes each twin whole and reads it again, finds no differences
  in all six versions.
- **The R2010 content against the R2007 cells.** The scratch dumps of the cells and of the table and row styles are
  how the derivation was found; they were not committed.

**Batch 4: OBJECTS.** `io/dxf/dxfobjectswriter.pg` writes the section in AutoCAD's order: the root dictionary, then the
extension dictionaries and image reactors in the order the earlier sections meet them, then each dictionary's entries
after it (breadth first, as the twins have it). Before the sections, `io/writerupdates.pg` gives the classes to write
and the images' reactors (ACadSharp's `UpdateDxfClasses` and `UpdateImageReactors`). Decisions, each a departure from
ACadSharp recorded at the code:
- **Each object in AutoCAD's layout and version rules**, as the six twins have them:
  - a book colour's 62, 420 and 430 from R2004; a plot setting's 76–78 from R2004;
  - a multileader style's 179 and 271–273 from R2010, its 298 from R2013 (ACadSharp writes them in every version);
  - a table style's 280 from R2010, each row's 90, 91 and 1 from R2007 (ACadSharp writes 90 and 91 as the row's style
    type and class, and no 1);
  - a dictionary's 280 only when it owns its entries hard (ACadSharp writes it always);
  - an image definition's default pixel size (11) and a layout's UCS (345, 346), which ACadSharp leaves out;
  - a multiline style element's line type only when it has one (ACadSharp's throws for none);
  - a table style row's text colour (62) from its text colour, not its content format's colour, and its borders'
    visibility (284–289) as 1 for visible, not their invisibility.
- **An empty dictionary is written**, as AutoCAD writes it (sample_AC1032's E6). ACadSharp leaves it out of its owner,
  and the ACAD_MATERIAL dictionary too.
- **A dictionary keeps the keys its entries were added under** (`CadDictionary`). ACadSharp's readers add each entry
  under the object's own name, so the twins' scales A0, A1, … came back as 1:1, …, and STANDARD under Standard as
  STANDARD. The DXF and DWG builders now add each entry under the file's key.
- **The classes are copies, counted from what the writers write.** `updatedDxfClasses` leaves the document's classes as
  they are. Each copy keeps AutoCAD's names and flags, is numbered from 500 in order, and counts the objects written
  under its name. ACadSharp updates the document's own and counts a map of every object, which the model does not keep.
  A class the drawing lacks is added with AutoCAD's proxy flags and application names (0 for ACDBDICTIONARYWDFLT, 2175
  for IMAGE and WIPEOUT, ACDB_MLEADER_CLASS, ACDB_MLEADERSTYLE_CLASS); LAYOUT and ACDBPLACEHOLDER only before R2004,
  where the twins have them as classes.
- **An image gets a reactor only when it has none**, with the header's next handle. ACadSharp makes every image's anew
  at each write, so a drawing read and written back changed its handles.
- **The R2010 table objects are written** (`io/dxf/dxftablecontentwriter.pg`, the inverse of their reader): a table's
  TABLECONTENT and TABLEGEOMETRY, which its ACAD_XREC_ROUNDTRIP record names, and a table style's CELLSTYLEMAP.
  ACadSharp writes none of them, so its round-trip record names objects its file does not have. They come after the
  objects met before the record, under the handles it writes and with the record as their owner (sample_AC1024's 747
  and 748 under 1311). The table's content keeps no handle of its own, so the record's is used.
- **A cell style keeps its own override flags apart from its content format's** (`TableCellStyle`
  `cellPropertyOverrideFlags`, a TABLEFORMAT's 91, the DWG cell style's first flags). ACadSharp's cell style extends its
  content format and has one field for both, so both readers overwrote the style's flags with the format's
  (sample_AC1024's first cell: 408576 against 0). This was the cause #733 items 1 and 2 name; deriving the table's
  overrides from it is still open there.
- **A new document has no root dictionary yet**, so its OBJECTS section is empty and reading it back reports the
  missing root dictionary, as before. A new document has no default entries at all (`document.pg`; ACadSharp creates
  layer 0, the Standard styles, the root dictionary and the rest). Exporting a drawing made in Mercator needs them,
  so they come with the export (Stage 2, D9).

**Evidence:**
- **Read back the same document.** Each twin with our TABLES, BLOCKS, ENTITIES and OBJECTS spliced in reads back with
  no differences in all six versions (`dxfwriter.test.ts`). Reading ours reports nothing that reading AutoCAD's file
  does not; what it no longer reports is the objects the model does not keep (69–70 unknown objects per twin, the
  dictionary entries that name them, and the reactors to them). Before the R2010 table objects were written, the
  R2010 to R2018 twins had 1479 differences each, all in the tables' round-trip content.
- **Group by group.** Against AutoCAD's own, each R2010+ twin's TABLEGEOMETRY and CELLSTYLEMAP are equal group for
  group (626 and 323 groups). TABLECONTENT is equal but for one cell of A35: AutoCAD's TABLECELL sets its flag and
  names the block it makes for a cell of several contents (1318), which the model does not keep (#733 item 5).
- **The classes.** Written whole, each twin's classes are AutoCAD's in its order, each counting the objects of its name
  in the written file (R2000 has no count); no twin needs a class added.

**ACDSDATA.** `io/dxf/dxfacdsdatawriter.pg` writes the data storage from R2013, when some entity has ACIS data. The
document keeps no data storage, so the section is made from the block records' 3D solids, regions and bodies, as
ACadSharp's `CreateDataStorage` makes it. Decisions, each a departure from ACadSharp recorded at the code:
- **The schemas are AutoCAD's.** The thumbnails' schema is 0 and the ACIS data's 1, then the four attribute schemas
  2 to 5. Each data schema has its four attribute records (101 ACDSRECORD: treated as object data and legacy, naming
  the schema in 95; indexable and handle, naming the ID property in 1), and the handle attribute's schema has flags 1
  and 284 1. ACadSharp numbers the ACIS data's schema 5, after the attribute schemas, and writes no attribute records:
  its writer throws for one.
- **The records come in the order of the block records' entities.** AutoCAD's twins have them in an order the model
  does not keep (D65, D6A, D69, where the entities come D65, D69, D6A). The reader keys them by handle.
- **The thumbnails' records are not written.** The model does not keep them (sample_AC1032's, of handle 22).

**Evidence:**
- **Group by group.** In the R2013 and R2018 twins, our schemas equal AutoCAD's (93 groups), and each solid's and
  region's record equals AutoCAD's record of its handle (`dxfwriter.test.ts`).
- **Read back the same document.** The splice test now splices ACDSDATA as well in those two twins, and finds no
  differences: the three geometries' ACIS data read back from our section.
- **Left out where it does not belong.** A new document has no ACIS data, so no section in R2010 or R2018; the R2010
  twin, whose solids hold their data in the entity, gets none either.

**Step 5: each twin written whole.** Each of the six twins, written whole in ASCII and in binary with every header
variable, reads back to the same document (`dxfwriter.test.ts`): no differences, and no notification that reading
AutoCAD's file does not give as well. Three things differ by design, and the test puts them back before comparing:
- $ACADMAINTVER and $LASTSAVEDBY are the saving program's own. They are ignored members, as ACadSharp's, so they are
  not written; a file read back says it was last saved by Mercator.
- The classes count what is written (Batch 4). AutoCAD's counts differ from its own DXF's objects: the twins' second
  class says 28, 26 and 25 (R2004, R2007, R2010+) where the file holds 14, 12 and 11.

With the default configuration, the header variables outside ACadSharp's default set are not written (ACadSharp's
`DxfWriterConfiguration.Variables`), so a file read back has their defaults: 41 of sample_AC1015's, from the
dimension variables to the drawing's extents.

### 5.6 Our DWG writer (Stage 1, 2026-12-02)

Ported from ACadSharp's `IO/DWG` writers @4ef6c6a in batches, each checked by reading back with our DWG reader:
W1 the bit writers, W2 the file headers and sections, W3 the tables and objects, W4 the entities, W5 each twin written
whole.

**Batch W1: the bit writers** (`io/dwg/bitwriter.pg`): `DwgStreamWriterBase`, the AC12 to AC24 writers and the two
merged writers. A merged writer is the main writer holding a handle writer and, from R2007, a text writer; its
`writeSpearShift` joins them as ACadSharp's do. Every code round-trips through our reader in each version
(`bitwriter.test.ts`). Where ours departs, with the evidence:
- **The colour methods.** AutoCAD writes ByLayer 0xC0, ByBlock 0xC1000000, an RGB 0xC2, an index 0xC3 with the index,
  None 0xC8. The DWG twins hold exactly these (a probe of `Color.fromCmValue` over sample_AC1018 to AC1032: 0xC3 with
  1, 4, 6, 7, 0x0A, 0x3F, 0x41, 0x50 and 0xA5, never 0xC1 with an index), and so do the DXF twins' CMC groups (102
  values 0xC1000000, 12 values 0xC3000007, none other). `Color.toCmValue` wrote every index under 0xC1, as ACadSharp's
  DXF writer does; it now writes AutoCAD's, which fixes the DXF writer's 90–94 groups too. ACadSharp's DWG writer puts
  ByBlock and None under 0xC3, which reads back as index 0 and index 1.
- **The entity colour (ENC).** The twins' flags carry an index with a true colour (0x80C1, 0x8052, 0x80E6, 0xA056) and
  a book colour is 0xC000 with an index and no RGB after it (0xC02A, 18 bits in all). ACadSharp writes a true colour
  without an index and a book colour's RGB, which its reader does not read. Ours writes the colour's index as the DXF
  writer's 62: AutoCAD's nearest palette entry (§5.3, "The ACI palette").
- **A bit double with a default** writes the value's bytes. ACadSharp's writes the default's, so a value that differs
  from its default reads back as the default.
- **A text (TU) before R2007** is a raw short byte count, the code page's DWG index and the bytes, as both readers read
  it. ACadSharp's writer puts the count plus one, the bytes and a 0, one byte off from its own reader.
- **A bit long long of 8 bytes** (any negative value) throws, as its 3-bit count holds 0 to 7. ACadSharp's writes the
  count 0 and the 8 bytes after it, which shifts every value that follows.
- **The default code page** is Windows-1252, a new drawing's $DWGCODEPAGE (ANSI_1252).

**Batch W2a: the compressor and the file containers** (`io/dwg/lz77ac18.pg`, `io/dwg/filewriter.pg`). R2007 is not
written: its container is the one S4 found ACadSharp's files fail in, and D9 does not offer it, so its LZ77 variant,
Reed-Solomon coding and check data are not ported. R14 is not written either (D9 offers R2000 and later). The tests
(`lz77ac18.test.ts`, `filewriter.test.ts`) check every CRC and page checksum with a checker that first passes on
AutoCAD's own twins (R2000, R2004, R2010, R2013, R2018), and the writer reproduces the R2004 twin's summary info page
byte for byte. Where ours departs from ACadSharp, after the twins:
- **Section ids.** AutoCAD numbers the R2004+ sections Header 1, AuxHeader 2, Classes 3, Handles 4, Template 5,
  ObjFreeSpace 6, AcDbObjects 7, RevHistory 8, SummaryInfo 9, Preview 10, AppInfo 11, AppInfoHistory 12 and
  AcDsPrototype_1b 13, each page's header repeats its section's id, and the section map lists an empty section 0
  first, then the sections from the highest id. ACadSharp numbers every section 0 and lists no empty section.
- **Page order.** AutoCAD's pages run SummaryInfo, Preview, AppInfo, AppInfoHistory, AcDsPrototype_1b, RevHistory,
  AcDbObjects, ObjFreeSpace, Template, Handles, Classes, AuxHeader, Header; the writer takes the order from its caller.
- **Stored sections in one page.** AutoCAD stores the summary info, app info and preview uncompressed in one page,
  sized to 0x80 (63 and 76 bytes in 128; 718 in 768) and the preview to 0x400 (13343 in 14336, 1548 in 2048).
  ACadSharp cuts the summary info and app info into pages of 0x100 and 0x80, and sizes the preview by
  `(length % 0x400) * 0x400 + 0x400`, which is too small for a preview of 2048 bytes.
- **The section page amount** in the metadata counts every page the page map lists, the two system pages included.
  ACadSharp counts the data pages and the section map. *Corrected 2026-12-02 (§5.8):* this entry first read AutoCAD's
  56 as the data pages of 58. The twins' page ids run to 58, but 55 and 56 are unused, so the map lists 56 pages,
  system pages and all.
- **The page map's own size** is the size it reserves and pads to, a multiple of 32 bytes (AutoCAD reserves 2208);
  ACadSharp records the padded size of its entries, which can be shorter than the page it writes.
- **No FileDepList.** None of the twins has one; ACadSharp writes an empty one, and leaves it out of R2007 because "it
  breaks the files".
- **A whole input of 1 to 3 bytes** is compressed as the literal run the decompressor reads from a first opcode above
  0x11; ACadSharp's compressor writes those bytes without a count.
- **R2000's ObjFreeSpace** is left out, as in AutoCAD's twin (its record at 0, size 0).

**Batch W2b: the sections** (`io/dwg/headerwriter.pg`, `io/dwg/sectionwriters.pg`, `io/dwg/prototype1bwriter.pg`).
Each is read back by our readers, and compared with AutoCAD's own section in the twins (sample_AC1015 to AC1032)
wherever the content is the drawing's (`headerwriter.test.ts`, `sectionwriters.test.ts`, `prototype1bwriter.test.ts`).
Every twin's header reads back to the same header, member for member, and the same handles; the object map comes out
as AutoCAD's byte for byte in all five twins; the classes do up to the last byte's unused bits; the R2004+ summary info
and the template do byte for byte. Where ours departs from ACadSharp, with the evidence:
- **A text (TV) before R2007** counts its bytes with a terminating 0 and ends with it: the twins' header texts take 26
  bits for "m" (BS 2, 'm', 0), and every GUID and "." likewise. ACadSharp's counts characters and writes no 0.
- **The header's unknowns** are AutoCAD's, as a trace of both sections through our reader shows: the BL after the four
  texts is 0 in every twin (ACadSharp 24); from R2007 the BL, BL, BD after CAMERADISPLAY are 0, 10, 1.0 and the RC and
  B after LIGHTGLYPHDISPLAY are 1 and 1 (ACadSharp 0, 0, 0.0 and 0x30, 0).
- **The R2013+ handle after the dimension variables** is 0, as the R2013 and R2018 twins have it. ACadSharp's reader
  stores it over the visual style dictionary's handle, which loses that one; our reader now drops it.
- **The header's tail from R2007** keeps ACadSharp's four BS -1, BL 0, BL 0, B 0. AutoCAD's tail is not that shape and
  differs between twins (1, 180, -28662, -32693 when read so in R2010), and the readers skip it.
- **The maintenance version** of the extra RL comes from the caller (the file header's), as the readers take it; the
  model's `$ACADMAINTVER` is not the DWG's.
- **CMATERIAL, INTERFEREOBJVS and INTERFEREVPVS** are found by name (the material ByLayer, the visual styles Realistic
  and Wireframe); the model keeps neither materials nor visual styles, so they are 0 in an R2007+ drawing for now.
  W3 decides whether the object writer writes those objects (they are AutoCAD's 0x96, 0xA3, 0xA0 in the R2010+ twins).
- **The classes from R2007** start with the R2004 fields (BS the largest class number, RC 0, RC 0, B 1), as the twins
  have them (BS 549 in R2010 and R2018). ACadSharp's reader reads a BL and a B there, the same 35 bits only while the
  largest number is above 255; ours now reads the R2004 fields. A class whose DWG version is unknown (from a DXF) has
  version 0, as one of AutoCAD's classes has; ACadSharp writes the enum's -1.
- **The last byte's unused bits** are 0 in ours and 1 in AutoCAD's (the R2000 classes end 0x03 for our 0x02, the
  R2010+ 0x7F for 0x40). The readers skip them, and the merged writer writes over padding, so ours stay 0.
- **The object map's blocks** hold 2032 bytes after their size, as AutoCAD's do (the first block's size is 0x07F2 in
  the R2000 twin); ACadSharp's hold 2030.
- **The summary info** takes its strings from the DWGPROPS XRecord (title 2, subject 3, author 4, keywords 7,
  comments 6, revision 9, hyperlink base the second 1, custom properties 300–309) and LASTSAVEDBY, and its editing time
  from TDINDWG (AutoCAD's 34767000 ms in both). ACadSharp writes its own summary info object and an editing time of 0.
  Before R2007 a string counts its bytes with the terminator, as the R2004 twin's do.
- **The app info's strings** are UTF-16 with a count of characters in every version, as the R2004 twin's are;
  ACadSharp's R2004 strings count UTF-16 bytes and end in one 0. It names Mercator, never AutoCAD's "Trusted DWG".
- **The template from R2007** has an empty UTF-16 description with its terminator (count 1, 00 00), as the R2010+
  twins have; ACadSharp writes a count of 0.
- **The object free space from R2010** is AutoCAD's 89 bytes (an Int64 0 and the object count, the date, the four
  values as 128-bit numbers, no objects' offset); ACadSharp writes R2004's 53 bytes in every version.
- **The data storage** (AcDsPrototype_1b, R2013+) has AutoCAD's schemas as its DWG numbers them: the thumbnails' 0,
  the attribute schemas 1 to 4, the ACIS data's 5 (the DXF numbers it 1), with the attribute instances AutoCAD's
  twins hold (the data schemas' treated-as-object-data and legacy, their ID's indexed property and handle attribute;
  the handle attribute a byte with flags 8 and one value 0). ACadSharp writes the schemas of a data storage the
  document keeps, which ours does not, so the section is made from the entities as ACDSDATA is. AutoCAD's own store is
  incremental (previous saves, free space, 658 segments); ours is ACadSharp's compact one, with AutoCAD's file header
  values 0x10080 and 8 (ACadSharp 0x80 and 2). Data past 256 KiB goes to a blob segment, which the reader joins.
- **Not written:** the file dependency list (none of the twins has one), the app info history and a preview image (the
  preview section has no image).

**Batch W3: the tables and objects** (`io/dwg/objectwriter.pg`): the control objects and their entries, each block's
BLOCK and ENDBLK, and every object the model keeps, in ACadSharp's order; the entities are W4's. Each twin's stream
reads back through our object reader to the same document, entities aside (`objectwriter.test.ts`), and its objects
are compared with AutoCAD's in the twin, data bits (the R2000–R2007 size RL aside) and absolute handles. Identical:
314 of 327 objects in R2000, 284 of 311 in R2004, 239 of 288 in R2007, 241 of 287 in R2010, 227 of 277 in R2013,
218 of 268 in R2018. Every other one differs for a reason the test lists by handle:
- **What the model does not keep:** the control objects' null entries (BLOCK_CONTROL, LTYPE_CONTROL, VIEW_CONTROL);
  the handles the DIMSTYLE control lists after its undocumented RC, which AutoCAD sets to their count (4 in the
  twins: custom_dim_style, custom_style_ltypes, Standard, Annotative, not ISO-25 or Beschriftung; their meaning is
  unknown, so ours writes 0 as ACadSharp does); a block header's inserts that no block holds (my_block lists 10, 6
  of them in no block); the dictionary entries of the types not written; R2000's three VP_ENT_HDR entries; a layer's
  colour book names (its CMC flags 3 and the two names, which the reader drops); from R2007 the layers' material
  handle and the view's and *Active viewport's visual style; from R2013 the data store bit that AutoCAD sets on the
  layouts and the named view (their thumbnails, AcDb_Thumbnail_Schema records, which the model does not keep).
- ~~**The index of a true colour** in a BLOCK's or ENDBLK's ENC: AutoCAD writes 193 for (155, 66, 236), ours 2.~~
  Fixed in W4a: those metrics searched ACadSharp's palette; over AutoCAD's own table the Euclidean nearest is 193
  (§5.3, "The ACI palette").
- **Materials and visual styles are not written**, as the DXF writer does not write them, so the R2007+ header's
  CMATERIAL, INTERFEREOBJVS and INTERFEREVPVS stay 0 (W2b). S4's conformance check with TrueView and ODA decides
  whether AutoCAD needs them.

Where ours departs from ACadSharp, each found at the twins (the objects now match AutoCAD's):
- **A layer's frozen flag** sets bit 1 only; ACadSharp's sets bit 4 (frozen in new viewports) with it.
- **A layout** writes its maximum limits (ACadSharp's the minimum twice), the paper space block's viewports, and both
  its UCS and base UCS (ACadSharp's one of the two, by the orthographic type). The model layout's last active viewport
  is the *Active VPORT, handle 148 in every twin (ACadSharp's 0): the model's `lastActiveViewport` is an entity.
- **A block header** writes its preview and every insert of the block in any block; ACadSharp's writes no preview and
  only model space's inserts. An anonymous block whose name has no * (my-dynamic-block, R2000 to R2007) is written as
  *U, as AutoCAD's text holds; ACadSharp's writes its first two characters.
- **A string in an XRecord or the extended data from R2007** is the count of characters and the UTF-16 characters, as
  AutoCAD writes them (the R2007 twin's XRecords #421, #773, #774 and #3337 were 16 bits per string longer);
  ACadSharp's counts one more and adds a terminator.
- **A DBCOLOR from R2004** writes the index 0 before its RGB, as AutoCAD does; ACadSharp's the approximate index.
- **A view's R2007+ ambient colour** is AutoCAD's RGB 51, 51, 51 (CMC 0xC2333333); ACadSharp's is index 250.
- **A table style's second BL after its description** (R2010+) is 101 in every twin; ACadSharp's writes 0.
- **The plot view** of a layout or plot settings (R2004+) is the view its plot view name names; an XRecord's handles
  are the ones it holds (ACadSharp's writes 0 for an object it does not find).
- **Our reader's UCS icon** (a VPORT's two bits, on and at the origin) is now the two bits, as DXF 74 holds them.
  It kept its default (on at the origin) when both were clear, and read the origin bit alone as on at the origin, as
  ACadSharp's reader does. The twins hold only 3, so the test writes and reads back all four values.

**Batch W4a: the entities** (`io/dwg/objectwriter.pg`, 2026-12-02): LINE, POINT, ARC, CIRCLE, ELLIPSE, SPLINE, SOLID,
3DFACE, RAY, XLINE, the 2D and 3D polylines, polyface and polygon meshes with their vertices and faces, LWPOLYLINE,
TEXT, ATTRIB, ATTDEF, MTEXT, INSERT, SEQEND, the seven dimensions, LEADER, TOLERANCE, SHAPE and MLINE. An insert's
attributes and a polyline's vertices follow their owner, linked to each other before R2004, then their SEQEND. W4b's
types (VIEWPORT, HATCH, IMAGE, WIPEOUT, PDFUNDERLAY, MESH, REGION, 3DSOLID, BODY, MULTILEADER, ACAD_TABLE) notify
"not written", and nothing names them: a block header's owned list (before R2004 its first and last) and the R2000
links between entities skip them, so a reader never follows a handle the file lacks. Each twin reads back to the same
document but for W4b's entities (`objectwriter.test.ts`), and its objects match AutoCAD's: identical 612 of 702 in
R2000, 610 of 676 in R2004, 558 of 651 in R2007, 558 of 650 in R2010, 544 of 640 in R2013, 527 of 625 in R2018. Every
other one differs for a reason the test lists by handle (each block header and R2000 neighbour of a W4b entity is
computed):
- **What the model does not keep**, decided before W4 (§5.4: an entity's material and book colour are passed over):
  - an entity's reactors to its DIMASSOC objects (three dimensions, #1311, #1314 and #2510, and the circles and the line
    they measure, #1309, #1310 and #2509), 8 bits each;
  - from R2007 an entity's material (the POINT #664 and the four "Materials" circles #3584–#3587, which hold 347 in the
    DXF twins), 2 bits and a handle;
  - CIRCLE #2463's book colour (R2004+), whose ENC AutoCAD writes as 0xC000 with the DBCOLOR's handle: ours writes
    the DBCOLOR's true colour;
  - the extension dictionaries' entries of types not written: DIMASSOC, ACDB_BLOCKREPRESENTATION_DATA, SPATIAL_FILTER,
    and from R2010 ACDB_TEXTOBJECTCONTEXTDATA_CLASS (#965, #1882, annotative text).
- **An MTEXT's extents** (36 per twin): AutoCAD writes the text's height and width, ours 0 (128 bits shorter, 256 from
  R2018, whose context holds a second pair). The model does not keep them, as the DXF writer leaves out 42 and 43
  (§5.5). Whether AutoCAD accepts 0 there is for S4's conformance check (TrueView); our reader and the twins' read-back
  do.
- **An R2018 multiline attribute's MTEXT** (ATTDEF #1942, ATTRIB #1949): AutoCAD gives its line type and material as
  handles to the ByLayer entries (flags 3 with handle 21, flags 3 with material 150); ours ByLayer by its flags, the
  same line type, and no material. The ATTRIB's MTEXT extents differ as above; AutoCAD's ATTDEF has none.

Where ours departs from ACadSharp, found at the twins:
- **A SPLINE from R2013** stores the scenario 1, as all three of the R2013+ twins' splines do: 1075 with control points,
  1076 and 434 with fit data only (flags1 9, knot parameter 2). The flags and knot parameterization say which data
  follow, as both readers take them. ACadSharp's writer stores 2 for fit data, and sets `UseKnotParameter` and
  `MethodFitPoints` on the spline's own flags while it writes.
- **A true colour's index** is AutoCAD's (§5.3, "The ACI palette"), the change that made the twins' BLOCK and ENDBLK
  identical.
- **A SHAPE is written**, as the DXF writer does by default (D9, `CadWriterConfiguration.writeShapes`); ACadSharp's
  skips shapes unless `WriteShapes` is set (its default false). The object writer takes no configuration yet: W5 passes
  it, and `writeShapes` false leaves shapes out as W4b's types are.
- An entity the writer does not write is left out of its block's lists and links, as ACadSharp's
  `_blockCompatibleEntities` does for the types it does not support.

**Batch W4b: the remaining entities** (`io/dwg/objectwriter.pg`, 2026-12-02): VIEWPORT, HATCH, IMAGE and WIPEOUT
(with the image's IMAGEDEF_REACTOR), PDFUNDERLAY, MESH, REGION, 3DSOLID, BODY, MULTILEADER and ACAD_TABLE, with a
table's round-trip TABLECONTENT and TABLEGEOMETRY from R2010. Every entity type the model has is now written; an unknown
entity is not, and nothing names it. Each twin reads back to the same document (`objectwriter.test.ts`; from R2013 but
for the ACIS data, which live in the data storage section, W5's to read back). Its objects match AutoCAD's: identical
692 of 777 in R2000, 663 of 747 in R2004, 593 of 712 in R2007, 594 of 713 in R2010, 580 of 703 in R2013, 563 of 688 in
R2018. The test lists every other one by handle with its reason. The new types against the twins:
- **HATCH**: all 8 identical in every twin.
- **VIEWPORT**: identical in R2004 (6 of 6). R2000's #615 and #619 differ only by their VP_ENT_HDR handles (3655, 3656),
  which no document keeps. From R2007 all six differ only by their visual style handle (159), which the model does not
  keep.
- **REGION #3433, 3DSOLID #3429 and #3434**: identical in every twin once the model keeps the wireframe's isolines
  (below). From R2007 the solids differ only by their history handles (3430, 3435). Up to R2010 the ACIS data are
  SAT, version 1, in blocks of 4096 bytes, as AutoCAD writes them.
- **MESH #835 and #896, WIPEOUT #1101, IMAGE #2246, PDFUNDERLAY #3335 and the 15 MULTILEADERs**: identical in data and
  handles once AutoCAD's stored graphics are taken out. Those are the graphics-present bit after the extended data, a
  size (an RL before R2010, a BLL from R2010) and the bytes: in R2000 MESH 76128 and 73824 bits, IMAGE and WIPEOUT
  1152, PDFUNDERLAY 96, multileaders #2842, #1976 and #2843 5024, 6272 and 7488. The model keeps no graphics, and the
  writer writes the bit clear, as ACadSharp's does. The image's IMAGEDEF_REACTOR follows it, identical. A
  multileader's arrowhead count before R2010 is 0, as AutoCAD's.
- **ACAD_TABLE before R2010** (R2000, R2004, R2007): both tables (#1320, the DXF's 528; #2613, A35) are identical once
  their graphics are taken out (32384 and 44512 bits in R2000). That includes the older format's cells and the table's
  overrides with their values (528's 0x700018: both margins and the three rows' text heights), which ACadSharp's writer
  leaves out. The round-trip objects (TABLECONTENT, TABLEGEOMETRY, and in R2000 and R2004 the ones after the record's
  ACAD_ROUNDTRIP_PRE2007_TABLECELL group) are not read before R2010 (§5.5), so they are not written; the table's
  ACAD_XREC_ROUNDTRIP record still names them (an XRecord's handles are the ones it holds, W3). Whether AutoCAD minds
  that is for W5's check (TrueView, Pythagoras). ACadSharp's XRecord writer writes 0 for a handle whose object it has
  not read.
- **ACAD_TABLE from R2010**: both TABLEGEOMETRY objects are identical in each twin, and so is 528's TABLECONTENT. A35's
  differs at cell (1, 4) only, as the DXF's does (§5.5, batch 4): AutoCAD's sets the cell's flag and names the block it
  makes of the cell's two blocks and text (#3742, `*U25`), which the model does not keep (#733 item 5).
  - The table's own content (inline in the entity) is AutoCAD's second copy, and the model keeps the round-trip one
    (§5.5). Written from AutoCAD's own content instead (the probe turns off `applyRoundTripTables`), 528 is AutoCAD's
    bit for bit and handle for handle but for its graphics, and A35 differs only from cell (1, 4) on. So the writer
    is right, and two differences come from the model:
    - 528's five cells merged into (4, 0) keep an empty value content in AutoCAD's own copy (value flags 7, format text
      height 0.18), where the round-trip content has none. Both tables' merged title cells have none in either copy, so
      this is the cells' history; one sample cannot give a rule.
    - A35's cell (1, 4), #733 item 5.
  - **Each cell of the own content holds its geometry** behind a flag. ACadSharp's writer writes the flag 0, and its
    reader reads the rest into unknowns. The flag is 1, then the cell's TABLEGEOMETRY entry: its flags, width, height
    and contents' count, a handle, and its first content's geometry. In both tables every cell's equals its
    TABLEGEOMETRY cell's, but A35's (1, 4) (flags 4, three contents in the round-trip copy, one block in the own). The
    writer writes it from the round-trip TABLEGEOMETRY when that has the content's shape, else the flag 0.
  - **The BS after the content is kept** (`TableEntity.unknownFlags`, default 38). The ODA's specification calls it
    "BS Unknown (default 38)", and ACadSharp reads it and drops it, and writes 38. AutoCAD's twins hold 22 in 528 and
    6 in A35 (R2010, R2013, R2018). It is not the value flag (DXF 90), as it first looked from 528: both tables' DXF
    90 is 22, and so is both tables' value flag in the older twins' DWGs. A35's 6 disproved it (`objectreader.test.ts`,
    "value flag 6 != 22"). The DXF does not hold it, so `dxfentities.test.ts` lists it with the value flag, which an
    R2010+ DWG does not hold, and the break row ranges ('format: table' 12 → 18). Written back as read, 528's table is
    AutoCAD's bit for bit but for its graphics (from AutoCAD's own content, above).
  - **A region's or solid's isolines** have no DXF group, like the DWG's point: `dxfentities.test.ts` lists them under
    'format: acis' (30 → 48: the three, in six twins).

Where ours departs from ACadSharp (W4b), each at the twins:
- **A VIEWPORT** writes its style sheet and its named and base UCS; ACadSharp's writes "" and null handles.
- **ACIS data** go out as they are: SAT as version 1 (mirrored, in 4096-byte blocks), SAB as version 2. ACadSharp's
  writes version 2 from R2004 whatever the data, where AutoCAD's twins hold SAT up to R2010.
- **A region's or solid's wireframe**: ACadSharp's reader reads the isolines count as the wires' count again and drops
  it, so its writer writes no wireframe for the twins' regions and solids, which hold a point and 4 isolines and no
  wires. The model keeps the isolines (`ModelerGeometry.isolines`), and a point or isolines make a wireframe.
- **ACAD_TABLE**: the unknown BS and the cells' geometry, above. A block content names its block (ACadSharp's a null
  handle). The round-trip TABLECONTENT and TABLEGEOMETRY are written under the handles their record names, with the
  record as their owner, as the DXF writer writes them. ACadSharp's writes neither, and its record names them by 0 when
  it has not read them. Before R2010 the table's overrides go out with their values, and a border visibility override
  is 1 for an invisible border, as the reader keeps it. ACadSharp's writes the title's suppression only and inverts the
  visibility.

**Batch W5: the whole file** (`io/dwg/dwgwriter.pg`, 2026-12-02): `writeDwg(document, configuration)` gives the file
and the notifications, as `writeDxf` does. It runs `CadWriterBase`'s updates (the image reactors, the classes of what
is written) and writes each section with W2b's writers and the objects with W3/W4's. W2a's containers then lay the
sections out: R2000 back to back, R2004+ in AutoCAD's page order. The summary info, preview and app info are stored,
the rest compressed, as in the twins (their section maps: compressed code 1 for those three, 2 for the others,
AcDsPrototype_1b included). The object writer now takes the configuration.

Each twin it writes (R2000, R2004, R2010, R2013, R2018) reads back through `readDwg` to the same document, member for
member (`dwgwriter.test.ts`, over 20,000 leaves each, with a control). There are no notifications while writing, and
none on reading back that AutoCAD's file does not give too. That includes the R2013+ ACIS data, which now go through
the data storage section. One thing differs by design: R2000's HANDSEED (4343 → 4344; below). The file header has the
twin's version, maintenance version and code page. Another test writes R2000 and R2018 with `writeShapes`,
`writeXData`, `writeXRecords` and `writeAcisData` false. The file then has none of them: the shapes are gone from the
blocks and nothing else is, and there are no notifications. A new document is not written yet: it has no default
entries, which come with Stage 2's export, as for the DXF writer (§5.5).

Our files are a tenth of AutoCAD's (R2000: 130,668 bytes against 1,297,511). AutoCAD's object stream holds 1,276,348
bytes of live objects in R2000, ours 123,960. Most of the difference is eight XRecords of 84 to 150 KB each (#3501 to
#3573, 1.08 MB) under the materials' extension dictionaries: the model keeps no materials (W3), so neither those nor
their dictionaries are written. The rest is the objects W3/W4 list as not kept (VP_ENT_HDR entries, visual styles,
DIMASSOC, the stored graphics and the preview image).

Decided with the evidence:
- **The maintenance version** in the file header is the one AutoCAD's twin of each version has: 104 (R2004), 226
  (R2010), 125 (R2013) and 0 (R2018), read from the twins' byte 0x0B. R2000's file header has none (W2a writes its 15
  and 1). The model keeps none: its ACADMAINTVER is the DXF's (W2b). ACadSharp writes the header's
  `MaintenanceVersion`. From R2010 a value above 3 adds the header section's second RL, and the twins' header sections
  read back with ours.
- **R2000's viewport entity header control object** has no place in the model. The writer gives it the handle seed's
  handle (4343 in the twin, whose own was 3653), and HANDSEED moves one past it (`headerwriter.pg`). ACadSharp adds a
  `ViewportEntityControl` to the document instead, which changes the document being written.
- **The code page** is the header's `$DWGCODEPAGE`. It falls back to Windows-1252 with a warning, as the DXF writer
  does, and the file header's index follows the encoding used (30 for ANSI_1252, as in every twin).
- **The app info** names the configuration's application (`DwgWriterConfiguration.applicationName`, "Mercator", and
  `applicationVersion`, which the caller sets to its build). ACadSharp's names itself with its assembly version.
- **R2007 and R14 are refused** ("File version not supported for writing"), as D9 decides. ACadSharp writes R2007.
- **The data storage bit** (R2013+): an object says the data storage holds its data only when that section is
  written (`writeAcisData`). ACadSharp's sets it for every modeler geometry, so its file without the section names
  data it does not have.
- **AcDsPrototype_1b** is written from R2013 when an entity has ACIS data, as the DXF writer's ACDSDATA is.

Still open for W5: opening our files in a real reader. Pythagoras (driven through Windows-MCP) needs the owner's
session unlocked, and it was locked when the files were ready. The files are `mercator_whole_<version>.dwg` beside
`autocad_original_<version>.dwg` in the session scratchpad. TrueView waits on the owner (§9 item 8). The real-survey
corpus (read, written, read back) follows.

**Conformance** (2026-12-02): both builds against S4, and our library against the owner's real surveys.
- `AcadRoundTripTests` runs on our library's C# build; the app no longer references ACadSharp. It reads S4's 42
  samples (moved to `libs/mercator/cad/conformance/s4-samples.zip`) and writes each to D9's seven targets: DWG R2000,
  2004, 2010, 2013 and 2018, DXF R2000 and 2018. It reads them back and compares them member for member.
  - The coverage golden (`RoundTripCoverage.golden.txt`) has 249 of 297 rows unchanged and no failures. ACadSharp's
    at the spike had 192, and 42 R2007 writes that failed.
  - The 48 changed rows are the format limits below, each one the file format's, not ours.
- The C# run also writes `libs/mercator/cad/conformance/s4-written.golden.txt`: each written file's size and SHA-256,
  294 of them. `src/conformance.test.ts` writes the same 294 from the TypeScript build and compares them line by line.
  Both builds write every file byte for byte the same.
- **The one cross-build difference was the platform's sine.** .NET on Windows gives sin(π/4) = 0.7071067811865476,
  V8 0.7071067811865475 (one ULP). The DXF reader turns an MTEXT's angle (50) into its direction with them, and wrote
  S4's angular, arc and radial dimensions differently.
  - `math/trig.pg` is the library's own cosine and sine: the angle is reduced in degrees, exactly, and musl's
    (fdlibm's) kernels do the rest in plain IEEE arithmetic, so both builds round alike. A multiple of 90° gives 0
    and ±1 exactly.
  - Its tests: the axes exactly, within one ULP of V8 up to 45°, and exact turns by 90° and 360°. Sun's notice is in
    `NOTICE.md`. It is the library's only trigonometry.

*The real-survey corpus* (the owner's, on their machine, read in place and never committed; counts only):
- 384 files named `.dwg`, 158 MB, 2.7 million entities. Two are not drawings: an RTF and a PDF. The rest by version:
  4 R14, 19 R2000, 1 R2004, 25 R2007, 248 R2010, 7 R2013, 78 R2018.
- Each is read, written as DWG in its own version (353; R14 and R2007 are refused, D9), written as DXF (382), and
  each written file is read back and compared with what was read, member for member.
- Its 2,383 DXFs were the evidence for what AutoCAD writes (group by group, counted by small scans).

Fixed in our library from what the corpus showed (each at the code, under "Where ACadSharp differs"):
- **DWG writer:** a block header's attribute bit is the block's own flag. ACadSharp's sets it for any ATTDEF, constant
  ones too: 18 blocks in 7 files.
- **DWG writer:** a dictionary-with-default writes its default entry when it is none of the entries (an R14 drawing's
  ACAD_PLOTSTYLENAME). The file named an object it did not hold: 4 R14 files. The DXF writer writes it too.
- **DWG reader and writer:** the R2000+ dimension style short in the specification's DIMFIT slot is DIMATFIT (289).
  R2000 split DIMFIT into DIMATFIT and DIMTMOVE, and DIMTMOVE has its own slot. DIMFIT is AutoCAD's default 3, as
  every DXF leaves 287 out (the twins' 36 records, 19 styles of the owner's DWG/DXF pairs). S4's dimension_linear
  read back DIMATFIT 0 as 3.
- **DWG reader:** a hatch's spline edge without weights has weight 1, as the DXF reader gives (6 files).
- **DXF writer:** a shape file's own name is not written: every DXF seen has none (the twins' 6 styles, 129 styles
  in 30 of the corpus's DXFs).
- **DXF writer:** an xref-dependent entry (flag 16) keeps its `XREF|NAME`, which ACadSharp's validity check refuses
  for the bar. 2 files lost 234 layers, 9 line types and 2 text styles. No DXF of the corpus has one to compare;
  the bar is AutoCAD's own separator for those entries, and our reader reads them back.
- **DXF reader:**
  - a viewport's boundary (340): 27 files;
  - a DIMSTYLE's flags (its first 70): 24 files;
  - a multileader style's arrowhead (341) and block content (343): 2 files.
- **DXF reader:** an INSERT with 66 set takes the ATTRIBs and the SEQEND that follow it. ezdxf's and our own DXFs
  give their 330 as the model space.
- **Both readers:** a line type segment's shape file that the STYLE table does not list joins it, under a made name
  when its name ("*") is taken, so the writers write it: 2 files, whose DXF lost the segments' shapes.
- **Both readers:** an entry the builder makes (a missing layer, line type, text style or dimension style) takes a
  handle from the handle seed. S4's layout_viewport made layer VIEWPORTS with handle 0, and its line type could not
  be found.

Format limits: the file format does not hold the member, so a round trip loses it in every library (the golden's
changed rows and the corpus's remaining differences):
- A block record's scalable and explodable flags before R2007: AutoCAD's R2000/2004 DXF twins have no BLOCK_RECORD
  70/280/281, its AC1021+ ones do, and the DWG has them from R2007.
- DIMFXL and DIMARCSYM before R2007 in a DWG; a gradient hatch before R2004 (DWG and DXF R2000); true colour and
  transparency in R2000 (an index only); a multileader's and its style's text top/bottom attachment before R2010;
  a layout's shade plot resolution in R2000; a spline's knot parametrization before R2013.
- A spline with fit and control points: the DWG holds one kind (its scenario 1 or 2).
- An arc dimension's kind: a DWG's ARC_DIMENSION holds none (the object type is the kind), so ezdxf's 8 reads back
  as ACadSharp's 5 (Angular3Point). No DXF of AutoCAD's or the corpus has an arc dimension to say otherwise.
- A block record's standard flag 64 in a DXF: BLOCK_RECORD has no standard flags; its 70 is the units.
- A book colour's colour in an R2000 DXF (DBCOLOR holds 62/420/430 from R2004), and an XRecord's binary entry over
  127 bytes in a DXF, which becomes one entry per line (rerun 5, below).
- The header's surface isoline count: AutoCAD's DXF twins have no $ISOLINES.
- A header name that the table spells differently in case (DIMLTYPE "ByBlock" → "BYBLOCK"): the same entry.
- The classes are renumbered from 500 without gaps (ACadSharp's `ResetClassNumbers`); AutoCAD's have gaps.
- A table style's R2010 cell styles through DXF: 113 files. The DXF keeps them in a CELLSTYLEMAP that our writer
  must derive; that is #733's.

What the corpus still shows after the fixes (rerun 4, 2026-12-02 08:09):
- The DWG round trip: no file differs but by the format limits.
- The DXF round trip: none but by the format limits.
- Not one write fails, and no file reads back with a notification the original did not give, beyond the made names
  of nameless shape files ("Entry without a name found in STYLE", 199 in 67 files), which AutoCAD's own DXFs give too.
- **That rerun had a blind spot**, found when its table styles came back clean:
  - Rerun 2 had shown 113 files whose R2010 table styles lose their cell styles through our DXF, and reruns 3 and 4
    showed none.
  - The cause was the probe. When the tables gained `madeNames`, its walk skipped every member named `byName`, to
    leave out a table's name index. A dictionary keeps its entries in a `byName` map too, so nothing reached only
    through a dictionary was compared: table styles, layouts, groups, plot settings.
  - Checked on one of the 113: the style's data cell style reads back at its defaults (alignment 2 → 0, scale 1 → 0,
    borders off, margins 0) through our DXF, and unchanged through our DWG. Writing the DWG leaves the original
    document alone, and writing shape files under their names again (an experiment) changes nothing.
  - The probe now skips only a table's own index, and puts a table style's R2010 cell styles back as #733's,
    counting them, so that they cannot fill its 40-path limit. Rerun 5 compares the dictionaries again.

Rerun 5 (2026-12-02 08:21, dictionaries compared, no file's differences cut off at the probe's limit):
- The DWG round trip: no file differs but by the format limits.
- The DXF round trip: 113 files lose a table style's R2010 cell styles (#733, as rerun 2 counted), and two files show
  something else, both format limits:
  - **A book colour's colour in an R2000 DXF** (1 file). AutoCAD's R2000 twin writes a DBCOLOR as `100 AcDbColor`
    alone; from R2004 its twins add 62, 420 and 430. Our writer does the same, so the colour (index 1) reads back as 0.
    The DWG's `ACAD` `DBColXD` extended data goes through unchanged: its 1071 holds the true colour (0xC2FF0000, red).
  - **An XRecord's binary entry over 127 bytes** (1 R2018 file, 4 XRecords of 340 entries of 128 bytes). A DXF
    binary line holds at most 127 bytes (254 hexadecimal digits): that is the longest in AutoCAD's twins and in all
    2,381 DXFs of the corpus, none longer. Our writer splits the entry over two lines, as the DXF requires, and each
    line reads back as an entry (341 → 680).

**S4's header repair** (2026-12-02; `CadDocumentBuilder.repairHeaderNames`, both builders). A header name whose entry
the drawing does not have falls back to the default entry, which is made when the drawing lacks it too, with a warning
("The header's $DIMSTYLE names ISO-25, which the drawing does not have: Standard instead"). These are the spike's
five: DIMSTYLE, TEXTSTYLE and DIMTXSTY to Standard, CLAYER to 0, CELTYPE to ByLayer.
- A header that names the default itself is left alone, though the drawing lacks that entry. A DXF without its tables
  names the defaults, as do the 1,976 corpus DXFs that hold none of the five variables, and reading makes no default
  entries for it. The first cut repaired those too ("names 0 … 0 instead") and failed four reader and writer tests that
  read such files.
- A DWG names the five by handle, and its header keeps the default name for a handle without an entry
  (`updateHeader`), so there the repair does not fire.
- Two older tests read and wrote a `$CLAYER` naming a layer the file lacks, to test string reading and escaping. They
  now use `$PROJECTNAME`, which is free text.
- **Only our own samples need it.** The owner asked whether the headers are really wrong, since the samples came from
  our own interpretation and their real surveys should be accurate. Measured:
  - in the owner's corpus, the repair fires on none of the 382 real DWGs. Of the 2,381 DXFs, 405 carry the five
    variables, each naming an entry its table has; the other 1,976 have none of them;
  - 33 of S4's 42 samples name `$DIMSTYLE` ISO-25 without the style. That is ezdxf's minimal setup
    (`ezdxf.new(..., setup=False)`), which the spike's script chose.
- What it prevents: our DWG writer writes a null handle for a name without an entry (`headerwriter.pg`, `entryHandle`),
  which a real reader may refuse; ACadSharp's threw. With the repair every name has an entry before a writer runs, and
  each S4 sample's DWG reads back with the same five names (`conformance.test.ts`).
- **Decided by the owner: repair on import**, out of three options. The others were a writer-side fallback (the reader
  keeps the file's name, and the DWG writer writes the default's handle), which I had recommended, and no repair.
- Tests: `headerrepair.test.ts` (five missing names repaired with a warning each, a present name kept) and the S4 test
  above. The written files' golden is regenerated: 231 lines, the 33 samples × 7 targets, whose headers now name
  Standard. The coverage golden is unchanged, since the repair applies to both sides of each round trip.

**S4's export findings** (2026-12-02): D9's other S4 requirements were workarounds for ACadSharp's writers. Checked
against ours (the coverage golden, the twins), none is needed, so they are superseded in D9:
- *Write shapes:* ACadSharp's `WriteShapes` defaulted to false; ours is true (`writerconfiguration.pg`), and W5's test
  shows that only false leaves them out.
- *2D polylines as LWPOLYLINE:* that was for ACadSharp putting a POLYLINE's xdata on its SEQEND. Our writer puts it on
  the POLYLINE, and polyline2d round-trips unchanged in all seven targets.
- *Dedupe a wipeout's closing vertex, explode polyfaces for R2000:* wipeout and polyface round-trip unchanged in all
  seven targets.
- *Explode tables for DXF and DWG R2000/2004:* our writers write ACAD_TABLE before R2010 as AutoCAD's twins hold it
  (W4b and the DXF writer's batch 3c, above). From R2010 the gaps are #733's.
- *Explode multileaders for R2000/2004:* only the text top/bottom attachment is lost there, a format limit (the
  coverage golden's mleader rows). Exploding would turn the entity into lines and text. How AutoCAD itself saves a
  multileader to those versions is for the real-reader check (Pythagoras, TrueView).

### 5.7 Opaque round-tripping (Stage 1, 2026-12-02)

D9 says the import keeps what Mercator doesn't model and writes it back on export. Until this batch, both readers
read an unknown type as an empty unknown object or entity, the builder dropped it, and both writers left it out, as
ACadSharp does. On the corpus's DWGs that cost 378 of 382 files their materials and visual styles (plan, log
2026-12-02).

**What is kept** (`objects/opaque.pg`, `UnknownNonGraphicalObject` and `UnknownEntity`):
- From a DWG: the object's bytes from its type on (its data, text and handle streams), its type number, from R2010
  its handle stream's size in bits, and the handles it names.
- From a DXF: its groups from its first subclass marker on, each at its code's type. Its handle, extension
  dictionary, reactors and owner (5, 102, 330) and its extended data (1001 on) are read into the object as for any
  other, so the writers write those from the model.
- The objects its handles name (`references`). An object it owns that nothing else in the model owns (a DATATABLE's
  cells) gets it as its owner.

**What is written** (`io/opaquewriting.pg`):
- Only into the format and version it was read from. Anywhere else the writers leave it out with one warning per
  type ("MATERIAL was read from a DWG AC1032 and is written only to that format and version; left out"). The
  dictionaries, reactors, groups and class counts that name it skip it, and so do the DWG header's CMATERIAL,
  INTERFEREOBJVS and INTERFEREVPVS, which are then 0 as before.
  - Why not convert it: the bytes are the type's own encoding, which changes by version, and turning a DXF's groups
    into a DWG's bits takes a reader for the type, which is exactly what the model lacks.
- DWG: the bytes as read, with two things rebuilt (`objectwriter.pg`, `rebuilt`). The type number of a class is
  this file's number for its DXF name, and the extended data is the model's, so `writeXData` applies to it too.
  The size in bits follows: before R2010 the RL after the type; from R2010 zero bits before the text stream keep the
  handle stream at the end. When neither changed, the bytes are the same.
- DXF: `0 NAME`, the common data from the model, the groups, the extended data.
- What its handles name is written with it. An object only an unknown one names (before R2010 a table's DATATABLE
  and its cells) has nothing else to lead a writer to it.
- Limit: an unknown entity is left out of a DWG before R2004, because R2000 chains entities by handle (each names
  the previous and next) and a raw copy would carry stale links. The corpus has none: OLE2FRAME, its only unknown
  entity, is in 6 files, all R2007 or later.

**Evidence:**
- The twins (`opaque.test.ts`): ACAD_MATERIAL's 11 materials (ByBlock, ByLayer, Global and 8 more) and the visual
  styles round-trip in each of the five DWG versions written, byte for byte, and in the ASCII DXFs group for group.
  Written to another version or format, they are left out with one warning.
- The DWG object writer's bit-for-bit test: 19 objects per twin that differed from AutoCAD's are now AutoCAD's. They
  are the dictionaries naming materials, visual styles and section and detail view styles, the extension
  dictionaries holding DIMASSOC, ACDB_BLOCKREPRESENTATION_DATA and SPATIAL_FILTER entries, and the entities'
  reactors to DIMASSOC objects.
- The DXF reader's notifications: no dictionary entry, reactor or XRecord reference names a missing object any more
  (51–52 entries, 6 reactors and 4–6 references per twin before).
- The DXF writer's spliced twins: reading ours reports what reading AutoCAD's does, the 3D solid history objects
  included since the links below.
- `writeXData = false` leaves the extended data out of them too (sample_AC1015: 34 unknown objects with extended
  data).
- The S4 conformance: the 42 R2018 DXF sources' DXF 2018 output now holds their materials. `layout_viewport.dxf`
  changed in all 7 targets: the old DXF reader never read an unknown object's 5, so it gave the 3 MATERIAL objects
  new handles past the seed, and the entries the header repair makes took the next ones (40, 41). Now the materials
  keep 1F–21 and those entries take 3D and 3E. The C# and TypeScript builds write the same bytes.
- The corpus: its 353 DWGs in the versions we write (19 R2000, 1 R2004, 248 R2010, 7 R2013, 78 R2018) read, written
  in their own version and read back, in 150 s. (The other 31 are R14 and R2007, which we don't write, and the 2 that
  are not DWGs of a known version.)
  - Their 19,710 unknown objects all come back. Writing reports nothing, and reading back raises no warning or error
    that reading the file did not.
  - In 349 files every one is the same, byte for byte.
  - In the other 4 (6,216 objects, mostly Civil 3D's AECC types) only the type differs. Their CLASSES have gaps (225
    to 470 classes numbered off 500 plus their index), and the writer numbers them from 500 in order, as ACadSharp
    does. Every bit after the type is the file's. 7 objects are a byte longer or shorter: their new number moved
    across 755, the last one the OT's short form holds.

#### Links to unknown objects (2026-12-02)

Until this item, a known object's references to unknown ones were dropped on reading and written 0. The objects
they own (a 3D solid's history and its ACSH_* objects, a SUN) were lost even within one version, and the ones held in
dictionaries (materials, visual styles) lost the link.

**What is kept** (`io/links.pg`): each reference is a `NonGraphicalObject` member.
- `Entity.material` and `Layer.material` (347).
- `VPort`, `View` and `Viewport`: `background` (332), `visualStyle` (348) and `sun` (361); `Viewport.shadePlot`
  (333).
- `Solid3D.history` (350).
- The readers note each handle with its kind, and the builder sets the member. A history or sun whose own owner
  handle names the linking object gets it as its owner.

**Where ACadSharp differs:**
- ACadSharp models MATERIAL and VISUALSTYLE as types (`Material`, `VisualStyle`) and keeps `Entity.Material`,
  `Layer.Material` and the three `VisualStyle`s. It drops the background, the sun, the shade plot and the history.
- A DWG entity's material flags 01 (ByBlock) become the drawing's ByBlock material, from ACAD_MATERIAL, once the
  dictionaries are built. ACadSharp drops them, and writes 0 or 3.
- ACadSharp's DWG writer writes a layer's material as 0.
- Our writer writes flags 0 for none, 1 for the ByBlock material and 3 with the handle for any other. The ByLayer
  material is any other: an R2018 multiline attribute's MTEXT gives it by handle, and that reads back.
- Not kept, as in ACadSharp: an entity's own full, face and edge visual styles (DWG R2010+, no DXF group), its
  shadow flags, and the visual style of plot settings.

**What is written:**
- A link's handle is written when the file holds the target (opaque.pg's rule), else 0 in a DWG; in a DXF nothing,
  but a solid's 350, which AutoCAD writes as 0.
- The DXF groups go where AutoCAD's twins have them:
  - an entity's 347 after its line type;
  - a layer's 347 after 390;
  - a VPORT's 332 and 348 before 60, its 361 last;
  - a VIEW's after 73;
  - a viewport's 332, 333 and 348 after 61, its 361 last.
- The targets are written after every other object, so the dictionaries keep AutoCAD's order. The class counts visit
  them.

**Decision: MATERIAL and VISUALSTYLE stay opaque** (mine, 2026-12-02). The plan had them as types, as ACadSharp has
them.
- D9 asks that what Mercator doesn't model go back into the format and version it came from. These now do, links
  and all, bit for bit.
- As types they could also cross versions and formats. Mercator renders neither, so a material or visual style
  written to another version or format is left out with its link (one warning per type).
- Revisit if a target that drops them turns out to matter to a reader (the Pythagoras and TrueView checks, Q23).

**Evidence:**
- The twins (`links.test.ts`): every twin from R2007, DWG and DXF alike, reads the same links. These are 4 circles'
  materials, a point's ByBlock material (DXF 347, DWG flags 01), 19 or 21 layers' Global material, the VPORT's,
  VIEW's and 6 viewports' 2dWireframe visual style, and 2 solids' owned ACSH_HISTORY_CLASS. Written in their own
  version and format, the same links read back. A DWG written to DXF names none of them, and no link names a
  missing object.
- The DWG object writer's bit-for-bit test: the departures for an entity's material (5 per twin), the layers'
  material (19–21), the viewports' and a view's visual style and the solids' history are gone. Those objects are
  now AutoCAD's.
- The DXF writer's spliced twins: the four ACSH reports that reading AutoCAD's twin gave and ours lacked now come
  from ours too.
- The corpus: its 382 readable DWGs hold 10,298 links, and no link names a missing object.
  - The links: layers' materials in 358 files (7,519), VPORTs' owned SUN in 342 and viewports' in 7 (38), viewports'
    visual styles in 120 (450), VPORTs' in 127 and views' in 5. Entity materials are in 2–3 files: text, inserts,
    hatches, points and lines.
  - The 353 in the versions we write, written in their own version and read back: every link comes back to the same
    object, none is gained, and reading back raises nothing that reading the file did not. 168 s, DWGs only.
  - The SUN was lost on every such round trip before.
- The conformance: the 42 R2018 DXF sources' DXF 2018 output now holds their layers' 347. In the other targets,
  `RoundTripCoverage` now reports `Layer.material` as changed: the materials are left out there, and before this
  item the model had no member to show it. The C# and TypeScript builds write the same bytes.

### 5.8 Independent audits (Stage 1, 2026-12-02)

D9 asks that readers sharing no code with ours read what we write. Two now run on CI, as test tools:
- **ezdxf** (MIT) audits every DXF.
- **LibreDWG's `dwgread`** (GPL-3.0) reads every DWG. It runs as a separate program and is never linked or shipped:
  D1's one exception to the licence policy (grill Q23).

**What runs** (`apps/Mercator/Mercator.Tests/Acad/IndependentAuditTests.cs`, `audit.py`):
- The test writes every S4 sample to every target, exactly as `AcadRoundTripTests` writes it: 42 samples, 84 DXF and
  210 DWG files.
- `audit.py` counts each sample's entities per type with ezdxf: model space, paper space layouts and the blocks that
  are not anonymous.
- A DXF goes through ezdxf's `recover` and its auditor.
- A DWG goes through `dwgread` twice:
  - once without `-O`, for the read's error bits and warnings. With `-O`, dwgread reports the dump writer's code
    instead of the read's (dwgread.c, 0.15), which hid every flag on the first try;
  - once with `-O JSON`, to count the entities. `entmode` 2 is model space, 1 is paper space, and 0 means an owner
    block.
- The test fails on any of these:
  - an audit error or fix;
  - a failed read;
  - an error bit or warning that `KNOWN` doesn't name;
  - an entity lost or added.
- Without the tools the tests skip: `MERCATOR_AUDIT_PYTHON` names a Python with ezdxf, and `MERCATOR_DWGREAD` names
  dwgread.
- CI's App suites job sets both variables, with no new job:
  - ezdxf 1.4.3 goes in a venv (`audit-requirements.txt`);
  - `dwgread` comes from `tools/ci/build-libredwg.sh`, cached by that script's hash. It builds the GNU 0.15 release,
    pinned by SHA-256, as static and read-only, the library and `dwgread` only.
  - GNU ships source only, and Ubuntu 24.04, Debian trixie, Fedora 43 and Alpine edge don't package it (checked).
  - The build takes 292 s on 4 cores (`-O2`), once per cache key. The full default build took 15 minutes on 8.
  - The result reads one of the audit's files in under 10 ms. An `-O0` build seemed to make the audit 82 s, but only
    because the binary ran from a Windows bind mount; from the container's own disk it is as fast.
- Mercator.Tests' Nx inputs include both variables and the build script, so a cached run without the tools is never
  replayed for one with them.

**What they found, and fixed** (our code: the owner's "fix the defects in our code"):
- **A TRACE came back as a SOLID** (ezdxf: "lost TRACE, added SOLID", in both DXF targets).
  - Our model, following ACadSharp, read a TRACE as a `Solid`. Both formats give the two the same data (DWG types
    0x1F and 0x20, DXF's AcDbTrace), so only the name was lost.
  - `Trace` is now a `Solid` of its own type and name. Both readers make one, and both writers take the type and name
    from the entity.
  - ACadSharp still reads a TRACE as a SOLID and writes it back as one; that is a departure.
- **The R2004+ section page amount was 2 short** (dwgread: "Invalid sections: 13 != numgaps: 0 + numsections: 11", in
  all 168 R2004+ files).
  - The metadata's section page amount must count every page in the page map, the two system pages included.
  - The corpus agrees: in all 334 R2004+ DWGs of the real-survey corpus, the amount equals the pages in the page map
    and the gap amount equals its gaps. "Highest id − 2", which §5.6 had read from the twins, holds in only 106, and
    our "data pages" in none.
  - The writer now writes data pages + 2. §5.6's entry is corrected.

**Known, the reader's** (`KNOWN` in `audit.py`; open):
- `dwgread` sets VALUEOUTOFBOUNDS (0x40) on the PDF underlay sample in every DWG version, without any message.
- The bit goes when the entity is taken out. Every field of it reads back as written, its CRC checks, and LibreDWG
  classes it as stable.
- AutoCAD's own twins, which hold a PDF underlay, carry the bit too (0x44, alongside their unstable classes).
- The Pythagoras and TrueView checks (Q23) settle whether it is ours.

**Evidence:**
- Locally, in containers, on the 2026-12-02 tree:
  - before the two fixes, 171 of 294 files failed, ezdxf 2 and dwgread 169;
  - after them, all 294 pass, the 5 PDF underlay files among them as known.
  - No entity is lost or added in any file. The audit takes 6 s.
- The C# test ran its DXF half on Windows, with ezdxf in a venv (4 s); the DWG half ran on the same script in the
  container.
- The goldens: `s4-written` changes for every R2004+ DWG (the page amount) and for TRACE's R2000 and DXF files.
  `RoundTripCoverage` is unchanged, and both builds still write the same bytes.

### 5.9 Records (Stage 1, 2026-12-02)

D32's format, as built, and its proof. The code is `libs/mercator/cad/src/records.ts`; the tests are `records.test.ts`.

**The format:**
- `toRecords(document)` gives `{ schema, document, records }`:
  - `document` is the `CadDocument` itself, with every object that has a handle taken out as a reference.
  - `records` holds one record per handle, keyed by the handle in upper-case hex. The key is the handle, so the
    record leaves it out.
- **A record** is `{ $t: <class>, ...members }`. It holds only the members that differ from a freshly built object
  of that class.
  - Each class is built twice with no arguments.
  - A member equal in both builds is left out when it still has that default.
  - A member that varies between the two builds (a new id, say) is always written.
- **Values:**
  - Numbers, strings and booleans are plain JSON.
  - A reference to an object with a handle is `{ $h }`.
  - A number JSON cannot hold (non-finite, −0) is `{ $n }`; a bigint `{ $i }`; undefined `{ $u }`.
  - Bytes are base64 `{ $b }`; a Map is `{ $m }` and a Set `{ $s }`.
  - A Polyglot tagged union (a plain object, such as an extended data value) is `{ $o }`.
  - Any other class instance is `{ $t, ... }`, in place.
- **Objects without a handle** are stored in place, inside the one object that holds them.
  - The formats give some sub-objects no handle: a multileader's context data, a table style's override, a
    pre-R2010 table's content.
  - A second holder throws ("held twice"), so the format never duplicates an object silently.
- **Load** builds every record as an empty object first, so references resolve in any order, and fills them after.
  A member the class doesn't have throws: a migration is missing.
- **Reflection** works over the library's exports, finding classes by name.
  - The index exports 87 of the 152 generated modules.
  - The rest are the Polyglot runtime and the readers' and writers' internals, which no stored class reaches.

**The schema** (`recordSchema`, `conformance/records-schema.golden.txt`):
- The golden lists every class that can be stored, 162, with each member's default, and every union variant, 37.
- It is built from the generated declarations, not from samples. It takes the closure from `CadDocument` and every
  `CadObject` subclass, through member types, subclasses and union variants. A class the samples never hold is
  therefore covered too.
  - The test checks that every class and variant the S4 samples hold lies within that closure.
- A changed or removed line fails the test unless `recordSchema` moves and a migration is added. `migrations[n - 1]`
  upgrades the records schema n − 1 wrote. Added lines pass.
- `SPARK_UPDATE_GOLDEN=1` rewrites it.

**Two library defects the proof found** (both fixed in the `.pg`, so both builds):
- **R12 tables without handles.** An R12 DXF has no BLOCK_RECORD or UCS table (the twins), and our reader left the
  tables it created at handle 0.
  - ACadSharp's document gives every table it creates a handle.
  - `handleMissingTables` (`documentbuilder.pg`) now numbers them from the header's seed, and the seed moves past
    them.
  - The reader test's header-only DXF now ends with its seed at 0x2AC: 0x2A1 as read, past the 11 handles the reader
    numbers (9 tables and 2 objects).
- **The round-trip TABLECONTENT lost its handle.** A TableEntity's kept TABLECONTENT (§5.7) was set to handle 0, so
  its record lost its identity, and both the table and its XRecord held it.
  - It now keeps its handle.
  - The writers already wrote the XRecord entry's handle, so the bytes are unchanged (the goldens agree).

**Proof:** each drawing is read, stored as records, put through JSON, and loaded. The DWG and DXF written from the
loaded drawing must be byte-identical to those written from a fresh read, and encoding the loaded drawing again must
give the same JSON.
- **S4:** 42 samples × 7 targets (DWG R2000, 2004, 2010, 2013 and 2018; DXF R2000 and 2018): all pass.
- **The twins:** 21, each to its own version (2018 when the writer doesn't offer it) and to DXF 2018: all pass.
- **The real-survey corpus, DWGs:** all 382 drawings pass all three checks.
  - The corpus has 384 `.dwg` files. The reader refuses 2 as "not a DWG drawing of a known version", correctly:
    one is a PDF and one a Mac rich-text file.
- **The real-survey corpus, DXFs** (every 20th of 2,383, the 21 GB being ~45 minutes of reading alone): all 118
  drawings read pass all three checks; 2 more were left out as over 100 MB.
  - 5.1M entities and 5.1M records (1.00 per entity): 197 B of JSON and 23 B gzip'd per entity.
  - The largest, 499,831 entities: 94.6 MB of JSON and 13.3 MB gzip'd; read 7.7 s, encoded 4.8 s, loaded 3.4 s.

**Sizes** (corpus DWGs, the records as the proof stores them, gzip at its default level):

| Drawings | Files | Entities | Records per entity (max) | JSON per entity | gzip per entity |
|-|-|-|-|-|-|
| under 1,000 entities | 203 | 104,451 | 1.89 (19.5) | 876 B | 66 B |
| 1,000–10,000 | 145 | 316,353 | 1.97 (4.78) | 861 B | 69 B |
| 10,000–100,000 | 27 | 830,873 | 1.42 (3.34) | 582 B | 51 B |
| 100,000 and more | 7 | 1,451,315 | 1.01 (1.02) | 310 B | 31 B |
| all | 382 | 2,702,992 | 1.28 | 480 B (375 per record) | 43 B (11.1×) |

- A small drawing's records are mostly its tables, blocks and objects. An old-style polyline also keeps each vertex
  as a record. In the large drawings, the entities are nearly all of it.
- The largest drawing (383,687 entities, 384,896 records) is 85 MB of JSON and 8.0 MB gzip'd. The densest (222,509
  entities, 227,846 records) is 129 MB and 12.8 MB.
- Times on this desktop, in Node, for those two, on a quiet machine: read 3.0 and 3.6 s, records to JSON 3.9 and
  4.5 s, JSON to the document 3.2 and 4.0 s. Over the whole corpus, under the probe's own load: 16 µs a record to
  encode and 12 µs to load.

**The server** (`DrawingService`, D13 revised):
- **A chunk is the first hex digits of a hash of the handle.** The hash is FNV-1a followed by MurmurHash3's
  finalizer.
  - Handles count up from 1, so their own leading digits would crowd the records into a few chunks.
  - FNV-1a alone mixes the top bits of short, similar strings poorly. For handles 1 to n, χ²/df over the chunks
    was 10.0 at depth 1 (n = 16,000), 2.1 at depth 2 (n = 600) and 1.5 at depth 3 (n = 1M). A 600-record import
    at depth 2 filled 197 chunks where random ids fill 232.
  - With the finalizer it is 1.04, 1.02 and 0.99, as random ids give. A test holds it under 2.
- **A save** is `upsert` and `delete` operations by handle, plus `head` (the `document` above).
  - A handle is upper-case hex without leading zeros, 1 to 16 digits; anything else answers 400.
  - The server never reads a record's members.
- **An import** is one `PUT` of a stream of JSON values: a header `{ version, entityCount, head }`, then
  `[handle, record]` per record.
  - The editor sends it gzip'd. ASP.NET Core's request decompression unpacks it and stops at the endpoint's size
    limit, `MaxImportBytes` (512 MB), with a 413.
  - The server reads it value by value (`DeserializeAsyncEnumerable` with `topLevelValues`) and writes the whole
    content in one transaction.
  - It holds the decompressed records in memory until then, so the limit also bounds the server's memory per
    import.
  - The storage quota (500 MB of a user's JSON, D29) binds before that limit does. The densest drawing needs
    129 MB, and 1M records at the large drawings' 307 B a record need 307 MB.
- **The record quota.** D29's 1M entities becomes 1M records, because the server cannot tell an entity's record from
  any other.
  - Past 100,000 entities the corpus has 1.01 records per entity, so where the quota binds it is D29's.
  - `Drawing.EntityCount` is the count the editor reports, for the drawing list.

### 5.10 The import gate, and why D33 (Stage 1, 2026-12-02)

The import worker as first built (D32): it reads the whole file into a `CadDocument`, encodes the records, gzips them
into one body and sends one `PUT`. The page is `/lab/import` (the app's `lab/import-bench.component.ts`). The heap is
the worker's, from DevTools (`Runtime.getHeapUsage` on the worker target, sampled every 200–250 ms), as S13 measured
it. Chrome 158 on this desktop; the corpus files were served from a local port, so nothing named them.

| File | Size | Entities | Records | Read | Encode and gzip | Body | Heap peak (by the read's end) | Server |
|-|-|-|-|-|-|-|-|-|
| S13, R2018 DWG | 8.7 MB | 100,005 | 180,861 | 1.1 s | 2.7 s | 8.1 MB | 127 MB | stored in 3.2 s |
| S13, R2004 DWG | 85 MB | 1,000,005 | 1,799,921 | 9.4 s | 25.9 s | 80.9 MB | 1,247 MB (840 MB) | refused: over 1M records |
| Real survey, DXF | 103 MB | 861,895 | 861,935 | 6.7 s | 7.4 s | 23.6 MB | 435 MB (327 MB) | refused: a chunk over 4 MiB |
| Real survey, DXF, the corpus's largest | 818 MB | 6,848,191 | 6,848,231 | 51.8 s | 93.1 s | 207 MB | 2,688 MB (2,660 MB) | refused: over 1M records |

- **Speed is not the problem.** The DXF read runs at 15.8 MB/s in the browser, twice the 7–9 MB/s the plan assumed
  from a Node probe under load. Encoding takes 1.8–2.8 times the read.
- **Memory is.** At the read's end the 818 MB DXF holds about 390 B of heap per entity. V8 gives a worker at most
  4 GB of heap [U], so a desktop tops out near 10M entities, and a phone far lower. The S13 DWGs hold 840 B per entity,
  because their old-style polylines keep each vertex as an object (1.8 records per entity).
- **One record grows with the drawing.** The 103 MB DXF was refused because the model space's block record lists
  every entity's handle: one record of 12.9 MB, against 613 B for the largest of the rest. No chunk size holds that
  at any size, so D33 drops the list: each entity carries its owner and an order key.
- **The caps.** The record quota (D29's 1M) refused the two files above 1M records. The owner ruled out capping a
  drawing at all, and D33 replaces the whole-document design.
- Side finding: the quota's refusal printed "1.000.000" in an English sentence: the server formatted with the
  machine's culture. The message goes with the quota (D33), so nothing is fixed.

### 5.11 S15: cells on the corpus (Stage 1, 2026-12-02)

The probe read each drawing with the library, took every entity's box (an approximation per type: the positions it
holds, a circle's radius, a text's height by its length, an INSERT's block box placed), and built D33's loose quadtree
for each block record at C = 1,024, 4,096 and 16,384. It then encoded the records (schema 2) per cell and the rest as the
head. The input was the S13 1M-entity DWG, every corpus DWG over 2 MiB, and the corpus's four largest DXFs: 21 files,
19 read. One is a PDF under a `.dwg` name and one DXF ends mid-entity at line 78M; the readers refuse both, rightly.
Node, in 20 minutes. The boxes are the probe's own: S14 takes them from the drawing code (`draw.ts`), which renders and
snaps from the same geometry.

| Drawing | Model-space entities | Nodes at C 1,024 / 4,096 / 16,384 | Cells at 4,096, records p50 / max | Block trees (largest block) | Head: records, JSON / gzip | Crossing references |
|-|-|-|-|-|-|-|
| S13 DWG | 1,000,000 | 2,643 / 610 / 174 | 433: 1.26 / 2.10 MB | 2 (4) | 80: 0.01 MB | 0 |
| Corpus DWGs (15) | 81 – 383,434 | 1 – 1,459 / 1 – 427 / 1 – 146 | 66 – 1,622: 0 KB – 491 KB / 0.88 – 27.41 MB | 2 – 1,606 (5 – 14,779) | 165 – 5,588: 0.23 – 15.89 MB / 0.01 – 1.97 MB | 0 – 1,666 |
| Corpus DXFs (3) | 4.0M – 6.85M | 12,407 – 20,952 / 3,031 – 5,395 / 832 – 1,465 | 1,779 – 4,005: 284 – 450 KB / 0.76 MB | none | 40: 0.01 MB | 0 |

- **C = 4,096.** A model-space cell's records are 37 KB to 1.26 MB at the median, and at most 2.1 MB: about 0.2 MB
  gzip'd, one request each. At 1,024 the largest DXF needs 21k nodes; at 16,384 a cell reaches 8 MB. Above the leaves
  no node held more than C (`over` 0 in every tree), so the loose bounds keep large entities from piling up near the
  root.
- **The deepest cells are small, not many:** at C 4,096 they reach level −4, cells 6 cm across, in the DXFs' densest
  detail. Each level costs only the nodes that split, so the depth doesn't drive the count.
- **A cell also needs a byte bound.** Two DWGs have one cell of 14 and 27 MB: a block whose few hundred entities are
  hatches with huge boundaries. A node therefore also splits past 2 MB of records. An entity larger than that is a cell
  of its own.
- **Small blocks are packed.** Drawings with many block definitions get as many tiny trees: 1,606 blocks give 1,622
  cells of 6 KB at the median. A block whose records fit in 64 KB has no tree. Such blocks are packed in definition
  order into pack cells of up to 1 MB, which the index lists like any cell. An INSERT needs its block's records to draw,
  so a view loads the packs its INSERTs name, a few requests instead of hundreds.
- **The head stays small:** at most 15.9 MB of JSON, 2 MB gzip'd, for a drawing with 45k entities in its blocks and
  1,356 head records. It is loaded whole, in hash chunks (D32), and dimensions' anonymous blocks (up to 1,091 in a
  drawing) are blocks like any other, packed when small.
- **Crossing references are rare:** 0 to 1,666 per drawing. Most are a line and an unknown non-graphical object that
  point at each other, then hatches and their boundary polylines. The typed stubs of schema 2 carry them.

### 5.12 Drawing the library's classes (Stage 1, 2026-12-02)

`libs/mercator/core`'s hand-written model (`model.ts`, its `ops.ts` and `ids.ts`, and `synthetic.ts`) is gone. The
renderer, snapping and the lab pages take the library's own classes (D32). The synthetic survey is now in the library
and builds a `CadDocument`.

- **One geometry path.** `render/src/draw.ts` turns an entity into segments, arcs, points, glyphs and fills, in world
  coordinates, through a sink. Three sinks read it:
  - the scene's tiles;
  - an entity's box (`entityBounds`), which the cells use (D33);
  - snapping and picking (`EntityGeometry`).

  What renders is what snaps and what is boxed.
- **AutoCAD's rules:**
  - 2D entities live in their OCS (DXF's arbitrary axis), so a normal of −Z mirrors.
  - An INSERT draws its block through base point, scale, rotation, rows and columns. A dimension draws its block, and
    a multileader its lines, text and block. A block that inserts itself is drawn once, at most 16 deep.
  - ByLayer takes the layer's colour and linetype, and ByBlock the INSERT's. An entity on layer 0 inside a block takes
    the INSERT's layer.
  - A layer that is off or frozen hides what is on it, but its entities are still boxed.
  - ACI 7 follows the background, and the full ACI palette is the library's.
  - A drawing's own linetypes win over the ISO ones of the same name.
- **Exact where it can be:**
  - An arc stays an arc under a similarity, mirrored or not, and becomes chords only under an unequal scale.
  - Ellipses, splines (NURBS by de Boor, or the fit points without control points) and fill edges are chords within a
    thousandth of their radius. A whole circle or ellipse has a vertex at each axis end, so its box is exact.
  - A HATCH's pattern lines are already scaled and rotated in the file, so the spacing is the first line's offset
    across it. A pattern without lines gets the default spacing at 45°.
- **Snapping a curve drawn as chords:**
  - Its chords offer no endpoint or midpoint, and the two ends of an open one are its endpoints.
  - A fill's edges snap only to their nearest point and pick, as AutoCAD leaves hatches out of object snaps by default
    (OSNAPHATCH 0).
  - A text's and an INSERT's insertion point snap.
- **Tiles:** a primitive goes to the tile of its anchor (a segment's start, an arc's centre, a glyph's origin, a fill's
  first vertex). A large INSERT therefore no longer packs into one tile, so its Float32 offsets stay small.
- **Text without the atlas:** boxes and snapping lay text out with fixed metrics (0.6 of the height per character),
  since a worker has no atlas.
- **Not drawn yet:**
  - an image's pixels, an MLINE's elements and an underlay's content (Stage 4: only the image's frame and the MLINE's
    reference line draw);
  - shapes, tolerances, meshes, regions and 3D solids;
  - ~~a per-entity linetype scale (the renderer has one global scale; the viewer, S17).~~ Drawn since the styles PRD
    (`docs/mercator_styles_symbols_PRD.md` D55): each line's linetype scale times `$LTSCALE`, and its lineweight, shown
    as each user chooses (as printed, fixed or off), with round ends and joins (D56).
- **The libraries now check with the app's strictness** (`noPropertyAccessFromIndexSignature`, `noImplicitReturns`,
  `noFallthroughCasesInSwitch`). Schema 2's decoder had passed the library's own check but failed the app's build.

Tests, written after the code (two of them failed on an ellipse's and a scaled circle's box until the step count
became a multiple of 4): `draw.test.ts` (24 tests) covers the INSERT transforms, rows and columns, ByBlock and layer 0, a
self-inserting block, chords under an unequal scale, linetypes, hidden layers, a mirrored arc, bulges, arc and ellipse
boxes, splines, text alignment (left, centre, right, middle, top, aligned, fit), the `%%` codes, multiline text, hatch
edges, SOLIDs, wipeouts, dimensions and leaders. `snap-index.test.ts` adds an INSERT's contents, an elliptical arc's
ends without its chords' vertices, and a layer that is off. On `/lab/render` the synthetic survey with hatches draws,
and the 2 mm precision checks still land within 0.008 mm.

### 5.13 S14: the streaming import (Stage 1, 2026-12-02)

The import worker (`stream-import.worker.ts`) reads a drawing in two passes and writes its entities into cells in the
browser's private file system (OPFS).

- **Two passes, one builder** (`documentbuilder.pg`, `EntityPass`):
  - **The head pass** builds everything but the entities.
    - The DXF reader passes each entity's groups over, decoding only codes 0 and 5.
    - The DWG reader reads every object, as the whole read does, because an entity can be the only one to name an
      object. It keeps where each entity starts and lets the entity go.
    - Each entity is told to the stream by class and handle, 5 bytes each (`EntityClasses`), for the typed stubs.
  - **The entities pass** reads them again: a DXF's BLOCKS and ENTITIES sections, a DWG's block record lists, blocks
    first. Each entity is built against the head with what it owns, handed on with its owner and place, and let go.
  - An object that names an entity as its owner (an extension dictionary) belongs to the entity's stub until the entity
    is built. This replaces D33's table of 4 bytes per handle.
- **The worker:**
  - Each entity's records go to a spool in OPFS. Its box (`draw.ts`) and its range in the spool go to an index entry of
    7 doubles.
  - Each block record then gets a tree (the layouts, and blocks of 64 KB or more) or a place in a pack (`cells.ts`).
    A tree is built in memory up to 1M entries, and split on disk node by node beyond that.
  - Each cell is read back from the spool in offset order, gzip'd (four at a time) and appended to one cells file. The
    head's gzip and a manifest go beside it.
- **Measured** in Chrome 158 on the owner's desktop. The worker's heap was read with DevTools' `Runtime.getHeapUsage`
  every 250 ms.

  | | The corpus's largest DXF (818 MB) | S13's 1M DWG (R2018, 86.4 MB) |
  |-|-|-|
  | Entities | 6,848,191 | 1,000,005 |
  | Total (gate: today's read plus encoding) | **138.5 s** (145 s) | **33.6 s** (35.3 s) |
  | Reading, both passes, with each entity's encoding and spool write | 84.1 s (head pass 9.6 s) | 24.8 s (head pass 5.6 s) |
  | Trees and cells (of which reading the spool) | 54.3 s (24.5 s), split on disk | 8.8 s (1.3 s), in memory |
  | Worker heap peak, used / reserved (gate 512 MB) | **51 / 85 MB** (before: 2.7 GB) | **106 / 147 MB** (before: 1.25 GB) |
  | Cells; the largest | 4,005; 4,088 entities, 0.81 MB | 439 (2 trees, 1 pack); 3,918 entities, 2.07 MB |
  | Spool, and the cells gzip'd | 1.36 GB, 219 MB | 530 MB, 81 MB |
  | The head gzip'd | 1.8 KB | 2.8 KB |

  - **The DXF's first run took 169.5 s:** reading 109.8 s, trees and cells 59.6 s. Three changes brought it under the
    gate:
    - the head pass skips values without decoding them;
    - the cells are gzip'd four at a time;
    - a block record that holds every entry (a survey's model space) is split straight from the index, whose counts
      and bounds are kept as it is written.
  - **S13 counted 1,000,004 entities on 2026-11-30.** The reader didn't read VIEWPORT then, and the 1,000,005th entity
    is paper space's viewport.
- **Exact.** The parts together equal the whole read's records, with places and notifications, on every ACadSharp
  sample (`entitystream.test.ts`):
  - DXF R2000–R2018, ASCII and binary, read in 4 KB slices;
  - DWG R14–R2018, which covers both kinds of list: an R14 block record's entity chain and an R2004+ list of handles.
- **Where the two passes differ from the whole read.** None of these occurs in the samples:
  - A layer, line type or text style that the drawing lacks is made for the first object built that names it, and its
    notification names that object. The head's objects are built before the entities, so the two reads can name
    different objects.
  - A handle repeated between two entities in different groups goes unnoticed.
  - An object that names an entity as its owner, which the entity doesn't claim, holds `{ $h, $t }` to it.
  - An entity's place (`$k`) follows the file's order within its owner.
  - A DXF orphan whose owner is a block defined later in the file is accepted.
  - A DWG's notifications come head first, then the entities'. The set is the same.
  - A DWG entity in no block record's list isn't read again, so whatever names it holds its stub.
- **A DWG through slices.** The first measurement (34.7 s, 226 / 266 MB) still took the file whole, decompressed its
  objects section whole, and kept every handle in a JS `Map` twice. Now:
  - `DwgFileReader` reads a `ByteSource`, as the DXF reader does. Its offsets are 53-bit, so an objects section may
    pass 2 GiB.
  - The objects section is read page by page (`objectbytes.pg`). A page is decompressed when an object in it is first
    read, and kept in a cache of 512 pages (15 MB at R2018's 29.7 KB pages) that lets the least recently used go.
  - An object is read in place in its page, and copied only where it crosses into the next.
  - The handle map is three sorted lists: handle, offset, and a state that also marks the entities kept for the second
    pass. A `Map` is built only for a file whose handles don't ascend.
  - The worker's source reads 4 MB ahead, so the pages, a few KB each, cost one file read per 4 MB.
  - The whole read takes the same path, with a cache that keeps every page. `entitystream.test.ts` reads the DWG
    samples through a cache of two pages, so that pages are let go and read again, and objects cross pages.
- **How the DWG came under the gate.** These are the measurements on S13's 1M DWG; the last is the table's:

  | Step | Total | Head pass |
  |-|-|-|
  | Each object copied out of its pages twice; one file read per page | 51.2 s | 14.3 s |
  | Objects read in place | 47.6 s | 12.7 s |
  | 4 MB read-ahead | 36.1 s | 6.3 s |
  | LZ77's short copies as byte loops; the page served last kept | 33.6 s | 5.6 s |

  The second pass decompresses every page again: 4,252 pages, 120 MB, at R2018. In Node, one full decompression took
  1.3–1.5 s with every copy a block copy, and 0.8–1.0 s with copies under 32 bytes as loops.
- **What still grows with a DWG: the handle map**, three arrays of small integers. That is about 12 bytes per object
  as V8 holds them, or 12 MB at 1M objects. This is calculated from the layout, not measured. It would reach the
  512 MB budget at about 40M objects, a DWG of several GB. If a drawing ever does, the step is to spill the map to OPFS
  in sorted runs. A DXF has no handle map.
- **The phone** (S14's third gate) is the owner's step, after that.

### 5.14 The server: cells, the index and the upload (Stage 1, design of 2026-12-02)

Built and measured end to end on 2026-12-02 (§5.15, "As built" and "Measured end to end"). It replaces the server of
§5.9: hash chunks for every record, one gzip'd `PUT` for an import, and its caps. The draw order, which made the head
grow with the entities, now travels with them (§5.15, records schema 3).

- **Where the content lives:**
  - The head's own members stay in `DrawingContents/{key}`.
  - The head's records stay in hash chunks (D32), `DrawingChunks/{key}/{generation}/{chunk}`.
  - Each cell is `DrawingCells/{key}/{generation}/{cell}`. Its records are an attachment, `records.gz`, one
    `[handle, record]` per line, gzip'd as the browser made it. The document is the cell's line in the index: entities,
    lines, bytes, gzip'd bytes, box and version.
  - A cell is named `{owner}:{level}:{ix}:{iy}` for a tree node, or `pack:{n}`.
- **The swap is one write.** The content names its generation, and an import stores its parts under a new one. The
  commit, guarded by the content's version, then writes the new generation into the content. The old generation's
  parts are deleted afterwards. Opening an import also deletes any generation the content doesn't name: an abandoned
  import's, or an old one a crash left behind.
- **The index isn't stored as a list.** A load streams the generation's cell documents, without their attachments,
  after the head and its chunks. A stored list would be rewritten by every save (S3: a 4,096-entry list cost 110 ms
  per save).
- **A cell is served as stored**, with `Content-Encoding: gzip` and an ETag of its generation and version. The browser
  decompresses it, and S17's cache keeps it by those two.
- **The browser makes the head's chunks.** It uses the server's hash (FNV-1a with MurmurHash3's finalizer, ported with
  a shared golden) and its rule for the depth. The server checks that each record is in its chunk. So no request
  holds the whole head.
- **The server checks a cell as it streams.** Each cell is a gzip member, and each line starts with an upper-case hex
  handle, no handle twice. The size decompressed must equal the size sent. Nothing past a line's handle is parsed
  (D32).
- **Saves by cell.** An operation names its record's cell, or none for a head record. The server merges a touched
  cell's lines as they stream (`CellRecords`) and stores the gzip again, in the transaction that raises the version. A
  save may also state a touched cell's entity count and box.
- **Quotas (D29, D33).** The cells count gzip'd, and the head and its chunks as JSON. An open import counts too, as
  its parts arrive, and the commit counts it again exactly.
  - There are no caps on a drawing: no record quota, no import cap and no chunk cap.
  - Per request: 64 MB for a batch of parts, and 1 GB decompressed per cell. A save keeps its 32 MB.
- **The upload is D34's session.** Mercator's handler takes two kinds of part: a head chunk, and a cell. The
  commit carries the head's own members, and the server sums the cells' entities. With the per-IP limiter's 150
  requests per 10 s, cells go in batches of about 8 MB. The corpus's largest DXF then takes about 30 requests for its
  219 MB, rather than 4,005.

### 5.15 Upload sessions in Spark.Files (D34, design of 2026-12-02)

Two read-only investigations of `MintPlayer.Spark.Files` and `@mintplayer/ng-spark/files` came first, and the design
follows what they found. Not built yet.

**What the libraries already have, and what that decides:**

- **Mapping.** Files' endpoints are mapped only by `AddFiles()`, through the one generated `MapSparkFilesEndpoints`
  (`AssemblyInfo.cs:6`, `SparkFilesExtensions.cs:82`). A group can be gated with `IEndpointGroup.IsEnabled`, which is
  evaluated once, when the routes are mapped (`Endpoints/Oidc/Groups.cs:28`).
  - So the sessions get their own group, `/spark/files/sessions`, gated on a marker that `AddUploadSessions` registers.
    `FilesGroup` is gated on `AddFiles`' marker the same way.
  - Both registrations add the mapping once between them. An app with sessions alone gets no prepare or upload route,
    and no scanner requirement.
  - Apps on `AddFiles` alone keep their route snapshots (Fleet, CodeCoverage, `files.txt`). A new `files-sessions`
    configuration in `RouteTableSnapshotTests` pins the new routes.
- **No hook runs when a document expires** (`IExpiring.cs:27-31`): RavenDB deletes it on the server, and the relational
  providers on a timer, up to 36 h late. An idle session's parts belong to the app, so the sweeper is a hosted service
  of its own: it waits for the store's readiness, then ticks on a `PeriodicTimer` (as `DeferredFileScanService` does),
  and aborts through the handler. A session is also `IExpiring`, with a day's grace, so a sweeper that never ran still
  doesn't leave its document behind.
- **Sessions in library code:** the newer code injects the scope's `ISparkSession` (#536 D50,
  `relational_providers_PRD.md:804`). The user comes from `ISparkCurrentPrincipal.Id`, as Files' uploads take it.
- **The client's upload progress doesn't fire today.** Angular 22's default backend is `FetchBackend` (`withFetch()` is
  deprecated as "not required anymore"), and Angular's own doc says "The Fetch API doesn't support progress report on
  uploads" (`@angular/common` http.d.ts:2212). No app opts back into XHR. So `SparkFilesService.upload`'s `onProgress`
  never fires, and the file field's bar stays empty until the file is done.
  - The session client therefore counts progress as the bytes the server has acknowledged, batch by batch. That is the
    honest number anyway: what is stored, not what left the browser.
  - The file field shows an indeterminate bar until a first progress event arrives. It is fixed in this pull request,
    as a defect found along the way.
- **The XSRF header** comes from Angular's own interceptor, configured by `withSparkAuth()` (`provide-spark-auth.ts:35`).
  It adds the header to any same-origin POST, a `FormData` body included. So a batch goes through the app's
  `HttpClient`, never the bare one.
- **Retries:** `sparkRetryAfterSeconds` reads a 429's `Retry-After` (`services/src/spark-error.ts:21`). The only backoff is
  private to the live service (`spark-live.service.ts:350`), so the session client keeps its own: doubling, with
  jitter.

**The server (`MintPlayer.Spark.Files`, opt-in):**

- **Registration:** `spark.AddUploadSessions(sessions => sessions.AddHandler<THandler>().ConfigureOptions(…))`, as
  built (the design had a separate `services.AddSparkUploadSessionHandler<THandler>()`). A handler names its kind, such
  as `mercator.drawing`.
- **Routes**, each with antiforgery, each for a signed-in user only, and a session answers 404 to anyone but its user:
  - `POST /spark/files/sessions` opens a session: `{ kind, target, data }`. The handler checks the request and answers
    with its own state for the session.
  - `POST /spark/files/sessions/{id}/parts` takes a batch as multipart. A `parts` field comes first:
    `[{ name, size, meta }]`. Then the parts follow in that order, each streamed to the handler with a length check
    against its declared size. A batch ends with the handler's flush, so it can store the batch in one transaction.
  - `POST /spark/files/sessions/{id}/commit` passes `{ data }` to the handler's commit. A commit that succeeded keeps
    its answer for an hour, so a retried commit gets the same answer instead of a 404.
  - `DELETE /spark/files/sessions/{id}` aborts.
- **The handler** has `OpenAsync`, `ReceivePartAsync`, `FlushAsync`, `CommitAsync` and `AbortAsync`. A refusal is a status, a
  code and a message, answered as `{ error, code }`, Files' shape.
- **One open session per user, kind and target.** Opening another aborts the earlier one: the user started over. The user
  may have at most `MaxOpenSessionsPerUser` (8) sessions open in all.
- **A part is idempotent:** a retried batch stores the same bytes under the same names. The session document isn't
  written by a batch, so batches in flight at once never conflict. Only the idle mark is written, at most once a
  minute, and with the version it was read at, so it never undoes a commit.
- **Options:**
  - `MaxBatchBytes` (64 MB), the request's size limit;
  - `MaxPartsPerBatch` (1,000);
  - `IdleTimeout` (1 h);
  - `SweepInterval` (5 min).

**The client (`@mintplayer/ng-spark/files`):**

- **`SparkUploadSessionsService`:** `open(kind, target, data)` gives a session. `upload(session, parts, options)` takes
  the parts, each a name, a `Blob` (an OPFS file's slice is never read into memory) and its meta.
  - It packs them into batches of `batchBytes` (8 MB) and keeps `concurrency` (3) in flight.
  - It retries a status of 0, 408, 429 or 5xx up to `attempts` (6) times. The wait doubles from 1 s, with jitter, up to
    30 s; a 429 waits its `Retry-After` instead.
  - It reports `{ bytesDone, bytesTotal, partsDone, partsTotal }`, then `commit(session, data)`. An `AbortSignal` sends
    the abort.
- **Progress:** `SparkProgress` holds the phases, each a label, a unit (bytes or items), done, total (null while
  unknown) and a state. `<spark-progress>` shows each phase as an ng-bootstrap progress bar, with a figure like
  "12.3 MB / 219 MB". The caller translates the labels, so the library adds no keys and moves no golden.

**Mercator's handler (`mercator.drawing`):**

- **Open:** the session's target is the drawing's key, its data `{ baseVersion }`, and the handler's state is the
  import's generation (16 hex digits). The drawing must be the caller's. A new generation is chosen, and the drawing's
  other generations go, except the current one. Its own `DrawingImport` document counts the bytes stored, with a patch
  increment, so the storage quota can be checked per batch. Batches in flight can overshoot it by at most that many
  batches.
- **Parts:**
  - `chunk:{key}` is a head chunk's JSON object. Every record in it must hash into the chunk, and all the chunks must
    have one depth.
  - `cell:{name}` is a cell's gzip, checked as it streams (§5.14). Its meta carries the cell's entities and box.
- **Commit:** `{ head }`. It sums the generation's cells and chunks exactly, checks the quota and the base version,
  swaps the generation and deletes the old one. It answers the version and the usage, and tells the live channel that
  the content was replaced.
- **Abort** deletes the generation and its `DrawingImport`, never the content's current generation: a commit that went
  through before its session recorded it stays.

**As built (2026-12-02).** The library: 22 server tests, 33 client specs. Mercator: `DrawingServiceTests`, 38 green
with the route snapshot. In the browser, the worker writes `head.json` (the head's own members), `chunks` (the head's
chunks, made by `chunkHead`), `cells` and `manifest.json` into an OPFS directory the page names, so an abort can remove
it. `DrawingImportService.import` sends each part as a slice of those files and commits `{ head }`; a failure aborts the
session.

Progress differs from the design in one point. A DXF is read front to back twice, so each pass is a phase counting bytes
of the file ("tables and blocks", "entities"). A DWG is read by pages on demand through a bounded cache: its furthest
position jumps and says little about what is left. Its reading is one phase that counts entities, on an indeterminate
bar. Then come the cells (entities written into them, of the total), the upload (bytes acknowledged) and the commit.
The commit counts nothing. Its first run showed "0 / 0", so `SparkProgressUnit` got a third value, `none`: a phase with
no figure, only its bar and state.

#### Measured end to end (2026-12-02)

`/lab/import` on desktop Chromium, against the local Mercator host and RavenDB, with the corpus files served by a local
file server under no name (`?src=`). Each drawing was read back, then deleted.

| | The corpus's largest DWG | The corpus's largest DXF |
|---|---|---|
| File | 14.1 MB | 817.9 MB |
| Entities | 222,509 | 6,848,191 |
| Worker (reading; of that the head pass) | 23.9 s (16.5 s) | 181.9 s (117.1 s; 12.8 s) |
| Cells, gzip'd | 234, 11.2 MB | 4,005, 219.2 MB; the largest 810 KB raw |
| Head records, as chunks | 1,356, 15.6 MB in 1,159 chunks, depth 3 | 40, 6.3 KB in 16 chunks, depth 1 |
| Upload | 26.8 MB, 1,393 parts, 4.5 s | 219.2 MB, 4,021 parts, 7.5 s |
| Commit | 0.87 s | 0.25 s |
| Opening it (`GET`) | 16.0 MB in 444 ms | 824 KB in 132 ms |
| A cell (`GET`, inflated by the browser) | 35 entities; 304 with its ETag | the largest: 135 KB gzip'd, 787 KB, 3,971 records, 11 ms |

- **Storage:** the DXF's drawing counts 219.2 MB of the 500 MB quota, as S14's cells measured (219 MB, §5.13).
- **The first upload after a start is slow:** 2.5 s for a 36 KB sample, then 81 ms warm (a cold host).
- **The DXF worker took 181.9 s here, against S14's 138.5 s** (§5.13). This run had the upload's changes (the head's
  chunks, the progress messages) and the host and its dev server running beside it. Which of those, if any, costs the
  43 s is not measured yet.
- **Stop during the upload** ends the import as "Stopped", the upload phase failed, and the server's storage reads 0:
  the session was aborted. **Stop during the worker's reading** ends it 114 ms after the click, with nothing on the
  server and the lock released. Its directory stays until the next import sweeps it: the stopped worker still held its
  files.

Found by these runs:

- **Opening a drawing failed in the browser** (`ERR_CONTENT_DECODING_FAILED`). `DrawingContentResult` wrote the usage
  with `JsonSerializer.Serialize(writer, …)`, which flushes the writer synchronously, and Kestrel refuses synchronous
  writes. It predates this work (§5.9's result had the same line); the tests missed it because their response body was a
  `MemoryStream`. Fixed by writing the usage as raw bytes. The tests' body now refuses synchronous writes as Kestrel does
  (`AsyncOnlyStream`); red before the fix, at that line, and 37 green after it.
- **A tab closed or reloaded mid-import left its OPFS directory behind** (27 MB each), because its cleanup never ran. A
  live reload of the bench with `?auto=1` did it three times. Each import now holds a Web Lock named for its directory,
  which the browser releases with the tab, and every import first removes the import directories no lock holds
  (`withImportDirectory`). Checked: two stale directories went at the next import's start, and none and no lock were
  left after it.
- **The head grew with the entities, against D33.** The DWG's head was 15.6 MB, and 13.9 MB of it (91%) was one
  `SortEntitiesTable`, the draw order of a block record, with an entry per entity. The head is loaded whole on every
  open, so a drawing with a draw order over millions of entities would have loaded a head that size. The DXF had no
  such table. Resolved below.

#### The draw order travels with the entities (2026-12-02, records schema 3)

A block record's draw order is the `SORTENTSTABLE` its extension dictionary holds as `ACAD_SORTENTS`, whose
`blockOwner` is that record. It lists a sorter (an entity and its sort handle) per entity it reorders. It now follows
D33's rule for the block record's own list (`$k`):

- **Each entity it names holds its sorter:** `"$d": [position in the table's list, sort handle]`, in the entity's own
  record, so in its cell.
- **The table keeps the sorters that cannot travel:** a second sorter naming the same entity, and one naming an entity
  of another block or an entity with no place. When any sorter travels, `"$p"` lists the positions of those it keeps.
  A valid drawing keeps none.
- **A load merges them by position,** in any order of cells, as it merges `$k`: a partial document's list holds the
  loaded entities' sorters, in the file's order.
- **The import knows an entity's sorter as it goes by.** The head pass built the table, with a stub per entity. The
  entities pass gives each entity the first sorter naming it, and records the position, and the head's table keeps the
  positions no entity claimed. The whole encoding finds the same sorters from the document, so the parts still equal
  the whole read.
- **Schema 3,** with its migration: schema 2 records list every sorter in the table, and the migration moves them by the
  same rule. The golden's line for `SortEntitiesTable.sorters` says so.
- **Rejected:**
  - the table as a part of its own, loaded with the cells: it still grows with the entities, and the first frame would
    wait for all of it;
  - a canonical order (sorted by place): the files written from the records would differ from those read, which the
    records' proof forbids.

Evidence:

- **Tests:** TDD, 5 tests red first, then 14 green in `records.test.ts` and `entitystream.test.ts`. They cover:
  - the format;
  - the odd sorters kept with their positions;
  - loading by cells in both orders, ending as the whole load and writing the same DWG bytes;
  - the schema 2 upgrade;
  - the import's parts equal to the whole read, for a DXF written with a draw order.

  No S4 sample has a draw order, so `testing/draworder.ts` gives one to the first sample that can hold it.
- **The corpus DWG again:**

  | | Before | After |
  |---|---|---|
  | Head | 15.6 MB in 1,159 chunks, depth 3 | 1.36 MB in 252 chunks, depth 2 |
  | Opening it (`GET`) | 16.0 MB in 444 ms | 1.7 MB in 58 ms |
  | Cells, gzip'd | 11.16 MB | 12.55 MB (the sorters moved in) |
  | Upload | 26.8 MB | 13.9 MB |

  The tables' records now hold `$t`, `owner`, `reactors` and `blockOwner` alone.
- **Still linear in the import:** the head pass holds each table's sorters with a stub per entity until the head is
  written. That is the import's memory, not the view's; its share was not measured on its own.

### 5.16 S16: the rasters (Stage 1, design of 2026-12-02)

S16 answers how long the browser takes to draw the rasters of the 6.85M-entity drawing, how many bytes they take, and
which T and R to choose (§3). This is the design it measures. What it finds goes under "Measured" below.

**What the renderer has** (read on 2026-12-02):
- `buildScene(document, options, entities)` turns entities into instance arrays per 512 m tile.
- `Renderer` draws them on any canvas that fits `RenderCanvas`, an OffscreenCanvas included. No part of the render
  library touches the DOM, so it runs in a worker as it is.
- Colours are resolved on the CPU (`styleOf`: ByLayer, ByBlock, ACI 7). `DrawStyle` carries the layer and the ByLayer
  flag, but the tile builder drops both: no layer reaches the GPU.
- The shaders anti-alias by coverage (`smoothstep`) and blend premultiplied.
- An INSERT is expanded on the CPU, through its block, up to 16 levels.

**The design:**
- **Which nodes.** A raster pass runs in the import worker, after the cells.
  - It covers each layout's tree (model space and each paper space). A block's tree is drawn through its INSERTs.
  - A node's count is the primitives in its subtree's cells, as the manifest counts them (entities, before the
    measurement below).
  - A node over T has a raster. The pass also records each batch's primitives per entity, to see whether entities
    measure the cost fairly: an INSERT brings its block.
- **What a raster covers.** Its node's square: 2^ℓ units from a multiple of 2^ℓ, at 256 px, so a pixel is 2^ℓ / 256
  units.
- **From the vectors or from its children.**
  - A node over at most R entities is drawn from the vectors: every entity whose cell's box reaches the square. That is
    its subtree's cells, its ancestors' and any neighbour's: a loose node lets an entity reach half a node out.
  - A bigger node is its four children's images, each scaled to 128 px. A child at or under T has no stored raster,
    so it is drawn for this only. The four pixels of each 2×2 block are laid over each other (decided below).
  - A node draws every cell whose box comes within `rasterMargin` pixels of its square (6 at the default sizes: half a
    point symbol and a pixel of anti-aliasing), so what is drawn in pixels shows across a seam.
- **Memory follows B, not the drawing.**
  - The pass walks each tree depth first. A node whose subtree holds at most B entities is a batch: one partial
    document, the head and the cells that reach the square. Its rasters are drawn bottom-up, then the batch is let go.
  - Above the batches, the pass only composes.
  - The head's records are parsed once and opened again for each batch.
- **Two images per raster** (D33):
  - Colour: RGBA, anti-aliased, as the screen draws it.
  - Layer: a second pass with hard edges and no blending, so each pixel holds its topmost entity's layer. R and G hold
    the layer's index in the head's layer table, and B holds 255 for a ByLayer colour. The tile builder gains a mode
    that writes these in place of the colour, and the shaders a mode that keeps a fragment only past half coverage.
- **Encoding.** Lossless, measured both ways: PNG and lossless WebP, through `OffscreenCanvas.convertToBlob`. The
  layer image must stay exact. Lossless WebP was chosen (below).
- **Where they go.**
  - A file `rasters` in the import's directory, with each raster's place in the manifest.
  - Parts `raster:{owner}:{level}:{ix}:{iy}` of the upload session, stored like the cells (§5.14).
  - **The server's side (built 2026-12-02, after T and R were chosen):**
    - A part holds the colour image and then the layer image. Its meta gives the count, where the colour ends
      (`colourBytes`) and the type.
    - The handler refuses a part when:
      - its name is not a tree node's (a pack has no square);
      - the count is missing;
      - the type is not `image/webp` or `image/png`;
      - it is over 1 MiB (two 256-pixel RGBA images, raw, are 512 KiB);
      - the colour's end does not fall inside the part;
      - either image does not start as its type does (RIFF…WEBP, the PNG signature). Nothing is decoded.
    - A raster is a document `DrawingRasters/{key}/{generation}/{raster}` with two attachments, `colour` and `layer`. The
      document holds its count, type, both sizes and the content version that wrote it.
    - Generations: a raster belongs to its generation and goes with it, like the cells. Deleted with the drawing, an
      import that is given up, and the generations a commit leaves behind.
    - The storage quota counts the images' bytes. The commit adds them to the content's total and counts the rasters
      (`DrawingContent.Rasters`).
    - The drawing's load lists them after the cells (`rasters`: name, count, type, version). Its `complete` flag also
      checks their number.
    - `GET …/{key}/rasters/{generation}/{raster}/{colour|layer}` sends an image as stored, with an ETag of the
      generation and version, as a cell's records are sent.
    - A cell's meta and a save's cell state carry its primitives (`DrawingCell.Primitives`), so a redraw after a save
      plans from the server's index.

**The candidates the spike measures:**
- T: 4,096 (= C, so a leaf cell never needs one) and 16,384. The view draws at most T entities per tile; a 1080p screen
  shows about 40 tiles.
- R: 4T and 16T.
- B: 262,144, with its memory measured.

The comparison: a synthetic drawing's raster and its vectors side by side at the switch zoom, with their pixel
difference.

**Built (2026-12-02):**
- The render library:
  - the tile builder's layer mode (`colours: 'layer'`);
  - the shaders' hard mode (`u_hard`);
  - `Renderer.layerPass`, `transparent` and `readFrame`;
  - `RasterDrawer` (two renderers sharing one glyph atlas, which now has a version, so each renderer uploads it);
  - `rasters.ts`: `planRasters`, `rasterBatches`, `runRasterPlan` and `composeRaster`, tested without a GPU.
- The import worker's pass is `raster-pass.ts`.
- The bench:
  - `/lab/import?stream=1&rasters=T,R,B` takes several candidates, apart by `;`, measured on one read of the file;
  - the worker's heap is sampled over CDP (`Runtime.getHeapUsage`), as in S14;
  - the comparison is `/lab/rasters`.

**Measured (2026-12-02, Chrome, the owner's desktop), the corpus's 818 MB DXF, 6,848,191 entities.** The counts are
still in entities here; the decisions below move them to primitives.

| T / R (B = 262,144) | Kept | Composed | Drawn only for a parent | PNG | Lossless WebP | Pass | Heap peak |
|---|---|---|---|---|---|---|---|
| 4,096 / 16,384 | 1,390 | 396 | 318 | 74.2 MB | 45.2 MB | 96.9 s | 94 MB |
| 4,096 / 65,536 | 1,390 | 134 | 50 | 60.1 MB | 36.5 MB | 93.4 s | 100 MB |
| 16,384 / 65,536 | 396 | 134 | 113 | 5.7 MB | not measured | 60.3 s | 109 MB |
| 16,384 / 262,144 | 396 | 61 | 24 | 5.0 MB | not measured | 59.1 s | 97 MB |

- **Loading takes 47–49 s at every candidate**:
  - 81 batches, the largest 270,918 entities;
  - 7.40M entities loaded in all, 1.08× the drawing, because a cell that reaches several batches loads with each;
  - each entity is decoded once more for drawing, and that is the pass's floor. Drawing took 2.7–8.7 s.
- **The whole import** with the pass took 258.6 s, against about 162 s without it: reading 98 s, the cells 61–64 s.
- **Memory follows B:** the pass peaked at 94–109 MB, against 91–98 MB during the cells.
- **Encoding.**
  - Lossless WebP through `convertToBlob` came out 39 % under PNG and encoded faster: 11.8 s against 17.7 s for the
    same rasters.
  - The first 16 rasters were decoded again in each drawing:
    - the layer images came back exact;
    - the colour, stored unpremultiplied, came back exact in the DXF;
    - in the DWG, 63,171 of 4.19M bytes were off by one level. The browser rounds its premultiplying its own way.
- **The corpus's largest DWG** (222,509 entities, blocks included):
  - 75 rasters in one batch of 105,372 entities, 11.4 s;
  - **18.1 primitives per entity**, against 1.0 in the DXF.

**The comparison** (`/lab/rasters`: 100,000 synthetic entities filling a 2,048 m node, 8 m per pixel):

| Against the vectors | Max diff | Mean diff | Pixels off by more than 16 |
|---|---|---|---|
| The raster drawn from the vectors | 2 | 0.02 | 0 % |
| The raster composed from its four children | 255 | 35.7 | 37 % |

- At this density the image is nearly solid; the difference image shows the rims of point symbols. Line widths
  (1 px) and point symbols (9 px) are in pixels, so a child scaled to half carries them at half their size.
- 99.4 % of the pixels at least half covered in colour have a layer in the layer image.

**The comparison again (2026-12-02, after the decisions below).** A pixel-by-pixel difference measures mostly noise
in a dense mix of colours. A vector pixel shows its topmost primitive, a composed one the mean of four. So the bench
also gives:
- where each image covers (a channel more than 16 from the background);
- the difference once each 4×4 block is averaged, the colour as the eye takes it in.

The composition the decisions keep (four pixels laid over each other) is set beside the averaging S16 first had:

| Synthetic node | Primitives | Covered: vectors / over / averaged | Coverage disagrees: over / averaged | 4×4 mean diff: over / averaged |
|---|---|---|---|---|
| 100,000 entities | 186,878 | 90.4 / 82.7 / 82.1 % | 7.7 / 8.4 % | 26.6 / 35.5 |
| 40,000 entities (just over R) | 74,477 | 62.2 / 51.8 / 51.0 % | 10.5 / 11.2 % | 30.0 / 39.7 |
| 40,000, point symbols at 1 px | 74,477 | 52.4 / 48.5 / 47.4 % | 4.0 / 5.0 % | 18.2 / 28.2 |

- Laying the pixels over each other is closer than averaging on every measure. A raster drawn from the vectors stays
  within 1 level over 4×4 blocks.
- Most of what remains is the point symbols: with them at 1 px, the coverage that disagrees falls from 10.5 to 4.0 %.
- The rest is inherent to composing. At the parent, the vectors draw each pixel-sized primitive twice as large in
  drawing units, and the last pass wins a pixel; a composed pixel mixes its four.

**Decisions (mine, 2026-12-02, from these):**
- **T, R and B count primitives, not entities** (D33 amended).
  - The DWG's 18.1 primitives per entity would let a tile of T entities draw 18 times what the gate allows.
  - The import counts primitives in the walk that takes each entity's box: segments, arcs, points, glyphs and fill
    vertices, with an INSERT adding its block's count, settled like its box when the block comes later.
  - The index entry carries the count beside the box (`ENTRY_PRIMITIVES`), a cell sums its entries', and the manifest
    and the raster plan use it.
  - **A defect found on the way, in the boxes too.** A block whose own entity waited for a block defined later gave
    the INSERTs met in the meantime a box and count that were not whole, and nothing settled them. The fix: such a
    block waits (`BlockBoxes.wait`) until the import settles its entities, so an INSERT of it waits as well.
- **T = 4,096 primitives.** S1 drew its 1M synthetic entities (1.87M primitives) in 61 ms, so 16.7 ms is about 510K
  primitives. At 40 tiles a view draws at most 40T: 164K primitives at 4,096 (about 5 ms), 655K at 16,384 (about
  21 ms, over the gate). 16,384 would store 12 times fewer bytes, but the gate decides.
- **R = 16T = 65,536.** Against 4T: a third of the composed rasters (134 against 396), 19 % fewer bytes, a little
  faster.
- **B = 262,144** stays. The peak was under 110 MB.
- **Lossless WebP**, through `OffscreenCanvas.convertToBlob` at quality 1. A browser that writes no WebP gives PNG,
  and the raster records its type.
  - The colour is stored unpremultiplied, as an image holds it. Its one level of error is not visible.
  - The layer image is opaque, so it is stored as it is, and must come back exact: the import's `verify` checks it.
  - The library's own exact PNG encoder is dropped.
- **A composed pixel lays its four over each other**: covered 1 − Π(1 − aᵢ), in the mean colour of what covers it.
  - A one-pixel line covers half of each block it crosses, so it stays a whole pixel, as the parent drawn from the
    vectors draws it.
  - Averaging halved it at each composed level: lines would fade towards nothing at the top of a large drawing. That
    is a defect, not a likeness, and it grows with the drawing.
  - Measured above: closer than averaging on every measure.
  - A point symbol still comes out at half its size per composed level. Accepted: the overview shows where points are,
    and its rasters are at least two levels above the switch to the vectors (R = 16T), so the switch itself never
    shows a composed raster.
  - *Not chosen:*
    - **Doubling the pixel sizes of a child drawn for composition** (my first answer). It cannot reach the children
      that are kept: they are drawn at their own size and reused. Each would need a second drawing per composed level
      above it, at 2^k.
    - **Drawing every node above the batches from the vectors**, each batch drawn into each node it reaches and laid
      over what is there. It is exact. But each batch draws once more per level above it (about 81 × 3 drawings
      for the DXF), and a cell must count once per node: a batch's own cells apart from the extras it loads, and the
      cells above the batches loaded again per node.
      - Kept for when an overview is found wanting.
- **A cell is drawn into every square it comes within `rasterMargin` pixels of** (6 at the default sizes). Picked by
  its box alone, a point 2 px inside a seam lost the part of its symbol that crosses it, in the neighbouring raster.
  It changes what a node loads, not what it counts.
  - **A defect it brought, found on the DXF (2026-12-02): a node whose margin pulls in more than B draws only what its
    box reaches.**
    - The run hung after the cells. Paused over CDP, the worker was loading one batch into a partial document: 6.6M
      primitives in, a 1,370 MB heap, still loading after 30 minutes.
    - That batch was a single node at level 39 with 250 primitives of its own. A stray entity across the origin had made
      the top node the root. At level 39 a pixel is 2.1 × 10⁹ units, so the margin is 1.2 × 10¹⁰ units, and every
      cell of the drawing came within it.
    - The fix: when the margin would load more than B, the node draws only the cells its box reaches
      (`RasterLimits.b`). Such a node's pixels are far coarser than its neighbours' cells, so what crosses its seam is
      a pixel or two. Its children still choose from what reaches with the margin, and theirs is half as wide.
    - TDD: the planner's test red first (each neighbour loaded 20,000 through the margin, against B = 16,384), then
      green.
    - *Not chosen:* composing such a node from its children. In the DXF, that goes about 17 levels down before the
      margin stops reaching the drawing. And a single cell over R would split all the way to the floor level.
- **The redraw after a save comes with the saves, in Stage 2** (mine, 2026-12-02).
  - Stage 1 is the viewer: its editor saves nothing. D2 has each stage build only on the stages before it, and a redraw
    with no save to follow would have no caller to build or test it against.
  - D33 stands: the editor redraws the rasters over what a save changed, and their ancestors. Stage 2's "Saving as
    operations" carries it (plan, Stage 2), with what the server does about a raster a save left behind.
- **Open:** the loading's 48 s. Batches in parallel workers would divide it; that waits for S17's numbers.

**Counted in primitives, measured (2026-12-02, the corpus's largest DWG, 222,509 entities).** The import counted
6.06M primitives; the scenes the batches built drew 6.30M. The import counts an arc as one primitive, while the scene
builder cuts a large one into several.

| How a batch is made | Batches | Pass | Largest batch loads |
|---|---|---|---|
| One per subtree of at most B | 106 | 47.6 s | 395,787 |
| Packed while their own counts stay under B | 10 | 14.9 s | 855,335 |
| Packed while what they load stays under B (chosen) | 29 | 23.1 s | 395,779 |

- One batch per subtree took four times the single batch the entity counts gave (11.4 s). Most of the 46 blocks' cells
  reach every batch through the INSERTs, so each batch loaded them again.
- **Decision (mine): a batch packs consecutive subtrees, depth first, while the primitives it loads stay at most B.**
  - A subtree is a unit when it is drawn from the vectors or what it loads is at most B. A larger one is split into its
    children.
  - "Loads" counts every cell that reaches the unit's square: its subtree's, its ancestors' and its neighbours'
    (`RasterPlan.loaded`). It errs high, because the cells of units packed together are counted once per unit.
  - *Not chosen:* packing by the subtrees' own counts. It was the fastest, but a batch loaded 855K primitives, 3.3 × B,
    and memory would follow the drawing again.
  - The largest batch above is a single unit, a node drawn from the vectors whose square the blocks' cells reach, so B
    bounds what is packed, not what one node needs. Its 395,779 is within 1.6 × B.

**The DXF at the chosen limits (2026-12-02, T = 4,096, R = 65,536, B = 262,144; counted in primitives, the margin, the
packing, and the margin bounded by B).** The DXF draws 1.0 primitive per entity, so its counts match its entities. The
first table's row is the same limits counted in entities, before the margin.

| | Before the margin | Now |
|---|---|---|
| Kept / composed / drawn only for a parent | 1,390 / 134 / 50 | 1,390 / 134 / 56 |
| Batches | 81 | 49 |
| Loaded | 7.40M (1.08×) | 9.83M (1.44×) |
| Largest batch | 270,918 | 333,554, a single unit |
| Loading | 47–49 s | 71.1 s |
| Pass | 93.4 s | 102.7 s |
| Lossless WebP | 36.5 MB | 35.9 MB |
| Heap peak in the pass | 100 MB | 112 MB |

- The margin is the extra loading. A cell near a seam now loads into both batches.
- The whole worker: 271.6 s. Reading took 105 s, the cells 63 s and the rasters 103 s.
- Memory still follows B. The entities and the cells peaked at 50 MB, the pass at 112 MB.

### 5.17 S17: opening at any size (Stage 1, design of 2026-12-02)

S17 answers how soon the 6.85M-entity drawing shows its first frame, cold and from the cache, and whether panning and
zooming over all of it holds D16's gate (§3: a first frame within 2 s on desktop, cold; p95 ≤ 16.7 ms). This is the
design it measures. The viewer built here is Stage 1's viewer, not a lab page.

**What there is** (read on 2026-12-02):
- **The renderer** draws one scene. A scene is a list of 512 m tiles of instance arrays with Float64 origins, and
  `setScene` replaces all of them.
  - Its overview rasters (S1's impostors) are made at runtime, from 1 m per pixel up.
- **The server** serves:
  - the head, its chunks, and the index (cells: node, entities, primitives, box, version; rasters: node, count, type,
    version);
  - each cell's records, gzip'd, with an ETag;
  - each raster's images, with an ETag.
- **`PartialDocument`** opens the head and loads cells.
  - Nothing unloads.
  - Each load merges into the whole of the block record's entity list. The DXF's hang in S16 showed what that costs:
    the 4,005 cells loaded one by one into one document took over 30 minutes.
- **The editor's route** is a stub.

**The design:**
- **The level a view draws.** A view at p units per device pixel draws the nodes of level ℓ = ⌈log₂(256 p)⌉, clamped to
  the floor level.
  - A raster's pixel then spans one to two of the screen's.
  - A 1080p screen shows about 40 tiles, the count that §5.16 set T by: a frame draws at most about 40T primitives
    from the vectors.
  - Above the top node, the view shows the top node's raster, scaled down.
- **Each node in view is a tile:**
  - **a raster** when the index has one: its colour image, drawn as one textured quad;
  - **otherwise its vectors**: the cells whose box comes within `rasterMargin` pixels of its square, as the raster pass
    draws them (§5.16). Its own count is at most T.
  - **While its data loads**, the nearest ancestor's raster stands in, cropped to the tile. Without one, the tile stays
    empty.
- **Vectors only where no raster is.** A cell loaded for a vector tile can also reach a raster tile beside it, and that
  raster already holds it. ~~The frame marks the raster tiles in the stencil buffer, so vectors draw only outside
  them.~~ The frame marks the **vector** tiles' squares in the stencil buffer, and the vectors draw only inside them
  (built 2026-12-03). Then it draws the rasters.
  - Why the other way round: a cell also reaches tiles that show a stand-in while their own cells load, or nothing.
    Masking out the raster tiles alone would let it draw over those. Marking the squares that draw vectors keeps every
    cell to the tiles that asked for it.
- **A cell's scene.**
  - The viewer's worker builds each cell's scene once per version, as its own 512 m tiles. It transfers the arrays to
    the page. The renderer keeps them as a tile set per cell, and draws the sets of the cells its vector tiles need.
  - The worker builds in batches, as the raster pass does. ~~Per batch:~~
    - ~~a partial document is opened from the head;~~
    - ~~the block cells are loaded, their records parsed once;~~
    - ~~the batch's cells are loaded and their scenes built;~~
    - ~~the document is let go.~~

    **Changed when measured (2026-12-03): the worker keeps one document** with the head, the blocks and the cells its
    batches loaded. A cell it holds is drawn again without loading it twice. Past 200,000 loaded records
    (`MAX_LOADED_RECORDS`, about what a batch of B primitives loads), the next batch opens a new one.
    - The evidence, on the corpus's largest DWG (46 block cells), timed per batch in `CellSceneBuilder.timings`:

      | Per batch | Opening the head | Loading the blocks | Loading its cells | Drawing |
      |---|---|---|---|---|
      | A document per batch | 8–47 ms | 177–450 ms | 0–30 ms | 5–129 ms |
      | One document kept | 23 ms, once | 277 ms, once | 0–68 ms | 0–133 ms |

      The view settled 266 ms after the scripted path instead of 1,410 ms, and 141 of its 300 frames lacked nothing
      instead of 84.
    - The worker's memory follows the record limit, not what the user has seen. The limit also bounds the merge of
      each load into model space's list, which grows with the list (§5.16's hang). The page holds the GPU's copy within a
      budget.
- **The page's budgets**, least recently drawn first out:
  - the cells' tile sets: 256 MB of vertex data;
  - the rasters' textures: 128 MB, 512 colour images.
- **The cache** (D5, D33): OPFS, per drawing.
  - It holds the cells' gzip'd records and the rasters' images, by generation and version, so a cached copy is current
    when the index says so, without a request.
  - It is least recently used first out, within 1 GB across drawings.
- **The layer images** come with the layers panel (Stage 1, below). S17 draws the colour.
- **S1's runtime impostors are off** in this view. A vector tile is bounded by T, and the stored rasters are the
  overview.
- **The measurement** (`/lab/view`, D31): the kept DXF and the corpus's largest DWG.
  - The first frame, cold (cache emptied) and from the cache.
  - The frame times over a scripted pan and zoom across the whole drawing, at 1080p on desktop.
  - The page's and the worker's memory.

**The drawing it opens (2026-12-03): the corpus DXF imported end to end, its rasters included**, through
`/lab/import?keep=1`. That is the production import, at T = 4,096, R = 65,536, B = 262,144.
- **The upload:** 5,411 parts (16 head chunks, 4,005 cells, 1,390 rasters), 255 MB in 15.4 s. The commit took 342 ms.
- **The worker:** 449 s, its raster pass 185 s, the heap at 111 MB. The bench run before it (§5.16) took 272 s and
  103 s on the same file. The difference is not explained yet. S17 times the import again on its way.
- **Read back:**
  - the load gives an index of 998 KB in 190 ms, marked `complete`;
  - its cells' primitives add up to the drawing's 6,848,191;
  - a raster's colour image is 2.4 KB of WebP that decodes to 256 × 256, and revalidating it answers 304.

**What was built (2026-12-03).** Each part is in a library, tested without a GPU, unless it is the app's own wiring:
- **The tile plan** (`view-tiles.ts`, 8 tests): `viewLevel`, `planView` (the tiles in view nearest the centre first, each
  a raster or the cells that reach it within the margin) and `standIn`. `standIn` takes a predicate, so the page asks
  for the nearest *held* ancestor, not merely a stored one.
- **The page's tiled view** (`tiled-view.ts`, 5 tests): `TiledView` turns a plan into the renderer's frame and lists
  what it lacks.
  - A vector tile draws once all its cells have loaded. Until then it shows its held ancestor's crop, and a cell it
    waits with counts as drawn, so it is not evicted before its neighbours arrive.
  - Over a budget, it evicts what was drawn longest ago, then what loaded earliest; never what the frame draws.
- **The renderer** (`renderer.ts`):
  - tile sets by key, each with its own GPU buffers, so a cell goes alone;
  - raster textures by key, and `renderTiles(frame)`: the vector squares into the stencil, the sets' vectors inside
    them, then the rasters as quads with a crop (`u_crop` in the impostor shader). The context asks for a stencil.
  - **No mipmaps on the rasters.** A view draws a raster at one to two screen pixels per raster pixel, so only a view
    above the top node shrinks one, and the drawing is small there. A texture is then 256 KB, and the 128 MB budget is
    the design's 512 images.
  - **A GPU tile keeps only what drawing reads** (key, bounds, origin, tallest text). Its arrays are on the GPU and go
    with the caller's tile, so the page does not hold the vertex data twice.
  - The renderer takes the glyph atlas as `GlyphPixels` (pixels, version, cap height): the page mirrors the worker's
    atlas, which the worker posts before the cells that use its new glyphs.
- **The worker's cell scenes** (`cell-scenes.ts`, 5 tests): `CellSceneBuilder`, as decided above, and
  `readCellRecords`, which inflates a cell's stored body.
- **The cache** (`byte-cache.ts`, 4 tests): `ByteCache` over an OPFS directory (`opfsDirectory`), 1 GB.
  - A name holds the drawing, its generation, the item and its version. A name that is there is current, and a save's
    new version is a new name.
  - Opening a drawing removes its other generations.
  - What was used longest ago goes first: this session's reads and writes in order, and before them a past session's
    files by when they were written. OPFS keeps no read times.
- **The server:** a cell asked for as `Accept: application/gzip` comes back as its stored bytes, `application/gzip`
  with no `Content-Encoding`, and every cell answer says `Vary: Accept`. The cache keeps the bytes as stored and
  inflates them when it reads them; without `Accept` the browser still inflates as before. Its test went red first
  (`Vary` missing), then green.
- **The gestures** (`gestures.ts`): the bench's wheel, drag and pinch, moved into the library for the bench and the
  viewer. They are typed structurally, since the worker imports the package whole and has no DOM types.
- **The app:**
  - `viewer/view.worker.ts` fetches the index, opens the head for model space's handle, the layouts and the
    linetypes, and loads every block cell once. Then it serves the page's `want` lists: rasters first, eight at once;
    then cells in batches of up to R primitives. Each `want` replaces the last, so what the view no longer needs is
    not fetched.
  - `DrawingViewerComponent` plans each frame, uploads what arrives, and asks for what is missing whenever that
    changes.
  - The editor route `/d/:key` shows it (wheel, drag, pinch; a double click or "Whole drawing" zooms to the extents).
  - `/lab/view` measures it.
- **Checked in the browser:**
  - The rasters' orientation, on a synthetic image: a 2 × 2 WebP whose top-left pixel alone is red, decoded as the
    worker decodes it, draws red in the square's top-left quarter only, and its crop fills the square.
  - The same check on the corpus could not decide it: the lowest rasters are so dense that their vectors cover 57–60%
    of the square and the magnified raster 99%, either way up.
  - The editor route opens the DXF to a complete frame at the extents.

**Measured, at 1920 × 1080 in Chromium on this desktop** (`/lab/view`; the server warm; a cold open fetches with
`no-store` and the cache off; "cached" is the second open with the cache on):

| | DXF, cold | DXF, cached | DWG, cold | DWG, cached |
|---|---|---|---|---|
| Entities | 6,848,191 | | 222,509 | |
| Index (head and cells' index) | 180 ms | 195 ms | 67 ms | 59 ms |
| Block cells at open | none | none | 46 in 485 ms | 46 in 365 ms |
| **First complete frame** (D16: ≤ 2 s) | **630 ms** | **873 ms** | **1,200 ms** | **1,148 ms** |
| Cells, of them from the cache | 31 | 42, 41 | 25 | 27, 27 |
| Rasters, of them from the cache | 44 | 36, 34 | 19 | 17, 16 |
| **Frame interval** p50 / p95 / max (D16: p95 ≤ 16.7 ms) | 4.2 / **8.6** / 16.7 ms | 4.2 / **8.8** / 16.7 ms | 4.2 / **12.4** / 37.6 ms | 4.2 / **8.4** / 29.1 ms |
| The frame's own work p95 / max | 1.2 / 3.2 ms | 0.9 / 3.2 ms | 1.0 / 15.6 ms | 0.8 / 2.0 ms |
| Path frames that lacked nothing, of 300 | 57 | 62 | 78 | 79 |
| Settled after the path | 85 ms | 40 ms | 312 ms | 71 ms |
| Held: vertex data / rasters / GPU in all | 0.5 / 10.2 / 10.7 MB | 0.7 / 9.4 / 10.2 MB | 10.2 / 5.0 / 16.2 MB | 10.3 / 4.5 / 15.8 MB |

- **The path:** 150 frames zooming from the whole drawing into its densest cell, down to 1 cm per pixel or 4,096 times
  closer, then 150 frames panning a circle around it, one view per animation frame. Chromium's frames here come every
  4.2 ms, so the interval is the work, not vsync.
- **Both gates hold on this desktop at 1080p:**
  - the first complete frame is within 2 s, cold and cached;
  - the frame interval's p95 is at most 12.4 ms.

  A frame that waits for data draws what it holds and the stand-ins: most of the path's frames lack something, and
  none of them waits.
- **The cache does not beat a warm local server.** The index (always fetched) and the parse dominate. It is there for a
  real network and a server far away, which this desktop does not measure.
- **One of four runs in an iframe timed out** at 240 s, the DWG cold. Its state was not captured. The same run passed
  directly (above) and in an iframe again (1,180 ms). Two changes followed:
  - The bench now reports the viewer's state when a wait runs out (`diagnose()`).
  - A failed batch no longer ends the view: before, the page's unchanged `want` list was never sent again, and the view
    would wait forever. The worker now marks only an open's failure as fatal. The page asks again after 0.5 to 16 s,
    up to six times.

- **The page's heap** reads 170–175 MB, and an idle lab page reads 170 MB: that is the dev build's own, not the
  viewer's. The viewer's data is on the GPU (the `gpuMB` column).
- **The worker's memory is not measured:** a worker has no `performance.memory`, and
  `measureUserAgentSpecificMemory` needs a cross-origin-isolated page. The record limit above bounds it.
- **The first open of a session** took 2,067 ms to a complete frame on the DXF (index 610 ms), against 650 ms warm:
  the server's first requests and the dev server's first build of the worker.

**Open, after S17:**
- **One cell of 227,161 primitives** uploads in one go on the page: one frame interval of 25–88 ms in the DWG's runs.
  Splitting an upload across frames would smooth it.
- **A stand-in only looks up.** Zooming out shows a tile empty until its raster loads, though its children's rasters
  are held.
- **Every block cell loads at open** (46 cells on the DWG, 372–590 ms), as the raster pass does. A drawing whose
  blocks are large pays that before its first frame.
- **The head is fetched whole at every open** (1.0 MB on the DXF, 1.7 MB on the DWG; 90–190 ms here). It is not
  cached, so the index is always current.
- **Model space only.** Paper-space layouts came with the layouts (§5.23).
- **The DXF import's 449 s** against the bench's 272 s (above) is still unexplained. S17 imported the DWG (222,509
  entities, 45.4 s end to end) but did not time the DXF again.

### 5.18 Point symbols (Stage 1, 2026-12-03)

> **Amended by the styles PRD** (`docs/mercator_styles_symbols_PRD.md`, #752, #757): a point may take a symbol from a
> style drawing (D28), placed as an INSERT (D6). Its size is in print millimetres at the drawing's scale or in world
> units, shown in one of three display modes (D4, D29–D31), which replaces Q24's one fixed size.

D16 and Q24 fix a point symbol's size on screen: 0.25rem, whatever the scale. Until now every POINT was drawn as a cross
in a circle, 9 device pixels across.

**Decided (mine): a POINT is drawn as the drawing's own `$PDMODE` symbol, at 0.25rem. Its `$PDSIZE` is not used.**
- `$PDMODE` is AutoCAD's point style for the whole drawing: a figure plus 32 for a circle and 64 for a square. The
  figures are 0 a dot, 1 nothing, 2 a plus, 3 a cross and 4 a tick upward.
  - AutoCAD takes 0–4, 32–36, 64–68 and 96–100. Any other value draws a dot (`pointSymbolOf`).
  - A dot alone fills the symbol; inside a frame it marks the centre.
- `$PDSIZE` sizes the symbol in drawing units or as a share of the view. Q24 fixes the size on screen instead.
- Why: the corpus's two kept drawings differ.

  | Drawing | `$PDMODE` | What it shows |
  |---|---|---|
  | The kept DXF | 0 | a dot |
  | The largest DWG | 35 | a cross in a circle |

  The old fixed cross in a circle was wrong for the first and only near for the second. Mode 1 matters too: a
  drawing that draws its points through blocks hides the POINT entities with it.
- "Set per style" (D16) comes with Stage 3's survey point styles. They carry their own figures and sizes, so a point
  will then carry its style. Until then the drawing's one style is its `$PDMODE`, and the size is the renderer's.

**Built:**
- `points.ts`:
  - `PointSymbol`;
  - `pointSymbolOf(mode)`;
  - `POINT_SIZE_REM` = 0.25;
  - `pointSizeInPixels(rootFontPx, devicePixelRatio)`;
  - `DEFAULT_POINT_SIZE` = 4, a 16-pixel root font at one device pixel per CSS pixel.
- `buildScene` takes `Scene.pointSymbol` from the header. `setScene` applies it, and so does `setPointSymbol` for a
  tiled view, whose worker sends it with the index.
- The point shader draws the figure and the frames as one-pixel strokes, and mode 1 skips the pass.
- The viewer and `/lab/render` size the symbol from the page's root font and device pixel ratio. A raster is drawn at
  `DEFAULT_POINT_SIZE`, and its margin (`rasterMargin`) falls from 5.5 to 3 pixels with it.
- Tests: 5, red first, then green (`points.test.ts`, and a scene test for `$PDMODE`).

**Checked in the browser:**
- On `/lab/render`'s synthetic survey, each of modes 0, 1, 2, 3, 4, 32, 34, 64 and 99 was drawn at 21 pixels around
  one point and read back. Each drew its figure and frames, and mode 1 drew nothing.
- Both kept drawings open in the viewer with their own symbol, at 4 device pixels.

**Open:**
- The kept drawings' rasters were drawn before this change, with the 9-pixel cross in a circle. A drawing imported
  from now on draws its own symbol in its rasters. The rasters after a save (Stage 2) redraw what changed only.
- A raster is drawn once for every screen, at `DEFAULT_POINT_SIZE` raster pixels. That is one to two screen pixels
  each, so on a screen of two device pixels per CSS pixel its points show at 2–4 CSS pixels, against the vectors'
  4. This is the same as the one-pixel lines already.

### 5.19 The frame gate (Stage 1, 2026-12-03)

The gate (D16, Q25, D33): a frame's p95 at most 16.7 ms at every zoom, on desktop, at any size.

**How it is measured** (`/lab/view?gate=1`, after S17's path):
- Every zoom from the whole drawing in, halving, down to a millimetre per pixel. At each zoom the view is loaded
  first, then a circle of 100 pixels' radius is panned in 60 frames, which brings in what lies beside the view.
- Each frame gives three numbers:
  - **its interval**, from one animation frame to the next, as the user sees it;
  - **its CPU**: planning, culling and submitting;
  - **its GPU**: `GpuTimer` (render library), over `EXT_disjoint_timer_query_webgl2`.
- S1 measured a frame's cost as a render plus a one-pixel `readPixels`: the CPU and the GPU to completion (§5.1),
  because the automation window paces `requestAnimationFrame`. The GPU timer measures the same work without stalling
  the pipeline. The interval also holds what the browser does: compositing the canvas, and its own pacing.
- **The desktop:** Intel Iris Xe (integrated) through ANGLE on Direct3D 11, Chrome 158, 1920 × 1080. Here the
  animation frames come every 4.17 ms, so an interval is a multiple of that.

**Results.** Each column is the worst zoom of the sweep. The path is S17's zoom and pan, measured in the same run.

| Drawing | Zooms | CPU p95 | GPU p95 (max) | CPU + GPU p95 | Interval p95 | Path interval p95 / max |
|---|---|---|---|---|---|---|
| Largest DWG, cold | 21, 1,110 m to 1 mm per pixel | 3.2 ms | 11.4 (12.3) ms | 12.2 ms | 4.6–20.9 ms | 12.6 / 71.1 ms |
| Kept DXF, cold | 7, 9 cm to 1 mm per pixel | 1.8 ms | 5.9 (7.0) ms | 6.7 ms | 8.3–12.9 ms | 8.4 / 29.1 ms |

- The DXF's sweep starts at 9 cm per pixel because its whole extent fits 173 m across the screen.
- **Verdict: the gate holds at every zoom on both drawings by S1's measure.** The frame's work is at most 12.2 ms
  (CPU p95 + GPU p95, an upper bound on their sum's p95).
- **The interval as seen** keeps p95 within 16.9 ms (four ticks) at every zoom of the DXF, and at 19 of the DWG's 21.
  At 17.4 m and 0.27 m per pixel it is 20.6–20.9 ms, five ticks: there the GPU's 6–9 ms of ours, and the browser
  compositing a 1080p canvas on the same integrated GPU, pass four ticks.
- **The GPU's share by pass,** at four of the DWG's zooms, each the median of seven frames with one pass left out:

  | m per pixel | All | Without segments | Without arcs | Without points | Rasters only |
  |---|---|---|---|---|---|
  | 8.69 | 3.7 ms | 1.7 ms | 2.5 ms | 2.7 ms | 1.3 ms |
  | 1.09 | 4.5 ms | 1.6 ms | 4.3 ms | 4.4 ms | 1.3 ms |
  | 0.272 | 4.4 ms | 2.1 ms | 4.3 ms | 4.4 ms | 1.3 ms |
  | 0.00424 | 5.2 ms | 1.8 ms | 2.7 ms | 3.2 ms | 1.2 ms |

  Segments are most of it; hatches and glyphs are nothing on this drawing. A frame drew 89,000–312,000 instances.

**What the gate found, and what was fixed:**
- **The server refused the viewer (429).** Spark's per-IP limiter allows 150 requests per 10 s over `/spark`,
  `/connect` and `/api/mercator` together. The viewer reads each cell and raster in its own request: a cold open of
  the DWG asks for about 90 at once, and the gate's sweep for hundreds.
  - One gate run collected 21 refusals. The viewer counted every failure over its whole life, so after six it gave up,
    and the view went blank.
  - S17's one unexplained timeout (§5.17, four runs in a row) was this, before the retry fix.
  - **Fixed in Spark, generically:** `SparkRateLimiterOptions.Budgets`, named budgets per caller. An endpoint that
    carries `[SparkRateLimitBudget(name)]` draws on the caller's bucket of that name instead of the shared one.
    - An ASP.NET policy attached to a route only adds to the global limiter; it cannot loosen it.
    - A name with no budget draws on the shared bucket, so a misspelling never unthrottles a route.
    - Three tests: the separate bucket went red first, then green; the unknown name and the binding from
      configuration.
    - The route snapshot (`RouteTableSnapshot`) records a route's budget as `rate-limit=budget:<name>`, since a budget
      loosens what a route may be asked. Its test went red first; Mercator's three content routes show it.
  - **In Mercator:** the drawing's index, cells and rasters draw on `mercator-content`, 1,000 per 10 s per caller,
    which `Spark:RateLimiter:Budgets` can override.
  - **In the viewer:** a 429 is waited out (0.5–16 s) and never counted toward giving up. Only failures in a row are
    counted, and anything that arrives resets them.
  - Since then, no refusal in 5 cold opens and 2 sweeps.
- **Uploads stalled frames.** The page uploaded a batch of cells the moment it arrived.
  - A Chrome trace of one cold path showed the cause. In its worst gap (33 ms), the page's main thread worked 3 ms
    and the GPU process 29 ms, executing our WebGL commands. `bufferData` returns at once; the GPU process copies
    later, and the next frame waits for it.
  - **Fixed:** `UploadQueue` (render library) hands the GPU at most 4 MB per frame (`UPLOAD_BYTES_PER_FRAME`), in the
    order the cells arrived, and at least one cell. A queued cell is not asked for again, and the view is not
    complete until the queue is empty. Its tests went red first.
  - The worst interval of a cold path fell from 37.7–146 ms (five runs) to 25–71 ms (four runs), and a frame's own
    uploads stay under 15 ms.
- **A stand-in looks down too** (§5.17's open point): a raster tile whose raster has not loaded shows its children's
  rasters, when every one the index has is held. That is a zoom out. Otherwise it shows its nearest held ancestor's
  crop, and otherwise whatever children it has. Its test went red first.

**Open:**
- **One stall of 170.8 ms** at 1.09 m per pixel in the DWG's sweep, and the 71 ms path maximum, are not located.
  Candidates, neither proven:
  - a cell over the 4 MB budget, which still uploads alone;
  - the rasters' textures, uploaded on arrival and outside the budget. The trace shows the GPU process creating a
    shared image for 9–11 ms at a time.
- **The phone** is the owner's step (§9), as for S1.
- The gate reads frames on one desktop with an integrated GPU. A discrete GPU would leave more room, a weaker one
  less.

### 5.20 The lab routes in dev builds only (Stage 1, 2026-12-03)

D31: the lab pages exist in dev builds only.

**What was built:**
- The six lab routes (`/lab/render`, `snap`, `dwg`, `import`, `rasters`, `view`) moved from `app.routes.ts` to
  `lab/lab.routes.ts`. The production configuration replaces that file with `lab.routes.production.ts`, which has
  none (`fileReplacements` in `project.json`).
- **The production build compiles only what `main.ts` reaches** (`tsconfig.app.production.json`). With the
  apps' usual `src/**/*.ts`, the Angular compiler still compiled every bench component, and it bundles the worker of
  every component in its program, whether anything imports it or not. Two workers went out with nothing to load
  them:
  - the lab's DWG reader, 660 kB;
  - the import's streaming worker, 1.46 MB. Until the drawing list's upload uses `DrawingImportService`, only
    the import bench does. It comes back on its own when the drawing list imports the service.
- **The test** (`production-build.test.mjs`) runs on `node --test` as the app's `test` target, after the
  production build, and CI's "Angular suites" job runs it with `@spark-apps/*`. It reads the built scripts and
  checks three things:
  - the control: the editor's route `d/:key` is in them as a string, so a lab path would be seen;
  - no lab path (`lab/…`) and no bench selector;
  - no orphan script: every script is named by `index.html` or by another script. The service worker's own files
    are exempt.
- **Red first, both times:**
  - before the replacement, the lab check found all six bench chunks and the paths in `main`;
  - after it, the orphan check found the two workers, and `ngsw-worker.js`.
  Green after the production tsconfig. Production now emits one worker, the viewer's.
- The dev host still serves the lab pages.

**Found on the way:** the production configuration builds Angular's service worker (`serviceWorker`, from the
template), but nothing registers it, and D5 keeps Mercator online only. It is harmless while unregistered. The test
exempts its files rather than drop the option, which is not D31's to decide. *Decided 2026-12-03 (§5.31):* the
repo's PWA guard requires every app to register it, so Mercator now does, and it still caches no data.

### 5.21 Layers (Stage 1, built 2026-12-03)

> **Superseded in part by the styles PRD** (`docs/mercator_styles_symbols_PRD.md` D14, D43): one dropdown of four states,
> Edit, Snap, Frozen and Hidden, saved with the drawing (DWG: Snap = locked, Frozen = locked + no snap in Mercator's
> xdata, Hidden = frozen), in place of the session-only on/off, freeze and lock.

The layers panel (§6, Stage 1): on/off, freeze, lock, colour. D33 already set how rasters take part: a raster's layer
image holds each pixel's layer and a ByLayer flag, and the shader hides and recolours by it. What follows decides the
rest.

**Where things stood:**
- The layer image is drawn and stored with every raster (S16), but the viewer loads only the colour image.
- A vector primitive carries its RGB, not its layer. Toggling a layer would mean building every held cell's scene
  again: up to the 256 MB budget, re-uploaded at 4 MB per frame (§5.19).
- Off and frozen layers are left out when drawing (`DrawContext.hidden`), so they are in neither the vectors nor the
  rasters. A layer that starts off could not be turned on.

**Decided (mine):**
- **Layer state is applied on the GPU, for vectors and rasters alike.**
  - Every primitive carries 4 more bytes: its layers and the ByLayer flag (the layout is under "Two layers per
    primitive", below).
  - A layer-state texture holds each layer's visibility and current colour.
  - The vector shaders drop a primitive whose layer is hidden, and give a ByLayer one its layer's colour. The raster
    shader does the same through the layer image.
  - A toggle is then one texture upload, at once, at any size.
  - The cost is 4 bytes per instance: a segment goes from 24 to 28 bytes, an arc 28 to 32, a point 12 to 16 (to be
    measured on the DWG, below).
  - Rejected: building the scenes again on each toggle (seconds of re-upload); a palette packed into the colour
    bytes (lossy past 1,024 colours).
- **Off and frozen layers are drawn,** into the scenes and the rasters (`draw`'s `all`), and hidden by the state. A
  layer that starts off can be turned on. Their primitives count toward the budgets and the raster thresholds: that
  is the price of an instant toggle.
- **Two layers per primitive,** as AutoCAD decides visibility:
  - its own layer: a block's entity on layer 0 takes its INSERT's, as now. It gives the colour, and its off and its
    freeze hide the primitive;
  - its top-level entity's layer: freezing it hides the whole block, while turning it off hides only what is on it.
  - The 4 bytes: the own layer in 15 bits with the ByLayer flag in the 16th, then the top-level layer.
  - An INSERT nested between them is not represented: freezing its layer does not hide its content. This is accepted.
  - Today's drawing hides a whole INSERT when its layer is merely off. That was wrong, and it goes.
- **A raster keeps one layer per pixel (D33):** the layer that decides the pixel, which is its own layer unless its
  top-level layer is frozen.
  - The hidden layers are drawn first and the shown ones over them. A layer that starts hidden can never punch a hole
    in a shown one, so the first view is exact.
  - A layer turned on later shows under the shown ones until the view reaches vectors.
- **The state belongs to the session in Stage 1.** The viewer does not save it; Stage 2 saves it with the drawing.
  - Off and freeze both hide.
  - Lock is shown and toggled; it means something once editing does (Stage 2).
  - A colour change recolours ByLayer primitives only, as in AutoCAD.

**Built (2026-12-03):**
- **The render library** (`@mintplayer/mercator-render`):
  - `draw.ts`: `drawEntity(entity, sink, context, mode)`, where the mode is `shown`, `all` or `hidden`. Every style
    carries `top`, its top-level layer, and `DrawContext.hides(style)` decides as above.
  - `scene.ts`: `PRIMITIVE_BYTES = 8` and `SceneOptions.layers`.
    - A layer image's scene writes the deciding layer: the frozen top-level layer, with its own-colour flag.
    - `hidden-first` draws every layer, the hidden ones first. It is the raster's order.
  - `layers.ts`: `LayerState`, `layerStatesOf(context)` and `layerStatePixels(states)`, a 256-wide RGBA texture whose
    alpha is 255 shown, 128 off, 0 frozen.
  - `shaders.ts`: a shared `LAYERS` block in the five vector shaders (`uvec4 a_layer`, `texelFetch`), and `RASTER_FS`,
    the stored rasters' own pass.
  - `renderer.ts`: `setLayers(states)`, `applyLayers`, and `setRaster(key, colour, layer)`. The layer image is a
    second texture with NEAREST filtering.
- **The viewer:** the worker builds the cells' scenes with `layers: 'all'`, sends the layer table in `opened`, and
  fetches each raster's `/layer` image beside `/colour`. The page's `setLayer(index, change)` uploads the texture and
  draws a frame.
- **The panel** (`layers-panel.component`): a `bs-offcanvas` with a row per layer.
  - Each row has a colour swatch that opens a `bs-color-picker`, and three `bs-toggle-button`s for on, freeze and
    lock, each with its `<spark-icon>`.
  - The icons are registered in `icons.ts`, the app's first: `layers`, `lightbulb(-off)`, `snow`/`sun`,
    `lock`/`unlock`.

**Measured on the DWG (26 layers, all on), 2026-12-03:**

| View | Held instances | Vertex bytes | Of which layer bytes | Before (computed) |
|---|---|---|---|---|
| Extents (2 rasters) | 4 | 2,092 | 280 | 1,812 |
| 1/8 of extents (1,517 tiles drawn) | 236,854 | 7.28 MB | 1.01 MB (13.9 %) | 6.27 MB (+16.1 %) |

- **How it was measured:**
  - The layer bytes were read from the GPU itself: each pass's byte buffer through `VERTEX_ATTRIB_ARRAY_BUFFER_BINDING`
    and `BUFFER_SIZE`. Half of every byte buffer is layer bytes.
  - "Before" subtracts them. It is not a run of the old code.
- **The rasters:** a raster now holds two textures, 512 KB instead of 256 KB at 256², so the 128 MB budget holds half as
  many. Kept as it is: a view draws few rasters (2 at extents, 1 at 1/8).
- **A toggle:** `setLayer` takes under 0.01 ms (the median of 21), and the frame after it is an ordinary one: 4.1 ms of
  CPU at 1,517 tiles.
- **Turning layers off, at extents, by pixel counts on the canvas** (`readPixels`, every pixel more than 24 levels from
  the background):
  - 9,649 pixels are drawn. With every layer off, 1,548 were left, and with every layer frozen the same.
  - All 1,548 were faint, the anti-aliased fringe. The layer image is drawn with hard edges, so a fringe pixel has
    colour but no layer.
  - Fixed in `RASTER_FS`: a pixel with colour but no layer takes a neighbouring texel's layer. After the fix, 0 pixels
    are left; with the layers back on, 9,643.
- **Up close, on vectors:** with every layer off, 0 pixels are drawn.
- **ByLayer recolour:** turning every layer magenta changed 97,911 pixels where the drawing is ByLayer (334 tiles). The
  first view tried had only entities with a colour of their own, and changed none, which is correct.
- **The panel**, checked through the DOM (its layer names are real data, so no screenshot):
  - 26 rows of 3 toggles;
  - all 79 icons hold an `<svg>`, none the `bi` fallback;
  - on, freeze and lock change the viewer's state, the row dims, and the colour picker opens.

**Defects found while building:**
- **The arc sort reordered a raster's layers.** `sortArcs` sorts a tile's arcs by radius, so a hidden arc could follow
  a shown one and take a shared pixel of the layer image. A hole would then open in the shown arc whenever the hidden
  layer stayed hidden.
  - Fixed: a tile records where its shown arcs start (`shownArcsFrom`), the sort keeps the two groups apart, and each
    keeps its own radius classes.
  - Test: `keeps a raster scene's shown arcs after its hidden ones`. It was written after the fix, so it never ran red:
    a TDD slip.
- **Impostors kept the old state.** `setLayers` now releases them; the tiled viewer has none, but a scene's overview
  does.

**Open:**
- Neither kept drawing has a layer that starts off or frozen (26 and 2 layers, all on). The raster path for such a
  layer is covered by the scene tests only, until a drawing with one is imported.
- Saving the state is Stage 2.

### 5.22 Navigation (Stage 1, built 2026-12-03)

Navigation (§6, Stage 1): zoom, pan, zoom extents and window, named views. Wheel, drag and pinch, and zoom extents
(the button and a double click), came with S17's viewer. What follows decides the rest.

**Decided (mine):**
- **One fit for every target.** `fitView(box, width, height)` gives the view that shows a box whole in a canvas, with
  5 % to spare. Zoom extents, the window and a named view all use it.
- **Zoom window, as AutoCAD's `ZOOM W`:**
  - A button arms it, and the next drag draws the window: a rectangle over the canvas while the pointer moves.
  - Releasing the pointer fits the window, and the viewer goes back to panning: one window per arming.
  - A drag under 4 CSS pixels, Escape, or the button again, cancels it.
  - It is `attachZoomWindow` in the render library, beside `attachViewGestures`, so that SC's pointer path (D28) can
    take it over. While it is armed, the view gestures are off, the wheel too: one gesture owns the pointer at a time.
- **Named views are the drawing's VIEW table,** in a "Views" menu (`bsDropdown`).
  - Listed: the model-space views (flag bit 1 clear; the DWG reader sets it from the "pspace" bit) that look straight
    down (direction along +Z).
  - A view's centre is in its display coordinates, whose origin is its target, so its world centre is the target plus
    the centre.
  - Its twist is not shown: the viewer does not rotate (D10's views have none). A twisted view shows its centre and
    size, unrotated.
  - Not listed: paper-space views, which the layouts' tabs list (§5.23), and views that look another way, which a 2D
    viewer cannot show.
  - The worker sends them in `opened`, from the head, so no cell is needed.

**Built (2026-12-03):**
- `navigation.ts` (render library): `fitView`, `FIT_MARGIN`, `NamedView` and `namedViewsOf(document)`.
- `gestures.ts`: `attachZoomWindow(canvas, holder, { rectangle, done })`, which returns its cancel.
- The viewer:
  - a "Zoom window" `bs-toggle-button`, the dashed rectangle over the canvas, and a crosshair cursor while it is armed;
  - Escape cancels it;
  - a "Views" button with a `bs-dropdown-menu` (`*bsDropdown`), shown when the drawing has named views.
- Tests: `navigation.test.ts`, 6, red first (the module was missing): the fit and its degenerate box; the views'
  filter and world boxes; the window's fit, its y axis, a short drag, and cancelling.

**Checked on the DWG, in the browser (2026-12-03):**
- **The zoom window:** dragging the middle quarter of the canvas zoomed ×3.81, which is 4 / 1.05 exactly, and moved
  the centre by 0.00002 pixels.
  - The rectangle showed while dragging and went after, and the viewer was back to panning: a 50-pixel drag panned 50
    pixels.
  - Escape disarmed it.
- **The named views:** the DWG has 3 model-space plan views, none twisted. The menu lists 3, and picking one centres
  the view on its box, within 0.0005 m (the probe's rounding).
- The icons (`bounding-box`, `bookmark`) render as `<svg>`.

### 5.23 Model space and layouts (Stage 1, built 2026-12-03)

A tab per layout, its paper space and its viewports (§6, Stage 1). Plotting them is D21's, a later stage; this is
viewing. The import already cuts every layout's block into cells and rasters (§5.16), and the viewer opened model
space alone.

**What the kept drawings hold** (their indexes, 2026-12-03):
- The DWG has 9 layouts, 153 block records and 51 owners of cells. Model space is 180 cells; every other owner is 1 to
  4 cells.
- The DXF has 3 layouts, and its two paper spaces are empty.

**Decided (mine):**
- **Tabs, as AutoCAD's:** "Model", then each paper layout in its tab order (`Layout.tabOrder`), by its name. An empty
  paper space still gets its tab.
- **A paper space is drawn as model space is:** its own index (its owner's cells and rasters) and its own `TiledView`.
  - Model space's view is kept while a layout is open, because its viewports show it.
  - A layout's view is released when another tab opens.
  - Each tab keeps its own view, and a tab opened for the first time starts at its extents.
- **Viewports show model space,** clipped to their rectangle.
  - Which: a layout's VIEWPORT entities that are on (`activeStatus` above 0, no `ViewportOff` flag), other than its
    first (ID 1), which is the paper space itself. Their borders are drawn already.
  - Where: the rectangle at `center` with `width` and `height`, in paper units.
  - What: model space centred on `viewTarget` plus `viewCenter`, at `viewHeight` model units over the viewport's
    height.
  - How: model space's `TiledView` plans and draws that view in the viewport's pixels, under a scissor and on its own
    stencil, after the paper space.
  - Per-viewport frozen layers (`frozenLayers`, VPFREEZE) are applied with the layer state of §5.21: one texture
    upload per viewport.
- **Not shown in Stage 1:**
  - a viewport's twist (the viewer does not rotate, §5.22);
  - a clip boundary that is not its rectangle (drawn as the rectangle);
  - a viewport that looks other than straight down (left empty);
  - the paper sheet and its margins. The background stays dark, as the rasters were drawn on it.
- **The worker finds a layout's viewports** by reading all of its cells' records when its tab opens: viewports are
  entities, in the cells, not in the head. The kept drawings' layouts are 1 to 4 cells.
- **Paper space is drawn over its viewports,** as AutoCAD draws it: the stored rasters are transparent (§5.16), so its
  rasters cover nothing. Its own lacks go to the worker first: few cells, and they show where the viewports are.
- **The viewports' plans share one frame** of model space's `TiledView` (`frames`): one view's frame would let go of
  what another viewport draws, over the budget.
- **A paper tab's Views menu** lists the paper-space views (`flags & 1`); the model tab keeps model space's (§5.22).
  A paper view names no layout, so every paper tab lists them all.

**Built:**
- `@mintplayer/mercator-render` (`layouts.ts`):
  - `layoutTabsOf(layouts, blocks)`: the tabs, each by its block record's handle, as the server names its cells. A
    layout's block is its `associatedBlock`, or else the block record whose `layoutHandle` names it.
  - `viewportViewOf(viewport)`: a viewport's rectangle on paper, the model point at its centre, its scale (model units
    per paper unit), its frozen layers by name and whether it is twisted; null for one not shown (above).
  - `viewportPass(view, paper, width, height)`: the part of the viewport on screen to plan, and the pass (the model
    view for the whole canvas and the scissor). The canvas's GL viewport is never resized, so a viewport larger than
    the GPU's largest viewport still draws.
- `Renderer`: `renderTiles(frame, pass?)` draws a `TiledPass` within its scissor on a stencil of its own, without
  clearing; `clearFrame()` clears for a frame drawn in passes.
- `TiledView`: a key `prefix` (the layout's owner and a slash) before every key the renderer sees, so the views of two
  layouts share one renderer; `frames(plans)`; `release()`, when a tab closes.
- `namedViewsOf(document, 'model' | 'paper')`.
- The worker: every layout's cells and rasters in `opened`, in one list where each layout's cells start at its
  `firstCell`; rasters by `owner/cellKey`; a `viewports` request, read into a document of its own.
- The viewer: a `bs-tab-control` at the bottom, one `bs-tab-page` per layout with an empty pane; model space's view kept
  and the open paper layout's; each tab's view kept; `viewports()` for the lab.

**Checked (2026-12-03, on the kept drawings; DOM and pixel counts, no screenshots):**
- The DWG has 9 tabs. The tab strip sits on the canvas's bottom edge, and its panes are 0 px high.
- 7 of its 8 paper layouts show model space through one viewport each, at scales 30, 50, 50, 150, 150, 500 and 500.
  Each is complete 76–259 ms after its tab opens (cached), with 53,877–209,462 lit pixels inside the viewport.
- The eighth has only its sheet's own viewport (ID 1), read from its record, and shows paper space alone.
- Clipping, on a 1:500 layout: 18,213 lit pixels outside the viewport with it and without it; inside, 150,024 with and
  1,360 without (the paper-space lines over it).
- VPFREEZE, forced: every layer frozen in that viewport leaves 1,360 inside (paper space's alone) and 18,213 outside
  (paper space keeps the drawing's state); restored, 150,024 again.
- The viewport half off screen (−502 to 502 px): its visible half draws (101,681 lit), complete.
- Each tab keeps its view: model space zoomed ×4 and the paper view both come back as left.
- The DXF has 3 tabs; its two empty paper spaces open complete, with no viewport and no extent. No failures, no console
  warnings.

**Defects found and fixed:**
- **A tab reported itself complete before its first frame:** `complete` stayed true from the tab left, so
  `whenComplete()` resolved at once (`waitedMs` 0, nothing drawn). Opening a tab now clears it.
- **The DXF's layouts keep no block:** its three Layout records store no `associatedBlock`, and its block records each
  name their layout (`layoutHandle`: 0x22 for model space). Its paper tabs were missing; `layoutTabsOf` follows the
  block records too (test written red first).

**Open:**
- Neither kept drawing has a viewport that freezes layers: the path is checked by forcing it, not on a real one.
- Paper space's held cells are few, but model space's grow with each layout's viewports: 15.1 MB of vertex data after
  the DWG's 8 layouts, within the 256 MB budget, which evicts as for one view.

### 5.24 Measuring and object snaps (Stage 1, built 2026-12-03)

> **Since the point-on-shape work** (`docs/mercator_point_on_shape_PRD.md` D22), the centre below is offered from a
> circle's or an arc's curve only while "Confirm a point on a shape" is off, or for a typed `CEN`. With the switch on, the
> curve gives its distances and the centre snaps near the centre alone. A snap also carries the shape it lies on
> (`SnapResult.on`).

Distance, area, angle, point coordinates and the inverse, on object snaps: endpoint, midpoint, centre, node,
quadrant, intersection, perpendicular, tangent, nearest, and insertion (§6, Stage 1). Stage 0 built the snapping
(`SnapIndex`, S2, §5.1) over a whole loaded document. Since D33 the page holds no entities, only the GPU's tiles: Float32
offsets, with no entity, no chord flag and no insertion point. D18 as revised: one index per loaded cell, snapping where
the view shows vectors.

**Decided (mine):**
- **Snaps are built in the worker, on demand, while a measuring tool is armed.**
  - The page asks for the snaps of the cells its frame draws as vectors.
  - The worker loads those cells into its builder's document, from its cache, and draws each cell's entities through
    `EntityGeometry`, every layer included.
  - It packs each cell's primitives in doubles, D10's precision, each with its own and its top-level layer.
  - Built with every scene instead, a viewer who never measures would pay for them: a second drawing pass per batch, and
    their memory.
  - The page keeps a cell's snaps while the tool is armed and the cell is held. Disarming drops them all.
- **The page filters by the session's layer state**, as the GPU hides (§5.21): a primitive whose own layer is off or
  frozen, or whose top-level layer is frozen, does not snap.
- **One scorer.** `SnapIndex.snap`'s ranking becomes `snapAmong(cursor, radius, options, candidates)`, which the
  Stage 0 index and the cells' snaps both call. The cells' candidates are pooled first, nearest box first, so an
  intersection of two entities in different cells is found.
- **Where the view shows rasters, nothing snaps** (D18): the cursor gives a free point, and zooming in gives snaps.
- **The aperture is 10 CSS pixels,** AutoCAD's APERTURE default. Every snap runs; a button (and F3) turns them off.
- **The marker is AutoCAD's glyph for each kind,** in an SVG overlay over the canvas, with the kind's name beside it.
- **The tools, from a Measure menu:**
  - **Distance:** two points. The readout gives the distance, ΔX, ΔY and the bearing. That is the inverse (COGO), so
    the inverse is this tool, not a fifth one.
  - **Area:** points until Enter, or a click on the first point. It gives the area and the perimeter, the polygon closed.
  - **Angle:** the vertex, then a point on each arm. It gives the angle from the first arm to the second, at most
    a half turn.
  - **Point:** one point. It gives X (east) and Y (north).
  - A click picks a point, at the snap when there is one. A drag still pans, and the wheel zooms. Escape ends the tool,
    and a second click on the same menu item starts it again.
- **Units (D10):** metres, to 3 decimals; areas in m², to 2 decimals. Angles in gon by default, as a bearing from north;
  degrees and DMS are the other choices. The unit is always shown with the value. Until the regional pack comes with the
  CRS display (the next item), the default is the Belgian one: every kept drawing is in Belgian Lambert. Grid and ground
  distances side by side come with the CRS, which gives the scale factor.
- **The arithmetic is framework-free** (`libs/mercator/core`, `measure.ts`): the page only picks points and shows the
  result.
- **Paper tabs measure paper space;** measuring through a viewport waits for the editor. Changing tabs ends the tool,
  so its snaps are always the open layout's.
- **Snaps rank by their geometry, not their boxes** (added after the browser check, below). An index query takes the
  items whose boxes are within the aperture, at most 256, nearest box first. `snapAmong` then measures how near each
  item's geometry comes (its points, segments, curves and a curve's centre), drops those beyond the aperture, and ranks
  the rest by it. Intersections are tried among the nearest 16.
- **Picking:** a click within 4 CSS pixels of where it pressed picks; further, it was a drag, and panned. A second
  pointer makes it a pinch, which picks nothing. A double click no longer zooms to the extents while a tool is armed.
  The tool has an End button besides Escape, for touch.
- **A zero distance shows no bearing** ("–"): with the cursor on the first point, `atan2` of signed zeros reads 0g or
  200g.

**Built:**
- **Core** (`measure.ts`): `inverse`, `polygonMeasure`, `angleAt`, the `Measurement` (its points, `add`, `finish`, the
  live `result(cursor)`), and `measureReadout(result, unit)`: the rows with their units (gon and degrees to 4 decimals,
  DMS seconds to 1).
- **Snap:**
  - `snapAmong`, the one ranking; `EntityGeometry(context, 'all')` keeps each primitive's own and top-level layer.
  - `packSnaps` packs a cell's primitives in doubles with their layers; `CellSnaps` indexes a pack (Flatbush in
    doubles).
  - `snapCells` pools the cells; `layerFilter(states)` hides as the GPU does.
  - `SnapCellSet` on the page: what to ask for, what to keep, the snap among the drawn cells.
  - `MeasureTool`: the cursor (snapped, or closing an area on its first point), the picks, the rubber band.
  - `SNAP_GLYPHS`: AutoCAD's markers as SVG paths.
- **Render:**
  - `attachPointPicker` and `worldAt`/`cssAt`. (§5.29 folded the picker into `attachViewGestures`.)
  - `TiledViewFrame.drawnCells`, and `CellSceneBuilder.entities(cells)`, which the worker draws snaps from.
  - `DrawContext.indexOf` indexes a layer the document gained after the context was made, so that layer's state
    still hides its entities. A Stage 0 test had failed on HEAD for this, with an off layer added after the context.
- **Worker:** a `snaps` request, 8 cells a batch, from the cache through its builder's document.
- **Viewer:**
  - The Measure menu, the Object snaps toggle (and F3), the SVG overlay with the marker and its name, and the readout
    card with its angle unit (gon, deg, DMS).
  - 23 translation keys; the `rulers` and `magnet` icons.

**Checked** (in the browser on the kept DWG, real mouse events, numbers only):
- **Distance:** 1 px from a 3.280 m segment's end and then from its other end, the readout said 3.280 m. The
  markers were Intersection at the first end (another line crosses there) and Endpoint, the segment's, at the second.
- **Picking and snaps:**
  - A 60 px drag panned and picked nothing.
  - F3 removed the marker and brought it back.
  - With the segment's layer off, the segment did not snap.
- **Units and area:**
  - The unit menu turned the bearing to degrees.
  - Three picks and Enter closed an area of 2.26 m², the shoelace of the picked points, drawn as a polygon.
- **Ending and paper:**
  - Escape ended the tool: no overlay, no readout, 0 bytes of snaps.
  - In a paper tab, Point gave X and Y, and snapped among that layout's cells only.
  - Going back to model space ended the tool.
- **Cost:**
  - Zoomed in to vectors, 19 cells were drawn. Their snaps (9.1 MB) came in batches of up to 8, 8–174 ms each in
    the worker, all within 275 ms of the frame.
  - At the extents, 2 small cells were vectors; the rest were rasters, and do not snap.
- **Console:** no errors, no warnings.

**Defects found:**
- **3 px from a line's end, the marker said Nearest.** The aperture held 65 index items, and 59 of their boxes held
  the cursor: long lines and big polylines. The cap of 48, by box distance, left the line out (it ranked 61st).
  - Stage 0's `SnapIndex` had the same cap, so it had the same defect.
  - Fixed by the ranking above, with a red test first: 80 long diagonals around the cursor, and a short line's end
    0.05 from it.

**Open:**
- **Snap kinds seen in the probe:** endpoint, intersection, perpendicular and nearest. The unit tests cover centre,
  quadrant, node, tangent, insertion and midpoint; neither kept drawing was searched for them.
- **The snaps take about as much as the vertex data of the same cells** (9.1 MB for 19 dense cells). They are held
  only while a tool is armed, and only for the cells the view holds. No separate budget yet.
- ~~**Touch:** the picker works with one finger, but no hover means no rubber band until the point is placed. The loupe
  (D5) comes with touch navigation.~~ Done in §5.29: a held finger aims, with the band, the snap and the loupe.

### 5.25 The CRS and the live coordinate readout (Stage 1, built 2026-12-03)

The drawing's CRS shown, with the cursor's coordinates live (§6, Stage 1; D6, D20). The core already has the Belgian
Lambert projections (`crs.ts`, from EPSG's Guidance Note 7-2) and proj4js's seven-parameter shift (`transforms.ts`).
S6 measured proj4js with NGI's grid, read by geotiff.js, within 0.064 mm of PROJ, but only in a spike.

**Decided (mine; the owner was away and asked me to go on):**
- **The CRS comes from the drawing's record** (`Crs`, an EPSG code; new drawings get EPSG:31370; `VerticalDatum` is
  optional). The index already sends both, and the worker passes them on when it opens the drawing.
- **The readout is a strip at the canvas's bottom right:**
  - the CRS's name, with its code as the tooltip;
  - the cursor's X (east) and Y (north) in it, in metres to 3 decimals, live;
  - the same point in a second CRS of the user's choosing.
  - It shares the bottom edge with the layouts' tabs, one bar: the tabs on the left, the strip on the right. On a
    narrow screen the strip wraps onto a line above the tabs. Off the canvas, and over the strip itself, it shows no
    numbers.
- **The second CRS:** for a CRS of the Belgium pack, it is the other Belgian Lambert (72 ↔ 2008), ETRS89 geographic
  (φ and λ in DMS, seconds to 4 decimals: about 3 mm), or none. The default is the other Lambert, the conversion
  Belgian surveyors make most. The choice lasts for the session until there are user settings.
- **BD72 ↔ ETRS89 goes through NGI's grid (D20).** Proj4js applies the grid, which geotiff.js reads, as S6 did.
  - The grid loads on first use (767 KB).
  - Until it has loaded, or if it fails to, the second CRS shows the seven-parameter result marked "≈". That result is
    11–30 cm off (S6).
  - **Outside the grid's area** (2.46° to 6.54° E, 49.45° to 51.57° N), proj4js has no answer: it returns nothing
    and logs. PROJ takes another operation there, and so does Mercator: the seven parameters, marked "≈".
    - The test runs in ETRS89 before proj4js is asked, 0.003° inside the edge: the grid's area is in BD72, and the
      two differ by about 0.0015°. Belgium lies inside it.
    - A point no projection answers shows "–".
- **The grid comes in at build time (Q27).**
  - The core library's `generate` target (`tools/mercator-grids.mjs`) downloads `be_ign_bd72lb72_etrs89lb08.tif` from
    cdn.proj.org and checks it against its pinned SHA-256 (`eb5cb182…7e68cfa`, 766,519 bytes, fetched 2026-12-03).
  - It is gitignored (`libs/mercator/core/grids/`), like every file a build writes.
  - The app serves it at `/grids/` as an asset; the service worker caches it lazily.
  - The app's `serve` and `build` and the core's `test` depend on the target.
  - hBG18 waits for heights (the vertical datum, Stage 3): a 2D readout shows no Z.
- **Credit (CC BY 4.0):** while the grid is in use, the strip credits it: "Grid © 2014-2016 Nicolas SIMON, NGI",
  linking the licence. An About page comes with the legal pages (Stage 1, below).
  - "In use" means the grid has loaded and the second CRS crosses BD72. The credit stays while the cursor is outside
    the grid's area, so the strip does not change width as the cursor moves.
- **A CRS outside the packs** shows its code, marked unverified (D6), and offers no second CRS: proj4js has no
  definition for it without a pack.
- **A paper tab** shows paper coordinates: no CRS, no unit, no second CRS.
- **While a measuring tool is armed,** the readout follows the snapped point, so it shows what a click would pick.
- **The arithmetic is framework-free** (`libs/mercator/core`): `transforms.ts` loads the grid and transforms;
  `coordinates.ts` gives the choices, the names and the rows.

**Built:**
- **Tool:** `tools/mercator-grids.mjs`, the core's cached Nx `generate` target. It keeps a grid already there with the
  right hash, and writes a download whole or not at all. The app's `build` depends on `^generate`, as its `serve`
  already did; the app serves `libs/mercator/core/grids/*.tif` at `/grids/`.
- **Core:**
  - `transforms.ts`: `transformPoint(from, to, point)` gives `{point, approximate}`, and `transform` maps it.
    - Converters are cached.
    - `loadBd72Grid(bytes)` imports geotiff.js on first use and reads the grid's area.
    - `crossesBd72` and `approximate`.
    - `ETRS89`, `BD72_GRID_FILE`, and `proj4Grid` on Lambert 72's CRS.
  - `coordinates.ts`: `crsName`, `crsKnown`, `secondCrsChoices`, `coordinateRows` (X/Y in metres, φ/λ in DMS, bare
    on paper, "–" with no answer) and `secondCoordinates`.
  - geotiff 3.0.5 (MIT; its dependencies MIT, Apache-2.0, Zlib, BSD-3-Clause and CC0).
- **Worker:** `opened` carries the drawing's CRS; one without a CRS reads as Lambert 72.
- **Viewer:**
  - The strip, with the second CRS's menu, "≈" with its reason as the tooltip, and the credit.
  - The bottom bar that holds the strip and the tabs.
  - The grid's load on the first readout that crosses BD72.
  - 7 translation keys.

**Checked** (2026-12-03):
- **Tests:** the core's 47 are green, each new one red first.
  - S6's 168 points through the grid, both ways, are within 1 mm of PROJ 9.5.1.
  - Lambert 72's (0, 0) falls back to the seven parameters, marked approximate.
  - The rows, the names and the choices.
- **In the browser,** on the kept DWG, with real mouse events. The views were set at S6's points, away from the
  drawing; the drawing's own coordinates are not reported.
  - **At rest:** Lambert 72, the second CRS Lambert 2008, no numbers; the grid not loaded.
  - **The first move:** X and Y exact. Lambert 2008 marked "≈", 0.4 mm from PROJ's seven-parameter result (8 cm from
    its grid result).
  - **The grid:** fetched in 8 ms (766,519 bytes) and in use 275 ms after the first move.
  - **After the grid:** three S6 points, (150000, 160000), (230000, 140000) and (70000, 200000), read within 0.5 mm of
    PROJ's grid result. That is the 3-decimal rounding. No "≈"; the credit shown.
  - **The menu:**
    - ETRS89 gave φ 51°06'16.4186" N, λ 3°13'35.3905" E for the third point, credited.
    - "No second system" left no second numbers and no credit; Lambert 2008 came back.
  - **The drawing's own area** lies outside the grid's area: numbers marked "≈", and no console output.
  - **Elsewhere:**
    - Over the strip, no numbers.
    - In a paper tab, "Paper", bare X and Y, and no second CRS; back in model space, as before.
  - **Measuring:** armed, the readout showed the snapped point (a Nearest snap) to 0.43 mm, the rounding.
  - **Cost:** an update takes 15 µs, transform included.
  - **The bar:**
    - At 1920 × 1080 the tabs and the strip share the bottom line.
    - At 390 × 844 the strip wraps above the tabs, full width, without overlapping them.

**Defects found:**
- **The page threw on the drawing's own area** ("Cannot read properties of undefined (reading 'x')" in proj4js). Its
  points lie outside NGI's grid, where proj4js returns nothing. Fixed by the fallback above, with a red test first.

**Open:**
- **The About page** with the grid's credit and the third-party licences, with the legal pages.
- **The deployment's image** must run the core's `generate` before its Angular build (deployment, Stage 1, below).
- ~~**On touch,** the readout follows a finger only while it pans; the loupe (D5) comes with touch navigation.~~ Done in
  §5.29: a held finger shows the coordinates under it, with the loupe.

### 5.26 The library: the drawing list, upload, quotas and the cache (Stage 1, built 2026-12-03)

> **Amended by #819** (`docs/mercator_drawing_folders_PRD.md`, 2026-12-10): My drawings is a file manager with folders,
> and Upload is the file manager's, into the open folder (its D16). The `UploadDrawing` action and its task dialog below
> are gone; the storage line shows below the list.

Stage 1's library (§6; D26, D29, D33). Much of it is already in place:
- the list is Spark's query page "My drawings", with New (D26 revised);
- the drawing quota withholds New and says why (#735);
- only the owner can read a drawing: the row filter, and the API's 404 (`Anonymous_callers_get_401_and_other_users_404`);
- uploads go through Spark.Files' sessions with their progress (§5.15);
- the viewer's cache keeps cells and rasters in 1 GB, oldest first (§5.17).

What production lacks:
- **No way to the viewer:** a row opens Spark's detail page, and nothing links to `/d/:key`.
- **No upload:** it exists only on the lab's import bench, which production leaves out (D31).
- **Storage:** the storage quota shows only as a refused upload.
- **The cache outlives the account:** after a sign-out it stays in the browser.

**Decided (mine; the owner was away and asked me to go on):**
- **A row opens the viewer.** Drawing's model gets `"route": "d/{id}"` (Spark #602), and the client mounts the viewer
  with `sparkObjectRoute`. The row's link, Spark's redirects and every other link to a drawing then go to the viewer.
  - Without a slug (`"slug": false`): a drawing's name can hold personal data, such as a parcel owner's name (D26),
    and a slug would put it in URLs, browser history and logs.
- **Upload is a query action beside New.** "Upload" is a custom action on My drawings (`showedOn: query`, no
  selection), granted to signed-in users as New is.
  - **The flow:** the action asks the browser through a client method, `mercator.uploadDrawing` (Spark's retry
    `Invoke`). The browser opens a dialog: a file input for a DWG or DXF, then the import's phases in
    `<spark-progress>`, with Cancel.
  - **The browser makes the drawing,** named after the file without its extension, through the API's create. It
    imports into it with `DrawingImportService`, and deletes it if the import fails or is cancelled.
    - Not the server: the action runs again from the top for each answered step, so a create there would run twice.
    - The API's create already holds the drawing quota.
  - **After the import,** the browser answers the drawing's key. The action checks the drawing is the caller's and
    navigates to it. A cancel ends the action quietly.
- **Both quotas withhold New and Upload.** Past the drawing quota or the storage quota, the list withholds both and
  says why. The server still refuses on its own: the create (403), each batch and the commit (§5.15).
  - The upload dialog shows the storage used of the quota, which the action passes to it.
- **The cache belongs to one account.**
  - The page records whose cache it is: a SHA-256 of the user name, never the name itself.
  - When the signed-in account differs (a sign-out, another account), it empties the viewer's cache and any import's
    leftover directory before it records the new one.
  - *Since 2026-12-14* it empties the shape clipboard too (shortcuts PRD D29). The clipboard came later and had been
    left out, so on a shared browser the next user could paste what the previous one copied last.
  - It acts only once the sign-in state is known: `/me` has answered.
  - A deleted drawing's files stay until the budget evicts them; only its own account could have reached them.

**Decided while building (2026-12-03):**
- **The action is `UploadDrawing`, labelled "Upload".** Spark's resolver names a custom action after its class without
  "Action" (`CustomActionResolver`), so `UploadDrawingAction` is `UploadDrawing` in actions.json, security.json
  (`UploadDrawing/Drawing`, signed-in users) and the disable hook. The label comes from translations.json.
  - `requiresClient: "mercator.uploadDrawing"`: a browser without OPFS or workers shows Upload disabled with Spark's
    reason, instead of a dialog whose import cannot run.
- **The generic halves went into the libraries** (the owner: "ship as much generic code as possible into the
  libraries"):
  - **`SparkFileTaskDialogService`** (`@mintplayer/ng-spark/files`): a modal that asks for one file (ng-bootstrap's
    `bs-file-upload`), runs a task on it with its phases in `<spark-progress>`, and cancels it. It mounts itself on
    `document.body`, as the secret dialog does.
    - A failure keeps the dialog open with the error, so the user can choose another file.
    - A cancel aborts the task's signal and waits for the task to settle, so whatever it made is removed before the
      dialog answers. A task that finished as it was cancelled answers its value: what it made is complete.
    - While a task runs, Escape and the close button are off and the backdrop never closes it: Cancel is the way out.
  - **`provideSparkAccountScope(key, clear)`** (`@mintplayer/ng-spark/auth/core`): records the account's SHA-256 (or
    `anonymous`) in `localStorage[key]` and runs `clear` before it records another. A `clear` that throws records
    nothing, so the next change or visit tries again.
    - For "the sign-in state is known", `SparkAuthService` gained `settled`: false until `/me` has answered (or failed),
      or a sign-out or account deletion cleared the user. Before, a null `user()` meant both "not asked yet" and
      "signed out".
    - **Corrected 2026-12-18:** the scope asks `confirmed`, not `settled`. A `/me` that failed for want of a connection, or
      while the server restarted, settled as "nobody", and the kept drawings and the copied shapes were deleted. Now only a
      user, a 401 or 403, or a sign-out counts as the server's word.
  - Mercator keeps only its parts: the client method (`import/upload-drawing.ts`: create, import, delete on failure)
    and the clear (`drawing-cache-scope.ts`: the `mercator-view` directory and the unlocked import directories).
- **Upload is withheld on the list only, not at submit** (found in the browser, below). The action makes nothing itself:
  the browser's create does, and the API refuses that past either quota, with its reason in the dialog. New is still
  asked at submit, because New's save is the create.
- **The API's create holds the storage quota too** (413 `quota.storage`, after the drawing quota's 409), so the list,
  the create page and the API refuse alike. `NewDrawingRefusalAsync` is the one refusal for New and Upload; it reads
  the storage with `WaitForNonStaleResults`, as the drawing count does.
- **The editor accepts both ids:** Spark's links name a drawing by its document id (`/d/Drawings%2F<key>`); a bare key
  still opens (`drawingKeyOf`).
- ~~**The import's phase labels stay English** for now (`importPhases`); translating them is open.~~ Translated
  (2026-12-03): `importPhases` takes a translator, and the six labels are the `app.import*` keys in English, French and
  Dutch. `<spark-progress>` shows a label as given, so the caller translates. The client type-checks; it has no unit
  runner, so this was not done by TDD.

**Checked:**
- `DrawingServiceTests`, 42 green, among them:
  - `Past_the_drawing_quota_…` (Upload withheld with New);
  - `Past_the_storage_quota_the_list_withholds_New_and_Upload_and_says_why` (and the API's 413);
  - `Upload_asks_the_browser_for_a_file_with_the_storage_used_and_allowed`;
  - `Upload_opens_the_drawing_the_browser_made_if_it_is_the_callers` (another user's key: an error, no navigation; a
    cancel: nothing);
  - `The_viewer_path_is_the_drawing_types_route` (the model's `d/{id}`, no slug, and the path the action navigates to).
- ng-spark: `spark-file-task-dialog.spec.ts` (6) and `spark-account-scope.spec.ts` (2), with `spark-auth.service.spec.ts`
  still green.
- The model synchronized with the route kept; verify-security reported exactly the new grant, recorded in
  `securityPosture.txt`.

**Checked in the browser (dev account, Chromium):**
- **A row opens the viewer:** the list's links are `/d/drawings%2F<guid>`. The list carries RavenDB's lower-cased id,
  while the action navigates to `/d/Drawings%2F<guid>`; the editor takes the key from either.
- **The account scope** recorded a 64-hex SHA-256 on the first load after sign-in, not the name.
- **Upload:** the dialog showed its title, "Your drawings use 288 MB / 500 MB" and `accept=".dwg,.dxf"`.
  - A synthetic DXF (1.15 MB, 18,242 entities) took 3.4 s from the file's choice to the open viewer.
  - The six phases went pending → active → done in their order, and the dialog closed.
  - The drawing was named after the file ("Synthetic-grid"). The only console error was Spark's 449, the retry asking
    the browser.
- **At the quota (5 of 5):** New and Upload were both gone from the list, under "You have 5 drawings, the most allowed is
  5. Delete one first."
- **Not checked in the browser:** the Playwright server disconnected mid-check. The specs cover these two:
  - Cancel during an import (the drawing deleted, the dialog closing once it is);
  - the caches emptied on an account change.
- **The synthetic file was malformed, not the reader:** it declared R2000 but wrote its entities without subclass markers
  (`100 AcDbLine`, …). The reader then left the LINEs' and CIRCLEs' coordinates at the origin; only the TEXTs kept
  theirs, so the fit framed the origin and the grid.
  - R12, which has no markers, is covered: `dxfentities.test.ts` reads AutoCAD's R12 sample entity for entity
    against the DWG.
  - Whether to read markerless R13+ entities leniently, as ezdxf does, is open; the "didn't open right" report is
    where real files like that would show up.

**Defects found in the browser:**
- **The upload that reached the quota was refused at the end.** The dev account had 4 drawings of 5. The upload made
  and imported the fifth; then Spark ran the action again for the browser's answer, asked the disable hook at submit,
  and the hook, now at the quota, refused with 403. The drawing was there, but nothing opened and nothing said why.
  - Fix: the hook no longer asks about Upload at submit (decision above). `Past_the_drawing_quota_…` now expects Upload
    not to be withheld at submit past the quota (changed with the fix, not run red on its own).

### 5.27 Legal: privacy policy, terms, account deletion and the About page (Stage 1, built 2026-12-03)

> **Since the leftovers PRD** (`docs/mercator_leftovers_PRD.md` D21, D31): the texts are at version 2, and a new version is announced
> in the notification bell, once per account (`MercatorLegalNoticeService`).

D26 asks for these at the first deploy:
- a privacy policy (uploaded drawings carry personal data, such as parcel owners' names);
- terms with a liability disclaimer (§7, "Liability");
- deleting an account together with all its drawings.

The About page carries the NGI grid's CC BY 4.0 credit (D20, §5.25).

What exists:
- **Spark's account page** (`withAccount()`, mounted in Mercator) has "Delete account" and "Download my data". On the
  server, `ISparkAccountDeletionHandler` runs before the account is deleted: it must be idempotent, and a throw stops
  the deletion with the account intact. `ISparkPersonalDataContributor` adds a section to the export.
- **SeoTester's legal pages** (its PRD D47, `apps/SeoTester/SeoTester/Legal/`) are the pattern:
  - server-rendered, no script, English and Dutch, with a version and an effective date;
  - the operator's identity comes from configuration, never the repository;
  - a missing value shows as "[to be completed]", and production logs a warning at startup;
  - the texts describe what the code does.

**Decided (mine; the owner is away and asked me to go on):**
- **Deleting an account deletes its drawings.** `MercatorAccountDeletionHandler` deletes each drawing's content, then
  the drawing documents.
  - Content first: a retry after a failure still finds the drawings whose content is left, so nothing is orphaned.
  - Drawings keep no revisions (no `revisions` block, no `Spark:History` settings), so a deleted drawing leaves no copy.
- **The personal-data export lists the drawings,** in a `drawings` section: name, CRS, vertical datum, linework, entity
  count, size, created and modified. The content is not in the export.
  - It can be any size (D33), and the user uploaded it. Its export as DWG/DXF comes with Stage 2's export.
- **The legal pages are server pages, like SeoTester's,** with SeoTester's generic half in Spark's core
  (`MintPlayer.Spark.Legal`):
  - `SparkLegalOptions`: the operator's identity, bound from `Spark:Legal`;
  - `SparkLegalPage`: the writer, with English, French and Dutch built in, the page's own languages and the
    placeholders;
  - `SparkLegalPage.LanguageFor`: `?lang=`, then Spark's `spark-lang` cookie, then the browser's languages;
  - `SparkLegalConfigurationCheck`: the warning at startup.

  Mercator writes only its texts and its endpoints.
  - Not SeoTester's copy as it stands: it is app-internal (`ServerPage`, `SeoLegalOptions`), and the owner wants
    generic code in the libraries.
  - SeoTester is not moved onto the shared block here: it is production and outside this stage. Moving it is a
    separate step (open).
- **Mercator's pages:** `/privacy`, `/terms` and `/about`, in English, French and Dutch. Belgian surveyors work in Dutch
  and French. The French and Dutch texts are mine, for the owner to review, like the English ones: a draft, not legal
  advice.
  - **The privacy policy** states what the code keeps:
    - the account;
    - the drawings, with the personal data they may hold of others (the user decides what to upload; Mercator stores
      it only to show it to them);
    - the upload sessions, while they last;
    - the browser's cache of the user's drawings, emptied on a sign-out (§5.26);
    - the cookies;
    - the sign-in providers actually configured, the host and the mail;
    - the rights, through "Download my data" and "Delete account".
  - **The terms** include the liability disclaimer: coordinates, measurements and transformations are computed and can
    be wrong, so check anything a legal document rests on.
  - **The About page:** the grid's credit with its licence and source, and the open-source libraries the viewer
    ships: proj4js and geotiff.js (MIT), earcut and flatbush (ISC), Bootstrap Icons (MIT).
  - Linked from the shell, and from the viewer's grid credit to `/about`.

**Decided while building (2026-12-03):**
- **The account's drawings are read a page of 1,024 at a time, non-stale, in one session,** for the deletion and the
  export alike (`MercatorAccountData.DrawingsAsync`). Not a stream: whether RavenDB's stream honours
  `WaitForNonStaleResults` is not something I checked, and a deletion that misses a drawing created a moment before
  would orphan it. A page holds far more than the drawing quota (100 by default), so the 30-request cap is not near.
- **The content goes through `DrawingService.DeleteContentAsync`**, the same delete as the drawing's own Delete action,
  each in its own session. Then one session deletes the drawing documents.
- **The export names each drawing's link** (`/d/Drawings%2F<key>`, the viewer's path) beside its fields, so a user can
  find it from the file.
- **The pages say which sign-in providers there are from configuration** (`Spark:Auth:Providers:{Key}:ClientId`, as
  `AddExternalProviders` registers only those), and the terms state the quotas from `Mercator:Quotas`.
- **The links' language comes from the `spark-lang` cookie,** which ng-spark writes on every choice and on a `?lang`
  (#604 D3). So the shell's links are plain `/privacy`, `/terms` and `/about`. The service worker leaves the three
  paths to the server (`ngsw-config.json`).
- **The grid credit in the viewer now opens `/about`** in a new tab (the viewer's state stays), not the licence's page:
  the About page names the licence, the source and the authors in full.
- **`SparkLegalPage.Result`** gives the page with `Cache-Control: public, max-age=300` and
  `Vary: Accept-Language, Cookie`, since the language comes from both.
- **The footer is styled in the shell's sibling `.scss`,** not with Bootstrap's utility classes (as SeoTester's is). The
  editor's page has none: since §5.49 the editor sits inside the shell, and `styles.scss` hides the footer there.

**Checked:**
- `DrawingServiceTests` (44):
  - `Deleting_an_account_deletes_its_drawings_with_their_content_and_no_one_elses`: two drawings with content
    (chunks, cells) of one user go, another user's drawing and content stay, and a second run changes nothing.
  - `The_personal_data_export_lists_the_users_drawings_without_their_content`: one entry, its fields and link, no
    content.
- `MercatorLegalPagesTests` (5): every page in every language has no unfilled placeholder, no marker and no script, and
  links the three pages; the configured facts (the providers, the quotas, the contact, the host) appear; a missing
  operator reads "[nog in te vullen]".
- `SparkLegalPageTests` (Spark's core, 3): the language order (`?lang`, cookie, `Accept-Language` by quality, the
  default, an unknown language skipped at each step); encoding and placeholders; the markers in French and the English
  fallback.
- The route snapshot gained `GET /about`, `GET /privacy` and `GET /terms`. They are reads, so the CSRF surface is
  unchanged.
- **Against the dev host, with curl** (the Playwright server is disconnected):
  - all three answered 200 `text/html; charset=utf-8` (privacy 5,102 B, terms 3,932 B, about 1,715 B);
  - `Accept-Language: fr-BE,fr;q=0.9,en;q=0.5` gave French, `Cookie: spark-lang=nl` gave Dutch, and `?lang=en` was
    honoured;
  - the nav links back to the app and to the three pages, and the About page carries the CC BY 4.0 link;
  - the privacy page showed three "[à compléter]" markers, as the dev configuration has no `Spark:Legal`;
  - the Angular dev build compiled, and the served bundle holds the shell's `data-legal-links` footer.
- **The cache header arrives as `max-age=300, private`,** not the `public` the writer sets. The same response sets
  the antiforgery cookies (`.AspNetCore.Antiforgery.*`, `XSRF-TOKEN`), and something in the pipeline marked it private;
  I did not trace what. Browsers still keep the page five minutes, and a shared cache must not keep a response that sets
  a cookie anyway, so it stays as it is.

**Defect found by the tests:**
- **The pages had an empty nav.** Mercator's helper was an extension named `Nav()`, and the writer's own
  `Nav(params TranslatedString[])` applies with no arguments, so it won and wrote `<nav></nav>`.
  `Every_page_fills_every_placeholder_in_every_language` failed in all three languages (red), and passed once the
  helper was renamed `PageLinks()`.
- **Every accented letter became an entity.** `WebUtility.HtmlEncode` writes non-ASCII as numeric entities
  (`[&#224; compl&#233;ter]`, `&#183;`): valid HTML, but it bloats every French and Dutch page. Both of
  `SparkLegalPageTests`' text tests failed on it (red). The writer now escapes with
  `HtmlEncoder.Create(UnicodeRanges.All)`, which escapes markup only; the page is UTF-8.

**Open:**
- **The owner reviews the texts** (all three languages) and sets `Spark:Legal` on the server: `OperatorName`,
  `ContactEmail` and `HostingProvider` are required; `Address`, `EnterpriseNumber` and `Court` are optional.
- **SeoTester onto `MintPlayer.Spark.Legal`:** its own `ServerPage` and `SeoLegalOptions` do the same. It is production;
  a later step.
- **In the browser:** the pages and the shell's footer, once the Playwright server is back; "Delete account" on the dev
  account with drawings.

### 5.28 "This file didn't open right": the opt-in report (Stage 1, built 2026-12-03)

Q13 left S4 without real drawings, so real-world quirks (Pythagoras' and others') can only arrive from users. Stage 1
asks for a report that:
- sends the file only with the user's explicit consent;
- deletes it after 30 days;
- is visible to the app's administrator only.

What exists:
- **Upload sessions** (D34, §5.15) carry a file of any size in parts, with retries and progress. A handler decides
  where the parts go.
- **`IExpiring`** (Spark, SeoTester's X1): Spark stamps `@expires` from the property on every store, hides an expired
  document from every read path at once, and RavenDB deletes it, attachments included, at its next sweep.
- **The file-task dialog** (§5.26) chooses a file and runs a task with its progress and Cancel.
- **The original file is not kept:** an import stores the converted drawing, not the DWG or DXF (§5.27's policy says
  so). So the report asks for the file again.

**Decided (mine; the owner is away and asked me to go on):**
- **A report is an `ImportReport` document with the file as its attachments,** one per part (`part-000001`, …), in
  order. Its fields: the file's name and size, the user's note, the import's error when there was one, who reported it
  and when, and whether the upload completed.
  - The parts go through an upload session of kind `mercator.report`, so a report has no size cap, as a drawing has
    none (D33). Each part is written as an attachment as it streams (`PutAttachmentOperation`), never buffered: a part
    can be any size.
  - A retried part replaces its attachment under the same name. The commit checks the parts are `1..n` with the
    declared total, then marks the report complete.
  - An abort, or the sweeper after an hour idle, deletes the report and its attachments.
- **30 days through `IExpiring`:** the open sets `ExpiresAtUtc` to now + 30 days, and the model's `expiresAfter` says
  the same. From that moment no read path shows it. RavenDB deletes it at its next sweep, which on the Community
  licence can be up to 36 hours later.
- **The administrator only:** security.json grants Query, Read and Delete on `ImportReport` to the Administrator group,
  and no one has New or Edit; a report is made only through its session. "Reports" in the menu is the query page.
  - The file comes from `GET /api/mercator/reports/{key}/file`, for the Administrator group only (anyone else: 404). It
    streams the parts in order, as an attachment with the file's name.
  - The detail page links to it through a generic renderer in ng-spark, `download-link`: a string attribute holding a
    same-origin path renders as a download link.
- **Consent is a checkbox the user ticks before choosing the file.** The dialog says what is sent and why, that it may
  hold others' personal data, that the administrator alone sees it, and that it is deleted after 30 days.
  - Generic part: the file-task dialog (ng-spark) gains `consent` (a checkbox required before the file can be chosen)
    and `note` (a text box whose value reaches the task).
- **Two ways in:**
  - "Report a file" on My drawings: a query action that asks the browser, like Upload (§5.26). It is for a file whose
    import failed, as the drawing is then deleted.
  - "Didn't open right?" in the viewer, for a drawing that opened but looks wrong.
- **At most 3 reports per user at a time** (`Mercator:Quotas:MaxReports`); a fourth is refused until one expires. That
  is a count, not a size cap: it stops a user filling the server with copies.
- **An account's reports go with it:** the deletion handler deletes them, and "Download my data" lists them (name,
  size, note, when, until when), not the file.
- **The privacy policy names the report:** what it holds, who sees it, the 30 days, and that consent is the basis
  (GDPR art. 6(1)(a)). The policy is not live yet, so it stays version 1.

**Decided while building (2026-12-03):**
- **`ImportReport` lives in the app, not `Mercator.Library`.** `IExpiring` is in Spark's abstractions, which the library
  does not reference (the first build failed on it). SeoTester keeps its expiring `PageResult` in the app too.
- **A part goes to a temporary file before its attachment is written.** A part shorter than declared then fails in the
  handler's own copy, where the library answers it with 400. Inside RavenDB's request it would surface as a client
  error the library does not know. The file is deleted on close, and no part is held in memory.
- **The download streams each part through `GetAttachmentOperation`,** not a session: a session allows 30 requests, and
  a file has any number of parts. It answers `Cache-Control: private, no-store`.
- **The session's target is `report`:** a user sends one report at a time; opening another aborts the first, as the
  library does for any kind and target.
- **The note and the error are clipped to 4,000 characters;** the file's name must be 1–255 characters.
- **`download-link` is one of ng-spark's core renderers,** so an app registers nothing. It translates its text through
  the language service, not the `t` pipe: `ng-spark/pipes` imports `ng-spark/renderers`, so the pipe would make a cycle.
  - It links only a path on this site (one leading `/`, no backslash, no control character). Anything else shows as
    text.
- **The viewer passes its own error** when the drawing failed to open, and the button shows both when the drawing is
  open and when it failed. The list's action passes none: the upload's error is gone by then.
- **The menu's icons:** "File reports" uses `flag`. Registering it showed that `map` and `folder`, the menu's existing
  icons, were never registered, so the menu showed none; all three are registered now.
- **The administrator sees the reporter's user id,** not their name or e-mail: enough to find the account in the user
  administration, without copying personal data into the report.

**Checked:**
- `ImportReportTests` (4), against a real RavenDB:
  - **Upload and download:** parts arrive out of order and one twice, then the commit makes the report complete (6
    bytes). The fields, the download path and the 30-day expiry are set, and a retried commit gets the same answer.
    The reporter and an anonymous caller get 404 on the download; the administrator gets the parts in order
    (`AABBBC`) as an attachment named after the file.
  - **Bad parts and abort:** the part names `0`, `01`, `x` and `1000000` are refused. A missing part, extra parts and a
    wrong total are refused at the commit. An incomplete report is not downloadable. An abort deletes the report, and a
    part after it answers `report.gone`.
  - **The count:** a third report past `MaxReports = 2` is refused with 409 `quota.reports`; another user's reports do
    not count; an open without a file name is refused.
  - **The account:** the export's `reports` section lists the report without its file or link; deleting the account
    deletes its reports and leaves another user's.
- Mercator.Tests as a whole (the storage benchmark left out): 55 passed and 4 skipped, the skips being the existing
  opt-in Acad checks (ezdxf's and LibreDWG's audits, the public samples' round trip, S13's million-entity writer). The
  route snapshot gained `GET /api/mercator/reports/{key}/file`, on the content budget.
- ng-spark: the file-task dialog's spec (consent, note; 8 tests) and the download-link renderer's spec (4), 12 green.
- The model synchronized with `expiresAfter`, the sort and the renderer kept. `--spark-synchronize-security` recorded
  exactly the three new grants.
- Against the dev host: the Angular build compiled with no errors, and an anonymous `GET /api/mercator/reports/abc/file`
  answered 404.

**Not done by TDD:** the server's tests were written after the handler, not red first; I noticed only once the handler
was written. The ng-spark specs were also written with their code.

**Open:**
- **In the browser** (the Playwright server is disconnected): the dialog's consent and note, a real DWG sent from the
  list and from the viewer, and the administrator's page with its download link.
- Mercator's client has no unit-test runner, so `reportPartsOf` and `sendReport` are covered only by the type check and
  the server's tests.

### 5.29 Touch: two fingers, the long press and the loupe (Stage 1, built 2026-12-03)

D5 asks for full use on a phone and a tablet. Stage 1 is a viewer, so touch here means navigating and measuring. Drafting
on touch (the tool palette, numeric input, grips) is S5's prototype in Stage 2.

**What was there:** `attachViewGestures` in the render library panned with one pointer, zoomed with the wheel and pinched
with two. `attachPointPicker`, a second set of listeners, turned a click into a point (§5.24).

**Found while reading it:** two fingers moving together did not pan. Each move zoomed about the fingers' new midpoint by
the change in their distance, so a parallel move changed nothing: the view was stuck until one finger lifted.

**Decisions:**
- **Two fingers pan and zoom at once,** with Iconic's arithmetic (`editor-canvas.component.ts`, the `pinch` gesture):
  the drawing's point under the fingers' midpoint at the start stays under their midpoint, and the zoom follows their
  distance from the start. When the count of fingers changes, the gesture starts again from where they are, so lifting
  one finger never makes the view jump.
- **One pointer path** (D28): the point picker folds into `attachViewGestures`, which takes the `pick`, `hover` and
  `aim` callbacks; `attachPointPicker` goes. With two sets of listeners judging the same press, a long press that ended
  just as its timer fired would have picked twice or not at all. One state machine decides once.
- **A long press aims (touch only):**
  - A finger held still for 500 ms aims. Still means within 10 CSS pixels; a mouse keeps its 4 (`PICK_SLOP`).
    - 500 ms is iOS's default long press (`UILongPressGestureRecognizer.minimumPressDuration`).
    - 10 pixels is about Android's touch slop (8 dp), and a fingertip drifts further than a mouse.
  - While it aims, the view does not pan. The cursor follows the finger: the measuring tool's band and snap, the
    coordinate readout.
  - Lifting the finger picks the aimed point (when a measuring tool is armed). A second finger cancels the aim, without a
    pick, and pinches.
  - A mouse or pen press held still is still a click: they have a cursor, and need no aim.
  - Without a measuring tool, a long press shows the loupe and the coordinates under the finger: reading a coordinate
    precisely on a phone.
- **The loupe** (Iconic's, D28):
  - A circle 120 CSS pixels wide that magnifies twice what is under the finger, with a crosshair at the aimed point.
  - It sits above the finger. Where there is no room above, it goes to the side.
  - It copies the canvas's pixels in the frame that drew them. The WebGL canvas keeps no drawing buffer
    (`preserveDrawingBuffer` is off, for speed), so a copy after the frame would be blank. An aim that moves without
    the view moving draws a frame for it.
  - The snap marker is drawn in the loupe as well, since the overlay that shows it is SVG, not in the canvas.
  - The placement and the timing are the library's; drawing it is the app's, through the `aim` callback (D28: "the
    offset loupe, drawn through a callback").
- **Where it lives:** `libs/mercator/render/src/gestures.ts`, framework-free, over the viewport interface (`ViewHolder`,
  `GestureCanvas`), so SC can take the file over as it is.
  - This is the same choice as the zoom window (§5.22).
  - SC has not started: its go is open with the owner, and it carries the whole server library too (Q18).
  - **The owner confirms this or moves it into SC first** (D28 put the pointer path in SC).

**Decided while building:**
- **A press pans once it leaves its slop,** not from its first pixel. Until then it may be a click or a hold, and the
  view stays still: before, a click that drifted 2 pixels moved the drawing 2 pixels. When it leaves the slop, it pans
  by the whole way from where it went down, so no movement is lost.
- **The finger left after a pinch pans on at once,** from where it is: it is past any click or hold.
- **A third finger holds the view** until one lifts; two then start a new pinch from where they are.
- **Taking the gestures off ends an aim,** so the loupe never stays up after the viewer closes.
- **The loupe's background is the viewer's** (`#1e1e1e`): a square partly off the canvas is clipped and keeps its place,
  as `drawImage` does, so the rest of the circle shows the background.
- **The marker in the loupe keeps its screen size** around the magnified snap point, like the overlay's (D16's fixed
  screen size for symbols).

**Checked:**
- `gestures.test.ts`, 11 tests, red first: 8 of them failed on the old code. The 3 that passed guard what already
  worked (the coordinate conversions, a finger that moves on pans, and no aim without the callback).
  - **The click and the drag carried over:** a click picks at (976, 1999.5) and leaves the view, a drag of 20 pixels
    pans 10 units, and the cursor stays over the drawing point it was pressed on. A pinch picks nothing; leaving the
    canvas clears the cursor; taking the gestures off removes every listener.
  - **Two fingers moving 20 and 10 pixels together** move the view to (990, 2005): the start midpoint's point,
    (987.5, 2000), is under the new midpoint.
  - **Two fingers moving twice as far apart** zoom from 0.5 to 0.25 about their midpoint. Lifting one leaves the view,
    and the other then pans 10 pixels as 2.5 units, with no jump and no pick.
  - **A finger that drifts 3 pixels and is held 500 ms** aims at (976.5, 1999). Moving it leaves the view, while the
    aim and the cursor follow to (990, 1995). Lifting it ends the aim and picks there, once.
  - **A second finger** ends the aim without a pick and pinches.
  - **A finger that moved 20 pixels before 500 ms** pans and never aims.
  - **A mouse held 1 s** is a click. A finger that drifts 8 pixels still taps, and a mouse that moves 6 pixels pans 3
    units.
  - **The loupe's place:** above the finger and inside the canvas, and beside it, on the side with room, near the top.
- The render library type-checks.
- ~~The viewer compiles in the dev server, with only ng-spark's existing NG8102 warning.~~ **Wrong:** the dev server's
  hot update of the component reported no error, but the production build did (found by the E2E host, §5.30). The
  template reference `#loupe` hid the component's `loupe` signal, so `loupe()` called the canvas element. Renamed to
  `#loupeCanvas`. A template's type check needs the production build, or a full rebuild, not a hot update.

**Open:**
- **On a real phone and tablet** (the owner): the hold's 500 ms and 10 pixels, the loupe's copy of the WebGL canvas,
  and its place under a thumb. ~~The Playwright server is disconnected, so the loupe is not seen in a browser yet: its
  copy relies on drawing in the frame that rendered, which no test here covers.~~ The E2E host (§5.30) now holds a
  finger in headless Chromium at a tablet's and a phone's size: the loupe shows, with the line under the finger in it.
- **S5 (Stage 2)** decides drafting on touch: whether the aim moves the point under the finger or offsets it, as
  drafting apps do.

### 5.30 The E2E host: desktop, tablet and phone (Stage 1, built 2026-12-03)

Stage 1 asks for an E2E host for Mercator at a desktop's, a tablet's and a phone's size (§6).

**What exists:**
- `MercatorTestHost` (`tests/MintPlayer.Spark.E2E.Tests/_Infrastructure`) is a `SparkAppTestHost`, as HR's and
  MintPlayer's are.
  - The bundle's sources are ng-spark and `libs/mercator`, so a change to either rebuilds it.
  - The administrator is in Mercator's `Administrator` group.
  - Both public base URLs are the host's own, and the passkey domain is `localhost`.
  - Mail goes to the pickup folder.
- `MercatorE2ECollection` holds one host and one headless Chromium for the class. Playwright 1.64's Chromium runs
  WebGL2 in software (SwiftShader), so the viewer draws headless.
- **Registered with Nx and the local sweep:**
  - the E2E project's `implicitDependencies` has `Mercator`;
  - its test inputs have `@spark-apps/mercator` and the five `@mintplayer/mercator-*` libraries;
  - `tools/test-local.mjs` has it in `E2E_APPS` and `E2E_CLIENT_APPS`.

**Decided (mine; the owner is away and asked me to go on):**
- **Three screens, one test:**
  - desktop: 1280 × 800 at 1×, with a mouse;
  - tablet: 820 × 1180 at 2×, touch;
  - phone: 390 × 844 at 3×, touch.

  The same steps run at each size: upload from the list, open, fit, then measure at the snaps.
- **Each test signs up a user of its own,** so the list starts empty and no test depends on another.
- **The drawing arrives the way a user's does:** the list's Upload action, from the action bar, or from its "More" menu
  where the bar collapses on a phone. The file is `line.dxf` from `conformance/s4-samples.zip`, which is synthetic.
- **What each screen checks:**
  - nothing scrolls sideways, and every control of the toolbar is on screen;
  - the canvas is as wide as the screen;
  - zoom extents fits the drawing.
- **The points are computed, not read from the page.** They come from the drawing's box and `FIT_MARGIN`, so the test
  also checks the fit.
  - `line.dxf` holds three parallel lines, each 10 by 5 units and 10 apart (from y = 168000, 168010 and 168020), a box
    of 10 by 25.
  - The test measures the middle line, from its start to its midpoint (the canvas's centre): 5.590 m.
  - The bottom line's start lies under the bottom bar on some screens.
- **A mouse hovers until the snap's marker shows, then clicks.**
- **A finger is held.**
  - The touch comes from CDP's `Input.dispatchTouchEvent`: Playwright's touchscreen only taps.
  - The test waits for the loupe and the marker, and for the coordinates on the first aim.
  - It also waits for the loupe to show the line: more than 20 blue pixels (true colour 0x0A7898) in its copy of the
    WebGL canvas.
  - Lifting the finger places the point and hides the loupe.
- **The report, end to end (§5.28):**
  - no file can be chosen before the consent is given;
  - the note and the file are sent, and the thanks shows;
  - the administrator's list has the download link, and its GET returns the same bytes;
  - the reporter's GET of the same link returns 404.
- **A finger held on the canvas opens no browser menu and selects nothing.** A long press is a `contextmenu` in
  Chromium on Android.
  - The gestures prevent `contextmenu` while a touch press is down; a mouse's right click is left alone.
  - The canvas is `user-select: none` and `-webkit-touch-callout: none`.
  - Red first: `gestures.test.ts`'s new test failed before the listener existed.
- **An aim shows the snap's marker where it starts,** without waiting for the finger to move. The viewer runs the tool's
  hover at the aim's first point.

**Defects the host found** (each failed the E2E tests first, then was fixed):
- **The production build failed.** In §5.29 the template reference `#loupe` hid the component's `loupe` signal (TS2349).
  The dev server's hot update had not reported it. Renamed to `#loupeCanvas`.
- **No message of the server reached the user.** Mercator's shell had no `<spark-notification-bell>`, the only place
  Spark shows a `Notify`.
  - The report's thanks and the quota's notification (D26) went into `SparkSessionNotifications` and were shown
    nowhere.
    Only a console warning in dev mode said so.
  - The bell is now in the shell's end slot, between the language selector and the account, as in Fleet and
    CodeCoverage.
- **The administrator's report list never opened** ("This list is not available.").
  - The menu item routes by the alias `file-reports`, but `GetImportReports` declared none, so its alias was the
    derived `importreports`.
  - Fixed by declaring `"alias": "file-reports"` on the query (`docs/guide-queries-and-sorting.md`).
  - `--spark-synchronize-model` re-stamped the hash, and `--spark-verify-model` passes.
  - I did not run `--spark-verify-model` in §5.28. Whether its program-unit check would have caught this on CI is not
    checked.
- **The phone's toolbar did not wrap.** At 390 pixels the drawing's name shrank to no width at all: it was in the page,
  but not visible. `.viewer-bar` now wraps.

**The test's own mistakes, found on the way:**
- I had taken `line.dxf` for one line. A screenshot of the synthetic drawing, and the coordinate readout under the
  computed point (151985, 168002.5 instead of 152000, 168000), showed three.
- `Assertions` is MintPlayer.Assertions' namespace in this project, so Playwright's is aliased `Pw`.

**Checked:**
- `MercatorViewerTests`: 4 of 4 green locally (desktop, tablet, phone and the report), 19 s once the bundle was built.
  A run that builds the bundle took 4 min 15 s.
- `gestures.test.ts`: 12 of 12 green.
- `--spark-verify-model`: in sync.

**Open:**
- ~~**CI:** the class runs on Linux in the last E2E shard until `tools/test-shard-weights.json` is regenerated from a run
  that has it. It has not run on CI yet.~~ Green on CI (run 47041542557, shard 2; §5.31).

**The open browser checks, as E2E tests (2026-12-03, `MercatorAccountTests`).** The Playwright server of the
session stayed disconnected, so the four checks left open by §5.26 and §5.27 became tests on the E2E host. They run on
CI with the rest.
- **An upload cancelled mid-import leaves no drawing.**
  - The file is `line.dxf` with 200,000 more lines (about 25 MB, generated in the test), so the import is still
    running when Cancel is pressed.
  - The test takes the drawing's key from the upload's `POST /api/mercator/drawings`.
  - It waits for an active phase in the running dialog, then presses Cancel.
  - Once the dialog has closed, the drawing's document is gone, and the page has not navigated.
- **The drawing caches are emptied when the account signs out.**
  - Opening a drawing fills `mercator-view` in the private file system, recorded under the account's hash.
  - After the auth bar's sign-out, the directory is empty and the recorded owner has changed.
- **The legal pages are the server's, linked from the footer.**
  - The footer links `/privacy`, `/terms` and `/about`.
  - Each page has its title as `<h1>` and runs no script.
  - The About page links CC BY 4.0, the credit for NGI's grid.
- **Deleting the account deletes its drawings.** After "Delete account" (password, confirmation), the drawing's
  document and the account's document are both gone.
- **Every absence is a point load, after a control that the document existed.** A query over an index would pass
  whether or not the document was deleted (`SparkAppTestHost.LoadAsync`).
- `MercatorBrowserTest` holds the page helpers both classes use.
- **Checked:** the Mercator E2E classes, 8 of 8 green locally (41 s once the host had built the bundle).
- **Not red first.** These tests check behaviour that already exists and that the specs cover. Each absence is guarded
  by its existence control instead.
- **CI (run 47048741810): three of the four green; the legal-pages test failed.**
  - The footer's link reached `/privacy`, but its load event did not come within 60 s.
  - Locally it passes in seconds, whether or not the service worker controls the page: an experiment waited until
    `navigator.serviceWorker.ready` and the controller was set before clicking.
  - No cause is located yet, so the test now reports what the page was doing on such a timeout: Playwright's URL,
    `document.readyState`, the `<h1>`, whether a worker controls the page, unfinished resources, and the host's log.
    The next CI run names the cause.
  - **The next run (47050728064, `5c96711cb`) was green, this test included.** The timeout did not recur, so its
    cause is still not located. It is not counted as load or flakiness (CLAUDE.md).
  - The diagnostics stay. If it recurs, the failure message names what the page was doing; read it before changing
    the test.

### 5.31 Deployment: mercator.mintplayer.com (Stage 1, built 2026-12-03)

D26: Stage 1 deploys publicly, on the VPS beside the other apps, through mintplayer.com's pipeline. Nothing deploys
before this pull request reaches master, and the owner's server steps below come first.

**What exists:**
- **`apps/Mercator/Mercator/Dockerfile`**, modelled on mintplayer.com's:
  - the restore layer copies Mercator's 21 project files;
  - `npm ci`, then `nx run @spark-apps/mercator:build --configuration=production --skip-nx-cache`;
  - a ReadyToRun publish, and the `aspnet` runtime with no Node.js.
- **The image's Nx build runs the generators first.** `nx --graph` for that build lists six tasks:
  - `mercator-core:generate` (the grids, downloaded from cdn.proj.org and checked against their pinned SHA-256);
  - `mercator-cad:generate` and `build` (the Polyglot twin; the script restores the CLI that `Mercator.Cad.csproj`
    pins);
  - `ng-spark:generate` and `build`;
  - the app's build.

  None of them is a .NET build, which would fail without a restore inside the image. This is what §5.25's "the image
  must run the core's `generate`" needed: the client build's `^generate` already does it.
- **`apps/Mercator/docker-compose.yml`:** one service, `mercator-app`, pulled from `ghcr.io/mintplayer/mercator:master`.
  - Traefik serves `mercator.mintplayer.com` (hard-coded), with a Let's Encrypt certificate.
  - RavenDB: CodeCoverage's server over TLS, as the database `Mercator`, with the app's own client certificate.
  - Mail goes through the shared relay; Data Protection keys are on a volume; the legal operator comes from `.env`.
  - `/health` is the healthcheck, with a 1 GB memory limit.
- **Networks:** `mercator-raven` (with `coverage-raven` only) and `mercator-mail` (with `mail-relay` only), both
  internal. They are created by the deploys that join them: Mercator's, CodeCoverage's and the relay's. They are added
  to CodeCoverage's and the relay's compose files.
- **`.github/workflows/mercator-deploy.yml`:** on a push to master that touches the image's inputs, it builds and pushes
  the image, then deploys over SSH.
  - The deploy needs `.env` and the three certificate files, and stops without them.
  - It creates the two networks, and attaches the running `coverage-raven` to `mercator-raven` itself, so the order of
    the two deploys does not matter.
  - It waits up to 360 s for `/health`.
- **`.github/workflows/mercator-image-check.yml`** builds the image, without pushing, on every pull request that touches
  the same paths.
- **The certificate:**
  - CodeCoverage's deploy registers `mercator.crt` for the database `Mercator` (Admin there, nothing elsewhere) when the
    file is on the server.
  - The nightly `raven-cert-renew` renews it with the others: it issues it, registers it beside the old one, swaps it,
    recreates `mercator-app`, and removes the old registration.
- **Guards:**
  - `tools/verify-mercator-deploy.test.mjs` (9 tests): the files against each other, the csproj graph and the code.
  - `tools/verify-backend-networks.test.mjs` now holds five stacks (13 tests). It has a new test: the renewal renews
    every app certificate CodeCoverage's deploy registers.
- **CLAUDE.md** marks `apps/Mercator` as production.

**Decided (mine; the owner is away and asked me to go on):**
- **Mail is sent as `noreply@mintplayer.com`, named "Mercator",** as `appsettings.json` already had. The relay already
  accepts and DKIM-signs the apex, so Mercator needs no DNS record and no key of its own. The guard checks the relay
  accepts the sender's domain.
- **Sign-in providers are optional:** GitHub, Google and Microsoft from `.env`. Without them, the site starts with email
  and passkeys (D15).
- **No server-side Node.js:** Mercator renders nothing on the server. The guard checks `Program.cs` has no
  prerendering, and that the runtime stage installs no Node.js.
- **Forwarded headers need no setting.** Spark trusts the private ranges by default (`SparkForwardedHeadersOptions`),
  which is where Traefik is.
- **The memory limit is 1 GB, as mintplayer.com's.** A drawing passes through the app in chunks of at most 4 MiB
  (`MaxChunkBytes`), never whole (D33).

**All six steps are done (2026-12-03); mercator.mintplayer.com is live.** The owner pointed the DNS. I ran 2–4 over SSH
at the owner's request, as one idempotent script that printed no key or value:
- **2:** the database `Mercator` was created on `coverage-raven` (HTTP 201). It now holds Coverage, Mercator,
  MintPlayer and SeoTester.
- **3:** `mercator.crt`/`.key` were issued from the CA in `/root/raven-ca` with the renewal's parameters (825 days,
  `CN=mercator`, clientAuth, until 2029-03-07). `ca.crt` is CodeCoverage's copy.
  - Modes are as for mintplayer.com: the directories `0750` root, the key `0400` owned by 1654, the certificates `0644`
    root.
  - The certificate was also registered already (Mercator: Admin, HTTP 201), exactly as CodeCoverage's deploy will
    re-register it, so the first start does not depend on which deploy runs first.
  - Checked as the app's user: its own database answers 200, `Coverage` answers 403.
- **4:** `/var/www/mercator/.env` (`0600` root) holds the six `LEGAL_*` lines copied from SeoTester's `.env` (the same
  operator), with no value printed.
  - Four have values. `LEGAL_ADDRESS` and `LEGAL_ENTERPRISE_NUMBER` are empty there too.
  - Both are optional (`SparkLegalOptions`): an empty one is left out of the pages, with no "[to be completed]" and no
    startup warning. Checked: `/privacy` has no "[to be completed]", and the startup log has no legal warning.
  - No sign-in provider is set yet (email and passkeys only).
- **5:** the merges, #730, #732 and #738 (2026-12-03; `docs/mercator_plan.md` has the sequence).
  - The first `mercator-deploy` failed on its image pull: another deploy's `docker image prune` ran outside the
    VPS-wide pull lock and deleted the download. Every prune now takes the lock (#743).
  - #738's deploy (run 47139236561) succeeded.
  - The app is healthy on `web`, `mercator-raven` and `mercator-mail`.
  - Over the internet, `/`, `/health`, `/privacy` and `/about` answer 200 with a verified Let's Encrypt certificate.
  - Its startup log has no `fail` or `crit`. Its three warnings are the baseline mintplayer.com and SeoTester show too:
    the XSRF cookie on the plain-HTTP health probe, `wwwroot`, and the HTTPS port.
- **6:** `ghcr.io/mintplayer/mercator` is public (the API's `visibility`, and an anonymous pull token is issued).

**The owner's server steps, in this order** (production; all done, above):
1. **DNS:** `mercator.mintplayer.com` pointing at the VPS (the DNS is at Foxxl). Traefik asks Let's Encrypt for the
   certificate at the first request.
2. **RavenDB:** create the database `Mercator` on `coverage-raven`, as the operator. The app does not create it
   (`EnsureDatabaseCreated=false`).
3. **The client certificate,** as for mintplayer.com (`docs/code-coverage/raven-tls-migration.md` §3 and §4):
   - issue `mercator.crt` and `mercator.key` from the private CA into `/var/www/mercator/raven-certs/`;
   - copy `ca.crt` there;
   - modes as for mintplayer.com: the key `0400`, owned by uid 1654 (the image's `app`), and the certificates root
     `0644`.
4. **`/var/www/mercator/.env`** (`0600`) from `apps/Mercator/.env.example`, with at least the `LEGAL_*` values (§5.27).
5. **Merge.** CodeCoverage's deploy runs, because its compose file changed. It joins `coverage-raven` to `mercator-raven`
   and registers the certificate from step 3.
   - If the certificate was not there yet, re-run that deploy by hand (`workflow_dispatch`).
   - The relay's deploy runs too and joins `mercator-mail`. Mercator's own deploy runs, and checks all of the above.
6. **After the first run,** check that the package `ghcr.io/mintplayer/mercator` is public. The workflow tries to make
   it public, best effort, as mintplayer.com's does.

**Checked:**
- `node --test` over the two guards: 22 of 22 green. They were written with the files, not red first.
- `bash -n` on `raven-cert-renew.sh`.
- `nx run @spark-apps/mercator:build --configuration=production --graph`: the six tasks above.

**Not checked:**
- ~~The image has not been built yet. `mercator-image-check` builds it on this pull request's next push.~~ It failed;
  see the defect below. After the fix, `mercator-image-check` built it (run 47044515133, `56e9296a1`).
- Nothing ran on the VPS.

**Defect found by the image check: no app image had built on this branch since 2026-12-01.**
- What failed: `mercator-image-check` (run 47041542631) at the Nx build, with NU1301 401 from GitHub Packages. It failed
  in both generators: `MintPlayer.Spark.Gs1` (ng-spark's) and `Mercator.Cad`.
  - The image checks of mintplayer.com, CodeCoverage, SeoTester and the demos failed on the same push, and on every push
    of this branch since its first run (2026-12-01 14:27).
  - The same checks passed on `feat/mercator-stage-0` and on `feat/735-add-notification` (2026-12-02).
- **The cause is on this branch.** `ea917de36` and `332c02e6a` stopped committing the two TypeScript twins (the owner's
  rule, 2026-12-01). Every image's Nx build now runs `tools/polyglot-generate.mjs`.
  - That script restores the Polyglot CLI with `dotnet restore`.
  - `nuget.config` maps every `MintPlayer.*` package to GitHub Packages, which needs `GH_PKG_TOKEN`, and a Docker build
    has none.
  - The image's main restore escapes this only because it runs before `nuget.config` is copied in.
- **Fix:** without `GH_PKG_TOKEN`, the script restores from a temporary `nuget.config` that lists nuget.org alone. Both
  pinned versions, 0.10.3 and 0.10.11, are published there.
  - Same build, and a fork's CI gets it too. With the token (CI's jobs, the owner's machine), nothing changes.
- **Red, then green, locally:** an empty `NUGET_PACKAGES` and no token.
  - Before the fix, the CAD generate failed with the image's 401.
  - After it, both generates restored from nuget.org and wrote their twins, and the script left no temporary file.
  - Afterwards the two projects were restored normally again.

**The pull-request run on the same push (47041542557): E2E green, five other defects.** Every pull-request run of
this branch in the list (15, back to 2026-12-02 23:53) had failed or been cancelled. The defects had piled up because
the work went on without reading them. Each is fixed at its cause:
- **The Mercator E2E class is green on CI** (§5.30). It ran in shard 2 (`mercator-host-E2E-…--e2e-2`), and both
  shards passed.
- **`verify-ngsw-config` (build + verify): Mercator broke the repo's PWA rule (#464 D8)** in two ways.
  - Its `navigationUrls` lacked `!/connect/**`.
  - `app.config.ts` never called `withServiceWorker()`, although the production build emits the worker. §5.20 had
    noted this and left it.
  - **Decision (mine):** register the worker, as every other app does. D5's "online only" rules out offline
    editing, not a registered worker. With no data groups, the worker caches only the app's own files. Drawings and
    every `/spark` call still go to the network.
  - It registers in production builds only (`!isDevMode()`), so the dev host and the lab are unchanged.
  - Checked: the guard passes 61 of 61 locally.
- **`production-build.test.mjs` (Angular suites)** had two faults.
  - The control still looked for the editor route `d/:key`. §5.26 renamed it `d/:id` (through `sparkObjectRoute`).
  - **An orphan chunk, `chunk-EVKOMPGJ.js` (306 kB), was geotiff.js.**
    - `loadBd72Grid` (§5.25) did `import('geotiff')` inside `transforms.ts`, which the package's index re-exports.
    - mercator-snap imports that index, and the viewer's worker imports mercator-snap.
    - The worker's bundle tree-shakes the call away, but the bundler still emits the dynamic import's chunk, with
      nothing to load it. The test was written for exactly this (§5.20).
    - **Fix:** the loader is its own entry point, `@mintplayer/mercator-core/bd72-grid` (`bd72-grid.ts`), outside the
      index. `transforms.ts` keeps the grid state and gets `applyBd72Grid(tiff)`. Only the viewer component imports
      the loader. (Since 2026-12-13 it takes plain values, so a worker can apply the grid too: mercator_surveying_PRD.md, M9.)
    - Reproduced locally, with the same chunk name and size as on CI; the control passed once its route was
      corrected.
- **`EndpointConventionsTests` (Spark.Tests 4/4):** `UploadSessionHttp` (D34, `b220fc603`) read the open and
  commit bodies by hand (R1, `ReadFromJsonAsync`) and returned its own 400 from a static class (R2).
  - CI reported only R2. Locally, exempting the class under R2 exposed R1 as well.
  - **Fix: typed binding.** Open and commit are `IPostEndpoint<OpenUploadSessionInput>` and
    `IPostEndpoint<CommitUploadSessionInput>`, as `PrepareFileUploads` and `CommitFileUploads` already are.
  - The hand-read helper is gone, and with it its `session.format` 400. A body that doesn't bind now gets the
    framework's 400, as the other Files endpoints do. No client or test used that code: the client always sends
    JSON.
  - The paths and methods are unchanged, so the route snapshot and the CSRF surface are too.
- **`SparkSchemaGeneratorTests` (Spark.Tests 3/4):** `ImportReport.json` (§5.28) pointed at the hosted schema
  URL. Synchronize writes that URL into a new file, and the repo's rule is the local path
  (`docs/guide-json-schemas.md`). `$schema` is not part of the model hash, so `modelHashes.json` is unchanged.
- **The next run (47044514951, `56e9296a1`): every image built, and two more defects.**
  - **`DockerfileVersioningSkipTests`** counts the Dockerfiles that skip package versioning, as a control that the scan
    saw them. Mercator's is the eighth. Count and comment updated.
  - **A mercator-cad timeout:** `round-trips every S4 sample` took 32.7 s against vitest's default 30 s.
    - The `tsconfig.base.json` change made every project affected, so the cad suite ran instead of replaying from
      the cache.
    - The same test had taken 15.9 s on run 47041542557. The cad code is the same in both runs.
    - **Every test in the file slowed, by 2–4×:** conformance writes 6.8 → 21.1 s, head-then-cells 2.7 → 11.3 s,
      the GET round-trip 4.2 → 10.3 s.
    - The job's timeline shows why: the cad tests (05:43:46 to about 05:44:57) shared a 4-vCPU runner (Nx parallel 3)
      with ng-spark's 2,996 tests and Mercator's Angular production build (05:44:09).
    - **The defect is the bound.** The test does fixed CPU work: every sample, read, stored, loaded and written
      seven times. It had less than 2× headroom under the default 30 s. It now declares 120 s, as its sibling over
      the twins already does, and the measurements are in a comment.
    - It passes locally, 10 passed and 1 skipped.
- **The coverage upload:** ng-spark's report named the six files of the GS1 twin. They have been gitignored since
  `ea917de36`, so `verify-coverage-paths` refused them. ng-spark's vitest coverage now excludes `scanning/src/gs1`;
  its coverage is the `.pg` source's, measured on the C# side.

**Open (the owner):**
- **The disk.** Sign-up is open (D26), and each account may store 500 MB (D29). The VPS's disk is shared, and a full
  disk has already left three apps' containers dead (2026-11-25, when the public Nx cache filled it). A cap on the total is not built. Decide one before
  opening sign-up widely: a total quota, a sign-up limit, or disk monitoring.

### 5.32 S8: geometry robustness (Stage 2, built 2026-12-03)

**Question (D17):** offset, trim, extend, fillet and intersection on bulge polylines, against Clipper2 at 0.1 mm, with
robust predicates. Which part does our code do, and which does Clipper2? **Bar:** a corpus of degenerate cases passes:
collinear overlaps, tangent arcs, zero-length segments, self-intersecting offsets and nearly parallel lines.

**Answer: our kernel does all five operations and keeps arcs as arcs; Clipper2 stays for area booleans and hatch
islands (Stage 4).** It is in `libs/mercator/core`, with no framework and no new runtime dependency:
- `curves.ts`: the segment model, a line or a bulge arc from `a` to `b`, with its parameter, point, tangent and
  sub-segment.
- `intersect.ts`: `intersectSegments`, giving crossings and overlaps.
- `offset.ts`: `offsetPolyline`.
- `modify.ts`: `trimPolyline`, `extendPolyline` and `filletSegments`.

**Decisions (mine, with the evidence below):**
- **One tolerance: `GEOMETRY_TOLERANCE` = 10⁻⁶ drawing units** (a micrometre for a drawing in metres). Every decision
  is taken at it, in local coordinates (relative to a segment's start or a circle's centre):
  - A segment shorter than the tolerance is a point.
  - Two lines that part by less than it over their length are parallel; if they also lie on one line, they overlap.
  - Two arcs on one circle overlap.
  - An end of one segment within the tolerance of another meets it at that end exactly, so a T-junction drawn a hair
    short still meets.
  - A line or circle within the tolerance of touching a circle touches it once, at the foot. On a 100 m circle, a
    line dipping 10⁻⁷ m into it has roots 2.8 cm apart; to a surveyor that is one tangent point.
- **"Robust predicates" (D17) means tolerance-aware tests in local coordinates, not exact arithmetic.** The
  `robust-predicates` package (Shewchuk's adaptive orient2d) is not added.
  - Exact signs answer whether three points are exactly collinear, which no CAD operation asks. The kernel asks
    whether a point is within the tolerance of a line, and an exact sign would call a point 10⁻¹⁰ m off the line "left
    of it".
  - What survey coordinates do need is local coordinates: at 1.7·10⁵ m a double's spacing is 2.9·10⁻¹¹ m.
  - Known limit: decisions at a tolerance are not transitive. A can lie on B, and B on C, while A is not on C.
    - The offset's clean-up is not exposed to this: it keeps or drops whole slices by their distance from the source.
    - A later operation that chains such decisions (overkill, joining coincident vertices, D11) has to snap to one
      point per cluster.
- **The offset is the raw offset plus its clean-up, the method of cavalier_contours** (MIT/Apache-2.0, read as a
  reference, no code taken):
  1. Each segment is moved sideways. An arc keeps its centre; one whose radius would reach zero collapses to a line
     between its moved ends.
  2. Neighbours are trimmed where they cross (an inside corner) or joined across the gap (an outside corner). The
     join is `round`, an arc around the corner as Clipper2 and AutoCAD's OFFSETGAPTYPE 1 make it, or `sharp`, the
     lines extended to meet (OFFSETGAPTYPE 0). An arc's corner is always round.
  3. The path is cut wherever it crosses itself. An open polyline is also cut where it crosses the circles around its
     two ends.
  4. Every slice that comes closer to the source than the offset is dropped.
  5. The rest are stitched end to start, and pieces of one raw segment merged back into one.
  - The self-intersection search compares every pair of segments: quadratic. That is fine for a drawn polyline, but
    not for a contour line of 10⁵ vertices; that needs the snap index's boxes first.
- **TRIM** removes the stretch around the pick between the nearest cuts on either side.
  - A tangent touch cuts. The ends of a stretch shared with a collinear edge both cut.
  - An end that merely touches an edge does not cut.
  - A closed polyline needs two cuts and becomes one open piece.
- **EXTEND** carries a line along its direction, or an arc around its circle, to the first boundary. The arc goes in
  two halves, because a bulge cannot hold a full turn. A boundary lying along the extension stops it at its near
  end.
- **FILLET:**
  - Each centre at the radius from both carriers gives a candidate: the minor arc between its tangent points.
  - That arc leaves the first segment and joins the second, which fixes which part of each is kept. A candidate
    whose kept part is empty (the tangent point fell past the segment) is impossible.
  - Of the rest, the one whose kept parts pass nearest the picks wins. Between equals (two arcs crossing twice) the
    one whose tangent points are nearest the picks wins.
  - Radius 0 meets the segments at a corner.
  - Lines parallel within the tolerance give `parallel`: AutoCAD draws a half circle there, and we don't yet.
- **Clipper2 is `clipper2-ts` 3.0.0** (BSL-1.0, a pure TypeScript port; its coordinates must stay under 2⁵³).
  - At 0.1 mm a Lambert coordinate is 1.7·10⁹ units, within that limit.
  - For now it is a dev dependency of `mercator-core`, used by the comparison corpus only. It becomes a dependency
    with the first area boolean.
- **Not in S8:**
  - chamfer, the tangent constructions, and the ellipse and spline cases of D17 (they come with Stage 2's drawing and
    modify tools);
  - offsetting splines, which AutoCAD approximates too.

**Evidence:**
- **The corpus:** `intersect.test.ts`, `offset.test.ts` and `modify.test.ts`, 65 tests, all at Lambert coordinates
  (152 000, 168 000), all green.
  - Collinear overlaps: lines, lines running opposite ways, lines a nanometre apart, arcs on one circle overlapping
    twice, a clockwise arc with a counter-clockwise one.
  - Tangent arcs: external, internal, a line tangent to an arc, a line dipping 10⁻⁷ m into a 100 m circle (one
    point), and a line cutting 1 cm in (two points).
  - Zero-length segments: on the other segment, off it, both. A zero-length arc segment, a repeated vertex and a
    closing vertex change no offset.
  - Self-intersecting offsets:
    - a dumbbell whose neck is narrower than twice the offset splits into two loops;
    - a U narrower than twice the offset leaves nothing inside;
    - rounded corners smaller than the offset collapse into sharp ones (8 × 4 from a 10 × 6 rectangle with 0.5 m
      corners);
    - a circle offset past its radius leaves nothing;
    - a spike (a 180° reversal) turns around in a half circle.
  - Nearly parallel lines:
    - Lines parallel within the tolerance give no crossing, no extension, and a `parallel` fillet.
    - Lines at a microradian cross where they cross, and an extension meets a boundary at 2 microradians, 505 m
      away.
    - A fillet of lines a milliradian apart (they meet 1 km away) is tangent to both to 10⁻⁹ m.
    - Along the lines, such a crossing is only as good as the coordinates' rounding over the angle:
      1.5·10⁻¹¹ m / 10⁻⁶ = 1.5·10⁻⁵ m. Across them it is exact. The tests bound it at 10⁻⁴ m.
  - Every offset point keeps the offset from the source to 5·10⁻⁷ m (sampled at five points per segment). Every
    fillet arc is tangent to both kept parts to 10⁻⁹ m.
- **Against Clipper2:**
  - Setup: Clipper2 at 10⁴ units per metre (0.1 mm, D17), on the source flattened to 0.01 mm, with round joins to
    0.01 mm (arc tolerance 0.1 units).
  - Cases: 11 offsets of three shapes:
    - a parcel with an arc side and a V-shaped inside corner (−2, −0.5, 0.5, 2, 3.5 m);
    - the dumbbell (−1, 0.5, 1.5 m);
    - a clockwise rounded rectangle (−1, 0.25, 1 m).
  - **The same number of loops in every case.**
  - **Agreement:** the widest gap between the two results, both ways (every Clipper2 vertex onto ours, and ours
    sampled every 0.5 m onto Clipper2's edges), is 0.117 mm. That is within Clipper2's grid: its input and its output
    are each rounded to it (up to 0.07 mm each, half a unit diagonally), plus 0.01 mm for its arcs and 0.01 mm for
    the flattening.
  - **Area:** the two areas differ by at most 7.5·10⁻⁴ m², against perimeters of 24–125 m (under 0.01 mm × the
    perimeter).
  - **Vertices:**
    - Ours keeps its arcs: 8–20 vertices against Clipper2's 318–1 890.
    - The one result without arcs (the rounded rectangle shrunk by 1 m) has 4 vertices in both.
  - **Time** (mean of 200 runs on this machine, in vitest): ours 0.12–0.62 ms, Clipper2's 0.22–1.9 ms.
    - One outlier: 68 ms for Clipper2 on the rounded rectangle shrunk by 1 m, against 0.12 ms for ours. Not looked
      into; it is not a decision input.
  - The comparison corpus keeps the first three of these checks (loops, gap under 0.2 mm, area under 0.1 mm × the
    perimeter) and the vertex count. The measurement itself was a throwaway probe.
- **Not red first.** The kernel and its corpus were written together: this is a spike, and its question was which
  cases hold. The first run had two failures, both mistakes in the tests:
  - the "zero-length arc" input put its bulge on a real side;
  - a vertex-count bound assumed arcs where the result has none.
  - `tsc` was clean on the first run.

**Open:**
- The modify tools of Stage 2 (the command registry, D30) put this kernel behind commands. Each tool's own cases
  (picking on a polyline's vertex, trimming to a block's edges) come with the tool.
- The box index for the self-intersection search, before offsetting long contour lines.

### 5.33 Editing: commands, operations and the edit layer (Stage 2, M1, design of 2026-12-03)

Stage 1 only reads. The viewer's worker holds a partial `CadDocument` (the head, the blocks and the loaded cells, D33),
draws each cell into tiles, and the page shows a cell's tiles, or a raster where a tile is dense. Stage 2's first
milestone makes that document editable, without loading the whole drawing.

**The order of Stage 2 (mine, 2026-12-03):**
1. **M1, the edit foundation:** commands, operations, undo and redo, and the edit layer (this section).
2. **M2, the command registry** (D30): the toolbar, the command line with aliases, the palette, and point entry with
   Stage 1's snaps and typed coordinates.
3. **M3, the drawing tools:** point, line, polyline with arcs, rectangle, polygon, the circles, the arcs (tangent
   continuation too), the parallel line through a point, the perpendicular, the bisector, the construction line and
   the ray.
4. **M4, saving:** the operations to the server, merged into its cells, with the rasters redrawn over what changed, and
   the lease (D4).
5. **M5, the modify tools,** on S8's kernel (§5.32).
6. **Later milestones:** grips, the properties panel, quick select, the input aids (polar, ortho, tracking, grid), the
   nodes (D11) and export.

The drawing tools come before saving: they only add entities, which the edit layer shows. Until M4, an edit lasts
until the page is closed.

**Decisions (mine):**
- **An operation puts or removes one record (D12, D13, D32):** `{ op: 'put', handle, record }` or
  `{ op: 'remove', handle }`.
  - A command is a list of operations and their inverses: one undoable step.
    - The inverse of a new record's put is its remove.
    - The inverse of a changed record's put is a put of the record before.
    - The inverse of a remove is a put of the record removed.
  - Undo applies the inverses in reverse order; redo applies the operations again.
  - The records are the stored ones, so the same operations go to the server in M4 and to viewers with sharing. The
    cell an entity's record joins is computed when it is saved (M4): the server never parses records (D32).
- **A new object takes the next handle from the header's HANDSEED (D32).** Undo does not give a handle back, as in
  AutoCAD.
- **A new entity's place is 2⁴⁰ plus its handle.** An import numbers places from 0 in each block, far below 2⁴⁰, so a
  new entity draws above everything imported, in creation order, and nothing needs a counter.
- **The edit layer:** the entities a session made or changed, held in the worker's document.
  - The worker draws them into tiles of their own. The page draws that tile set after the rasters, outside the
    stencil, so an edit shows at every zoom, over a raster made before it.
  - Their snaps are packed like a cell's and form the snap index's overlay: D18's dynamic overlay.
  - When the scene builder opens a new document (past 200,000 records, §5.17), it loads the edit layer's records
    into it.
- **A new entity takes the drawing's current layer** (`CLAYER`, or layer 0 when it is missing), with colour, linetype
  and lineweight ByLayer. The properties panel comes later.
- **Where the code goes:**
  - Operations, history and entity creation go in `mercator-cad`, which holds the records.
  - `PartialDocument` gains `remove`.
  - The edit layer's drawing goes in `mercator-render`.
  - The worker only routes messages.

**Built (2026-12-03):**
- **`mercator-cad`, `edits.ts`:**
  - `Operation` and `Command`.
  - `applyOperations`: consecutive puts load together, and a put of a loaded record removes it first.
  - `EditHistory`: a new command clears the redo list.
  - `HandleSeed`, `newPlace`, `currentLayer`, and `ownersOf`, the block records whose edit layers a command changes.
  - `Draft`: point, line, circle, arc, lightweight polyline with bulges, ray and construction line, as plain data a
    worker message carries. `draftEntity` makes the library's entity from one.
  - `addEntitiesCommand`: the records come from `PartEncoder.entity`, the import's own encoder, so an entity and what
    travels with it are stored as an import stores them.
- **`PartialDocument.remove`:** the object goes, and an entity leaves its block record's list and draw order.
- **`CellSceneBuilder`:**
  - `apply`: the edit layer is a map from handle to the record put, or null when removed.
  - A document the builder opens loads the edit layer after the blocks.
  - A cell's load leaves out every handle the edit layer holds, so an edited record of a cell draws in the edit layer
    and not in its cell, in every document.
  - `editEntities` and `buildEdits`, per block record.
- **`Renderer`:** `TiledFrame.overlay`, sets drawn after the rasters with the stencil off.
- **`SnapCellSet`:**
  - `setEdits`, per block record. `snap` takes the layout whose edit layer snaps; `MeasureContext.edits` names it.
  - `clear()`, which ends a measuring tool, keeps the edit layers, because the worker sends them on each edit and not
    on request.
- **The worker:**
  - `draw` (a layout's owner, a name and the drafts), `undo` and `redo`.
  - Each answers `edited`: each changed layout's edit-layer tiles and snaps, the history's next undo and redo by name,
    and the time it took.
- **The page:**
  - `draw(name, drafts)`, `undo()` and `redo()`.
  - Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z, except in a text field.
  - Model space's edit layer in the model tab and through each viewport; paper space's in its tab.
  - `history` for M2's buttons, and `metrics.edits`.

**Evidence:**
- 11 new tests, all green:
  - `edits.test.ts` (7):
    - the handle, the place and the layer;
    - undo and redo;
    - creation order, whatever order the commands load in;
    - a put replacing a loaded record, and its inverse putting the old record back;
    - removal from the list and the draw order;
    - the history;
    - each draft;
    - the current layer.
  - `cell-scenes.test.ts` (3): the edit layer apart from the cells, and empty after an undo; kept in a new document,
    and applied before any document is open; an edited cell record in the edit layer and not in its cell.
  - `cell-snaps.test.ts` (1): the edit layer snaps over a raster, crosses a cell's line, and stays after `clear()`.
- `records.test.ts` is unchanged and green. `mercator-cad`, `-render` and `-snap`, the app and the worker type-check.

**Open:**
- ~~**The browser check comes with M3's first tool.**~~ It came with M2's LINE (`MercatorDraftingTests`, §5.34): draw,
  see it on the canvas, snap to it, undo, redo. **Not covered: the edit layer over a raster.** `line.dxf` is too small
  for rasters. A drawing dense enough for them is the check, by hand or in a later E2E test.
- **An edited record of a cell (M5) still shows in that cell's tiles and snaps,** which the page drew before the edit.
  The modify tools redraw the cells they change.
- **The edit layer is drawn again whole on each edit.** That is cheap for a session's edits; after a save (M4), its
  entities fold into their cells, as D18's overlay does when idle.

### 5.34 The command registry, the command line and point entry (Stage 2, M2, design of 2026-12-03)

> **Since the point-on-shape work** (`docs/mercator_point_on_shape_PRD.md` D1–D17), a click on a plain spot of a shape no
> longer answers a point request: it holds the point, and a panel at the cursor asks for its distances to the shape's
> neighbouring points. Enter places it; a well-known point (an end, a midpoint, an intersection, a centre) still places at
> once. Which requests hold is that PRD's S4.

D30 asks for one registry shown three ways: the toolbar, the command line and the Ctrl+K palette. M2 builds the three,
and the point entry every drafting command uses. LINE and POINT come with it, as the first commands and as the browser
check of M1. M3 adds the other drawing tools.

**Decisions (mine):**
- **The registry is in `mercator-core`:** each command's id, group and AutoCAD aliases.
  - `find` matches an id or an alias, case ignored. A name given twice throws, so an alias can never shadow another.
  - `search` is the palette's ranking, in this order:
    1. an exact id or alias;
    2. a localized name starting with the query;
    3. an id starting with it;
    4. a word of the name starting with it;
    5. a name containing it;
    6. the query's letters in order.
  - Accents are ignored ("decaler" finds "Décaler"). The page gives the names, so the registry knows no language.
- **Typed points are AutoCAD's forms, in `mercator-core`:**
  - `x,y`, and `@dx,dy` relative to the last point;
  - `d<a` polar, and `@d<a` polar from the last point;
  - a lone `d`: the distance towards the cursor (direct distance entry), or along +x without a cursor.
  - Decimals take a point. With a semicolon between the coordinates (`12,5;3,25`), they take a comma, as users in
    Belgium and the Netherlands write them.
  - **A typed angle is a bearing,** clockwise from north, in the readout's unit (gon by default, D10). It is read
    with `parseBearing`, so `N 45 E` works too. The measuring readout shows bearings, and typed input answers in the
    same terms.
- **A drafting command is an async function in `mercator-snap`,** beside the measuring tool.
  - It awaits `io.point(request)`. The request has a prompt, the point a rubber band starts from, keyword options,
    whether Enter ends it, and a preview of what the command would draw at the cursor.
  - The answer is a point (picked, at the snap, or typed), an option, or null for Enter. Escape rejects with
    `CommandCancelled`, which ends the command quietly.
  - `io.draw(name, drafts)` is one undoable command (M1). `io.undo()` is AutoCAD's Undo option inside a command.
  - The `CommandSession` holds the request and the cursor. Its `hover` and `pick` have the measuring tool's shape, so
    the page's pointer path, the snaps it asks for, the loupe and F3 serve both.
  - A test drives a command with no browser: pick, type, Enter, Escape.
- **The page shows the registry three ways:**
  - **The toolbar:** a Draw menu with the draw group, and Undo and Redo, disabled when the history is empty.
  - **The command line** at the bottom:
    - Its prompt names the command and its options (`[Undo/Close]`), and the last lines stay above it.
    - Typing on the canvas goes into it.
    - Enter submits. Space does too, unless a command awaits a point (a DMS angle has spaces).
    - Enter on an empty line repeats the last command, or ends a prompt that allows it. Escape cancels.
  - **The palette (Ctrl+K):** a modal with a search box and the matches.
  - Undo, Redo, the measuring tools and Zoom extents are in the registry too, as page actions, so the command line and
    the palette reach them.
- **The preview** is drawn in the measuring overlay's SVG, in CSS pixels:
  - each draft's outline is sampled in drawing units (arcs in 64 steps a turn) and mapped through the view;
  - a ray or construction line reaches past the view.

**Built (2026-12-03):**
- **`mercator-core`, `commands.ts`:** `CommandRegistry` (`find`, `group`, `search`) and `parsePointEntry`.
- **`mercator-snap`:**
  - `command-session.ts`: `CommandSession`, `CommandIo`, `CommandCancelled`, `isOption`, `isPoint` and
    `previewOutlines`.
  - `drafting-commands.ts`: LINE (L) with Undo and Close, and POINT (PO), which places points until Enter.
- **The page:**
  - `CommandLineComponent`. Typing steers into it, Space works as above, and a ↵ button gives touch an Enter.
  - `CommandPaletteComponent`: `bs-modal`, `bs-input-group` and `bs-table`; the arrows and Enter choose.
  - The Draw menu with each command's aliases, and Undo and Redo with icons.
  - The registry holds LINE and POINT, Undo (U), Redo, Zoom extents (ZE), Layers (LA), and the four measuring tools
    (DI/DIST, AA/AREA, ID).
  - In the palette and the command line, a measuring tool is named "Measure: Point", since POINT is "Point" too.
  - The page's `tool` is a `MeasureTool` or a `CommandSession`: Escape, Enter and F3, the snaps asked for, the loupe and
    the overlay serve both.
- **The strings:** the commands, prompts, options and messages in EN, FR and NL. Mercator has no translations golden.

**Evidence:**
- 15 new tests, all green:
  - `commands.test.ts` (8): the lookup, a name given twice, the palette's ranking with French names and accents, and
    every typed form, including the refused ones.
  - `command-session.test.ts` (7): LINE picked and typed with Close; Undo and Enter; a pick at the snap; Escape; POINT;
    a command's own error; the preview's outlines.
  - Red first: the registry and the session tests failed on their missing modules, before the code.
- `MercatorDraftingTests` (E2E, desktop): green locally on its first run (1 of 1, 7 s), on a bundle built after the last
  edit. It is §5.33's browser check too.
  - L typed on the page lands in the command line, and two typed points draw the line;
  - the canvas's pixels show it in a strip where nothing else is drawn;
  - DI measures 16.000 m between its endpoints, picked a few pixels off;
  - Undo clears the strip and Ctrl+Y brings it back;
  - Ctrl+K, then "poin" and Enter, starts POINT, and Escape cancels it.

### 5.35 The drawing tools (Stage 2, M3)

> **Extended by the styles PRD** (`docs/mercator_styles_symbols_PRD.md`, #778): Plane (D7, D33), TEXT and MTEXT (D11,
> D39), Pythagoras' PERP, PAR and Draw parallel (D12, D40, D41), Insert symbol (D27), Hotspot and Snap point (D3), and
> the coordinate systems every point entry follows (D37).

M3 adds the drawing tools of §6's Stage 2 list on M2's session, except the ellipse and the spline, which come with the
modify tools' curve work (M5). They only add entities, so the edit layer shows them, and they last until the page
closes (M4 saves).

**Decisions (mine, 2026-12-03):**
- **The constructions go in `mercator-core`, `constructions.ts`:** pure geometry, no entities, each tested on its own.
  - circle through 2 points (diameter) and 3 points;
  - tangent-tangent-radius and tangent-tangent-tangent;
  - an arc from start, centre and end, and from start, end and radius;
  - the bisector;
  - a regular polygon from its centre, or from an edge;
  - a rectangle.
  - Lines and circles are their curves; an arc counts as its circle, as in AutoCAD.
- **TTR is closed form:** the centre lies on both curves' offsets by the radius (a line's two parallels, a circle's
  radius ± r). The offsets are intersected pairwise, and the solution nearest the two picks wins.
- **TTT (Apollonius) is solved numerically:**
  - Each curve gives one equation in the centre and the radius:
    - a line: the signed distance is ± r;
    - a circle: the distance between centres is r₀ ± r.
  - All 8 sign choices are solved by Newton's method, started from the circle through the three picks.
  - Of the solutions with r > 0 that touch all three, the one whose tangent points are nearest the picks wins. That is
    AutoCAD's rule: the pick says which circle.
  - Three lines give the incircle and excircles exactly, since their equations are linear.
- **The session gets more kinds of request,** each its own `CommandIo` method so a command reads plainly:
  - `point` (M2);
  - `distance` from a base: a pick gives its distance, a typed line gives a number;
  - `angle` from a base: a pick gives its direction, a typed line gives a bearing in the readout's unit (§5.34);
  - `count`: an integer, typed only;
  - `choice`: options and Enter only, for a prompt like "Inscribed or Circumscribed <I>";
  - `object`: a pick of a line, an arc or a circle under the cursor. It answers the curve, the point picked, and the
    entity's id.
  - A request may have a default, which Enter takes; the prompt shows it as `<4>`.
- **Since the leftovers PRD** (`docs/mercator_leftovers_PRD.md` D28, D29, D34): a corner has a height. It takes the height of the survey
  point or corner it snaps to, a list asks which one when several lie above each other, and on an empty place the box beside the
  cursor has a Z field with the previous corner's height. Corners at different heights make a 3D polyline (D7).
- **An object pick is the nearest curve primitive within the aperture,** with `pickAmong` beside `snapAmong` in
  `mercator-snap`, over the cells and the edit layer (`SnapCellSet.pickObject`).
  - A chord of an ellipse or a spline is picked as its segment: a tangent to it is good to the chord tolerance.
  - A polyline's segment is picked by itself: its line, or its arc.
  - The curve under the cursor is highlighted while the object prompt waits.
- **The last drawn end (AutoCAD's "last point and direction"):**
  - The page keeps the end and the direction of the last line, arc or polyline drawn, through `io.last()`.
  - ARC's continuation starts there, tangent to it; so does an Enter at LINE's first prompt.
- **The commands, with AutoCAD's aliases where it has them:**
  - **PLINE (PL)**, with Arc and Line modes, Close and Undo. Arc segments continue tangent to the previous segment, as
    bulges (`tangentArc`, `bulgeOf`).
  - **RECTANG (REC):** two corners, so a typed `@dx,dy` gives the size.
  - **POLYGON (POL):** number of sides <4>, then the centre or [Edge], then Inscribed or Circumscribed, then the radius.
    A picked radius also turns the polygon (a vertex, or an edge's middle, at the pick).
  - **CIRCLE (C):** centre and radius [Diameter], with the options 3P, 2P and Ttr. TTT has its own entry (CIRCLETTT),
    as on AutoCAD's ribbon.
  - **ARC (A):** 3 points, with the options Centre and End at the second prompt. Enter at the first prompt continues
    tangent from the last end. Its variants have their own entries: ARCSCE, ARCSER and ARCCONT.
  - **XLINE (XL)** and **RAY:** a point, then through points until Enter.
  - **PARALLEL (PAR):** pick a line, then the through point, then the end, held parallel. A typed number is the length
    towards the cursor.
  - **PERPENDICULAR (PERP):** pick a line or curve, then the start, then the end, held perpendicular to the curve at the
    start's foot. Snapping the end to the curve drops the perpendicular.
  - **BISECTOR (BIS):** vertex, then a point on each leg; it draws a construction line.
  - Each variant is a registry entry of its own, so the Draw menu and the palette list it. Options switch between them
    inside a command.

**Built (2026-12-03):**
- **`mercator-core`, `constructions.ts`:**
  - `circle2Points`, `circle3Points`, `circleTtr`, `circleTtt`;
  - `arcStartCenterEnd`, `arcStartEndRadius`;
  - `bisector`, `regularPolygon`, `polygonFromEdge`, `rectangle`;
  - `tangentPoint`, and the `TangentCurve` and `Circle` types.
  - All of them solve relative to the first point given.
- **`mercator-snap`:**
  - `pickAmong` and `SnapCellSet.pickObject`, the object pick.
  - The session's `distance`, `angle`, `count`, `choice` and `object` requests, with defaults.
  - `io.last()` and `draftEnd`. A command passes a clockwise arc's end itself.
  - `io.say` for a message.
  - A point request's `constrain`: picks, the cursor, its snap and a typed direct distance all follow the line.
  - The commands in `drafting-commands.ts`. PLINE keeps what was drawn on Escape, as AutoCAD does.
- **Where the design moved:**
  - A distance prompt takes a decimal comma ("2,5" is 2.5). A lone number is no point there; `@` and `<` still give
    points.
  - POLYGON's radius is a point prompt from the centre, so a typed distance runs towards the cursor and turns the polygon
    with it.
- **The page:**
  - Translation keys come from the libraries' keys: `app.cmd<Id>`, `app.prompt<Key>`, `app.option<Key>`,
    `app.message<Key>`. 65 strings were added in EN, FR and NL, and a one-off check found all 70 keys the commands use.
  - A prompt shows its default (`<4>`, or a choice's alias `<I>`). An option named as its alias shows once.
  - Space is Enter at a count, a choice or an object prompt.
  - The curve an object prompt would pick is highlighted.

**Evidence:**
- Tests, red first, then green:
  - `constructions.test.ts` (14): every construction at Lambert coordinates, including:
    - TTR against two lines, and against a line and a circle, both outside the circle and beside it;
    - TTT for the incircle and an excircle of a 3-4-5 triangle, for the inner and outer Soddy circles of three unit
      circles, and for a line with two circles.
    - Red on the missing module.
  - `command-session.test.ts` (5 new): each new request kind, the highlight, and the last end.
  - `cell-snaps.test.ts` (1 new): picks of a segment, a circle, an arc and the edit layer; a survey point picks nothing.
  - `drafting-commands.test.ts` (14), driven as the page drives a command:
    - PLINE with a tangent arc (bulge 1) and Close, and Escape;
    - RECTANG, POLYGON's defaults, CIRCLE with a decimal comma and Diameter, 3P and collinear points;
    - TTR and TTT on the triangle;
    - ARC 3P clockwise, then its continuation; ARCSCE and ARCSER;
    - PARALLEL with a typed length along the parallel, PERPENDICULAR dropped onto the line;
    - BISECTOR, XLINE, LINE's continuation, and unique names.
    - Red: 13 of 14 failed before the commands; the uniqueness test passed already.
- Both libraries' Nx `test` targets (`tsc`, then vitest) pass: core 134, snap 50 (1 skipped).
- `MercatorDraftingTests`, 2 of 2 green locally (11 s), on a bundle built after the last edit.
  - The new test: CIRCLE's options named in its prompt, a typed centre and radius, then DI 4.000 m between its top and
    bottom quadrants, each picked a few pixels off.
  - POLYGON's `<4>` and `<I>`, taken with Enter, and no "Not a point" on the command line.

**Open:**
- The ellipse and the spline: with M5's curve work.
- TTR, TTT, PARALLEL and PERPENDICULAR are tested in the libraries, not yet in the browser.

### 5.36 Saving, the lease and the rasters after a save (Stage 2, M4, design of 2026-12-03)

Until M4, an edit lasts until the page closes (§5.33). M4 saves it.

**What is there already (read 2026-12-03):**
- **The save, `PATCH …/{key}/content` (`DrawingService.ApplyAsync`, §5.14):**
  - It takes operations at a content version (409 on another version) and merges a cell's lines.
  - It makes a cell an operation names and deletes a cell left empty; it checks the cell's name.
  - It sets a named cell's entities, primitives and box from the editor's state. A state for a cell that is neither
    stored nor made is refused.
  - A `head` operation replaces the head's own members.
  - It publishes each saved batch on the live channel, with the editor's tab as `origin`.
- **The live channel, `GET …/{key}/live` (`DrawingChannels`):** in memory, one-way, every socket on the drawing.
- **Rasters:**
  - They are made only by the import (`RasterPass`), as upload-session parts `raster:{owner}:{level}:{ix}:{iy}`, stored
    as `DrawingRasters/{key}/{generation}/{raster}` with `Version = 0`.
  - The viewer shows a node's raster whenever one is stored (`planView`). A save never touches one.
- **Missing:**
  - nothing places a new entity in a cell (§5.33: "computed when it is saved");
  - the worker keeps no cell's entity count or box;
  - there is no lease.

**The order: M4a the lease, M4b the save, M4c the rasters.** The save checks the lease, so the lease comes first.
Without M4c, a saved edit in a region that shows as a raster is missing there after a reopen, until M4c; the plan keeps
that open, and M4c comes in the same PR.

**Decisions (mine, 2026-12-03):**
- **M4a, the lease (D4), in memory beside the live channel.** Mercator runs as one instance, which the channel already
  relies on.
  - It is held by a tab, named by the `origin` id the save already carries. It lasts 2 minutes and is renewed every
    30 s.
  - `POST …/{key}/lease` takes or renews it. A tab that holds it, or finds it free or expired, gets it; any other tab
    gets 409 with the holder's expiry.
  - `POST …/{key}/lease/release` lets it go, sent with `keepalive` when the page hides.
  - `POST …/{key}/lease/request` asks the holder to hand it over (D4's prompt): the live channel tells the holder's
    page, which asks its user, and releases on yes. A holder that is gone loses it at expiry.
  - The save refuses a tab while another holds the lease: 409, `lease`. With the lease free, a save goes through as
    before, guarded by the version.
  - A tab without the lease is read-only. The drawing tools, Undo and Redo are off, and a bar says the drawing is open
    for editing elsewhere, with "Edit here", which asks for it.
- **M4b, the save:**
  - **The worker keeps what it has not saved:** the last operation per handle, and whether the head changed (new
    handles raise HANDSEED). A save sends them as `upsert` and `delete` with their cells, plus a `head` operation with
    the head's own members (`PartEncoder.head`).
  - **The cell of a record loaded from a cell is that cell.** Only M5's modify tools change a loaded record, so the
    map from a loaded record to its cell comes with them. Until then, every record a save sends is one the session
    made, and its cell is noted when it is made.
  - **Since the surveying PRD's S2 (F11, 2026-12-13):** several new entities at once are divided over cells as an import
    divides them, and a full leaf cell passes new entities on to the cells under it. The rasters are drawn again once, after the
    last of an edit's saves, and those of one batch share the loading of their cells.
  - **A new entity's cell is placed as the import's tree would:**
    - Walk down from the root along `childOf` until the box straddles the children (that node keeps it), or the walk
      reaches a stored leaf cell (it joins that cell), or the next node has no stored cell under it (a new leaf cell
      there).
    - An entity with no box stays at the root.
    - The function goes in `mercator-render`'s `cells.ts`, beside `buildCells`, with the stored cells as its index.
  - **Autosave:** a second after the last edit, and when the page hides. One save is in flight at a time; edits made
    meanwhile go in the next one.
    - The toolbar shows "Saved", "Saving…", or "Not saved" with a retry.
    - Leaving with unsaved edits asks first (`beforeunload`).
    - **"Not saved" from the moment a change goes to the worker** (2026-12-20). Until then the page read "Saved" between a command's
      end and the worker's `edited`, so leaving at once asked nothing, and the edit was lost.
      - *Found by* an E2E run of #921 (`MercatorPcbLinksTests`, attempt 1). A rectangle was drawn in a new drawing, and the test's wait
        for "saved" passed on the old value. The page was left, and the rectangle never reached the server. OUTLINE then found no shape
        in that drawing and ended without asking for the point. Attempt 2 passed: the race goes either way.
      - *How:*
        - `changesDrawing` names the requests that change the drawing: the commands the worker runs among its edits. Reads, a copy,
          a paste's following outlines and an animation's frames are not among them, so they don't make "Saved" flicker.
        - Such a request makes the session read "Not saved" at once (`DrawingEditSession.changing`).
        - A save asked before the change went, answered with nothing to save, no longer reads "Saved".
        - A refused command is asked about at once and reads "Saved" again.
      - *Also:* the annotation plotting E2E test's two 500 ms pauses before its wait for "saved" are gone; they worked around this.
  - **A touched cell's state:**
    - The entities and primitives are counted from the index's numbers plus and minus the save's own.
    - The box is the old box joined with the new entities' boxes.
    - A removal, or a move, of an entity near a side of the box makes the worker read the cell and measure it as the save
      leaves it, and that box goes with the save (`docs/mercator_annotation_plotting_PRD.md` D32, owner 2026-12-15). Until
      then a removal never shrank the box, and zoom extents kept the place of an erased shape for good.
  - **The worker keeps the index's numbers per cell:** entities, primitives, box and version, and the content's
    version. A save's answer raises the version.
  - **A conflict (409, version)** cannot come from this user's other tab while the lease holds. If one comes anyway,
    the page says the drawing changed elsewhere and stops saving. It offers no reload button (the app never reloads a
    page whole); the user opens the drawing again from the list, and the unsaved edits are lost then.
  - **The page sends the save, the worker makes it.** The antiforgery token is a cookie Angular's `HttpClient` reads, and
    a worker can't read cookies. The worker answers the page's `save` with the batch; the page sends it and tells the
    worker `saved` or `saveFailed`.
  - **The lab's viewers take no lease** (`editable` off): they only look.
  - **Another tab's saves arrive on the live channel.** They are applied to that tab's edit layer as they come, outside
    its history, and raise its version. Its own echo (`origin`) is skipped.
    - The message carries the save's cell states and entity count too, so the tab's own next save, once it holds the
      lease, counts from them. A head operation raises its handle seed.
    - A removal names no owner, so with one in the batch every layout's edit layer is drawn again.
  - The edit layer keeps the saved edits for the rest of the session; they fold into their cells at the next open. (§5.33's open item,
    folding while idle, stays open.)
- **M4c, the rasters after a save (D33, plan Stage 2, §5.16):**
  - The editor redraws the rasters over what a save changed, at the entities' old and new boxes, and their ancestors.
    `RasterDrawer` draws them with the same limits as the import.
  - A node that fell to T or under loses its raster; one that rose over T gains one.
  - `PUT …/{key}/rasters/{generation}/{raster}` takes a raster at the content version it was drawn at. It is refused
    over a newer one, or over a version the content hasn't reached. `DELETE` removes one that fell under.
  - **The viewer never shows a raster older than its cells.** A raster's version travels in the index. A node whose
    subtree holds a cell newer than its raster draws its cells instead, until the redraw lands.
  - Each new endpoint updates Mercator's route snapshot and the CSRF surface test.

**Built (2026-12-03):**
- **M4a, the lease:**
  - `DrawingLeases`, a singleton over `TimeProvider`, sweeps expired leases at most once per lease length.
  - `DrawingService`: `TakeLeaseAsync`, `ReleaseLeaseAsync` and `RequestLeaseAsync`, and the save's refusal.
  - Three `POST` endpoints. The live channel carries `{type: 'lease', lease: 'request' | 'released'}`.
  - The page's `DrawingEditSession` (one per viewer) holds the lease, the save status and the live socket. The bars use
    `bs-alert`.
- **M4b, the save:**
  - `CellPlacement` in `cells.ts`, `EditSaves` in `saves.ts`, `headWithSeed` in `mercator-cad`, `HandleSeed.raise`.
  - The worker places each new entity (`importMeasure` gives its box and primitives) and answers `save` with the batch.
- **M4c, the rasters:**
  - `redrawRasters` in `rasters.ts` walks the plan of the cells after the save:
    - a stored raster whose square, grown by the margin, reaches a changed box is drawn again, its ancestors with it;
    - so is one not stored before;
    - a composed raster loads its clean children as stored, and draws one it cannot load;
    - what is no longer stored is removed.
    - Nothing under a clean node is visited: a changed box that reaches a node reaches its ancestors too.
  - `staleRasters`: a raster is stale when a cell in its subtree is newer than it, or a cell above it whose box reaches
    its square. Without the box check, a change to a large entity kept high in the tree would hide every raster under
    its cell.
  - At open, the worker leaves a stale raster out of the layout's rasters: the page draws its cells, and the next
    redraw of its layout draws it again, since it was not stored before.
  - The worker draws each raster the redraw asks for from a `PartialDocument`: the head, the blocks and the node's
    cells, each fetched at its version (the cache name carries it). It uses the import's limits (`IMPORT_RASTERS`, moved
    to `import.protocol.ts`) and margin, so its plan is the import's.
  - The page passes the antiforgery token with `saved`, and the worker uploads with it. One redraw runs at a time, after
    any before it.
  - An upload that fails stops its layout's redraw. That raster counts as not stored, so the page draws its cells.
  - `PUT` and `DELETE …/{key}/rasters/{generation}/{raster}`, under the content budget rather than the save limit, since
    one save redraws a raster and its ancestors. A raster is at most 1 MiB, as in an import.
  - A raster's bytes and count go into the content document, so the index's `complete` still holds and the quota counts
    them. That write moves no version. A save that loaded the content before it then fails its concurrency check at the
    same version, so the save now tries again, up to three times, while the version is unchanged.
  - The page's `TiledView.rasterChanged` lets go of a held raster and updates the index's set (`ViewIndex.rasters` is a
    `Set` now), so the next frame asks for the new one or draws the cells.
- **Found by the E2E:** the live socket refused the browser's HTTP/2 WebSocket. Chromium opens it the RFC 8441 way
  (`CONNECT`), and the endpoint routed `GET` only, so routing answered 405. The holder never heard "Edit here".
  `LiveDrawingEndpoint` takes `GET` and `CONNECT` now, as Spark's own `/spark/live` does.

**Evidence:**
- Server (`Mercator.Tests`), 10 of 10 green in one filtered run, of these classes and tests:
  - `DrawingLeasesTests`, and the lease and save tests in `DrawingServiceTests`;
  - `A_redrawn_raster_is_taken_at_the_version_it_was_drawn_at_and_never_over_a_newer_one`, red first
    (`NotImplementedException`). It covers both images, the version in the index, a version not reached, a newer
    raster, bytes and count in the content, a wrong name, image or generation, the removal, and another user;
  - the route snapshot, regenerated with `SPARK_UPDATE_ROUTE_SNAPSHOT`: the three lease routes, `CONNECT,GET` on the
    live socket, and the raster `PUT` and `DELETE`.
- `mercator-render`, green:
  - `redrawRasters` (3), red first;
  - `TiledView.rasterChanged` (1), red first;
  - `EditSaves.saved` and `cellsOf` (1), red first;
  - `staleRasters` (2), written with the code and not run red.
  - M4b's tests (placement 3, saves 5) were written with the code too.
- The app builds through `nx run @spark-apps/mercator:build`.
- E2E (`MercatorDraftingTests`): 4 of 4 green locally, over three runs (the plan's log has each).
  - The hand-over test passed after the `CONNECT` fix.
  - The redraw test: after a save, the top raster of 6,000 imported lines comes back at the save's version, with the new
    line's pixels in it.

**Open:**
- Other tabs hear of a redrawn raster only when they open the drawing again. Their edit layer shows the edits, but an
  entity removed from a raster still shows there.
- The redraw draws with the head as opened. No M4 tool changes a head record (a new layer would be one).
- A cell's older versions stay in the viewer's cache until the drawing's generation changes.

### 5.37 Selection and the modify tools (Stage 2, M5, design of 2026-12-03)

> **Since #804** (`docs/mercator_line_tools_PRD.md` D18, D8): a kernel tool may carry a node. Connect
> moves a point with its node, and the lines on it follow, as a linked grip's do. A line's end that Extend or Connect moves
> leaves its node, and the lines that share it stay. Split in linked mode gives the two new ends one node.

> **Since the styles PRD** (`docs/mercator_styles_symbols_PRD.md` D35, S4): a command that changes a plane's boundary
> regenerates its associative hatch in the same command; one that breaks the boundary open detaches it.

> **Since #760** (`docs/mercator_lasso_select_PRD.md`): besides the window and the crossing, a lasso selects by a
> freehand loop or a tapped polygon, by the nonzero winding rule (D14), exact per primitive where an item straddles it
> (D15). `CellSnaps.selectPolygon`, `SelectionSet.lasso` and `CommandSession.lasso` sit beside `select` and `drag`.

> **Since the leftovers PRD** (`docs/mercator_leftovers_PRD.md`, #842): the tools keep the heights (D1 to D5, D33), and take 3D
> polylines. A click picks by the kind of shape first: points, lines, point symbols and texts, symbols along a line, planes. A
> symbol is picked anywhere inside its drawn box (D20, D37), and a plane anywhere inside it when nothing else is there (D41).

M1 to M4 add entities and save them. M5 changes the ones a drawing has: it selects them, and moves, copies, rotates,
scales, mirrors, erases, offsets, trims, extends, fillets, breaks, joins and explodes them, on S8's kernel (§5.32).

**What is there already (read 2026-12-03):**
- **The page:**
  - It holds the snaps of the cells it draws as vectors, and of the edit layer (§5.24). A snap item names its entity
    by handle (`PackedSnaps.ids`).
  - `SnapCellSet.pickObject` picks a line, an arc or a circle under the cursor.
  - It asks for snaps only while a tool is armed.
- **The worker:**
  - Its `CellSceneBuilder` keeps one partial document: the head, the blocks, the loaded cells, and the edit layer.
  - A cell's tiles leave out the records the edit layer stands for, but a cell drawn before an edit keeps its old tiles
    (§5.33, Open).
  - `PartEncoder.entity` encodes an entity with the records that travel with it.
- **`mercator-cad`:**
  - Edits are `put` and `remove` operations with their inverses (`Command`).
  - `addEntitiesCommand` adds new entities.
  - No entity can transform itself: the generated entities have no `applyTransform`.
- **`mercator-core`:** `trimPolyline`, `extendPolyline`, `filletSegments` and `offsetPolyline` work on `Polyline`s
  (segments with bulges), with S8's tolerance.
- **`EditSaves`:** it knows the cell only of the records the session made (§5.36: "the map from a loaded record to its
  cell comes with" M5). A save sends every pending operation at once; the server refuses more than 10,000.

**The order:**
- **M5a, selection and ERASE.** ERASE is the simplest tool that changes loaded records, so it carries the
  loaded-record path: from handle to record and cell, to the cell drawn again, to the save.
- **M5b, the transforms:** MOVE, COPY, ROTATE, SCALE and MIRROR.
- **M5c, the kernel's tools:** OFFSET, TRIM, EXTEND, FILLET, BREAK, JOIN and EXPLODE.
- **M5d, ELLIPSE and SPLINE**, the drawing tools M3 left.

**Decisions (mine, 2026-12-03):**
- **A selection is a set of handles in the open layout,** held by the page and drawn highlighted (as the object pick's
  highlight is).
  - A click picks the entity under the cursor: the nearest snap primitive within the pick radius, of any entity, not
    only curves.
  - A click on nothing opens a window, and the next click closes it (AutoCAD's implied windowing). Left to right it
    selects what lies wholly inside; right to left, a crossing, what it touches, from the snap items' boxes and
    primitives. **Not a drag** (changed while building M5a): a drag pans the view (§5.24, §5.29), on a mouse and a
    finger alike, and two clicks work on both.
  - Shift takes an entity out. Escape closes an open window first, then clears the selection.
- **What can be selected is what the page holds snaps for:** the cells it draws as vectors, and the edit layer.
  - While the tab holds the lease, the page asks for the snaps of the cells it draws as vectors, with or without a tool.
  - A window that reaches a raster tile selects the vector-drawn part. The command line says so, and zooming in reaches
    the rest.
  - Selecting more than the page draws (Select All on a large drawing) is open: it needs the worker to walk cells it
    has not loaded.
- **Both selection orders (D30):**
  - A selection made first is what the next modify command takes (noun-verb).
  - Without one, the command asks "Select objects", and Enter ends the selection (verb-noun).
  - `CommandIo.select(request)` answers handles.
  - The Delete key erases the selection.
- **The worker finds a loaded entity by its handle:**
  - Loading a cell's snaps notes each handle's cell, so a modify request names handles only.
  - The record and what travels with it come from the builder's document. A cell not open there any more loads again
    from the cache.
- **`mercator-cad` gains the commands, beside `addEntitiesCommand`:**
  - `eraseCommand`: removes each entity's records, and the inverse puts them back.
  - `replaceCommand`: puts the changed entities over their records at the same place, and the inverse puts back the
    records they had.
  - `transformEntity(entity, similarity)`: moves, rotates, scales uniformly and mirrors the entity types the viewer
    draws. A type it can't transform is refused by name, and the command changes nothing. A mirrored text stays
    readable (AutoCAD's `MIRRTEXT` 0).
- **A changed cell is drawn again:** the worker builds its tiles and snaps anew, without what the edit layer stands for,
  and sends them as a batch's.
- **Saving a loaded record:**
  - It is saved to the cell it came from, and stays there when it moves. Its cell's box grows to its new box.
  - The changed boxes the rasters are redrawn over are the old and the new.
  - An erase takes its entity and primitives off its cell.
  - Moving an entity to the cell its new box belongs in is open: it needs two operations on one handle in a save.
- **A save sends at most 10,000 operations (`MercatorQuotas.MaxOpsPerSave`).** A larger edit goes in several saves one
  after another, the head with the first.
- **The kernel's tools work on lines, arcs, circles and LWPOLYLINEs,** through `Polyline`. Their result replaces the
  entity: the first piece keeps its handle, and other pieces take new ones.

**M5b's design, the transforms (mine, 2026-12-03):**
- **A transform is a similarity** `[a, b, c, d, e, f]` (x' = a·x + c·y + e, y' = b·x + d·y + f, the renderer's `Matrix`):
  a move, a rotation, a uniform scale, a mirror, or a product of them. `similarityParts` gives its scale, its angle and
  whether it mirrors, and refuses anything else (a shear, a non-uniform scale).
- **`transformEntity(entity, m)` (`mercator-cad`)** changes an entity and what travels with it (an insert's
  attributes):
  - In world coordinates: the points of lines, points, rays, construction lines, ellipses, splines, 3D faces, 3D
    polylines and polyface and polygon meshes (their vertices), and the multiline text's insertion. Directions, an
    ellipse's major axis and a spline's tangents go through the linear part.
  - In the entity's OCS: circles, arcs, LWPOLYLINEs and old-style 2D polylines, solids and traces, text and inserts.
    Their normal must be ±Z, whose OCS is the world's x mirrored or not, so the similarity stays one there. A tilted
    entity is refused.
  - Radii, heights, widths, rectangle sizes, an insert's scales and its MINSERT spacing scale by the scale.
  - A mirror reverses an arc (its ends swap), an ellipse's parameters and a polyline's bulges. An insert takes a
    negative X scale, as AutoCAD's MIRROR gives it.
  - **A mirrored text stays readable** (AutoCAD's `MIRRTEXT` 0). Of the two readable frames in the mirrored box, it takes
    the one whose rotation is nearer the text's own, and mirrors its justification across the axis that flipped: left
    and right for a reversed baseline, top and bottom (baseline as bottom) for a reversed up. The text then keeps its
    mirrored place, up to its descent.
  - **Refused by its type's name, and the command changes nothing:** hatches, dimensions, leaders, multileaders,
    multilines, viewports, wipeouts, images, subdivision meshes (MESH), tables and unknown entities. Each needs its own
    rules (a hatch's pattern, a dimension's block); they are Open.
- **`PartialDocument.detached(records, handles?)`:** the records decoded into objects of their own, outside the
  document. References among them resolve to each other, others to the document's objects. With `handles`, the objects
  take new handles: a copy. The builder offers it over its document.
- **The commands (`mercator-cad`):**
  - `replaceCommand(name, pairs)`: each changed entity's records at its old place, which keeps its draw order; the
    inverse puts the old records back.
  - `newEntitiesCommand(name, entities)`: entities with their handles, owners and layers already, at the places above
    everything. `addEntitiesCommand` assigns those, then uses it; COPY's copies use it directly.
- **The commands (`mercator-snap`), as AutoCAD's prompts:**
  - MOVE (`M`): select; the base point, or `Displacement`; the second point. Enter at the second point takes the base
    point as the displacement.
  - COPY (`CO`, `CP`): as MOVE, then second points until Enter. Each copy is its own undo step; AutoCAD's undoes a COPY
    whole.
  - ROTATE (`RO`): select; the base point; the angle (typed in the readout's unit, or picked), or `Copy` or `Reference`.
  - SCALE (`SC`): select; the base point; the factor (typed, or a pick's distance from the base point), or `Copy` or
    `Reference`.
  - MIRROR (`MI`): select; the mirror line's two points; "Erase source objects? [Yes / No] <N>".
  - The preview is the selection's outlines (its snap primitives, `CommandIo.outlines`) through the cursor's transform.
  - `Modification` gains `{ kind: 'transform', matrix, copy }`.
- **The worker and the saves:**
  - A moved entity keeps its handle, place and cell, and a copy is placed as a new entity is (§5.36).
  - After any edit, each entity it put is measured again. `EditSaves.reshaped` keeps the box it had, so the next save
    redraws the rasters over the old box and the new, and the cell's box grows to the new.

**Built, M5b (2026-12-03):**
- **`mercator-cad`:** `transform.ts` (`Similarity`, `translation`, `rotationAbout`, `scalingAbout`, `mirrorAcross`,
  `composeSimilarity`, `similarityParts`, `transformEntity`, `TransformRefused`, `transformDraft`);
  `PartialDocument.detached`; `replaceCommand` and `newEntitiesCommand` (which `addEntitiesCommand` now uses).
- **`mercator-render`:** `CellSceneBuilder.detached` and `entity`; `EditSaves.reshaped`, whose former boxes go with the
  next save (and back to waiting when it fails), and a server record moved out of its cell's box grows the box.
- **`mercator-snap`:** MOVE, COPY, ROTATE, SCALE and MIRROR; `CommandIo.outlines` for their previews; a typed turn
  (`ValueRequest.turn`) is counter-clockwise in the readout's unit, from the page's bearing parser (π/2 − bearing).
- **The app:** the worker's transform (copies under new handles from the seed, placed as new; a refused type left as
  it was and named on the command line through `edited.refused`); every entity a command puts is measured again; the
  page's `outlines`; 26 strings.

**Evidence, M5b (2026-12-03):**
- Library tests, red first on their missing functions, then green: `transform.test.ts` 15 and `edits.test.ts` 2
  (`mercator-cad`, 26 with the file's others), `saves.test.ts` 1 and `cell-scenes.test.ts` 1 (`mercator-render`, 21 in
  the two files), `modify-commands.test.ts` 8 (`mercator-snap`, 25 with the session's).
- `nx run @spark-apps/mercator:build`: the first run failed on one cast in `transform.ts` (TS2352); green after.
- E2E, `A_line_is_moved_and_copied_saved_and_undone`: the first run (the class's other 5 green) failed after the
  move: Ctrl+Z went to the command line, which had the focus, and a text field keeps its own Ctrl+Z (§5.34). The test
  clicks Undo now, and passed on its second run (13 s: move, Undo, copy, both saved, both there after a reload).

**Built, M5c and M5d (2026-12-03, by worktree agents; merged; built and tested at the integration, §5.46):**
- **M5c, `mercator-snap`:**
  - `kernel-edits.ts`: `entityPolyline` and `polylineEntities` (LINE, ARC, CIRCLE, LWPOLYLINE and 2D polyline, in the
    world's plan, a −Z normal mirrored); `KernelOp`, `KernelOutcome` (`replaced`, `added`, `said`, `refused`) and
    `runKernel` for the seven tools.
  - `SnapCellSet.edgesNear` (the picked entity left out), `cellOf`, `primitiveSegments`.
  - `Modification` gains `kernel`; `PickedObject` gains `cell` and `shift`; `CommandIo.edgesNear` and
    `CommandIo.length` (a number, or a picked first point measured to a second).
  - The commands OFFSET (`O`), TRIM (`TR`), EXTEND (`EX`), FILLET (`F`), BREAK (`BR`), JOIN (`J`), EXPLODE (`X`).
- **M5c, the app:** the worker's `kernelCommand` (detached copies; the first piece keeps its handle through
  `replaceCommand`, vanished entities go through `eraseCommand`, the others are placed as new; one command);
  `edited.said`; the page wires `edgesNear` and logs `said`; 37 strings.
- **M5c differs from the design:**
  - TRIM's and EXTEND's edges leave out the picked entity, so a polyline never cuts itself (no self-trim).
  - A fillet's arc between two lines is an ARC.
  - FILLET takes single lines and arcs and ends after one pair; circles and polylines are refused by name.
  - OFFSET's `Through` takes the side point as the distance too.
  - BREAK at a point is typed `@0,0`, because `parsePointEntry` takes no bare `@`.
  - A refusal reuses `messageRefused`. Since *Extrude* (3D views PRD D25) its text fits every tool: "this can't be done with".
- **M5d** (`mercator-core`'s `splines.ts`, the `ellipse` and `spline` drafts, ELLIPSE and SPLINE): see the plan's log of
  2026-12-03. It differs from the design in these ways:
  - degree 1 or 2 for two or three fit points;
  - a closed spline is periodic;
  - the other axis may exceed the first;
  - arc angles are measured from +x;
  - no Rotation, Parameter, Included angle or tangents.
- **Tests:**
  - M5c's `kernel-edits.test.ts` (22) and 8 commands were written after the code, not red first.
  - M5d's cad (+5) and snap (+9) tests were red first. Its core tests (9) were written with the code.
- **Open (M5c, M5d):**
  - MINSERT, non-uniform and tilted inserts don't explode;
  - an exploded block's ByBlock and layer-0 inheritance isn't applied;
  - vertex widths are lost at a cut;
  - a second pick before the worker's answer uses the old edges;
  - `flags1.Closed` on a closed spline is unverified.

**M5c's design, the kernel's tools (mine, 2026-12-03):**
- **The geometry runs in the worker, on the real entity.** The page's snaps lose what a kernel tool needs: an
  LWPOLYLINE's order, its bulges' direction and its widths. So the page sends what was picked and the tool's numbers,
  and the worker converts the entity, runs S8's kernel (`trimPolyline`, `extendPolyline`, `offsetPolyline`,
  `filletSegments`) and converts the result back.
- **`mercator-snap` gains `kernel-edits.ts`,** pure functions over `mercator-cad`'s entities and `mercator-core`'s
  polylines, which the worker calls:
  - `entityPolyline(entity)`: a line, an arc (bulge tan(sweep/4)), a circle (two half circles, closed) or an LWPOLYLINE
    in its OCS (normal ±Z); null for any other type, which the command line names, as M5b's transforms do.
  - `polylineEntities(original, polylines)`: the result as entities like the original (layer, colour, linetype,
    lineweight, linetype scale, transparency, thickness, normal, elevation). One straight segment from a line is a
    LINE; one arc from an arc or a circle is an ARC; a whole circle stays a CIRCLE; anything else is an LWPOLYLINE.
    Vertex widths are lost where a vertex is cut (noted).
  - The edges and boundaries are the snap primitives the page holds (every drawn entity, AutoCAD's Quick mode), as
    kernel segments: a segment, an arc with its bulge, a circle as two half circles.
- **`Modification` gains `{ kind: 'kernel', op }`,** `op` being one of:
  - `trim { pick, edges }`, `extend { pick, boundaries }`: the picked entity replaced by the result. An open polyline's
    end nearest the pick extends.
  - `offset { distance, side }`: a new entity like the picked one, on the side of `side`.
  - `fillet { picks: [p1, p2], radius }`: two lines or arcs (two entities) trimmed or extended to their tangent points,
    and the arc added, like the first. Radius 0 meets them at a corner. The kernel's `parallel` and `too-large` are
    said on the command line.
  - `break { first, second }`: the stretch between the two points removed (a circle becomes an arc,
    counter-clockwise from the first point, as AutoCAD's). `first === second` breaks at a point.
  - `join`: the selected lines, arcs and LWPOLYLINEs chained end to end (within the tolerance) into the first's
    entity: one LWPOLYLINE, or a LINE when they are collinear lines. Pieces that don't chain stay.
  - `explode`: an LWPOLYLINE or a 2D polyline into lines and arcs; an insert with a uniform scale into copies of its
    block's entities through its similarity (attributes become text). A non-uniform insert is refused, by name.
  - The worker answers what it could not do in `edited.said` (message keys), beside `refused`.
- **The commands (AutoCAD's prompts and aliases):** OFFSET (`O`): distance or `Through`, then pick and side until
  Enter. TRIM (`TR`) and EXTEND (`EX`): Quick mode, a pick per object until Enter, Shift-pick does the other.
  FILLET (`F`): `Radius`, then the two objects. BREAK (`BR`): the object (its pick is the first point, or `First`),
  then the second point. JOIN (`J`) and EXPLODE (`X`): select, Enter.
- **A result is one command:** the first piece keeps the entity's handle and place; other pieces and new entities take
  new handles and are placed as new (§5.36).

**M5d's design, ELLIPSE and SPLINE (mine, 2026-12-03):**
- `Draft` gains `ellipse { center, major, ratio, start, end }` (parameters, AutoCAD's) and
  `spline { fit, closed }`; `draftEntity`, `transformDraft` and the page's preview drawing take them (the preview
  draws them as polylines of 64 chords).
- **A fit-point spline gets its control points and knots** (`mercator-core`, `interpolateSpline`): cubic, chord-length
  parameters, AutoCAD's default end conditions; Piegl and Tiller's global interpolation. The renderer draws a spline
  with only fit points as straight chords, so the entity stores both, as AutoCAD writes it.
- ELLIPSE (`EL`): axis endpoint, the other endpoint, the distance to the other axis, or `Center`, or `Arc` (then the
  start and end angles). SPLINE (`SPL`): fit points until Enter, `Close`, `Undo`.

**Built, M5a (2026-12-03):**
- **`mercator-snap`:**
  - `SelectionSet` (`selection.ts`): the selected handles, each with the cell its snaps came from (null: the edit
    layer); `click` (pick, or the implied window's corners), `escape`, `forget`, `clear`, and a `changed` callback.
  - `SnapCellSet.pickEntity`, `select(window, crossing, …)` and `primitivesOf`, over the drawn cells and the edit layer.
    A window takes an entity only when all of its snap items are inside; a crossing tests segments (Liang–Barsky) and
    circles and arcs against the rectangle's edges.
  - `CommandIo.select` and `modify`; the session's select prompt (Enter ends it, Escape clears it); ERASE (`E`) in
    `MODIFY_COMMANDS`.
- **`mercator-cad`:** `entityRecordHandles` (the records `PartEncoder.entity` writes for an entity: a cell's line order
  does not group them after a save merged it) and `eraseCommand`.
- **`mercator-render`:**
  - `CellSceneBuilder.entityRecords(handle, cell)`: an entity's records, an edit's over its cell's.
  - `EditSaves`: `loaded` (a loaded record's cell, unless the session already placed it), `cellOf`, the server's cells
    from remote saves, and `take(head, max)`, which splits at `MAX_OPS_PER_SAVE` (10,000). The page asks for the next
    batch after each answered save, so a split save goes on by itself.
  - `gestures`: a pick carries Shift.
- **The app:**
  - The page holds the snaps whenever the tab edits, and draws the selection, its points and the window.
    `data-viewer-snaps` on the canvas says whether it holds the snaps of every vector-drawn cell.
  - The Modify menu, Delete erases the selection, Escape as above.
  - The worker's `modify`: the records from the cell (loaded again from the cache when needed), the command, the
    history, and the changed cells drawn again (tiles and snaps, in `edited.cells`). Edits and saves run one after
    another on one promise chain, so a save never takes half an edit.
- **Changed from the decisions while building:**
  - The page sends each handle with its cell number, from the snaps it selected from, instead of the worker noting
    handles as it loads snaps: the page knows it already, and a cell the worker dropped is loaded again by name.
  - Implied windowing instead of a drag (above).

**Evidence (2026-12-03):**
- Library tests, each new one red first except two:
  - `selection.test.ts` 6, `modify-commands.test.ts` 5 (`mercator-snap`, 61 green);
  - `edits.test.ts` "erases a loaded entity with what travels with it" (`mercator-cad`, the edit and records files 19
    green);
  - `cell-scenes.test.ts` "a loaded entity's records" 2, `saves.test.ts` "a save of loaded records" 3 (`mercator-render`,
    162 green).
  - Not red first: `cell-scenes.test.ts` "draws a cell again without an entity a command erased" (the builder already did)
    and the gestures' Shift test (its code came first).
- `nx run @spark-apps/mercator:build`: green.
- E2E, `MercatorDraftingTests.Lines_picked_or_crossed_are_erased_saved_and_undone`: a click picks the middle line,
  Delete erases it and the save takes it off its cell, Ctrl+Z brings it back, then a crossing takes the bottom and middle
  lines, `E` erases both (noun-verb), and a reload shows them erased.
  - First run, with the class's other 4 tests (green, after the worker's changes): it failed waiting for the snaps. The
    page asks for them after a frame, and no frame followed the lease's arrival. An effect on the lease now draws one.
  - Second: the bottom line's pixels stayed lit after the erase. A screenshot showed the line gone: its clip lay under
    the command line's panel. The clip moved to the line's right part.
  - Third: green (12 s).

**Open:**
- **A raster shows an erased entity until the save's raster redraw** (§5.36) reaches it. A view zoomed out over
  rasters therefore shows the entity for a moment after the erase.
- A window that reaches a raster tile selects only the vector-drawn part, and the command line does not say so yet.
- Select All, and selecting what the page does not draw (above).
- M5b: the types a transform refuses (hatches, dimensions, leaders, multileaders, multilines, viewports, wipeouts,
  images, MESH, tables, unknown entities); a moved entity stays in its cell rather than moving to the cell its new box
  belongs in; each COPY placement is its own undo step.

### 5.38 Grips, the properties panel, quick select and match properties (Stage 2, M6, design of 2026-12-03)

The selection (§5.37) gets AutoCAD's direct handles on what it holds. As with the kernel's tools (M5c), the page holds
only primitives, so the worker answers from the real entities and does the edits; `mercator-snap` holds the pure parts.

**Decided (mine):**
- **Grips.**
  - `entityGrips(entity)` in `mercator-snap` (`grips.ts`) gives each grip's point and kind, AutoCAD's per type:
    - a line's ends and midpoint; an arc's ends, midpoint and centre; a circle's centre and quadrants; an ellipse's
      centre and axis ends;
    - an LWPOLYLINE's vertices and each segment's midpoint; a 2D/3D polyline's vertices; a spline's fit points (else
      its control points);
    - a text's, an MText's and an insert's insertion point (and a text's alignment point when it has one); a point's
      position; a hatch's seed points are not grips (refused, as M5b's transforms are).
  - The worker answers `grips { handles }` (at most 100 entities, AutoCAD's GRIPOBJLIMIT; more show none) with the
    selection's grips, and the page draws them as squares in the overlay (cold blue, hover green, hot red).
  - **A hot grip's modes,** as AutoCAD's: a click makes a grip hot; Enter or Space cycles STRETCH → MOVE → ROTATE →
    SCALE → MIRROR, with the hot grip as the base point; Escape leaves. The command line shows the mode's prompt
    (`** STRETCH **` …) with its options (`Base point`, `Copy`, `Undo`, `eXit`).
  - MOVE, ROTATE, SCALE and MIRROR are M5b's transform on the selection. STRETCH is `gripEdit(entity, grip, to)` in
    `grips.ts`: a line's end moves (its midpoint moves the whole line); an arc's end moves along its circle's new
    3-point arc through the other end and the midpoint (AutoCAD's), its midpoint changes the bulge, its centre moves
    it; a circle's quadrant sets its radius; a polyline's vertex moves, a straight segment's midpoint moves the
    segment, an arc segment's midpoint sets its bulge; a text, an insert or a point moves.
  - Several hot grips (Shift-click) stretch together.
  - `Modification` gains `{ kind: 'grip'; grips: { handle; at; to }[] }` (`at` the grip's point, the worker finds the
    grip by it): one command, `replaceCommand` per entity.
- **The properties panel** (a side panel like the layers panel, toggled from the toolbar and with Ctrl+1).
  - The worker answers `properties { handles }` with `selectionProperties(entities)` (`mercator-snap`,
    `properties.ts`): the general rows (type, layer, colour, linetype, linetype scale, lineweight, transparency,
    thickness) with one value or *varies*; for one entity, or several of the same type, the geometry rows (a line's
    start, end, length and angle; a circle's centre, radius, diameter, area; an arc's start and end angles; a
    polyline's closed flag, global width, elevation, length and area; a text's contents, height, rotation, style,
    justification; an insert's block, position, scales and rotation).
  - Editing a row sends `{ kind: 'properties'; changes }`, applied by `applyProperties(entity, changes)`: one command.
    Derived rows (length, area, circumference, slope) are read-only. A circle's diameter can be typed, because it is the
    radius written twice. The circle's Area was the one calculated row that could be typed (it set the radius); it is
    read-only now (`docs/mercator_leftovers_PRD.md` D9).
  - **Heights** (leftovers PRD D27, D30, built in M4):
    - A line has Start height and End height, and a read-only Slope in percent (100 times the rise over the length in the
      plan); the slope is empty when an end has no height or the ends lie above each other.
    - An arc, a circle, an ellipse, a text, an MText and a block that is no survey point have one Height (`heightZ`; the
      key `height` is a text's size). A survey point and a plain point keep `pointHeight`, and have no second row. A
      polyline keeps `elevation`, which also sets its vertices' height for a 2D polyline.
    - A height of 0 shows as empty, "no height", and an empty value sets 0. Only a survey point shows 0.
    - A 3D polyline has its own entry (closed, length, area), and no height row: its heights are the corners'.
    - **The list of corners.** With one polyline selected, flat or 3D, a list under the form shows each corner's number, X, Y
      and height, in the user's length unit, with a mark on a corner that a point is linked to. Only the height can be typed:
      Enter takes it and goes to the next corner, Escape puts the old text back, text that is no number is marked and
      changes nothing, and an empty text means no height. The list draws only the rows in view, so 10,000 corners stay fast.
      A typed height goes out as the `corners` modification, one undo step.
  - **Read-only while the drawing can't be edited** (leftovers PRD D11): when another tab or person has the drawing, or the
    user has no rights, every field of the window is read-only, and so is the list of corners.
  - The panel follows the selection; without one it shows the drawing's current layer, colour, linetype and
    lineweight, which new entities take (§5.35's current properties).
- **Quick select (`QSELECT`)** is a dialog: the entity type (the types present, or *Multiple*), a property, an
  operator (=, ≠, >, <, *wildcard match*), a value, and whether the result replaces, is added to or is excluded from the
  selection. The worker evaluates it with `matchesQuery(entity, query)` (`mercator-snap`) over the cells drawn as
  vectors, as the window does (§5.37's Open: what the page does not draw is not selected), and the command line says
  how many were found.
- **Match properties (`MATCHPROP`, `MA`):** pick the source, then destination objects (picks or windows) until Enter;
  the destinations take the source's general properties (layer, colour, linetype, linetype scale, lineweight,
  transparency, thickness) through the same `properties` modification. `Settings` (which properties travel) is open.

**Built, M6 (2026-12-03, by a worktree agent; merged; built and tested at the integration, §5.46):**
- **`mercator-snap`:**
  - `grips.ts`: `entityGrips`, `findGrip`, `gripEdit` (STRETCH), `GripMove`, `GRIP_OBJECT_LIMIT`.
  - `properties.ts`: `selectionProperties`, `currentProperties`, `applyProperties`, `generalChanges`, `matchesQuery`,
    `quickSelectProperties`, `QUICK_SELECT_TYPES`, and the colour, lineweight and transparency parsers.
  - `grip-commands.ts`: `gripCommand` runs M5b's MOVE/ROTATE/SCALE/MIRROR unchanged, through an `io` that presets the
    hot grip as the base point.
  - `selection-commands.ts`: QSELECT and MATCHPROP (`MA`).
  - `Modification` gains `grip`, `properties` and `match`. A `dialog` request with `session.submit`, `select`'s `single`
    and `fresh`, `host.quickSelect`, `SelectionSet.apply`.
- **The app:**
  - the worker's `grips`, `properties` and `quickSelect` requests and `changeEntities`;
  - the grips in the overlay (cold, hover, hot), the hot-grip modes (Shift collects, Space or Enter cycles, `X` exits);
  - `properties-panel.component` (PR, Ctrl+1, a toolbar toggle) and `quick-select.component`;
  - the `sliders` icon and 79 strings.
- **Differs from the design:**
  - MATCHPROP sends `{ kind: 'match', source }`; the worker reads the source itself.
  - With nothing selected, the panel's current properties are read-only: changing them changes the header, which has
    no undoable path yet.
  - QSELECT lists the supported types, not the types present.
  - Text style, justification and linetype scale are read-only.
  - STRETCH's preview is a band from the base point.
  - The grips and rows are asked for again after every `edited`.
- **Tests:** `grips.test.ts` 27 and `properties.test.ts` 24, red first. `grip-commands.test.ts` and
  `selection-commands.test.ts`, 20, not red first. The snap library ran 140 green, 1 skipped.
- **Open:** the grip prompt's `Undo`, MATCHPROP's `Settings`; the native `<select>` elements in the panel and dialog
  need checking against the ng-bootstrap rule at the build.

### 5.39 Input: object-snap settings, polar tracking, ortho, tracking, the grid and dynamic input (Stage 2, M7, design of 2026-12-03)

> **Since #761** (`docs/mercator_shortcuts_PRD.md`), the function keys below are the base layer of a per-user keymap.
> Every preset keeps them, and a user can rebind them on `account/shortcuts`. The keymap is the authority on which key
> does what; this section keeps the toggles' behaviour.

> **Since the point-on-shape work** (`docs/mercator_point_on_shape_PRD.md` D6, D11, D16, D18, D21), dynamic input's box
> is also the point panel: on a shape it shows the live distances, and on a held point its boxes take the focus. The
> settings gain "Confirm a point on a shape" (on by default), which also offers the on-shape position where Nearest is
> unticked. `/2`…`/19` is a one-off snap to the hovered shape's division points.

**Decided (mine):**
- **The status bar gets AutoCAD's drafting toggles,** each a button with its function key: GRID (F7), SNAP (F9),
  ORTHO (F8), POLAR (F10), OSNAP (F3), OTRACK (F11) and DYN (F12). A right click (a long press on touch) opens a toggle's
  settings: the snap kinds (OSNAP), the polar increment (POLAR), the grid and snap spacing (GRID, SNAP).
  - They are kept per user in the browser (`localStorage`, under the user's id): AutoCAD keeps them in the user's
    profile, not the drawing. A server-side user setting is open (D11 needs one for the default linework mode).
  - OSNAP off disables running snaps; Shift + right click (and a typed override such as `END`, `MID`, `INT`, `PER`,
    `TAN`, `NEA`, `CEN`, `QUA`, `NOD`, `INS`, `EXT`, `PAR`) snaps once to the one kind.
- **The geometry is pure functions in `mercator-snap` (`tracking.ts`), on world points and a pixel scale:**
  - `orthoPoint(from, cursor)`: horizontal or vertical from `from`, whichever is nearer. ORTHO and POLAR exclude each
    other, as AutoCAD's.
  - `polarTrack(from, cursor, increment, pixels)`: the ray at a multiple of the increment (90, 45, 30, 22.5, 18, 15,
    10, 5 degrees, and the gon values 100, 50, 25, 10 when the readout is in gon) within 8 pixels of the cursor, with
    the cursor projected onto it; a typed distance goes along it (direct distance, §5.34).
  - `extensionSnap(acquired, cursor, pixels)` (EXT): along a line's or arc's extension past an acquired end.
  - `parallelSnap(acquired, from, cursor, pixels)` (PAR): along the direction of an acquired line from `from`.
  - `trackingPoint(acquired, cursor, increment, pixels)` (OTRACK): from up to 7 acquired points, horizontal and
    vertical (or every polar angle when POLAR is on) tracking lines; the cursor near one projects onto it, near two
    takes their intersection.
  - Acquiring: the cursor rests on a snap 500 ms (a `+` marks it); resting again releases it.
  - `gridPoints(view, spacing)` and `gridSnap(cursor, spacing, base)`: the grid thins by powers of 10 (5 in feet) until
    its lines are at least 12 pixels apart; SNAP rounds the cursor to the snap spacing.
- **The order** at the cursor: a running or one-off object snap wins; then tracking or extension or parallel; then
  ORTHO or POLAR; then grid SNAP. The overlay draws the dotted tracking lines and a tooltip naming them (`Polar: 12.3 <
  45°`, `Endpoint: … Extension`).
- **Dynamic input (DYN)** shows the prompt and an input box at the cursor. Typing goes there instead of the command
  line; for a point after the first, two fields (distance, angle) with Tab between them, and a field that was typed is
  locked while the cursor moves. Enter accepts; the values follow §5.34's rules (relative by default, as AutoCAD's
  DYNPICOORDS 0, `#` for absolute).
- **Touch** has no hover: acquiring is a long press on a snap, and the toggles stay where the status bar is.

**Built, M7 (2026-12-03, by a worktree agent; merged; built and tested at the integration, §5.46):**
- **`mercator-snap`:**
  - `tracking.ts` with `orthoPoint`, `polarTrack`, `extensionSnap`, `parallelSnap`, `trackingPoint`, `gridPoints`,
    `gridSnap`, `Acquisition` (500 ms rest, 7 points at most, resting again releases), `acquiredAt`, `snapOverride`
    (the `END`, `MID` … aliases) and `resolveCursor` (the order above).
  - `SnapKind` gains `extension` and `parallel` (not in `ALL_SNAPS`, which the index finds), with two glyphs.
  - `MeasureContext.input`, `MeasureCursor.guide`; `CommandSession.once` and `setOnce()`.
- **The app:**
  - `drafting-aids.ts`, `drafting-toggles.component` (a right click or a long press opens the settings in an
    offcanvas) and `dynamic-input.component`.
  - The page draws the grid, the guides, the `+` marks and the tooltip, and has the Shift + right click snap menu and
    F3 and F7–F12.
  - The command line has a `steer` input, so DYN takes the typing. 25 strings.
  - The old toolbar toggle "Object snaps" is replaced by OSNAP.
- **Differs from the design:**
  - Settings are per browser (`localStorage` key `mercator.drafting`), not per user: the client has no user id.
  - DYN's angle field and the tooltip show the bearing in the readout's unit (what typed input reads, §5.34).
  - A typed `x,y` in DYN is relative (`@` added); `#` makes it absolute.
  - PAR takes the line the acquired snap lies on.
- **Tests:** `tracking.test.ts` (33) and `command-session-input.test.ts` (6), written after the code, not red first.
- **Open:**
  - no touch way to pick a one-off snap;
  - no feet factor for the grid;
  - no grid in paper layouts;
  - Firefox on Windows may show its own menu on Shift + right click.

### 5.40 The rest of the modify set (Stage 2, M5e, design of 2026-12-03)

> **Extended by the styles PRD** (`docs/mercator_styles_symbols_PRD.md` D15, D44): Pythagoras' Lengthen line, Extend and
> Trim selected lines, and Connect/trim. The vertex-linking command `connect` is now `linkVertices`.

> **Since #804** (`docs/mercator_line_tools_PRD.md`): Remove slice and Split join the Modify window, beside AutoCAD's
> TRIM, BREAK and LENGTHEN, which stay (D15). Connect keeps the part clicked (F8), takes a point and polylines (D2, D9);
> Extend takes the line, then its end, and a typed number is the change (D18–D20).

Stage 2's list (§6) after M5a–M5d: ARRAY, CHAMFER, STRETCH, LENGTHEN, REVERSE, ALIGN, DIVIDE, MEASURE and OVERKILL. They
build on M5b's transforms, M5c's kernel bridge (`entityPolyline`, `polylineEntities`, the `kernel` modification) and
M6's `gripEdit`, so they come after those are merged.

**Decided (mine):**
- **ARRAY (`AR`), not associative.** `ARRAYRECT` (rows, columns, their spacing, the base point), `ARRAYPOLAR` (centre,
  count, fill angle, whether the items rotate) and `ARRAYPATH` (along an object, by count or by spacing, items aligned
  to the path's tangent or not). AutoCAD's default is an associative array (an anonymous block with ACAD's own array
  object data); ours writes plain copies, AutoCAD's `ARRAYASSOCIATIVITY 0`, because the array object's data is
  undocumented. The copies are M5b's transform under new handles, one command.
- **CHAMFER (`CHA`):** `Distance` (two distances), `Angle` (a distance and an angle), `Polyline` (every vertex of a
  2D polyline), `Trim` mode. On two lines or a polyline's two straight segments; arcs are refused, as AutoCAD's. The
  kernel gains `chamferSegments(first, pick1, second, pick2, d1, d2)` beside `filletSegments`.
- **STRETCH (`S`):** a crossing window or polygon (required, as AutoCAD's), a base point and a second point. An entity
  wholly inside moves (M5b); one crossing has the grips inside moved by `gripEdit` (M6) and its others kept.
- **LENGTHEN (`LEN`):** `DElta` (a length or an angle for arcs), `Percent`, `Total`, `DYnamic`, on the picked end of a
  line, an arc, or an open polyline's end segment.
- **REVERSE:** a line's, an arc's (its ends swap, through a negative normal it keeps its look), a polyline's and a
  spline's direction.
- **ALIGN (`AL`):** one, two or three point pairs; with two pairs, `Scale objects based on alignment points?` (no by
  default). The result is a similarity (M5b); a third pair is for 3D and is ignored in plan.
- **DIVIDE (`DIV`) and MEASURE (`ME`):** points (or an insert of a block, with `Block`, aligned or not) at equal parts
  or at a given length along an object, from its start (MEASURE: from the end nearest the pick, as AutoCAD's). The
  kernel gives the points by arc length on the entity's polyline (M5c).
- **OVERKILL:** within the selection, deletes duplicates (same type, geometry within the tolerance, same general
  properties unless `Ignore` names them) and merges overlapping or touching collinear lines and concentric arcs; the
  command line says how many were deleted and merged. Polylines' overlaps with other entities are open.
- Pure functions in `mercator-snap` (`more-modify.ts` or beside the M5c ones), the commands in `modify-commands.ts`,
  the worker's parts as new `kernel` operations.

**Built, M5e (2026-12-03, by a worktree agent; merged; built and tested at the integration, §5.46):**
- **`mercator-core`:** `chamferSegments` beside `filletSegments` (lines only: the cut segments and the joining one).
- **`mercator-snap`:** `more-modify.ts`, whose `MoreOp` kinds `runKernel` reaches through a `default` case:
  - the array plans (`rectangularMatrices`, `polarMatrices`, `pathMatrices`, `copyPlan`);
  - `alignSimilarity`, `stretchEntity`, `insideWindow`, `reverseEntity`;
  - `runMore` for chamfer (polylines too), stretch, lengthen, reverse, divide, measure and overkill.
  - The commands, after M5c's: ARRAY (`AR`), ARRAYRECT, ARRAYPOLAR, ARRAYPATH, CHAMFER (`CHA`), STRETCH (`S`),
    LENGTHEN (`LEN`), REVERSE, ALIGN (`AL`), DIVIDE (`DIV`), MEASURE (`ME`), OVERKILL.
- **The app:**
  - the worker's arrays reuse the transform's copies, once per matrix (a path array leaves the path out);
  - the other ops go through `kernelCommand`;
  - a `said` key may carry numbers (`key:3:2`, `{0}`, `{1}`);
  - 120 strings.
- **Differs from the design:**
  - STRETCH asks for its window's two corners after the selection (`io.select` gives no window), with its own
    `stretchEntity` (the main thread's call: STRETCH moves the defining points, which is not a grip edit).
  - An arc stretched at one end keeps its included angle (not checked against AutoCAD).
  - DIVIDE and MEASURE place points only: `Block` is open.
  - OVERKILL's `Ignore` is all or nothing, and it merges lines and arcs only.
  - CHAMFER's method is chosen by its `Distance` and `Angle` options.
  - LENGTHEN needs its mode first, and a polyline's end segment loses its widths.
  - A path array skips an item on the original.
  - ALIGN ignores a third pair.
- **Tests:**
  - `more-modify-commands.test.ts` (16) was red first.
  - `more-modify.test.ts` (36) and core's chamfer tests (5) were written after the code.
  - The snap library ran 160 green, 1 skipped; core's `modify.test.ts` 26.

### 5.41 Draw order, groups, hide and isolate (Stage 2, M8, design of 2026-12-03)

**Decided (mine):**
- **DRAWORDER (`DR`):** `Above objects`, `Under objects`, `Front`, `Back`, and `TEXTTOFRONT`. A record's place (`$k`,
  §5.33) is its draw order within its cell and block; a reordered entity takes a place before or after the reference
  ones, and the block's sort table (`SORTENTSTABLE`) is written as AutoCAD's when export needs one. Across cells, draw
  order follows the cells' order (§5.16); an entity moved to the front of the whole drawing is open.
- **Groups:** `GROUP` (`G`, named or unnamed `*A…`, a description, selectable), `UNGROUP`, `GROUPEDIT` (add, remove,
  rename) and Ctrl+Shift+A toggling group selection (`PICKSTYLE` 1). The groups are DWG's `GROUP` objects in the named
  object dictionary `ACAD_GROUP`, so they round-trip; they live in the head, which the page reads at open. Picking a
  member of a selectable group selects every member, in the cells the page draws.
- **Hide and isolate:** `HIDEOBJECTS`, `ISOLATEOBJECTS` and `UNISOLATEOBJECTS`, a status-bar button. A view state of
  the session, not saved (AutoCAD's `OBJECTISOLATIONMODE 0`): the worker draws cells again without the hidden entities,
  as it does for an erase (§5.37), and snaps leave them out.

**Built, M8 (2026-12-03, by a worktree agent; merged; built and tested at the integration, §5.46):**
- **`mercator-cad`:** `groups.ts`: `groupsOf`, `groupDictionary`, `uniqueGroupName`, `groupCommand`,
  `ungroupCommand`, `editGroupCommand` and `reorderCommand`. A group is a head record of class `Group`, plus its entry
  in `ACAD_GROUP`'s record.
- **`mercator-snap`:**
  - `order-groups.ts`: `orderPlaces`, `annotationKind`, `HiddenObjects` (hide, isolate, unisolate),
    `selectionOfGroups`, `OrganiseChange`, `isOrganiseChange`.
  - `organise-commands.ts`: DRAWORDER, TEXTTOFRONT, GROUP, UNGROUP, GROUPEDIT, HIDEOBJECTS, ISOLATEOBJECTS,
    UNISOLATEOBJECTS.
  - `Modification` includes `OrganiseChange`; `CommandIo.text()` and a `text` request; `SelectionSet.expand`;
    `SnapCellSet.locate`, `CellSnaps.holds`.
- **`mercator-render`:** `CellSceneBuilder.hidden` and `placesOf`. A fix: a head record that the edit layer changed (the
  group dictionary) is no longer loaded twice when the builder opens a new document. A test failed on it first.
- **The app:**
  - the worker's `organise` request and `groups`, `hidden` and `said` answers; `opened` carries `groups`;
  - the commands in the registry, and the group-selection toggle (Ctrl+Shift+A and a toolbar button);
  - "Show all objects" while anything is hidden;
  - 2 icons and 40 strings.
- **Differs from the design:**
  - TEXTTOFRONT looks in the cells held as vectors (`Text`, `Dimensions`, `Leaders`, `All`).
  - A reordered entity moves into the edit layer, which draws above every cell, so after `Back` it may still draw over
    unedited entities until the drawing is opened again. The saved places are right, and §5.37's transforms share this
    limit.
  - Places are compared among the cells involved, not the whole block.
  - Hidden entities still show in rasters.
  - ISOLATE leaves what is made afterwards visible (a handle-seed cut-off, beyond the design).
  - `SORTENTSTABLE` is left to export (M11 writes it).
- **Tests:** all red first, 43 new tests (`groups` 8, `order-groups` 15, `organise-commands` 11, `group-selection` 5,
  `hidden-cells` 4) among 82 run.
- **Open:** none since §5.48. These three were open, and §5.48 closes each one:
  - a drawing without `ACAD_GROUP` could not make groups (creating the dictionary was open);
  - erasing a group's member left its reference in the group;
  - another tab's group changes didn't reach this tab's groups.

### 5.42 Nodes: linked and free linework (Stage 2, M9, D11, design of 2026-12-03)

D11 is the owner's (grill Q9); this is its representation, mine.

> **Since the leftovers PRD** (`docs/mercator_leftovers_PRD.md` D28, D35): a linked corner also has its point's height, and follows
> it when the point is corrected. Corners at the same place but at different heights are not linked to each other.

**Decided (mine):**
- **The link lives on the entity, in the export's own form.** A vertex keeps its coordinate, always. An entity with
  linked vertices carries `MERCATOR` xdata: per linked vertex, its index and its node. A node is either a point entity's
  handle (1005, a survey point; Stage 3 gives points their number, code and Z) or a junction id (1000, `J` and a handle
  taken from the seed, so ids never collide). The application id `MERCATOR` is registered in the head's APPID table.
  There is no node object: a junction is the set of vertices that name it. So D11's export form is the model itself,
  and a DWG from Mercator opens unchanged in AutoCAD.
- **Finding a node's vertices without an index.** All of a node's vertices sit on one point P, so every entity that
  uses it has P in its box, and lives in a cell whose region contains P (§5.11): one cell per level of its owner's
  tree, plus the packs. The worker loads that chain (from its cache) and reads the entities' xdata. Links stay within
  one owner (model space, a layout or a block); a link across owners is refused.
- **Linked mode** (the default): a drawing tool's point that snaps to an endpoint, a node or an insertion point of a
  point entity or another entity's vertex shares the node: the snapped vertex's node, or a new junction that both
  vertices take (the other entity's xdata changes in the same command). The draft carries, per vertex, the snapped
  entity's handle; the worker finds the vertex at that point. **Free mode** copies the coordinate. **Alt** held while
  snapping does the other mode for that point.
- **The mode** is a status-bar toggle (LINK) stored in the drawing, in an XRecord `MERCATOR` in the named object
  dictionary, so it travels with the file. A drawing without one takes the user's default, a server-side user setting
  (`MercatorUserSettings`, linked by default), which §5.39's toggles may later move to.
- **Moving a node:** a linked vertex's grip (M6) moves the node: every vertex that names it, and the point entity
  when it is one, in one command. Alt while dragging detaches that vertex instead.
- **Transforms and the kernel's tools** (M5b, M5c, M5e) move what was selected and never move unselected geometry: a
  node goes along when its point entity is selected or all of its vertices are; a selected entity's vertex whose node
  is shared with an unselected entity is detached, and the command line says how many. A tool that rebuilds an entity
  (trim, extend, fillet, break, join, offset) keeps the links of the vertices that stayed at their point, matched by
  position; new vertices are free.
- **Commands:** `DETACH` (pick vertices on selected entities, or all of the selection's), `CONNECT` (Connect coincident
  vertices: within the selection, vertices within the tolerance share a node; a point entity there becomes the node),
  `DETACHALL` (the whole selection, or the drawing when nothing is selected, with a confirmation).
- **The overlay marks linked vertices** while a command or grips are active (a small filled circle), so the mode is
  visible.
- **Re-import (D11):** the import checks each link: a vertex no longer at its node's point (another CAD moved it) is
  counted in the import report, and `CHECKNODES` selects those entities; their links are kept until the user decides
  (`DETACH` or a move).
- **Recomputing derived nodes** in dependency order (Iconic's derived points) comes with Stage 3's computed points; in
  M9 every node is moved directly.

**Built, M9 (2026-12-03, by a worktree agent; merged; built and tested at the integration, §5.46):**
- **`mercator-snap`:**
  - `nodes.ts`, with
    - xdata links: `linksOf`, `setLinks`, `nodeAt`, `vertexSlots`;
    - editing: `connectVertices`, `linkNew`, `moveNode`, `detachVertices`, `detachShared`, `detachMoved`, `syncLinks`,
      `keepLinks`;
    - checking and lookup: `hasStaleLinks`, `cellChainAt`.
  - `node-commands.ts`: DETACH, CONNECT, DETACHALL, CHECKNODES (through quick select's `STALE_NODES_PROPERTY`).
  - `Modification` gains `node`; the session has `linkMode`, `linked`, `pick(…, alt)` and `host.draw(name, drafts,
    links)`. `mercator-render`'s gestures carry Alt.
- **The app:**
  - the worker links a drawn vertex at a snapped point, and changes the neighbour in the same command;
  - a linked vertex's grip moves its node;
  - a move detaches what it shares with geometry that stays, and a copy has no links;
  - the kernel's tools keep links by position;
  - the LINK toggle (F4) and 15 strings.
- **Differs from the design:**
  - Each link also stores the node's point (index, node, point), so CHECKNODES checks an entity alone.
  - `cellChainAt` also takes neighbour cells within half a cell, because an entity's box can reach past its cell.
  - Only lines, LWPOLYLINEs and points link.
- **Tests:** all red first. `nodes` 32, `node-commands` 6, `command-session-links` 4, and the gestures' Alt case.
- **Gaps against D11 and this design, which M9b closes:**
  - the mode is kept in the browser, not in the drawing's XRecord, and there is no user default (`MercatorUserSettings`);
  - `MERCATOR` is not registered in the APPID table (the agent thought the head took no puts; M8's groups show it does);
  - DETACHALL without a selection;
  - Alt during a grip drag;
  - the overlay's marks;
  - the import report's count;
  - a bug: when a grip moves a node, a selected neighbour without a hot grip keeps its vertex.

**Built, M9b (2026-12-03, by a worktree agent; merged; built and tested at the integration, §5.46), closing the gaps above:**
- **The mode:**
  - `mercator-cad`'s `link-mode.ts` keeps it in an XRecord `MERCATOR` in the root dictionary, as a head record in the
    command (M8's path). The worker's `setLinkMode` and `noteLinks` keep it, and `opened` carries it; F4 and the
    toggle set it.
  - The user default is `MercatorUserSettings` (outside `MercatorContext`, like `DrawingContent`), with `GET`/`PUT
    /api/mercator/settings`. The account's deletion removes it. It is set in the LINK toggle's settings.
  - `link` left `DraftingAids`' storage.
- **APPID:** `appIdCommand`, joined by `withAppId` in the draw and CONNECT paths, so an undo takes both back. The
  xdata's own AppId reference to the table entry is export's to write.
- **DETACHALL without a selection:** a Yes/No choice (default No), then the layout cells, 8 at a time, and the edit
  layers. Block cells are left out.
- **Alt at a grip:** `GripMove.detach` and `CommandIo.altHeld()`; the vertex moves alone and `detachMoved` frees it.
- **The marks:** `linkedVertices`, a `linkMarks` request and `.link-dot` circles while a command runs or grips show.
- **The import's count:** `staleLinkCount` in the streaming import. It shows only in the import-bench lab's JSON,
  because the real import shows no summary.
- **The bug:** `followNodes` and the worker's `moveSharedNodes` move every vertex that names a moved node.
- **Tests:** red first, `link-mode` 6 (cad) and 9 in snap. The guard "STRETCH to a typed point has no Alt" passed
  before the code.

### 5.43 DWG and DXF export (Stage 2, M11, design of 2026-12-03)

**Decided (mine):**
- **In the browser, in the worker, through our library (D9):** the head and every cell, from the cache or the server,
  decoded into one `CadDocument`, then `writeDxf` (ASCII or binary) or `writeDwg`, in the versions our writers support
  (§5.5, §5.6), chosen in an Export dialog (format, version; the default is the version the drawing was imported
  from, else AutoCAD 2018).
- **Saved to disk as it is written:** through `showSaveFilePicker` (Chrome, Edge) the writer's output goes to the
  file; elsewhere it is a Blob download, which holds the file in memory.
- **Any size (D33).** A drawing too big for one `CadDocument` in the worker must still export. DXF is sequential: the
  head's sections are written from a document without entities, then each cell's entities are decoded, written and
  dropped, then the objects. DWG's object map and handle offsets are built while writing, so the same split works if
  our writer can take its objects in turns; if not, DWG export of a drawing beyond memory is open with the measured
  limit.
- Nodes (D11) need nothing more: their `MERCATOR` xdata is already on the entities (§5.42). The CRS (D6) writes
  `GEOGRAPHICDATA` once Stage 3 has it.
- Progress shows in the status bar; cancelling stops the writer and closes the file.

**Built, M11 (2026-12-03, by a worktree agent; merged; built and tested at the integration, §5.46):**
- **`mercator-cad`:**
  - `export.ts` with `exportDrawing(source, { format: 'dwg' | 'dxf' | 'dxf-binary', version }, sink, { signal,
    progress })`, `exportVersions(format)` and `drawingVersion(head)`.
  - In the `.pg` sources: a `DxfPartWriter` (start, the blocks, the entities in parts, finish), `DxfStreamWriter.take()`,
    and `DxfWriter.prepare()`, with its header, classes and block writers made public.
- **DXF streams:** the block cells and the packs' small blocks are held, as the viewer holds them; each layout cell is
  loaded, written and dropped. The draw order is put back in `SORTENTSTABLE` before OBJECTS.
- **DWG** is written whole through `writeDwg`: its object map and sections span the document.
- **The app:**
  - the worker's `export` and `exportCancel` requests and its `exportProgress`, `exported` and `exportFailed` answers;
  - `export-dialog.component`, and an Export button in the toolbar;
  - `showSaveFilePicker`, else a Blob download;
  - the `download` icon and 13 strings.
- **Tests:** `export.test.ts` has 6, red first. With a layout's entities split over cells, the bytes equal `writeDxf`'s
  (ASCII and binary) and `writeDwg`'s on the same records loaded whole, on the S4 samples. They also cover draw order
  across cells, versions, progress and cancel.
- **Differs from the design:**
  - unsaved edits are not exported (the worker reads saved cells; the dialog warns when the save is not "saved");
  - within a layout the file follows the cells' order, with draw order kept by `SORTENTSTABLE`;
  - progress shows in the dialog, not the status bar.
- **Open (limits):**
  - DWG export holds the whole drawing; its limit is not measured.
  - DXF holds the blocks, one layout cell, the extension dictionaries the entities name, and the draw-order pairs.
  - The streamed DXF writes no ACDSDATA (ACIS).
  - The Blob fallback holds the whole file.
  - The `.pg` change is checked in TypeScript only; the C# twin is checked by the .NET build at integration.
- The agent renamed two reserved-word parameters in `dxfwriter.pg` with `sed -i`, against the owner's rule; the diff
  was reviewed at the merge.

### 5.44 Snapshots, in the shared Editor blocks library (Stage 2, M10, D35, design of 2026-12-03)

**Decided (mine, within D35):**
- **The library is `MintPlayer.Spark.EditorHosting`** (`libs/editor_hosting/`, D28's working name), a NuGet package
  like the other feature packages, with its own test project. It knows nothing of drawings or icons.
- **What it owns:**
  - `EditorSnapshot` documents: the edited document's key, the owner, a name, when it was taken, by whom, whether it
    was taken automatically, its size in bytes, and the app's content reference (an opaque string).
  - Endpoints under the app's document route: list, take (a name), rename, restore and delete. Access goes through
    an app interface (who may read, who may edit), so each app keeps its own rules (Mercator: the owner only, D26;
    restore and take need the lease, D4).
  - **Restore takes a snapshot of the current state first** (automatic, named `Before restore` and the date), so a
    restore can itself be undone. Iconic's `ProjectService` is the reference for the rest of the behaviour (limits,
    names, ordering); where it and this list differ, the reference's tests win unless D35 says otherwise.
  - A cap on snapshots per document (Iconic's) and their bytes counted in the owner's storage through an interface the
    app's quota implements (Mercator's §5.26).
- **What the app plugs in** (`IEditorSnapshotContent`): `CaptureAsync(documentKey)` → a content reference and its
  bytes; `RestoreAsync(documentKey, reference)`; `DeleteAsync(documentKey, reference)`.
- **Mercator's content** is a frozen generation:
  - Capture copies the content's current generation (its head chunks, cells and rasters) into a new generation that
    nothing edits. RavenDB keeps attachments by their hash, so a copied cell's records cost a document, not their bytes
    again. The copy runs in batches (the session's 30-request cap) and needs the drawing saved: the page saves first.
  - Restore copies the frozen generation into a new current one, raises the content's version, deletes the old
    generation, and publishes `restored` on the live channel: every tab of the drawing opens it again, and the
    editor's undo history is cleared (a restore is not undoable by Ctrl+Z; its automatic snapshot is the way back).
  - Delete removes the frozen generation.
- **The Snapshots dialog** is Mercator's (ng-bootstrap components): the list (name, date, size, automatic or not),
  Take, Rename, Restore (with a confirmation) and Delete. A generic Angular client for the endpoints is open until
  Iconic needs one.
- Every new endpoint updates Mercator's route snapshot and the CSRF surface test (§5.36's rule).

**Built, M10 (2026-12-03, by a worktree agent; merged; built and tested at the integration, §5.46):**
- **`libs/editor_hosting/MintPlayer.Spark.EditorHosting`** (in `MintPlayer.Spark.slnx`, a placeholder version, a
  README):
  - `EditorSnapshot` (`EditorSnapshots/{key}/{guid}`) and `EditorSnapshotService`.
  - `IEditorSnapshotContent`, `IEditorSnapshotAccess` (Allowed, Unauthenticated, NotFound, Locked) and an optional
    `IEditorSnapshotQuota`.
  - `AddEditorSnapshots` and `MapEditorSnapshots()`, which map GET and POST `{RoutePrefix}/{key}/snapshots`, PUT
    `/{id}`, POST `/{id}/restore` and DELETE `/{id}`. Changes need antiforgery.
  - The endpoints are generator endpoint classes (`EditorSnapshotEndpoints.cs`), as the endpoint conventions require
    (§5.46, CI). Each reads its route in `GetPath` from `EditorSnapshotOptions.RoutePrefix` (default
    `/spark/editor/documents`), so they still sit under the app's document route; `ConfigureEndpoint` adds the app's
    rate limit. The bodies are bound as typed JSON.
  - A restore first takes `Before restore yyyy-MM-dd HH:mm`.
  - The cap is 20 per document (409; a restore at the cap is refused).
  - A take over the quota is a 413, and its capture is deleted again.
- **Mercator:**
  - `Services/MercatorSnapshots.cs` (content, access, quota). A capture copies the chunks, cells and rasters into a
    `snap-{16 hex}` generation, in batches of 50, with server-side attachment copies; its head is
    `DrawingContents/{key}/{gen}`.
  - A restore copies back into a new live generation, raises the version, deletes the old one and publishes
    `restored`.
  - `DrawingContent.FrozenPrefix` and `DrawingChannels.PublishRestored`.
  - `DrawingService`: an import's clean-up keeps frozen generations; deleting a drawing removes its snapshots; the
    storage counts them.
  - `Program.cs` sets the route prefix `/api/mercator/drawings` and the save rate limit in `AddEditorSnapshots`; 5
    route-snapshot lines are written by hand.
  - The front end: `snapshots-dialog.component`, a toolbar button while editing, `openSnapshots` saves first. The
    session's `whenSaved()` and `restored`; the editor recreates the viewer on `reopen` (`key#n`, no page reload). 2
    icons and 20 strings.
- **Differs from the design:**
  - ~~The library takes RavenDB's `IAsyncDocumentSession`, not Spark's storage-agnostic store (#551): open, for the
    owner.~~ It takes Spark's `ISparkSession` now (2026-12-03), which has every operation it used (load, load by id
    prefix, store with an id, delete, save), and drops its `RavenDB.Client` reference. On RavenDB, Spark's session
    wraps the request's own `IAsyncDocumentSession`, the one Mercator's content writes through, so the two still share
    one unit of work. The tests wrap the session as `AddSpark` does. Mercator's content stays RavenDB's (frozen
    generations, attachment copies), as the app is.
  - Its tests are in `MintPlayer.Spark.Tests/EditorHosting`, not their own project.
  - The list is newest first.
  - Take and restore are refused only while another tab holds the lease (as saves are).
  - A restore checks the quota only for its automatic snapshot.
  - The CSRF surface test covers framework routes only, so it is unchanged.
- **Tests:** `EditorSnapshotServiceTests` (12) and `MercatorSnapshotContentTests` (6) are green at the integration
  run (§5.46). The compile risks the agent named (`[Inject]` beside `GeneratedRegex`, the driver's `Store`,
  `Attachments.Copy`, `StreamResult.Id`, the endpoint lambdas) compiled as written. The hand-written route snapshot
  lines match.
- **Open:** none since §5.48. `StorageBytesAsync` queried `EditorSnapshots` (auto index) on every save; it reads one
  row of a map-reduce index now.

### 5.45 Stage 2's loose ends (M12, design of 2026-12-03)

The open items of §5.32, §5.36 and §5.37 that Stage 2 should close, in one milestone.

**Decided (mine):**
- **Select All:** Ctrl+A (when the command line is empty), and `ALL` at `Select objects`. It selects every entity in the
  cells drawn as vectors (as a window does, §5.37), and the command line says how many were selected. A drawing larger
  than the view therefore selects what is drawn; the worker-side "every entity of the drawing" waits for a need.
- **Live rasters (§5.36):** a raster the editor puts is published on the drawing's live channel (`raster { name,
  version }`), and a tab that shows that raster drops its cached copy and fetches it again. Today the other tab
  learns only at its next open.
- **The offset's box index (§5.32):** the self-intersection search goes through a box index over the raw offset's
  segments (a flat R-tree or a uniform grid, whichever the measurement favours), so a contour line of 10⁵ vertices
  offsets in well under a second. The measurement goes in the tests' timings, not as a fixed bound.
- **The cache's older cell versions** (§5.36) are dropped when a newer version of the cell is stored.

**Built, M12 (2026-12-03, by a worktree agent; merged; built and tested at the integration, §5.46):**
- **The box index:** `mercator-core`'s `box-index.ts` (`segmentBox`, arc-aware, and `BoxGrid`, a uniform grid, since the
  offset's segments share one scale). The offset's self-intersection search and its keep-or-drop distance check use it
  from 64 pieces (`boxIndexFrom`: `Infinity` forces the quadratic path, 0 the grid).
- **The measurement** (offset of a contour, outward and inward):

  | Vertices | Quadratic | Grid |
  |---|---|---|
  | 1,000 | 9.2 s / 0.9 s | 0.03 s / 0.01 s |
  | 3,000 | 81 s / 8.6 s | 0.10 s / 0.03 s |
  | 100,000 | over 3 min, unfinished | 2.5 s |

  The design's "well under a second" at 10⁵ is not met. What is left is probably the segment intersections
  themselves (not profiled): open. Profiled and made faster in §5.47 (2.5 s → 1.33 s under vitest; 0.9 s cold and
  0.7 s warm in a plain bundle).
- **Select All:** `SelectionSet.all`; `ALL` at a selection prompt through `CommandHost.selectAll`; Ctrl+A with no tool
  and no text field. The count reuses the quick-select messages.
- **The cache:** `ByteCache.put` drops the same item's lower `~<version>` files, and an older version stored late does
  not displace a newer one.
- **Live rasters:** `DrawingChannels.PublishRaster` after `PutRasterAsync`; the session's `raster` message; the
  worker's `rasterStored`, so a tab holding a raster at a lower version fetches it again.
- **Tests:** red first: `selection` 1, `command-session-input` 1, `byte-cache` 1, and `box-index` 8 (red without the
  grid). The grid's and the quadratic path's offsets are equal on contours of 1,000 and 400 vertices.
- **Open:** none since §5.48. These three were open, and §5.48 closes each one:
  - a raster new to a tab wasn't fetched from the live message;
  - the cache's version match assumed names end in `~<version>`;
  - the channel push had no test.

### 5.46 Stage 2's integration (2026-12-03): every milestone merged, then built and tested once

Evidence, all on this machine at `29b94c203` (and `06ae41f8d` for the E2E reruns):
- **Builds:**
  - `nx run @spark-apps/mercator:build`: 3 errors where milestones meet, then clean (below).
  - `dotnet build` of `Mercator.Tests` and `MintPlayer.Spark.Tests`: 0 errors. M9b's settings endpoints, M10's
    EditorHosting and M12's raster push compiled as written.
- **Unit tests** (`nx run-many -t test -c local`, the five libraries): core 156, cad 183 (48 skipped without the
  sample drawings), formats 5, render 170, snap 357 (1 skipped), all green. Then core's new registry test and snap's
  `command-lists.test.ts` were each run on their own, red and then green.
  - Two test files failed to type-check first: M9's fake pointer event lacked `altKey`, and `command-session.test`'s
    host (a pre-existing gap) lacked `modify` and `selection`.
- **.NET tests:** `Mercator.Tests` 68 passed, 6 skipped (the storage benchmark, gated by `MERCATOR_BENCH`), with the
  route snapshot. EditorHosting 12 of 12.
- **E2E** (the 14 Mercator classes' tests, then the two new ones below):
  - **First run:** every test that opens a drawing hung at "opening".
    - M9's node commands had aliases equal to their ids (`DETACH` for `detach`). The command registry adds a command's
      id and aliases under one upper-cased name, so each clashed with itself.
    - The registry threw in the viewer's constructor.
    - Found by adding console capture to the E2E base (`WaitForViewerAsync`).
  - **Second run:** the same clash in the page's own list: M6's `properties` with the alias `PROPERTIES`.
  - **Third run:** 14 of 14 green.
  - **The two new tests** (below), each in its own run:
    - The ellipse and spline test was green at once.
    - The trim and offset test failed once, after the reload, on its own fault. The first offset (the middle line, 3
      units down) ended past the drawing's extents, so the reload's zoom framed the view differently and the fixed
      screen mapping missed the line. The index (one cell, 5 entities, its box out to x = 152011.34) and a screenshot
      showed the save and the reload were right.
    - Offsetting the trimmed vertical line instead keeps inside the extents; green.

**Fixes made at the integration:**
- `SelectionSet.change` takes a context (M8's groups): Select All (M12) passes it. A quick select's result (M6) takes
  the entities alone, as QSELECT ignores PICKSTYLE.
- The Export dialog narrows the dropdown's `unknown` value.
- Quick select (M6) used native `<select>` elements, against the ng-bootstrap rule; they are `<bs-select>` now.
- The registry:
  - `CommandRegistry` takes an alias that repeats its own command's id, which shadows nothing. Core test red first.
  - `NODE_COMMANDS` have no aliases.
  - `command-lists.test.ts` builds one registry from every library list the viewer registers, so an alias that is
    another command's name fails a unit test. It was red on the four node commands.
- The viewer fails, instead of waiting for ever, when its worker cannot load or throws where nothing caught it.
- The Mercator E2E base keeps each page's console errors and page errors, and reports them when a drawing does not
  open.
- **The plan's promised E2Es for M5c and M5d did not exist** and are written now:
  - `A_line_is_trimmed_and_another_offset_saved_and_undone`;
  - `An_ellipse_and_a_spline_are_drawn_saved_and_opened_again`.

**CI on PR #738 (run 47103837713, at `5676fb872`):** E2E, the Spark shards' tests of Stage 2 and the images were
green. Four repository guards failed, each on Stage 2's code, none of which the local runs above cover:
- `tools/verify-mercator-deploy.test.mjs`: the Dockerfile and both workflows must name exactly the app's csproj graph,
  and M10 added EditorHosting to it. It is now in the Dockerfile's restore COPYs and both workflows' path filters.
- `FeatureManifestTests` (Templates): a new library must be in `features.json`. EditorHosting is excluded as
  `unreleased`, as Files is.
- `EndpointConventionsTests` (Spark.Tests 3/4):
  - EditorHosting mapped its routes by hand and read the body itself. They are generator endpoint classes now (§5.44).
  - Mercator's `DeleteRasterEndpoint` read `Request.Query` by hand; `version` is a `[QueryParam]` now.
- `form-control-directive-imports.spec.ts` (ng-spark, Angular suites): six Mercator components put inputs in a
  `<bs-form>` without importing `BsFormControlDirective`, so the inputs rendered without `.form-control`. The command
  line, palette, drafting aids, dynamic input, properties panel and Snapshots dialog import it now.
- The coverage upload failed only because ng-spark's suite wrote no report.

### 5.47 The offset at 10⁵ vertices, profiled (2026-12-03)

§5.45 left the offset of a 10⁵-vertex contour at 2.5 s, against the design's "well under a second", with the cause not
profiled. It is profiled now: `node --cpu-prof` on an esbuild bundle of the kernel, with the test's contour offset by
±0.4.

**Where the time went:**
- **Neighbour pairs.** The self-intersection search compares every pair whose boxes touch, and a piece's box always
  touches its neighbours', since they share an end.
  - Outward, 191,168 of the 195,255 pairs were neighbours; inward, all 100,000 were.
  - No neighbour pair crossed outward. Inward, 130 did, all tolerance artefacts: nearly collinear neighbours 8e-7
    apart, with a "crossing" 1.8e-6 before the end. The stitching merges their cut again.
  - Skipping neighbours would change what the search records, so it isn't done. Each comparison is made cheaper
    instead.
- **`BoxGrid`:** a `Map` of arrays, under keys too large for small integers, and a `Set` per query. It had the largest
  self time and made much of the garbage.
- **`arcOf`:** recomputed about a dozen times per `intersectSegments` call, with five temporary arrays each time.
- **`Math.hypot`** in `distance` and `length`: about an eighth of the time.

**Changed:**
- **`BoxGrid`** (`box-index.ts`), with the same API and the same pairs:
  - open addressing over typed arrays;
  - each cell a contiguous run of box indices, laid out by counting;
  - the coordinates in one `Float64Array`, and a stamp per box for queries;
  - the cell twice the mean box size (1.58 s → 1.21 s on its own; the microscopic round joins halve the mean).
  - A new test asks the same query three times.
- **`segmentLength`, `pointAt`, `parameterOf` and `closestParameter`** take the segment's arc when the caller has it.
  `intersectSegments` computes each arc once and allocates no arrays for its end checks. The results are identical,
  bit for bit.
- **`arcOf`** is written out without the vector helpers' arrays: the same operations, in the same order.
- **`distance` and `length`** use `Math.sqrt` of the sum of squares. It can differ from `Math.hypot` in the last bit;
  all five libraries' tests are green on it.
- **Callbacks:** three callers passed `segmentLength` to `.map`, which would now hand it the index as the arc. They call
  it in a lambda now: `modify.ts`, and snap's `kernel-edits.ts` and `more-modify.ts` (TypeScript refused the two in
  snap).

**Measured** (plain Node on this machine, while in use; each direction's first run and the best of three):

| Offset of the 10⁵ contour | Before: first / best | After: first / best |
|---|---|---|
| −0.4 (outward, 191,168 vertices) | 1.45–1.90 s / 1.16–1.45 s | 0.89–0.93 s / 0.66–0.71 s |
| +0.4 (inward, 100,001 vertices) | 0.78–0.94 s / 0.74–0.75 s | 0.42–0.63 s / 0.42–0.46 s |

Under vitest (the test's own log), 2.5 s became 1.33 s. The quadratic path at 1,000 vertices went from 9.2 s to 2.2 s.
Tests: core 158 and snap 358 (1 skipped); cad, formats and render green.

**Then (2026-12-03): neighbours that meet only at their joint are passed by.** `meetOnlyAtJoint` (`joint.ts`) answers
"yes" only where `intersectSegments` could find nothing but the joint, which the search ignores anyway. It applies to:
- two lines turning by less than a right angle;
- two lines folding back, when each far end lies off the other's line;
- a line and the arc it touches, when the far ends lie off the circle and off the segment.

The margins are twice the tolerance, and the test is plain arithmetic, `arcOf`'s centre formula without its angles.
- **The first version measured to the line, not the segment, and saved nothing.** A round join on this contour turns
  6·10⁻⁵ rad, so the arc's far end lies 10⁻⁹ m off the line's extension. `intersectSegments` measures to the segment
  (`closestParameter` clamps a line), where the end is 2.5·10⁻⁵ m away.
- **Same results:** the outputs hash bit for bit the same as before for the 10⁵ contour, a wobbly 10⁴ contour and an
  open 2,000-vertex zigzag with arcs, each at ±0.4 and ±2.
- **Tests:** `joint.test.ts` checks the promise on 60,000 seeded pairs at survey coordinates. Whenever the answer is
  "yes", `intersectSegments` finds only the joint, by the search's own test. The file also has cases where the answer
  must be "no": a line through the arc, a short line, a fold-back, an inexact joint, two arcs.
- **Measured:** each direction alone in a fresh process, 8 processes per build, alternating, the machine in use; medians
  (range):

| Offset of the 10⁵ contour | Before: first / best of 3 | After: first / best of 3 |
|---|---|---|
| −0.4 (outward) | 0.825 s (0.73–1.26) / 0.695 s | 0.72 s (0.60–1.01) / 0.47 s |
| +0.4 (inward) | 0.565 s (0.47–0.63) / 0.42 s | 0.505 s (0.49–0.57) / 0.415 s |

**After the joint test, the design's own measure was still short.** `box-index.test.ts`'s 10⁵ test (outward, cold,
under vitest) logged 0.88, 0.96 and 1.02 s; it had been 1.33 s.
- What remained had no single hotspot: garbage collection 18 %, the box grid 24 %, the joint test 6 %.
- The path itself was the size: each of the 10⁵ corners had a round join 25 µm long, so the path held 191,168
  pieces. Removing them changes the results, so it went to the owner.

**Then (2026-12-03, D36, the owner's call): flat corners.** A round join between two lines that would depart from
the sharp corner by no more than the tolerance is drawn as that corner (`flatCorner` in `offset.ts`).
- **No intersection of lines:** two lines 6·10⁻⁵ rad apart meet badly conditioned (2.5·10⁻⁷ m along them at survey
  coordinates). The corner comes from the half-turn instead: tan(σ/2) = |u × v| / (1 + u · v). The arc departs from the
  corner by r (√(1 + tan²(σ/2)) − 1).
- **The corner is the mean of the two extended ends,** so the polyline run backwards gives the same corners, bit for
  bit (tested). Both neighbouring pieces end on that exact point, so the joint test passes them by.
- **Only outside corners between two lines.** Inside corners, corners with an arc, and the sharp join are as before.
- **Results:** the 10⁵ contour at −0.4 gives 100,000 vertices (was 191,168), and at −2, 100,000 (was 196,171). The
  wobbly 10⁴ contour at +0.4 gives 11,219 (was 13,125); its concave stretches have outside corners too. The zigzag with
  arcs is unchanged, bit for bit.
- **Tests:**
  - a 4000-vertex polygon at 0.4 m gets sharp corners within the tolerance of the distance;
  - at 10 m its corners depart 3.1·10⁻⁶ m and stay arcs;
  - the reversed polygon gives the same corners;
  - the square keeps its four arcs;
  - the Clipper2 comparison at 0.1 mm passes;
  - core: the offset, box-index, joint and intersect tests 65/65; snap's offset users 43/43; both type-check clean.
- **Measured:** under vitest, the 10⁵ test logs **0.58, 0.60 and 0.70 s**. In plain Node, the outward offset alone in
  a fresh process: cold median **0.43 s** (0.40–0.48), best of three 0.29 s.

"Well under a second" now holds by the design's measure, and in plain Node.

### 5.48 Stage 2's last open items (2026-12-03)

The Open lists of §5.41, §5.44 and §5.45, closed. The groups and live-raster code was written by one agent in the
main checkout (its five items all touch the worker, so parallel agents would have collided); the rest, and the review
of the agent's work, in the main thread.

**Groups (§5.41):**
- **A drawing without `ACAD_GROUP`:** its first GROUP makes the dictionary (`firstGroupCommand`, `groups.ts`). One
  command puts the group, a `CadDictionary` named ACAD_GROUP owned by the root dictionary, with the group's entry
  already in it, and the root's record with its ACAD_GROUP entry. One undo takes all three back. The dictionary is put
  once, because `applyOperations` keeps a stale reference when one handle is put twice in a batch. UNGROUP and
  GROUPEDIT on such a drawing still say "no groups", as before.
- **Erased members:** a command that removes entities also drops them from the groups that hold them
  (`dropMembers`), in the same command. The worker does it in one place, `recorded`, which every drawing and modify
  command now goes through on its way into the history. A group left with no members keeps its record.
- **Another tab's group changes:** `applyRemote` passes another tab's save through `noteGroups`, as an edit does.
  It now passes it through `noteLinks` too: the link mode had the same gap (another tab's LINKMODE didn't reach this
  tab), and the agent named it.

**The storage total (§5.44):**
- `StorageBytesAsync` read every drawing's and every snapshot's size through two automatic indexes, on every
  create, open, save, upload and snapshot.
- It now reads one row of `Storage_ByOwner`, a map-reduce over `Drawing.ContentBytes` and `EditorSnapshot.Bytes`
  per owner, in the app (indexes live in the application).
- The checks that waited for non-stale results still do.
- `--spark-verify-model` says the model is in sync. The index has no view and claims no default, so it is not
  in the model.
- The four test classes that reach the total deploy it (`IndexAssemblies`). A new test pins it: per owner, the
  drawings plus the snapshots, nobody else's (`The_storage_total_is_the_owners_drawings_and_snapshots`).

**Live rasters (§5.45):**
- **A raster new to a tab:** the live message now carries the images' type (`imageType`), so a tab that has no copy
  of a raster for one of the drawing's layouts takes it up, as an opened drawing's raster is, and the page fetches it.
  The agent had borrowed another raster's type, since the message lacked one; the server sends it now instead.
- **The cache's version format:** the cache owns it. `cacheFileName(item, version)` makes `<item>~<version>` and
  `cacheFileVersion(name)` reads it back; the worker names its files through the first. The stored names are
  unchanged.
  - The agent's first version took the version beside the name, in memory. It was not kept: a past session's files
    were then never matched to their item, so a newer version no longer dropped them.
  - The cache still drops a past session's older version (a new test).
- **The channel push:** `DrawingChannelsTests` (a raster goes to every tab on its drawing and no other, with its
  version and type; a closed tab leaves the channel) and `A_stored_raster_is_published_on_the_drawings_live_channel`
  (a put publishes; a refused one doesn't), through an in-memory socket (`LiveSocket`).

**CI on PR #738:** runs 47114020299 and 47115738906 each failed one E2E,
`The_drawing_caches_are_emptied_when_the_account_signs_out`, on the test's timing, not the app's.
- Run 1: the probe opened `mercator-view` just before sign-out removed it, then counted it. The count threw
  `NotFoundError`, and `WaitForFunctionAsync` fails on a throwing predicate rather than asking again. A directory gone
  mid-count now counts as empty.
- Run 2: the count reached zero and the test read the cache owner at once. The account scope empties the caches first
  and only then records the new owner (`spark-account-scope.ts`, so a failed clear runs again). The test now waits
  for both together.

**Tests:**
- `groups` 10 (the agent's two new tests, red first);
- `byte-cache` 7 (the past session's older version, and the name format's round trip, new);
- Mercator: `DrawingChannelsTests`, `DrawingServiceTests`, `ImportReportTests` and `MercatorSnapshotContentTests`, 60,
  then again after `imageType`;
- the Nx Mercator build: 6 of 6, covering the worker, the session, the protocol and the page.
- The worker's wiring (`recorded`, the remote notes, the new raster) has no spec harness, so it is type-checked only;
  the E2E run on CI covers the app.

### 5.49 After going live: a new drawing opens, inside the shell (2026-12-03)

The owner found two faults on mercator.mintplayer.com.

**A drawing made with New did not open:** "The drawing could not be opened: The records' head is not a document."
- **Cause:** a drawing made with New has no content, so GET answers `"head": {}` (`DrawingService.EmptyContent`), and
  `PartialDocument.open` throws on a head without a document. Upload was never affected: its import writes the head.
  No test had opened a drawing made with New.
- **Our library can't make the content:** `new CadDocument()` is bare. It has empty tables, no model space, no layer 0
  and no root dictionary, and only the readers fill a document (a unit test opened one and found no model space).
- **Fix:** the worker sees the empty head (`isEmptyContent`, `content.ts`) and says `empty`. The page then imports a
  template into the drawing at its version, through the same import as Upload, and opens it again.
  - The template is `libs/mercator/cad/templates/new-drawing.dxf`: an R2018 DXF in metres, with the standard tables
    and objects, the Model and Layout1 layouts, and no entity.
  - It is written by `new-drawing.py` beside it, with ezdxf 1.4.3 (the S4 samples' version) and audited clean, run by
    hand and committed, as `aitable.pg` is.
  - The build copies it to `/templates/new-drawing.dxf`, and the service worker caches it with the assets.
  - A refused import shows as the drawing's error. It cannot loop, because an import that went through leaves content.
- **Checked:** `content.test.ts` (the empty head reads as empty; the template reads without errors, has model and
  paper space, layer 0 and both layouts, no entity, and stored and opened again it still has model space), red first.
  The E2E test `A_drawing_made_with_New_opens_inside_the_shell_and_keeps_what_is_drawn` makes a drawing with New,
  opens it, draws a line, saves, reloads, and finds the line.

**The editor left the shell:** the drawing's route was outside the shell (`position: fixed; inset: 0`), so the
topbar and the menu were gone. The owner wants them in place.
- **Fix, in ng-spark** (framework behaviour belongs in the library): route data `SPARK_SHELL_FILL`
  (`@mintplayer/ng-spark/layout/shell`). On a route that has it, at any depth, `<spark-shell>` gives `main` the class
  `spark-main-fill`: no page padding (which zeroes the content insets with it) and no scrolling. `sparkObjectRoute`
  takes `data` for it.
- **Mercator:** the `d/:id` route is now among the shell's children, before `sparkRoutes()`. The editor's host takes
  `main`'s flex column (`flex: 1 1 auto; min-height: 0`), and the legal links' footer stays off the editor's page
  (`styles.scss`), as §5.27 had it.
- **Checked:** the shell's spec (the class follows the route, red first) and the routes spec (`data` on both routes,
  red first). The E2E test above also finds the topbar, the canvas inside `main.spark-main-fill`, and no footer.

**The first CI run of this PR (47150045126) failed seven E2E tests.** Each cause was found:
- **The template was not served:** the new test failed with "Invalid dxf code with value 0, at line 1", because the
  viewer had read `index.html`. ASP.NET Core's default content-type map has no `.dxf`, so the static files skipped
  the template and the SPA's fallback answered it. The Angular dev server serves it, so only a built app shows this,
  production included. `Program.cs` now maps `.dxf` to `image/vnd.dxf` for the SPA's files.
- **The drawing is narrower:** on the desktop the menu takes 240 px beside the canvas.
  - `MercatorViewerTests` checked that the canvas is as wide as the screen. It now checks the shell's main area (and
    the full width on a phone, whose menu is a drawer).
  - Two drafting tests picked points that now lay under the command line's panel (40rem at the canvas's bottom left),
    since the drawing's centre moved from 640 to 520 px.
  - The tests' desktop is now 1520 by 860, so its drawing area is the 1280 by 800 that their points were chosen for.
- **The cache sign-out test never waited:** Playwright's `WaitForFunctionAsync` takes an async predicate's Promise for a
  truthy answer and settles on its first evaluation (its injected `next()`, Playwright 1.64.1). So the wait for the
  sign-out returned before the sign-out, and the old owner was read. The test now polls with `EvaluateAsync`, which
  awaits the Promise. The same was true of its control wait for a filled cache.
- **`HRSectionFragmentTests`** read `#spark-main`'s `scrollTop` once, right after the section was marked revealed. The
  scroller marks it before it starts the smooth scroll (`outline()` before `hold()`), so the read can see 0. The test
  now waits for `scrollTop > 0`.

### 5.50 The tools in windows, as Pythagoras has them (2026-12-03)

> **Re-grouped** by `docs/mercator_point_on_shape_PRD.md` D12 and D23 (the map in its S6): nine windows, one job each
> (Select, View, Measure, Draw, Annotate, Modify, Organise, Properties, Coordinate systems). The windows below are the
> first arrangement; §5.51–§5.54 carry the same note where they name a window or the top bar.
>
> **Amended** by `docs/mercator_tool_customization_PRD.md` (#822), for §5.50–§5.54: the windows are three tool sets in
> data, and a user changes them in place. `bs-button-bar` draws them instead of `app-tool-palette` (D22 there), and a kept
> arrangement is reconciled with the user's windows instead of being dropped (D14 there).
>
> **Amended** by `docs/mercator_command_ui_PRD.md` (2026-12-18), for §5.50–§5.54: the tools stand in one docked column beside the drawing,
> not in floating windows over it, in flyouts and groups that fold (D9–D11, D61 there). They and their arrangement follow the tab that is
> open (D8, D14), and on a narrow screen every bar is one row (D64).

The owner: "I want the UI to be more intuitive and match the pythagoras UI more. … I would love to see the drawing tools
shown in a draggable "window" and modify tools in another … We may even use the bs-dock component", and "You don't need to
remove existing tools you already implemented". Screenshots of Pythagoras's palette (not in the repository) show this:
- A narrow panel of groups that collapse: Navigeer, Creëer, Bewerken, Puntenwolk.
- Each group is a dense grid of 24-pixel icons, five a row, named only in a tooltip.
- Every way of constructing a thing is its own icon. For example, "Creëer cirkel: middelpunt + straal" and "Creëer cirkel
  door 3 punten" are two icons.
- The tool that runs has a blue frame.

**Design:**
- **The editor hosts `<bs-dock-manager>` (`@mintplayer/ng-bootstrap/dock`).**
  - Its docked pane is the drawing, which is the viewer, unchanged.
  - The others are tool windows:
    - Navigate and Measure share a window.
    - Draw has its own window.
    - Modify and Organise share a window.
  - A window floats, docks beside the drawing (dragged by its bar onto the dock's joystick, and only there), takes the
    other windows' tabs, resizes and closes.
  - The dock moves a pane's content without remaking it, so the viewer keeps its worker and its lease however the
    windows move.
- **Each window is a grid of icons** (`ToolPaletteComponent`).
  - A tooltip gives each icon's name and aliases, and the running tool is pressed, in a blue frame.
  - A tool that edits waits for the lease, as `runCommand` does.
  - A button calls the viewer's `runCommand`, the same as the command line and the palette, so nothing runs twice.
  - Every command of the registry is in a window, except Undo and Redo, which stay in the bar. Zoom in, Zoom out and
    the zoom window joined the registry as page commands for the Navigate window, so the command line and Ctrl+K reach
    them too.
- **The icons are our own for the drawing and modify tools** (`tool-icons.ts`), in Pythagoras's manner:
  - What the tool makes is drawn in the text's colour.
  - What it starts from (the picked points, the lines it works on) is drawn in an accent blue.
  - The generic tools (zoom, layers, erase, copy, …) use Bootstrap's icons.
- **Nothing is removed (owner):** the bar keeps its Draw, Modify and Measure menus, and the command line and Ctrl+K stay.
- **Where the windows stand:**
  - From a dock 992 px wide (a laptop beside the menu), the drawing opens with the three windows down its right edge,
    under the bar and above the coordinates. A second column starts when the first is full.
  - On a tablet or a phone the drawing opens alone, and the windows open from the menu.
  - The right edge was free: the bar, the lease's bars and the command line's panel are on the left. The measuring
    readout was on the right, so it moved under the lease's bars into one left column (`.side-notes`).
- **The drawing keeps the whole main area:** alone in its stack, it shows no tab and no frame. So the canvas is as large
  as before, and the existing tests' points stand. Its tab can't be dragged away from under the windows. A window of one
  pane shows its name in its bar only.
- **The Windows menu** (in the viewer's bar, through a content slot) marks each pane open or closed. It opens a closed
  pane in a window of its own, closes an open one, and resets the arrangement.
- **The dock parks a closed pane's content, hidden.** It never drops a pane host it made (`syncPaneHosts`), so a
  window opened again has its state, and the viewer outlives a layout that lost the drawing.
- **The arrangement is kept in the browser** (`localStorage`, `mercator.toolWindows`), as a CAD program keeps its own.
  It is restored only if every pane in it is known and appears once, with the drawing among them. Its windows are moved
  inside a smaller screen. A layout without the drawing gets the drawing back, docked.

**Checked:** the E2E test `The_tool_windows_run_their_tools_and_come_back_from_the_windows_menu`, red first:
- On the tests' desktop, the three windows stand at the drawing's right edge, and the canvas is still as wide as the
  main area.
- The Line button runs LINE: the prompt asks for the first point, the button is pressed until the command ends, and the
  line is saved.
- A window's × closes it (the palette is hidden, not removed), and the Windows menu opens it again.
- A closed window stays closed after a reload, until the arrangement is reset.

A screenshot of the test's page showed the windows where the default puts them, at the heights `tool-windows.ts`
computes. It also showed our icons filled solid. `<spark-icon>` sets `fill: currentColor` on its SVG (Bootstrap's icons
are shapes), and that CSS beats the root's `fill` attribute. Our icons now set `fill="none"` on an inner group.

Its first run failed at the ×, because the test asked for the palette to be gone, not hidden. The other five tests
run alongside it (the New drawing test, refactored to share its opening, and `MercatorViewerTests`, which check the
canvas's width and the measuring readout that moved) passed.

### 5.51 The toolbar in the dock, the status bar below it, with the windows' buttons (2026-12-03)

> **Re-grouped** by `docs/mercator_point_on_shape_PRD.md` D12 and D23: the top bar is in three groups (the drawing; the
> windows; the input), and the aids pane is titled Input.

The owner, on seeing §5.50: "the top-bar and bottom-bar (grid/snap/...) should also move to a dock-panel", and then:
"rather than using bootstrap buttons we should probably use buttons similar to the ones rendered in the
Draw/Modify/Navigate panes".

- **The toolbar is a pane,** docked above the drawing. It moves by a small tab, like any pane.
- **The status bar stands below the dock,** across the shell's main area, as a CAD program's does. It holds the layouts'
  tabs, the drafting aids and the coordinates.
  - It was a docked pane at first. The owner then asked for it "next to the dock (below the dock), inside the
    spark-shell component".
  - The command line stays on the canvas.
- **The viewer declares both bars as templates** (`topBar`, `statusBar`). It renders them over the canvas unless
  `barsOutside` is set. The editor sets it, and renders the one in the toolbar's pane and the other below the dock. The
  templates keep the viewer's bindings and styles wherever they are shown. The lab's viewers keep the bars over the
  canvas.
- **The drawing and the toolbar are always present:** a layout without one gets it back, docked. A layout saved before
  this version has an unknown pane or lacks the toolbar, so it is not restored, and the default opens instead. The
  Windows menu, now the toolbar's last button, lists only the tool windows.
- **The opening fit follows the canvas** until the user chooses a view (`setView`: a gesture, a zoom, a named view) or
  touches the drawing.
  - The bars fill in as the drawing becomes ready, so the canvas shrinks after the drawing was fitted to it. Before the
    bars left the canvas, its size never changed after the opening.
  - The first E2E run of this change failed 10 of the 18 Mercator tests on it. The tests place their points by the fit
    to the canvas's final size. They found no line where they drew one ("0 lit pixels"), and a distance of 4.940 m
    for 4.000 m.
  - A user saw the same thing: a drawing fitted to a canvas taller than the one it ended in.
  - The fits (`fit`) now set the view without ending the opening fit. While it lasts, a resize fits again.
- **The bars keep their size as their content comes and goes.** Below the dock and above the drawing, a bar that gains
  a row takes it from the canvas, and the drawing moves under the cursor.
  - CI found it after the status bar left the dock: 7 Mercator E2E tests failed (run 47184190357, E2E 2/2). Each test
    reads the canvas once, then aims at the drawing. Aiming showed the cursor's coordinates. On a status bar that
    wraps, they added a row, so the canvas shrank between the aim and the click. The readings were 16.272 m for
    16.000 m and 4.988 m for 4.000 m, and in the viewer test no snap marker showed on any of the three screens.
  - The coordinates' cells keep their place while the cursor is off the drawing, each as wide as a metric value; only
    ETRS89's degrees are wider. The second CRS's ≈ mark keeps its place when the transformation is exact.
  - NGI's grid credit keeps its place, hidden, from when the second CRS needs the grid. The grid loads on the cursor's
    first move, and the credit came with it.
    - The next run (47189388153) still failed the phone's viewer test, on that credit alone.
    - The cursor at the test's centre of the drawing read Y 168011.370 for 168012.500, with X exact. The canvas had
      lost a row at its bottom after the first touch, and the view kept its centre.
  - The save status in the toolbar keeps its place until the lease is ours, at a fixed width. A longer message shows
    in full in its tooltip.
    - The width is a `width`, not a `flex-basis` (2026-12-23). Firefox takes the text's width, not the basis, when it
      sizes the bar by its content. In a copy of the bar in Firefox 150 it was 741 px wide for "Opgeslagen" (two rows)
      and 794 px for "Nog niet opgeslagen" (one row), so it wrapped and unwrapped with every line drawn. Chrome did not.
  - The viewer test's check that every toolbar control is on screen still looked for the bar over the canvas. It now
    looks in the toolbar's pane.
- **A docked bar keeps its content's height,** as a CAD program's toolbars do, and the drawing takes the rest of the
  height.
  - The dock sizes a split by weights. It gives them to the splitter as pixels only when the dock's own DOM changes,
    not when only the weights change. A fit in TypeScript therefore reached the layout but not the screen: the stacks
    kept the size of the first fit, made while the drawing was opening (measured: toolbar content 99 px in a 79 px
    stack, the status bar's 107 px in 34 px).
  - CSS does it instead (`editor.component.scss`): a bar's splitter pane takes its content's height, and the other panes
    of that split share the rest. Both rules override the splitter's inline sizes.
  - `:has()` cannot be nested, and a selector that nests it is dropped whole. The split's condition is wrapped in
    `:where()`, so that the bar's own rule wins.
- **The buttons are the windows' buttons** (`_tool-button.scss`, shared by the palettes, the toolbar and the aids):
  - The toolbar's buttons are icons. Each is named by its tooltip and `aria-label`, and keeps its `data-viewer-*` hook.
  - A mode that is on (zoom window, properties, group selection) shows a blue frame, as a running tool does, through
    `aria-pressed`.
  - A button with a menu (named views, measure, draw, modify, the windows) has a mark in its corner.
  - GRID, SNAP, ORTHO, POLAR, OSNAP, OTRACK, DYN and LINK are the same buttons, with their names for icons, as AutoCAD's
    status bar has them. The aids' settings keep their toggles.
- **The windows' heights got 4 px of slack.** In the dark theme a window's frame took 2 px more than `tool-windows.ts`
  counted (measured: the Navigate palette 78 px of content in 76). The scrollbar that followed cost the Modify window a
  column.

**A dock pane per sketch** (owner: "can we perhaps create a dock-panel for each sketch in the dwg/dxf file?") is
planned, not built here. Its design is §5.56.
- A sketch is a layout: model space and the paper layouts (`00`, `01`, … in the owner's drawings), now the status
  bar's tabs.
- The owner chose a live view per pane, side by side, each pannable and editable. All of them share one drawing session
  (the worker, the lease, the saves).
- That splits the viewer into one session and a view per pane. Its design goes into this PRD first, and it lands in a
  pull request of its own after this one (#744) merges.

**Checked:** in the browser, while the status bar was still a docked pane, the toolbar's pane was 63 px for its 40 px
row (with its tab), and the status bar's 130 px for its two rows. No pane or window scrolled. The E2E test above now
also asks that the toolbar stand above the canvas and the status bar below the dock, with the toolbar's pane as tall as
its buttons.

### 5.52 The dock's own toolbars and tool windows (ng-bootstrap#474, 2026-12-04)

> **Re-grouped** by `docs/mercator_point_on_shape_PRD.md` D12 and D23: the windows and the default stacks named below
> changed; the dock's mechanics did not.

The owner judged that §5.50 and §5.51 worked around what the dock lacked, and had the gaps filed as
MintPlayer/mintplayer-ng-bootstrap#474. The dock gained them in PR #475 (`@mintplayer/ng-bootstrap` 22.36). Its PRD's
§9 lists what each of Mercator's workarounds becomes, and its plan's M13 is this change. Every workaround is gone:

| Workaround (§5.50, §5.51) | Now |
|---|---|
| CSS that hid the drawing's tab and frame | `chrome: 'none'`; the drawing is never moved, floated or closed |
| The toolbar's shrunken tab, and splitter sizes overridden with `!important` | The toolbar is a toolbar of the dock, in its top tray, moved by its thumb |
| The status bar outside the dock | A toolbar of the dock, in its bottom tray; it moves by its thumb like the toolbar |
| CSS that hid a floating window's one-tab strip | `kind: 'tool'`: a window of one pane shows one caption |
| Window sizes from the dock's chrome (`CHROME`, `TABS`, `BORDER`, `SLACK`) | The dock sizes each window to its palette |
| `TOOLBAR_HEIGHT` and the split's weights | Trays take their content's height |
| Opening and closing panes by hand (`withoutPane`, `withPane`), and the kept panes put back (`withKeptPanes`) | `closeDockPane`, `openDockPane`, `dockOpenPanes`; the bars and the drawing are `closable: false` |
| Titles written into the layout, and stripped before a save | The `panes` input; the layout holds no titles |

**The CSS rule that hid a floating window's one-tab strip stranded panes.** It assumed a window holds one stack. A
window dropped onto another window's top or bottom zone makes a split of stacks, and each of them lost its only tab, so
the owner could no longer move those palettes. The rule is gone with the rest.

**Design:**
- **The panes' options** (`toolPaneOptions`) come from code, with their titles in the page's language:
  - The drawing has no chrome and is not movable, floatable or closable.
  - The toolbar and the status bar are toolbars that can't be closed.
  - The palettes are tool panes, `size: 'auto'`. Docked beside the drawing, a palette is as wide as its buttons, and
    above or below it, as tall. The divider beside it is inert.
    - **Since `@mintplayer/ng-bootstrap` 22.41** (mintplayer-ng-bootstrap#493) the dock fits such a palette once, into its
      split's weights, and the divider beside it moves. A split without weights is fitted. One with weights keeps them, so the
      editor writes none where a split had none (`docs/mercator_library_update_PRD.md` D23).
- **The status bar moved into the bottom tray,** where it spans the main area as it did below the dock, and moves like
  the toolbar. This answers the owner's §5.51 request ("below the dock, inside the spark-shell") in the dock itself.
- **A bar wraps where the dock is narrower than its buttons,** as a phone's always did (§5.30), so every button stays in
  reach.
  - The dock keeps a toolbar's content at its own size and scrolls a toolbar that a full row shrinks. So the bar takes
    the dock's width beside the thumb as its widest (`max-width` in `cqi`, the dock being the size container).
  - The tray's height changes with the dock's width only. The bars keep their rows as their content comes and goes
    (§5.51).
  - The status bar takes that whole width in a tray, so the coordinates stay at its right end.
- **The palette lays out by where it stands** (the pane slot's `orientation` and `floating`):
  - Floating, or docked beside the drawing, it is a grid as wide as the window.
  - Docked above or below the drawing, it is one row.
  - The grid's `auto-fill` columns have no intrinsic width, and a window sized to its content would collapse to one
    column (the dock's README warns of it). The palette therefore declares six columns' width
    (`contain-intrinsic-inline-size`). A window opens six buttons wide, and one the user resized fills with buttons.
- **The default arrangement is unchanged:** three windows down the drawing's right edge from a 992 px dock, the drawing
  alone below that.
  - The windows give no size. Their places still come from estimates of the dock's chrome: the caption, the small tabs
    and the trays.
  - An estimate that is wrong moves a window by as much, and never cuts its palette.
- **The Windows menu** marks the open panes with `dockOpenPanes`.
  - It closes a pane with `closeDockPane`, which records where the pane stood, and opens it there again with
    `openDockPane`.
  - A pane never closed here opens in a window of its own, where its default window stands.
- **A tool window's × closes the pane it shows,** as the dock does for a tool stack. Closing Modify leaves Organise in
  its window. Before, the × closed the whole window.
- **A layout saved before this version is not restored.** It has no status bar among its panes. The default opens
  instead, as for any layout this editor can't show.

**Checked:** the E2E test `The_tool_windows_run_their_tools_and_come_back_from_the_windows_menu` now also asks:
- that no window's palette scrolls, and that each opens six buttons wide;
- that a window opened again from the menu stands where it stood;
- that Organise stays when Modify's × closes Modify.

It passed locally, with `MercatorViewerTests`' screen test on its three screens. The run used the release's own build:
the publish run's `dist` artifact, before npmjs had the packages. The estimates of the dock's chrome come from the dock's
demo after the release:
- a tool window's caption is 24.5 px and its frame 2 px;
- a tray is 5 px taller than its toolbar, so 47 px for a row of 32-pixel buttons;
- the small tabs' height (30 px) comes from the dock's stylesheet, since the demo has no tool window of two panes.

### 5.53 The select tool, points first, and a top bar without the windows' tools (#750, design of 2026-12-04)

> **Re-grouped** by `docs/mercator_point_on_shape_PRD.md` D12 and D23: the select tools have their own Select window,
> and Pan moved to View.

> **Since #761** (`docs/mercator_shortcuts_PRD.md`):
> - The keys named below (Ctrl+1, Ctrl+Shift+A, Ctrl+A) come from a per-user keymap with AutoCAD and Pythagoras presets.
> - Select and Pan are commands with keys: Pan is Ctrl+H in the Pythagoras preset, and pressing it again goes back.
> - Ctrl never makes a grip hot (#761 D27), so a Ctrl gesture on a grip reaches the shape.

> **Since #760** (`docs/mercator_lasso_select_PRD.md`):
> - Select, Lasso and Pan are the Navigate window's first tools, followed by the groups toggle and the touch Add and
>   Remove. The toolbar's pointer block below is gone (D22).
> - Pan's icon is Lucide's hand; Move keeps `arrows-move`.
> - A mouse's lasso is freehand: the release closes it. A finger's is a polygon: one tap per vertex, closed by ✓ or a
>   tap on the first vertex.
> - A phone opens with Navigate in front.

The owner, after #749 (2026-12-04):
- "I don't yet like the UI really - the floating panels are excellent, but then the same commands are once again listed
  in the top-bar as a bs-dropdown-menu under the icons - which doesn't work all that well on smartphones since the
  dropdown-menus aren't scrollable."
- "the UI doesn't even offer a "select" tool as pythagoras does - which is really annoying. there should be a select tool
  that allows users to select shapes, shift should add more shapes to the selection, even when click-dragging to select
  multiple intersecting shapes at once. ctrl also should have a function"
- "pythagoras starts from the points and shapes go through these points. Autocad probably works differently, no points
  but just glyphs that can be moved around."

Asked, the owner chose (issue #750):
- Ctrl toggles.
- Panning, once a drag selects: a Pan tool, and the middle mouse button. The wheel zooms. A two-finger pan was not
  chosen.
- On touch, the select tool has an Add toggle.
- A grip on a linked vertex moves the point, and the shapes through it follow.

On the design below, the owner: "I think we can probably keep the buttons directly inside the top bar, since closing the
tool windows removes them permanently. the top buttons should just be toggle-able and bring them back". And: "clicking
anywhere else without modifier-key deselects everything - we can do that on a smartphone too, touchstart => no
touchmove => touchend". Then: "I think we can provide a distinct behavior on mobile vs desktop browsers for all gestures
- mobile => tap + tap = select elements inside a rectangular region - desktop => click = deselect everything /// click
drag = select elements inside a rectangular region".

**What is there (read 2026-12-04):**
- **The top bar** (`#topBar`) repeats the tool windows:
  - the Navigate window's zoom extents, zoom window, layers, properties and UNISOLATEOBJECTS;
  - the Measure, Draw and Modify windows' tools, as `bs-dropdown-menu`s.

  Only the editor shows the viewer, so these exist twice everywhere.
- **No menu scrolls.** `bs-dropdown-menu` takes `maxHeight` in px (it sets `max-height`, with `overflow-y: auto`), and
  no menu of Mercator's sets it.
- **The phone has only the top bar.** Below a 992 px dock the default arrangement opens no window. The top bar's
  menus are a phone's only way to Draw and Modify.
- **Selection** (§5.37, `SelectionSet`) works without a tool:
  - a click on an entity adds it, and Shift takes it out (AutoCAD);
  - a click on nothing opens a window, and the next click closes it;
  - a drag pans, with any button, on a mouse or a finger (`attachViewGestures`).
- **Nodes** (§5.42) are built:
  - a linked vertex's grip moves its node, and every vertex that names the node follows (`moveSharedNodes`);
  - the worker lists the linked vertices of the cells drawn as vectors (`linkMarks`);
  - the overlay marks them (`.link-dot`), but only while a command runs or grips show;
  - a node can't be picked or dragged by itself.

**Decided (mine, on the owner's answers):**
- **The top bar has a toggle per tool window** (the owner's): Navigate, Measure, Draw, Modify and Organise. Each shows
  its window's icon and is pressed while the window is open.
  - A click closes an open window, or brings a closed one back where it stood (`closeDockPane`, `openDockPane`, as the
    Windows menu does). A closed window is therefore one click away, never gone.
  - The command menus under Measure, Draw and Modify go, and so do the Navigate window's tools that stood in the top bar
    by themselves (zoom extents, zoom window, layers, properties and UNISOLATEOBJECTS). Their keys stay: Ctrl+1 for
    properties, Ctrl+Shift+A, and the command line.
  - The toggles are the editor's, which knows the windows. It hands them to the viewer's top bar, as it hands its
    Windows ▾ now.
- **The rest of the top bar** is what no window has:
  - the drawing's name and the save state;
  - named views ▾, snapshots, Undo, Redo, export and "didn't open right";
  - the editor's Windows ▾, which keeps "default arrangement";
  - the select tool's controls, below.
- **Every menu left scrolls:** each `bs-dropdown-menu` gets `maxHeight`, the viewport's height less 6rem. It follows a
  resize.
- **The select tool and the Pan tool are the top bar's first buttons,** a pair of which one is armed. They are modes,
  not commands, and they must stay within reach on a phone, where no window is open.
  - **Select is armed whenever no other tool is and the tab edits** (it holds the lease, §5.36).
  - **Pan is armed otherwise:** in a tab that only views, there is nothing to select.
  - Choosing a drafting, measuring or modify tool takes over from both. When that tool ends, Select or Pan is armed
    again.
- **A mouse and a finger select differently** (the owner's): the desktop's way for a mouse or a pen, the phone's for a
  finger. It is decided per press, by its pointer's type, not per browser, so a laptop with a touch screen does both.
- **What Select does with a mouse:**
  - **A click** on a shape selects it, and only it: the selection is replaced (with its group, when groups select
    whole, §5.41). A click on nothing, with no key held, clears the selection.
  - **A drag draws a window:** left to right it takes what lies wholly inside, and right to left, a crossing, what it
    touches (§5.37's rule, kept).
  - **Shift adds** to the selection, and **Ctrl toggles** (Cmd on a Mac), for a click and a window alike. A window with
    no key held replaces the selection.
  - AutoCAD's implied windowing (a click on nothing, then a second click) goes for the mouse: the drag draws it.
  - **Shift adds in both linework modes.** AutoCAD's Shift-removes is gone from free mode too: one rule for one tool.
  - Escape clears, and Delete erases, as before.
- **What Select does with a finger:**
  - **A tap** on a shape selects it, and only it, as a click does. A tap is a finger that lifts within its slop
    (`TOUCH_SLOP`, 10 px).
  - **A tap on nothing, then a second tap, select what lies in their rectangle** (the owner's: "tap + tap"): the first
    tap places a corner, and the rectangle follows the finger until the second tap. Left to right a window, right to
    left a crossing, as with a mouse. Two taps over nothing therefore clear the selection.
  - **A one-finger drag pans**, with Select too: the rectangle needs no drag on a phone, and a phone's drag pans.
  - The top bar's **Add** and **Remove** toggles stand for Shift and for removing: while one is on, a tap and a
    rectangle add or take out. A phone has no Ctrl.
  - Two fingers pinch, which zooms about their midpoint and follows it, as now. A second finger lets go of an open
    rectangle's corner.
  - The long press still aims for drafting tools (§5.29).
- **A command's "Select objects" prompt** (verb-noun, D30) gathers: a click, a tap or a window adds, Ctrl toggles, Shift
  adds too, and Enter ends. A click on nothing clears nothing there.
- **Panning:**
  - **The Pan tool:** a left drag pans, and a click does nothing.
  - **The middle button pans whatever tool is armed.**
  - The wheel zooms. While a drafting or measuring tool is armed, a left drag still pans, as now: those tools take
    clicks, not drags.
- **The groups-select-whole toggle (Ctrl+Shift+A)** moves beside Select, since it is how Select takes a group. It
  shows only while Select is armed.
- **Points first, in linked mode** (D11's default):
  - **The nodes always show** while the tab edits a linked drawing: the overlay draws `.link-dot`s for the vectors' cells
    with no command or grips needed. A survey point (a POINT) keeps its own symbol (§5.18).
  - **With Select and a mouse, a press on a node and a drag move the node.** Every shape through it follows, as a
    linked vertex's hot grip moves it (`moveSharedNodes`), with object snaps, in one undo step. Alt moves the one vertex
    alone and detaches it, as Alt at a grip does (M9b). A press anywhere else draws a window.
  - **A finger moves a node by its grip,** tap then tap: a one-finger drag pans on a phone, and one that started on a
    node of a dense survey would move it instead.
  - **A click on a node** picks as any click does: the entity nearest within the pick radius, so a POINT is selected,
    and on a junction, one of the shapes through it.
  - **Drawing from point to point** is built: a drafting tool's point that snaps to a node shares it.
  - **A grip on a linked vertex moves the node** (the owner's answer; already so since M9).
  - **Over 2,000 marks in view,** none is drawn, and a press draws a window: at that density a dot covers no single
    node. Zooming in brings them back.
  - **Free mode (AutoCAD) draws no nodes;** its shapes are edited by their grips.
- **A phone's default arrangement docks the five windows,** as one stack of tabs below the drawing, below a 992 px dock.
  Docked below, a palette is one row (§5.52). It scrolls sideways where the row is wider than the screen, so every tool
  is two taps away: its window's tab, then the tool. The top bar's toggles close and open the tabs there, as the Windows
  menu does. Closing all five gives the drawing the whole screen.

**Open:**
- Pythagoras' own Ctrl, if it has one, was not checked. The owner chose toggle.
- A drag on a selected shape that moves it, as a desktop drawing program does, is not part of this. A drag draws a
  window, and the grips move.

**Built (2026-12-04):**
- **The gestures** (`libs/mercator/render/src/gestures.ts`):
  - At a press, the viewer's `press(point)` says what the press does: `pan`, `window` or `grab`. Only the main button's
    first pointer is asked. The middle button and a second finger pan.
  - A `window` or `grab` press that travels past the slop calls its `DragCallback` as it moves, and once more as it
    lifts. A second finger, a `pointercancel` or detaching cancels it, with no end point.
  - A right click picks nothing. It used to pick, so Shift + right click opened the snap menu and placed a point too.
  - A pick carries Shift, Ctrl (or Cmd), Alt, and whether a finger made it.
- **The selection** (`SelectionSet`, `libs/mercator/snap`):
  - Every gesture comes down to a mode: `replace`, `add`, `toggle` or `remove`. `selectionModeOf` chooses it from the
    keys and the touch toggles, in this order: Remove, Ctrl, Shift or Add, else the base.
  - A click on nothing that replaces clears. A tap on nothing places the rectangle's first corner (a finger only).
  - With groups selected whole, a toggle that touches a selected group takes the group out: the removal wins.
- **A command's prompt** (`CommandSession.pick`, `PickKeys`) adds by default, and Ctrl toggles there.
- **The viewer:**
  - Select and Pan (`data-viewer-pointer`), with the groups toggle beside Select.
  - Add and Remove (`data-viewer-touch-select`) show only where a pointer is coarse: `@media (pointer: fine)` hides
    them.
  - A mouse's press on a node or a grip starts the hot grip's STRETCH (a node through `gripCommand`, on the entity
    nearest it), and letting go places its point. That is one undo step, and it is saved.
  - The nodes show while the tab edits a linked drawing, up to `NODE_MARK_LIMIT` (2,000) in view.
- **The editor:**
  - One toggle per window (`data-tool-window-button`), pressed while the window is open.
  - Every menu scrolls: `menuHeight()` gives the window's height less 96 px, at least 160, and follows a resize.
  - The dev-only lab's viewer has its bars inside (`barsOutside` false) and no windows, so it keeps the windows' tools
    in its bar.
- **A phone's default arrangement** (`defaultToolLayout`, below `WIDE_DOCK`) is a vertical split: the drawing above,
  and the five windows as tabs below it, with Draw in front. A window opened again on a narrow dock joins those tabs.
- **Tests:**
  - The gestures: 7 new, so 21 in the file, all passing.
  - The selection: a click's, a window's and tap + tap's semantics, and `selectionModeOf`.
  - The E2E tests that used the top bar's tools now use the windows:
    - The erasing test drags its crossing, and checks that a click on nothing clears.
    - The read-only tab has Select disabled and Pan pressed.
    - The windows test toggles Draw closed and back.
    - The viewer test takes the distance tool from the Measure window's tab, on a desktop, a tablet and a phone.

**Checked in the browser (2026-12-04),** on a new drawing with three lines, two of which share a node:
- **Mouse clicks:**
  - A click picks a line (1 selected). A click on another replaces it (1).
  - Shift adds (2), and Shift on it again keeps it (2).
  - Ctrl takes it out (1), and Ctrl on nothing keeps the selection (1).
  - A click on nothing clears (0).
- **Mouse drags:**
  - A left-to-right window took the one line wholly inside it (1).
  - A right-to-left crossing took the two it touched, replacing (2). Shift + a crossing added the third (3).
  - Neither moved the view.
  - The middle button panned with Select armed, and drew no window.
- **The shared node:** a press on it and a drag ran STRETCH. Both lines followed the node, the save state read "saved",
  and Undo was enabled.
- **The windows and Pan:**
  - The Draw toggle closed its window and brought it back at the same place.
  - With Pan armed, a drag panned and a click selected nothing.
  - Choosing Line released both Select and Pan, and Escape armed Select again.
- **At 390 × 844:**
  - The five windows are tabs below the drawing, with no sideways scroll.
  - The Windows menu is 748 px high at most.
- **With touch emulated at 390 × 844:**
  - The Add and Remove toggles show.
  - A tap picks (1).
  - A tap on nothing keeps the selection until the second tap, which crossed all three (3). Two taps over nothing
    clear (0).
  - With Add on, two taps gave 2. With Remove on, a tap gave 1.
  - A one-finger drag panned, and kept the selection.

### 5.54 Styles by gesture and by dialog, the status bar in three toolbars, Licenses, and a command strip on demand (#750, design of 2026-12-04)

> **Re-grouped** by `docs/mercator_point_on_shape_PRD.md` D12 and D23: Match properties and Update from library moved to
> the Properties window, beside layers and properties.

> **Superseded in part by #811** (`docs/mercator_style_editor_PRD.md` D1, D6): the Style dialog, its command and the
> shape menu's Style… item are gone. The properties panel is the one place to edit a shape's style.

> **The styles PRD** (`docs/mercator_styles_symbols_PRD.md` D20–D22) makes the linetype list every linetype a user can
> have, grouped: the drawing's, the built-in ISO 128 set and the style drawings' line styles. One that the drawing lacks
> is added in the same command as the change.

> **Superseded in part by #761** (`docs/mercator_shortcuts_PRD.md` §4.4, D12a, D28). The gestures below were improvised.
> - **Gestures are bindings** a user can change. By default, in both presets:
>   - Ctrl+Shift+double click takes the shape's properties as the current ones;
>   - Shift+double click applies the current properties to it;
>   - Ctrl+double click is unbound.
> - **The style clipboard stays,** reached through the shape menu and the Pythagoras preset's Ctrl+Shift+C and
>   Ctrl+Shift+V.
> - **The Style dialog** is Ctrl+K in the Pythagoras preset, and the palette moves to Ctrl+Shift+K there.
> - **A message while the command strip is hidden** opens it for about 4 s, without taking the focus (#761 D11).

The owner, on PR #751 (2026-12-04):
- "ctrl + shift + double-click on a shape => copy style to memory"; "ctrl + double-click on a shape => paste style to
  that shape".
- "Right-click on a shape => style => shows a modal that lets the user modify point/line/plane styles (modal with a
  tabcontrol inside containing a tab for point/line/plane and the tabs that aren't applicable for the selection
  hidden)".
- "the items in the status-bar panel are chaotic - 3 different types in a single panel":
  - the drawings of the workspace (the layouts) as nav-pills in a toolbar of their own;
  - the grid's credit on a "Licenses" page "that renders the list of all open-source licenses";
  - GRID, SNAP, ORTHO and the other aids in a toolbar of their own;
  - the coordinates and the coordinate system stay in the status bar, below the drawing by default.
- "The command-window should be hidden by default, there should be a button in the top-toolbar that shows the command
  strip and focuses the textbox - After that, clicking outside that command-strip should hide the command-strip again".
  And "some suggestion-feature", with an (i) button beside the prompt that explains how it works.

Asked, the owner chose:
- All of it in PR #751.
- The Point tab sets a point's colour, transparency and layer. The symbol stays the drawing's (`$PDMODE`, §5.18).
- /licenses is generated from the builds.
- The command strip shows while a command prompts.

Then: "We can postpone custom-designed point, line and hatch styles to its seperate issue + pull request". That is
**#752**: per-point symbols, designing linetypes, and a library of hatch patterns. The dialog here sets only what a
drawing already has.

**What is there (read 2026-12-04):**
- **The mouse buttons on the drawing:**
  - A double click with no command running zooms to extents.
  - Shift + right click, while a command asks for a point, opens the one-off snap menu (§5.39).
  - Any other right click opens the browser's own menu.
- **MATCHPROP** (§5.38) copies the general properties: layer, colour, linetype, linetype scale, lineweight,
  transparency and thickness (`generalChanges`).
- **A HATCH has no rows of its own** in the properties panel. Its pattern lines are stored already scaled and rotated.
  The renderer draws the first line family, at its offset.
- **A POINT shows the drawing's `$PDMODE` symbol** (§5.18).
- **The status bar mixes three kinds of thing:**
  - the layouts' tabs (`bs-tab-control`);
  - the drafting aids (`app-drafting-toggles`);
  - the coordinates with their CRS.

  It also carries the grid's credit, which links to /about.
- **ng-bootstrap 22.36 has what this needs:**
  - `bs-nav` with `variant="pills"` (ng-bootstrap #452);
  - `bsContextMenu`, opened by a right click, Shift+F10 or the menu key.
- **The command strip** always shows, at the drawing's bottom edge.
  - A printable key typed outside a field focuses it (AutoCAD's way).
  - DYN is off by default, so the strip is the only place a command's prompt shows.
- **The palette's search** is the registry's (`CommandRegistry.search`):
  - it ranks aliases, then name prefixes, then words, then contained text;
  - a prompt's options are structured (`CommandOption`: key and alias).
- **/about** is a server page (`MercatorLegalPages`). It holds the grid's credit (CC BY 4.0) and a hand-written list of
  credits.
  - A production build writes Angular's `3rdpartylicenses.txt` beside `browser/`: 26 packages, each with its licence
    and text.
  - A development build writes none (`extractLicenses: false`).
  - Nothing lists the server's NuGet packages.

**Decided (mine, on the owner's answers):**
- **A style is what MATCHPROP copies,** so it means one thing for MATCHPROP, the gestures and the dialog:
  - layer, colour, linetype, linetype scale, lineweight, transparency and thickness;
  - between two pattern hatches, also the pattern's scale and angle.

  The layer is part of it: a ByLayer colour or linetype looks like its layer's, so a style pasted without the layer
  would not look the same.
- **Copying and pasting a style** (mouse, with Select armed and no command running):
  - **Ctrl+Shift+double click on a shape** copies its style. It is kept for the visit, shared by the drawings open in
    the editor. The command lines say what was copied.
  - **Ctrl+double click on a shape** pastes the style onto it: one undo step, saved. With nothing copied yet, the
    command lines say so.
  - A double click with Ctrl (or Cmd) no longer zooms to extents, and over nothing it does nothing.
  - Under Ctrl, a double click's two clicks toggle the shape twice, so the selection ends as it was.
  - Cmd stands for Ctrl on a Mac.
- **A right click on a shape opens a menu** (`bsContextMenu`) with:
  - **Style…** (the dialog below);
  - **Copy style** and **Paste style** (the gestures, for those without a Ctrl key);
  - **Properties** (the panel, §5.38).
- **How the menu picks its shapes:**
  - On a shape outside the selection, the right click first selects that shape alone, as a file manager does.
  - On a selected shape, the menu acts on the whole selection. Copy style copies the shape under the pointer.
  - Over nothing there is no menu, the browser's neither.
  - While a command runs, Shift + right click keeps the snap menu, and a right click opens nothing.
  - Shift+F10 and the menu key open it for the selection.
  - A finger held still on a shape, with Select armed and no command running, opens it too (§5.29's hold, 500 ms).
    The browser's own long press is not relied on: iOS fires no `contextmenu`.
- **The Style dialog** (`bs-modal`, with a `bs-tab-control` inside). Each tab shows only when the selection holds its
  kind, and changes only that kind's shapes:
  - **Point:** a POINT. Its layer, colour and transparency. The drawing's symbol shows, read-only, marked as applying
    to every point (per-point symbols: #752).
  - **Line:** LINE, ARC, CIRCLE, ELLIPSE, LWPOLYLINE, POLYLINE, SPLINE, RAY and XLINE. Its layer, colour, linetype
    (the drawing's), linetype scale, lineweight and transparency.
  - **Plane:** HATCH and SOLID. Its layer, colour and transparency, and for a pattern hatch the pattern's scale and
    angle (choosing or designing a pattern: #752).
- **How the dialog edits:**
  - A row whose shapes differ shows *varies*, and stays as it is unless it is edited.
  - OK applies every tab's edits in one undo step (a `style` edit: each shape takes its own kind's changes).
  - Other shapes in the selection (texts, blocks, dimensions) are left alone, and the dialog says how many.
  - A new pattern scale or angle rescales or rotates the stored pattern lines, as AutoCAD's HATCHEDIT does.
- **The status bar becomes three toolbars of the dock** (§5.52):
  - **Layouts:** one pill per layout (`bs-nav`, pills), model space first. *Since §5.56 D91: a `bs-button-group`.*
  - **Drafting aids:** GRID, SNAP, ORTHO, POLAR, OSNAP, OTRACK, DYN and LINK.
  - **Status:** the CRS and the coordinates, with the second CRS (§5.25).
- **Where the three toolbars go:**
  - By default they are in the bottom tray: Layouts and the aids share a row, and Status has a row of its own, below
    the drawing.
  - Like the toolbar, they move by their thumbs and never close.
  - An arrangement saved before them lacks their panes, so it is not restored, as with §5.52.
  - The dev-only lab has no dock and keeps them all in its bottom bar.
- **The grid's credit** leaves the status bar for /licenses.
- **The command strip on demand:**
  - **Hidden by default.** A toolbar button (a terminal's icon) shows it and focuses its field; it is pressed while the
    strip shows, and a second click hides it.
  - **It shows by itself while a command prompts,** however the command started: a window, a key, the palette or the
    strip. Clicks on the drawing then do not hide it.
  - **It hides when the command ends,** unless the user opened it (with the button, or by typing).
  - With no command running, a click outside it hides it, and so does Escape in an empty field.
  - A printable key typed outside a field opens it and types there, as now.
- **Suggestions** (the registry's search, as the palette's):
  - Typing a command lists up to 8 matches above the field, aliases first.
  - While a command prompts, the list is its options.
  - ↓ and ↑ move through them, Tab takes the highlighted one, and a click runs it.
  - Enter runs what is typed, as before.
- **The (i) button** beside the prompt opens a help dialog (`bs-modal`, not a tooltip: a phone has no hover). It covers:
  - commands and aliases;
  - Enter or Space to run, and Enter on an empty field to repeat the last command;
  - Escape to cancel;
  - a bracketed option, chosen by its capital letter;
  - points: `x,y`, `@dx,dy`, `@d<angle`, and a distance along the rubber band;
  - the suggestions' keys.
- **/licenses is the framework's** (Spark's legal pages), and each app adds its own credits.
  - **The server's packages:** at build, MintPlayer.Spark's build targets list every NuGet package whose assets ship,
    from the resolved runtime items (`NuGetPackageId`, `NuGetPackageVersion`). Each one's licence expression or
    licence file, project URL and copyright are read from its nuspec in the packages folder. The list is written into
    the output and the publish; a licence file is copied beside it. It is plain MSBuild, with no Node, so every build
    of every app has it.
  - **The browser's packages:** the production build's `3rdpartylicenses.txt`, from the SPA's dist.
  - **The .NET runtime and ASP.NET Core** (MIT) are named by the framework.
  - **The page** lists the app's own credits first: for Mercator, NGI's grid (CC BY 4.0) and the fonts. Then the
    server's packages, then the browser's, each with its licence; the full texts fold out.
  - A development build has no browser list, and the page says it comes with a published build.
  - About's credits move there, and About links to it. The footer becomes Privacy · Terms · About · Licenses.

**Built (2026-12-04, in #751):**
- **Styles** (snap library, `styles.ts`):
  - `styleKindOf`, `styleRows`, `styleOf` and `applyStyle`, with the `style` modification (`StyleChanges`, one change
    list per kind). The worker applies it in `changeEntities` as one command.
  - A HATCH has `patternScale` and `patternAngle` rows (pattern hatches only). A new value rescales or rotates its
    stored lines.
  - Tests: `styles.test.ts` and `properties-hatch.test.ts`.
- **The gestures:**
  - Ctrl+Shift+double click copies the style of the shape under the pointer (the worker's `styleOf`), and the command
    line names its type: "Style copied from LINE".
  - Ctrl+double click pastes it as a `properties` edit. A shape refuses the rows it has no use for, as MATCHPROP's do.
  - The copied style lasts as long as the page, like a clipboard. A double click with Ctrl never zooms to the extents.
  - The clicks of the double click still select as Shift and Ctrl clicks do (§5.53): Ctrl+Shift adds, Ctrl removes.
    That is left as it is.
- **The shape's menu:**
  - `bsContextMenu` on the canvas: Style…, Copy style, Paste style (disabled until something is copied), Properties.
  - A capture listener on the viewer's host (`shapeMenuGate`) decides first, because the directive opens on any
    `contextmenu` that reaches the canvas and reads no `defaultPrevented`. It keeps:
    - Shift's snap menu during a prompt;
    - no menu during a command, in a tab that only looks, or over nothing;
    - otherwise the shape it found becomes the selection unless it is in it already.
- **The menu without a mouse:**
  - **Keyboard:** the canvas takes the focus (`tabindex="0"`, a ring for the keyboard only). Shift+F10 and the menu key
    open the menu for the selection, Copy style copying its first shape. With nothing selected they open nothing.
  - **Finger:** the gestures have a `held` hook, asked before a hold aims (`gestures.ts`, tested). On a shape with
    Select armed and no command running, it selects the shape and dispatches the menu's `contextmenu` at the finger.
    Lifting the finger then picks nothing, and moving it pans nothing. Elsewhere the hold aims, as in §5.29.
  - The browser's own long press is refused on the canvas.
- **The Style dialog** (`style-dialog.component`):
  - It shows the tabs of the kinds selected, each with its count, a note on the shapes left alone, and the point
    symbol's `$PDMODE`, read-only.
  - What is typed is kept per tab; Apply sends one `style` edit.
  - The panel and the dialog parse and show their values through one helper (`property-text.ts`).
- **The toolbars:**
  - `LAYOUTS_PANE` and `AIDS_PANE` are toolbars of the dock that never close, and in `KEPT_PANES`, so an arrangement
    saved before them falls back to the default.
  - **Default, wide:** Status lowest, with Layouts and the aids sharing the row above it.
  - **Default, narrow:** a row each, because a tray row does not wrap.
  - The layouts are `bs-nav` pills of buttons, and model space's pill shows even when it is the only one. *Since §5.56
    D91 they are a `bs-button-group`.*
- **The command strip:**
  - It is always in the page, clipped to a pixel while hidden so that a typed key still lands in its field.
  - It shows while `commandOpened() || commandPrompt() !== null`. The lab, which has no toolbar, always shows it.
  - The toolbar's terminal button toggles it and focuses the field.
  - A press outside it, other than on that button, hides it when no command prompts; Escape in an empty field does too.
- **Suggestions:**
  - The registry's search, as the palette's: 8 at most, in a `bs-list-group` listbox above the field.
  - While a command prompts, its options instead, typed by their aliases.
  - ↓/↑ choose, Tab completes, and Enter, Space or a click run.
- **The (i) help** is a `bs-modal` listing what can be typed, from `parsePointEntry`'s forms. It also covers `12,5;3,25`:
  with a semicolon, decimals take a comma.
- **/licenses** (core `SparkLicenseList`, `SparkLegalPage.Packages`, and the `SparkWritePackageLicences` target in
  `spark.targets`):
  - The target runs for executables that are not test projects. `SparkPackageLicences=false` opts out.
  - It writes `spark-licenses/packages.tsv` and the licence files into the output and the publish. It is an inline
    `RoslynCodeTaskFactory` task, because `XmlPeek` cannot write one line per package.
  - The publish step adds the files through an item of their own (`_SparkLicenceOutput`). In a target, an unqualified
    `%(Filename)` on `ResolvedFileToPublish` batches over the items it already holds, which gave every licence file the
    same path: the images' `dotnet publish` failed with NETSDK1152. A local `dotnet publish -c Release` now writes
    `spark-licenses/packages.tsv` (40 packages) and `spark-licenses/files/`.
  - Mercator's `LicensesPageEndpoint` lists NGI's grid, then the server's packages, then the browser's.
  - Angular's list has no versions, so the browser's packages show a name and a licence only.
  - Links are http(s) only, and all text is encoded.
  - About links to it, and the footer has four links.
  - Tests: `SparkLicenseListTests`, `MercatorLegalPagesTests`, and the route snapshot (`GET /licenses`).

**Open:**
- Where the bottom tray puts a toolbar that no longer fits its row on a phone. The dock decides that; it is checked in
  the browser.

### 5.55 The Style dialog, copy and paste style, and the ByLayer/ByBlock modes on Spark's client objects (#753 adopted, design of 2026-12-04)

> **The Style dialog is gone since #811** (`docs/mercator_style_editor_PRD.md` D1–D5, D9): D70 and D71 are superseded.
> Its three client objects went; their Fill and Border are `MercatorShape`'s, on the properties panel, where each field
> commits on its own. Copy and paste style and the modes (D72–D78) stand.

> **The Plane tab, since the styles PRD** (`docs/mercator_styles_symbols_PRD.md` D34, D36): Fill is Solid, Pattern,
> Shading (12–100 %) or None; Pattern lists the built-in patterns and the style drawings'; plus a background colour.

#754 (#753) merged into master as `ff2e34679`. It added **client objects**: an object that lives in the browser is a
persistent object on a JSON-only virtual type, rendered by `spark-po-form`, its lifecycle run by client actions and
gated by `security.json` (`docs/spark_client_objects_PRD.md`, `docs/guide-client-objects.md`). The properties sidebar
moved onto them there. #751 was then rebased onto master; the only conflicts were the sidebar's `.ts` (master's form
kept; `property-text.ts` is now the Style dialog's alone) and `translations.json` (#751's 16 new keys kept, 6 that
master already had dropped).

The owner, 2026-12-04:
- #753's Stage 3 lands here: the Style dialog on the client-object form (M11), Copy style and Paste style as client
  custom actions (M12) (`docs/spark_client_objects_plan.md`).
- "I'd rather have the LineWeight and Transparency (etc) with a ByLayer/ByBlock/SpecificValue in the first dropdown -
  SpecificValue then shows an input type=number that allows the user to enter a decimal number."

A three-agent investigation (2026-12-04) read the rebased branch. Its findings below were checked against the source.

#### Findings

- **F1 — Today's Style dialog** is hand-built.
  - **Rows:** the snap library's `styleRows`. Point has layer, color and transparency. Line adds linetype, linetype
    scale and lineweight. Plane has layer, color, transparency, pattern scale and pattern angle
    (`libs/mercator/snap/src/styles.ts:10-14`).
  - **Tabs:** `styleKindOf` picks the kind (`styles.ts:19-37`).
  - **Editing:** every row is a text input parsed by `parsePropertyText` (`style-dialog.component.ts:96-106`).
  - **OK** sends one `style` modification, which the worker applies as one command (`view.worker.ts:778-780`).
  - **Gap:** the plane's border is not covered. `styleRows` and `applyStyle` know nothing of a hatch's boundary
    entities (`styles.ts:63-87`).
- **F2 — Copy and paste are app code.**
  - **The copied style:** `copiedStyle`, a signal that lives as long as the page (`drawing-viewer.component.ts:532`).
  - **Copy** asks the worker `styleOf` (`:1295-1297`, `view.worker.ts:867-875`). **Paste** is `modify('pasteStyle')`
    (`:1303-1310`).
  - **The shape menu** is a fixed `bsContextMenu` template (`drawing-viewer.component.html:13-24`).
  - **The gestures** are the canvas's Ctrl(+Shift) double-clicks (`:2414-2416`).
- **F3 — Lineweight** is DXF 370, in hundredths of a millimetre, with -1 ByLayer, -2 ByBlock and -3 Default
  (`lineweight.pg:5-9`).
  - **DXF** writes the number as it is.
  - **DWG** writes an index into the 24 standard weights. `lineWeightToIndex` gives 31 for any other weight
    (`lineweight.pg:47-59`), and 31 reads back as Default.
  - **Today:** the worker's setter refuses a weight that is not standard (`properties.ts:151`), and so does
    `parseLineWeight` (`properties.ts:491-499`).
- **F4 — Transparency is a whole percent.** `Transparency(value: i16)`: -1 ByLayer, 100 ByBlock, otherwise 0 to 90
  (`color.pg:118-128`). On file it is an alpha byte (`color.pg:149-157`). **A decimal percent cannot be stored**, so
  its "specific value" is a whole number.
- **F5 — Linetype mixes its modes into its list.**
  - **The list:** the worker sends every linetype record of the drawing, and ByLayer and ByBlock are records too
    (`view.worker.ts:840`). The sidebar's Linetype reference offers them all (`shape-object.ts:134-137`).
  - **The stored value:** a shape with no linetype reads ByLayer (`properties.ts:137`). The setter takes a name from
    the table, or ByLayer, which it stores as no linetype (`properties.ts:138-142`).
  - **Colour already has the shape the owner asks for:** its dropdown is ByLayer, ByBlock, Index colour or True colour,
    and only the chosen kind's field shows (`MercatorColorMode`; #753, approved in the browser).
  - **No other row has ByLayer/ByBlock semantics**, and there is no plot style row.
  - **The owner (2026-12-04):** "I don't like that these 2 values are mixed inside the list. The one dropdown should
    say ByLayer/ByBlock/SpecificValue - SpecificValue should show a new input asking for a specific value - same for
    the other attributes".
- **F6 — The client-object form, checked against #751's needs:**
  - **Every tab's pane renders:** `bs-tab-control` loops over all entries, with no active-tab condition. So the
    dialog's three forms exist together.
  - **The baseline moves before `onSave`.** A form moves its baseline before it calls `onSave`, and moves it back
    only on a refusal (`spark-client-object-form.component.ts:221-230`).
  - **No dirty state:** the form says nowhere whether anything changed (`formData` is protected, the baseline
    private). OK's `[disabled]="!changed()"` has nothing to bind to.
  - **`run` lists every time:** `SparkClientCustomActions.run` fetches the action list again on every call
    (`client-custom-actions.ts:45` → `:34`). A double-click would pay a `POST /spark/actions/list` each time.
  - **No enabled hook:** a client custom action can say nothing about whether it is enabled, and Paste style is
    disabled until something has been copied. The host renders the menu, though, so it can decide that (D76).
  - **Renderers in the panel only:** the colour renderers are provided by the panel (`properties-panel.component.ts`),
    so the dialog would not see them.

#### Decisions

| # | Decision | Why |
|---|---|---|
| D70 | **The Style dialog is three client objects**: `MercatorPointStyle`, `MercatorLineStyle` and `MercatorPlaneStyle` (#753 D9). Each is a JSON-only virtual type with a **General** group holding `Layer`. The plane adds **Fill** (colour, transparency, pattern scale and angle) and **Border** (colour, linetype, linetype scale, lineweight, transparency), each ByLayer/ByBlock property with its mode (D72). The attributes, lookups, references and renderers are the ones `MercatorShape` has. | D9 had no layer for the plane, while today's dialog has one for every kind (F1). The cut was delegated to me (#753 Q3). |
| D71 | **One `spark-client-object-form` per tab**, `saveOn="manual"`. **OK** saves each form. Each `onSave` puts its kind's changes into the dialog's **collector** and returns nothing; when every form saved, the dialog sends one `style` modification, one undo step. **Cancel** drops the collector. A refused form keeps the dialog open, and the collector keeps what the other forms gave. | F6: the baseline moves before `onSave`, so a form that saved and is saved again finds nothing changed. The collector, not the forms, holds the dialog's changes until OK writes them. |
| D72 | **Every ByLayer/ByBlock property is a mode group**: a mode dropdown first, then the input the chosen mode shows, and none for ByLayer or ByBlock. The groups are Colour (and the plane's Fill and Border colour), Linetype, Lineweight and Transparency, in the sidebar and in the Style dialog alike. **A mode's value is never also an entry of the input's list.** `shape-object.ts`'s colour-only code (`COLOR_ATTRIBUTES`, `shapeColorFields`) becomes one table of mode groups that the sidebar and the dialog share, and the drift test checks that table. | The owner, on F5: "The one dropdown should say ByLayer/ByBlock/SpecificValue - SpecificValue should show a new input asking for a specific value - same for the other attributes". |
| D73 | **The groups' modes and inputs:**<ul><li>**Colour:** `MercatorColorMode` unchanged (ByLayer, ByBlock, Index colour, True colour). A specific colour has two kinds, so each kind is its own mode with its own input.</li><li>**Linetype:** mode ByLayer, ByBlock or Specific value. The specific value is the `Linetype` reference to `MercatorLinetype`, whose options leave out the drawing's ByLayer and ByBlock records (by name, case ignored). The worker is unchanged: the client action sends "ByLayer", "ByBlock" or the name, as its setter takes today.</li><li>**Lineweight:** mode ByLayer, ByBlock, Default or Specific value. The specific value is `Lineweight`, a decimal in millimetres from 0 to 2.11. Default is a fourth mode because a drawing can hold it (-3, the drawing's `$LWDEFAULT`), and the dropdown must show what a shape has.</li><li>**Transparency:** mode ByLayer, ByBlock or Specific value. The specific value is `Transparency`, a whole percent from 0 to 90.</li></ul>**Lookups:** one `MercatorStyleMode` (ByLayer, ByBlock, Specific value) for Linetype and Transparency, and `MercatorLineweightMode`, which adds Default. They replace `MercatorLineweight` and `MercatorTransparency`. | F3, F4, F5. A decimal percent cannot be stored, so the transparency input takes whole numbers. Default is not ByLayer or ByBlock, and leaving it out would show a shape with Default as nothing. |
| D74 | **A typed lineweight rounds to the nearest supported weight** (0.27 → 0.25; from 0 to 2.11 mm). One helper in the snap library, `nearestLineWeight`, serves `parseLineWeight`, the worker's setter, the sidebar and the dialog. The worker answers with new rows, so the field shows the rounded weight at once. **A weight that is not standard can still come from a DXF** (370 is read as it is, and Mercator's records keep every member, D32). So **a DWG export writes the nearest standard weight** for it: `lineWeightToIndex` gives the nearest index, not 31 (Default). This differs from ACadSharp's `CadUtils.ToIndex` on purpose; Default stays 31. | The owner asked first "We could allow any width entered by the user, not?". Then, told that DWG holds only the 24 weights: "In that case, yes you can round the line widths as rounded to the nearest supported value". Any other weight would have been saved to DWG as Default without a word. |
| D75 | **Copy style and Paste style are client custom actions on `MercatorShape`** (#753 D16). `actions.json`: `CopyStyle` and `PasteStyle`, `"runsOn": "client"`. `security.json`: both for signed-in and anonymous users. Their labels go under `actions.*`, and `app.styleCopy`/`app.stylePaste` go. The menu's **Style…** and **Properties** stay app items. Copy and Paste come from `SparkClientCustomActions.list('MercatorShape', …)`, fetched when the viewer opens and again when the caller signs in or out. While it loads or fails, the menu has the app items only. The gestures run the same actions by name, only when listed. | F2. The actions get the picked shape and the viewer's copy and paste through `context`, with `object` null. The copied style stays the viewer's. |
| D76 | **Three small generic extensions** in ng-spark, in this pull request (F6): **(a)** a `dirty` signal on `spark-client-object-form`, from a baseline that is now a signal; **(b)** `SparkClientCustomActions` keeps the server's list per type for the caller and asks again when `SPARK_AUTH_STATE` changes (core's sign-in bridge, which the program-units menu and notifications already follow), so `run` asks the server once; `clear()` for an app without that signal; **(c)** `SparkClientActions<TContext, TActionContext = TContext>`: a client custom action's context has its own type, the form's unless given. **Not built: an `isEnabled` hook** per client custom action, first planned as (c). | Each is a gap #751's use hits, and none is Mercator-specific. One pull request per task. The `isEnabled` hook was dropped while building M-a: no library component renders client custom actions, so the hook would have no consumer in the library. The viewer renders the menu and holds the copied style, so Paste's disabled state stays its own. (c) came with M-d: Copy and Paste run from the menu and the gestures with the viewer's copy and paste, not with the sidebar's rows, and typing their context as the form's would have been a lie. |
| D77 | **The colour renderers are provided by the viewer**, not the panel, so the sidebar and the dialog both have them. They stay in the editor's lazy chunk (#753 D26). | F6. |
| D78 | **Add new on the dialog's Layer field adds the layer at once**, as its own undo step, and a Cancel keeps it. It is a drawing record, not a style change. | `shape-object.ts`'s `MercatorLayer` actions. AutoCAD's layer manager also creates a layer at once. |
| D79 | **The plane's Border is the stroke of its boundary entities** (#753 D10): colour, linetype, linetype scale, lineweight and transparency (`BORDER_KEYS`). It has no layer: a boundary entity's layer is its own, not the plane's style.<ul><li>**Found by handle:** an associative hatch holds its boundary entities, as stubs where their records have not loaded, so their handles are known (`boundaryHandles`). The worker looks for them in the edit layers of the hatches' owners, and in the cells of the owners' trees whose index box meets a hatch's box, a batch at a time (`collectEntities`).</li><li>**Written with the rest:** OK writes the Border onto them in the dialog's one command, so one undo takes it back with everything else. A selected boundary entity takes its own kind's changes first, then the Border's. One the Border leaves as it was stays out of the command, and the command line does not name it: the user did not select it.</li><li>**No border** (a hatch that is not associative, or a SOLID): with no plane that has one, the Border group shows read-only and empty, as D10 says. A note below the tab gives the number of planes without one, whatever the others have. The note sits outside the form, the second of the two ways the open point named, so `AttributeGroup` gains no description.</li></ul> | A boundary entity meets its hatch, and a cell's index box holds its entities, so no other cell holds one. Edited entities are in the edit layer, which is searched too. |

#### Still open

- ~~**A decimal comma** in `type=number` (S6 of #753): if the browser cannot read "0,27", the value arrives empty and
  the user reads "Enter a value". Check it in Chromium and Firefox with nl and fr [U].~~ **Checked (2026-12-05):** a
  page as the form renders it (`<html lang>`, which ng-spark's language service sets, and `<input type="number"
  step="any">`), with "0,27" and "0.27" typed:
  - Chromium 158 (browser locale nl-NL) reads both as 0.27 under nl, fr and en.
  - Firefox 150 follows the page's language. Under nl and fr it reads both as 0.27. Under en it refuses the comma
    (`badInput`, an empty value), as English writes none, and the form says "Enter a value".

  Nothing to build.
- ~~**S7 of #753**, associative hatches in the survey corpus.~~ **Measured (2026-12-05):** of 24,156 hatches in the
  corpus's DWGs, 6,120 (25%) are associative and name their boundary entities. The other 75%, and every one of the
  4,259 SOLIDs, have no border. The associative ones sit in 27 of 382 drawings. D79's read-only Border with its note is
  therefore the common case. Details in `docs/spark_client_objects_PRD.md` §5.1.

#### Built (2026-12-04, #751)

- **M-a, ng-spark (D76):** `dirty` on `spark-client-object-form`; the client custom actions' list kept per caller,
  with `clear()`; `TActionContext`. Specs in `spark-client-object-form.component.spec.ts`.
- **M-b, the mode groups (D72–D74):** `style-modes.ts` and `nearestLineWeight` in the snap library, with their vitest
  files; `MercatorStyleMode` and `MercatorLineweightMode`; the DWG writer's nearest index (`lineweight.test.ts`). The
  sidebar's E2E test sets a linetype and a lineweight through their modes.
- **A gap the drift test found:** a hatch's `patternScale` and `patternAngle` rows (§5.54) had no `MercatorShape`
  attribute, so the sidebar left them out without a word. `properties-model.test.ts` failed on them. They were added
  to the snap library after #753 built `MercatorShape`, and met it only in the rebase onto #754. Both are now
  attributes in Geometry.
- **M-c, the Style dialog (D70, D71, D77, D78):** three client objects; `style-objects.ts`; the dialog's forms and
  collector; the renderers on the viewer. `property-text.ts` is gone. The dialog's E2E test sets a colour through the
  `ColorMode` mode and the index grid.
- **M-d, Copy and Paste style (D75):** declared, granted and labelled. The shape menu lists them for the caller and the
  gestures run them by name. Their selectors are the action names (`data-shape-menu='CopyStyle'`).
- **M-e, the plane's Border (D79):** `boundaryHandles`, `BORDER_KEYS` and the border in `styleRows`/`applyStyle`, with
  their tests in `styles.test.ts`. The worker's `boundaryEntities`. The E2E test
  `A_planes_border_is_set_in_the_style_dialog_on_its_boundary_and_undone_with_it` uses a drawing whose hatch is bounded
  by a polyline (`PlaneWithBorderFile`). The polyline is drawn a unit outside the hatch's own path, so that a click
  picks the hatch alone.
- **Unit tests for the client objects (owner, 2026-12-04):** the app's `test` target is a unit-test runner now
  (`@nx/angular:unit-test`, vitest, with coverage), and the production-build check (D31) is `test-production-build`,
  which `test` depends on. `shape-object.spec.ts` and `style-objects.spec.ts` load the server's own models from
  `App_Data/Model` and cover the mapping: rows to attributes, modes and their fields, refresh, the changes and the
  refusals a save gives, the Fill/Border split, the borderless plane (#753 D10) and the layer's Add new. The dialog
  and the worker stay with the E2E tests. Their coverage reaches the server since #751 too: the Mercator libraries', the
  app's and `Mercator.Tests`' reports were written on CI and dropped (`docs/coverage_increase_PRD.md`).
- **What CI found in the E2E tests (run 47439462289):**
  - bs-tab-control renders a tab's content in a pane of its own, outside its `bs-tab-page`, so a field inside
    `[data-style-tab='line']` is never found. The form carries `data-style-form` with its kind.
  - A hatch's selection draws one outline per edge, so `[data-viewer-selected]` counted 4 for one plane. The test
    checks the dialog's tabs (the plane's alone) instead.
  - Since §5.53 the editor puts the bars in the dock (`barsOutside`), and the viewer's own Properties button is not
    there. The sidebar's test opens the panel from the shape's menu.
  - `An_upload_cancelled_mid_import_leaves_no_drawing` read the new drawing's key from the POST's body after the
    upload began, and Chromium answered once that it kept no body for it ("No data found for resource with given
    identifier"). The test takes the key from the API's answer as a route passes it on.
- **And in the next run (47445281610), at two steps the first run had not reached:**
  - The sidebar's test picks line.dxf's middle line, which has its own lineweight (0.35 mm, group 370 = 35), so its
    Lineweight field shows from the start. The test starts from 0.35, and checks that ByLayer hides the field.
  - After Escape the Style dialog's content leaves at once, but bs-modal's full-screen `.modal` stays while it fades
    out. A double click at page coordinates landed on it, and no style was copied. The tests press the canvas through
    its locator, which waits until nothing covers the point.

### 5.56 A dock pane per sketch (design of 2026-12-12)

The owner (2026-12-03, §5.51): "can we perhaps create a dock-panel for each sketch in the dwg/dxf file?", and chose a
live view per pane, side by side, each pannable and editable, over one drawing session. A **sketch** is a layout: model
space, or a paper layout. The UI keeps its word, "layout".

Today (§5.23) the viewer shows one layout at a time. The layouts' pills switch it, and the page holds model space's
tiles and those of the one open paper layout.

#### S18: one WebGL context for several panes? (2026-12-12)

A WebGL context draws on one canvas. Three ways to show several views were weighed. The copying was measured with
`apps/Mercator/spikes/s18/index.html`: 100,000 lines a frame on an Intel Iris Xe, in milliseconds for a whole frame, the
GPU's work included.

| Every pane 1920 × 1080 | Chromium, 1 pane | 2 | 4 | Firefox (headless), 1 pane | 2 | 4 |
|---|---|---|---|---|---|---|
| The context's own canvas shows | 0.71 | – | – | 0.80 | – | – |
| `drawImage` into a 2D canvas | 4.09 | 8.82 | 17.85 | 19.43 | 30.54 | 63.99 |
| `transferToImageBitmap` into a `bitmaprenderer` canvas | 2.67 | 8.87 | 9.97 | 15.88 | 32.32 | 66.63 |

At 3840 × 2160, a pane shown directly takes 13.8 ms and a copied one 27.1 ms in Chromium (13.1 and 66.9 ms in Firefox).

- **A copy costs by its pixels,** about 3.4 ms for a full-HD area in Chromium and 19 ms in headless Firefox, which
  composites in software. Firefox with a window was not measured.
- **Chromium keeps 16 contexts and drops the oldest after that** (40 made, 16 kept); Firefox kept all 40.
- Not measured here: a phone.

#### Decisions (mine, 2026-12-12, within the owner's choice above)

- **D80 — A pane per sketch, one session.** The page keeps one worker, one lease, one undo history and one save queue.
  - Model space's pane is the dock's `drawing` pane, as before. A paper layout's is `sketch:<its block record's handle>`.
  - A sketch has one pane at most: the dock shows a pane once.
- **D81 — The pills stay the list of sketches** (the owner's, §5.54), and a menu beside them opens one beside another.
  - A pill shows its sketch in the active pane's place, as today. If the sketch already has a pane, that pane becomes
    active instead.
  - The menu "Side by side", after the pills, marks the open sketches. Choosing a closed one opens it beside the active
    one; choosing an open one closes it. Ctrl+click (⌘ on a Mac) on a pill does the same.
  - The new pane takes half of the active one: to its right when the active pane is wider than tall, or else below it.
    The active one stays active: the user asked to see the other, not to go to it.
  - A closed sketch's room goes back to the sketch beside it. Tool windows docked beside the sketches keep theirs, and
    also when a sketch moves.
    - The first build left it to the dock, which shares the room a pane leaves among all that is left in its split. Found
      in the owner's own arrangement, with the windows docked to the right: model space went from 787 px to 587 px wide
      after the layout beside it had been opened and closed once. A sketch dragged below the other widened the windows
      from 377 px to 670 px.
    - Now `withoutSketch` gives a closed one's room to its neighbour: 787 px before and after. After a move,
      `withWindowsKept` gives the windows the share they had: 377 px before, 380 px after (one divider fewer).
    - The dock reports a drop while its drag still runs, and ignores a layout it gets before the drag has ended
      (`replaceLayout` in ui-core's `dock.core.ts`: `if (interacting()) return`). The editor therefore answers after the
      next render and one timer, which always come after the dock's own. Until then the dock's sizes show: in a browser
      slowed down 6 times, from 470 ms to 747 ms after the drop. Only the dock can avoid that.
  - *Rejected:* the dock's tabs instead of the pills. Every sketch would then have a tab from the start. That undoes
    the owner's pills, and takes a tab strip's height from every drawing with a paper layout.
- **D82 — One open sketch looks as it does today:** no tab, no frame, never moved or closed. With two or more, each pane
  has the dock's own tab with the sketch's name, and moves by it: beside another pane, or among its tabs. The active one
  has an accent frame. *Revised on 2026-12-12, after the owner tried it.*
  - The dock draws the tabs, and the editor adds nothing to them (the owner: "rendering its own panel-header rather than
    using the one from ng-bootstrap").
  - A sketch closes by the × on its tab, by the "Side by side" menu, or by Ctrl+click on its button. Delete on its tab and a
    middle click on it close it too.
    - A document's tab had no × before `@mintplayer/ng-bootstrap` 22.40.0
      ([mintplayer-ng-bootstrap#487](https://github.com/MintPlayer/mintplayer-ng-bootstrap/issues/487), asked for from here).
    - The dock closes the pane itself then. The editor does what it does after a move: the docked windows keep their size
      (`withWindowsKept`, D81), and another open sketch takes over from an active one (D83).
    - **Delete erases the selected shapes first.** The viewer handles the key before the dock and calls `preventDefault`, and
      the dock then closes nothing. The dock's first version did both with one press; that was found in the review of
      [mintplayer-ng-bootstrap#489](https://github.com/MintPlayer/mintplayer-ng-bootstrap/pull/489) and fixed there. With
      nothing selected, Delete closes the tab that has the focus, a tool window's too.
  - A sketch's pane docks and never floats: it would cover another sketch, which is what side by side avoids.
    - Over its own stack such a pane gets no arrows from the dock. A sketch that was dropped among another's tabs leaves
      them by the arrows at the dock's outer edges, by the keyboard (M on its tab, then an arrow key), or by the menu.
  - *Rejected:* the dock's `tool` kind, for its caption with a ×. This was the first build.
    - The panes could not be moved: dragging a caption tears the pane off into a window, which these may not.
    - The docked tool windows lost their shape (D93).
    - The × had to be moved beside the name with a style on the dock's own classes, because the tool windows float over the
      caption's far end. And the editor had to listen for a press on the caption, which the dock didn't report before 22.40.0
      ([#486](https://github.com/MintPlayer/mintplayer-ng-bootstrap/issues/486)).
  - *Rejected:* documents without the dock's tabs, and a header of our own with a × and a drag handle. It did not look like
    the dock's, and a pane among another's tabs had both a tab and the header.
- **D83 — One sketch is active,** the one the commands, the selection, the Properties panel, the coordinates and the
  named views belong to.
  - A press of the main button or a finger, a pill, or the pane's tab makes a sketch active. So does the right
    button, whose menu is about the shape under it. The selection is then let go, as a change of tab already does (§5.23).
  - The wheel and the middle button zoom and pan the pane under the pointer, and change nothing else.
- **D84 — A command stays with its sketch.** Its points are that sketch's coordinates, so one from another sketch would
  be wrong.
  - A command or measuring tool that was given something stays, and a press in another pane only pans it. The command
    line says which sketch it runs in, and that Escape ends it. Switching by a pill or a tab still ends it, as today.
  - One that was given nothing yet goes along: pressing Line and then clicking in another pane draws there. It stays
    armed and is not started again, since it holds nothing of the sketch it leaves.
  - What counts as given: an answer, a held point, a selection begun or taken from before (`CommandSession.given`), and a
    measurement's points until its last (`MeasureTool.given`). A grip's drag and a copy's base point are always bound.
- **D85 — One renderer. Its canvas stands in the active pane; the others show a copy (S18).**
  - The active pane costs what it cost before: 0.7 ms, not 4.1 ms (Chromium) or 19.4 ms (Firefox).
  - Every sketch shares the cells, rasters, layer states and edit layers on the GPU. A command in model space shows in
    each viewport at once, with no second copy of anything.
  - The renderer draws a pane into the bottom-left part of its canvas (`Renderer.setSize`), which is as large as the
    largest visible pane. In one task it draws the changed copies first and the active pane last, and the browser shows
    only the last.
  - A pane narrower than the canvas showed its copy stretched to the canvas's size: `clearFrame`, which begins a frame
    drawn in passes, set the viewport back to the whole canvas. With panes of 291 and 511 px, model space's circles were
    ellipses, 1.76 times as wide as high. A clear doesn't look at the viewport, so `clearFrame` leaves it alone now.
  - *Rejected:* copying every pane, which makes the common case, one pane, 6 times slower in Chromium and 24 times in
    Firefox.
  - *Rejected:* a context per pane. Each would hold its own copy of model space and of the whole drawing state (layers,
    linetypes, styles, edit layers), and Chromium drops the oldest of more than 16.
  - *Rejected:* one canvas behind the whole dock, seen through its panes. A tool window's and a tab's background lie
    between, and the canvas would have to follow every drag of a divider.
- **D86 — Only a pane that changed is drawn,** but all visible ones are planned together.
  - Panning the active pane draws nothing else. An edit, a layer's state or an arriving cell draws every visible pane.
  - Model space's `TiledView` plans the model pane and every open viewport in one `frames` call, so no pane lets go of
    what another shows (§5.23 did so for one layout's viewports).
  - The worker's list is what all visible panes lack, the active one's first.
- **D87 — The viewer moves out of the drawing's pane.** It stays the session, with its dialogs, and gives the panes a
  template, as it gives the bars theirs (§5.51): `sketch`, for one sketch by its handle.
  - What one pane has is a `SketchView`: the layout's tiles, the camera, its canvas, and its grid and axes.
  - The command line, the lease's bars and the measuring readout move into the active pane and keep their state. With the
    renderer's canvas and the overlays they are one element, the layer, which the frame moves from pane to pane.
  - The renderer's canvas lies under the pane's own one, which takes the pointer. The pane's own is empty in the active
    pane, and holds the copy in the others.
  - A text being written in place is committed before the active sketch changes, so it lands in the sketch it was
    written in.
  - The lab's viewer, which has no dock, shows the active sketch's template itself.
- **D88 — A drawing's sketches come back as they were left,** in the browser (`localStorage`, `mercator.sketches`): how
  they were split, and which was active. The last 50 drawings are kept.
  - The tool windows' arrangement stays one for all drawings (§5.50). It is kept with the drawing's pane alone, because
    another drawing has other sketches.
  - A sketch that is gone from the drawing is left out.
- **D89 — The aids belong to the active sketch,** except those that describe the view. The snaps, the nodes, the grips,
  dynamic input and the coordinates show in the active pane. GRID and the axes show in every pane.
- **D90 — A paper layout not on screen holds no tiles,** as today: its pane is closed or behind another tab. Its camera
  stays.
- **D91 — The layouts are one `bs-button-group`, not `bs-nav` pills** (the owner, 2026-12-12). Where this document says
  "pill", it is that layout's button.
  - A nav is a list of links (`role="list"` in ng-bootstrap). These are buttons that switch what a pane shows, and a
    button group is a `role="group"` with a name: "Layouts".
  - The active layout is the `primary` button and the others are `secondary`, like the status bar's buttons. A layout open
    beside the active one keeps its light blue ring.
  - The group is one line, at most 40 rem wide, and scrolls sideways beyond that. The nav wrapped: with 20 layouts in a
    1200 px dock it took two lines and 1104 px, and squeezed the drafting aids beside it into a column that made the tray
    254 px high.
- **D92 — A command line message wraps** instead of ending in an ellipsis. Beside another sketch the strip is half as
  wide, and D84's message lost its end, "Press Escape to end it", the part that says what to do.
- **D93 — A sketch's pane is always one of the dock's documents, never a tool.** The dock lays a docked tool window out by
  where it stands from the nearest document (`paneOrientation` in ui-core's `core/panes.ts`): beside it, the tools wrap
  over as many rows as they need; above or below it, they are one row with "More".
  - With every sketch a tool there was no document, and the answer is then always one row. The owner saw it at once: the
    docked windows showed a few tools and "More", where master shows them all.

#### Milestones

| # | Milestone |
|---|---|
| M1 | `Renderer.setSize`: a view in part of the canvas |
| M2 | `SketchView`, and the viewer's frame, gestures and overlays per sketch (D83–D87, D89, D90) |
| M3 | The dock: `sketch-panes.ts` (open, replace, beside, close, fold, unfold) and the editor (D80–D82, D88) |
| M4 | The pills, the "Side by side" menu and the strings (D81) |
| M5 | Tests: the dock functions, the kept sketches, `SketchView`; E2E with two sketches side by side |

#### Built (2026-12-12): M1–M5

- **The renderer** (`renderer.ts`): `setSize`, the part of the canvas a view is drawn in.
- **The viewer** (`viewer/sketch-view.ts`, `drawing-viewer.component.ts`): a `SketchView` per layout, its pane's template
  (`sketchPane`), and the layer. `planFrames` plans every visible pane in one call, and `drawSketches` draws the
  changed copies and then the active pane.
- **The dock** (`editor/sketch-panes.ts`, pure functions): a sketch in place of another, beside it, closed; the sketches
  folded into the drawing's one pane, and unfolded; what `mercator.sketches` keeps, read back only where it is valid.
- **The editor:** the viewer stands outside the dock. `mercator.toolWindows` gets the folded layout, so another drawing
  never sees this one's sketches.
- **The pills** and the "Side by side" menu. The menu shows from two layouts up, and its last open item can't be chosen.

**Checked (2026-12-12):**

- Unit tests: the dock functions and the kept sketches (16), `SketchView` (7), the tool windows beside a sketch (4),
  and what a command or a measurement was given (3).
- In Chromium (`MercatorSketchPanesTests`), on line.dxf with a viewport added to its paper layout:
  - Opened beside model space, the layout gets the right half. A line drawn in model space shows through its viewport.
  - The wheel over a pane leaves the other one active; a press, a tab and a pill make it active.
  - The drawing opens again with both sketches and the same one active. Closing one gives model space its room back.
  - Line with its first point in model space stays there, and the command line says so. Line without one goes along:
    its first point is the press in the layout, and the line is drawn there.
- The viewer's and the tool windows' browser tests, on a desktop, a tablet and a phone, pass as before: one sketch
  looks and works as it did.
- By hand, on the running app with the windows docked to the right, after showing it to the owner:
  - The room of a closed sketch (D81), the button group with 2 and with 20 layouts (D91), and the wrapped message (D92).
  - A sketch moved by its tab: below the other, among its tabs, and out of them by an outer arrow and by the keyboard
    (D82). Each time the docked windows kept their size (D81), and beside the sketches their tools wrapped (D93).
  - Two panes of 291 and 511 px: the circles in model space's copy are round (D85).
- The docked windows, the moves and the room have a browser test
  (`A_window_docked_beside_the_layouts_stays_as_it_is_while_one_opens_moves_and_closes`). The viewport has a unit test
  (`renderer.test.ts`).
- **2026-12-13, with `@mintplayer/ng-bootstrap` 22.40.0,** in Chromium
  (`A_layouts_tab_closes_it_and_Delete_on_it_erases_the_selection_first`, and one more step in the test above):
  - The × closes the active layout and the other takes over, without a tab. Beside docked windows its room goes to the
    other layout.
  - Delete on the focused tab with all shapes selected erases them and leaves both layouts open. A second Delete, with
    nothing selected, closes the tab's layout.
- **Not checked:** two sketches on a phone or a tablet, and in Firefox. S18 measured the copies in both browsers, on a
  page of its own.

## 6. Scope by stage

> **Pulled forward** by the styles PRD (`docs/mercator_styles_symbols_PRD.md`, one pull request for #770, #771, #778,
> #752 and #757): line and fill styles, symbols and style drawings, planes, coordinate systems, TEXT and MTEXT, layer
> states, comments and import into a drawing.

**One pull request per stage** (D2). Each stage merges to master once it is complete, and from Stage 1 on it deploys
(D26). Stage *n* builds on stage *n−1*; nothing in a stage waits for a later one.
- **The stages are a GitHub pull-request stack**, [#737](https://github.com/MintPlayer/MintPlayer.Spark/stack/737)
  (the owner made it on 2026-12-02), based on master: Stage 0 is #730 (`feat/mercator-stage-0`), and Stage 1 is #732
  (`feat/mercator-stage-1`, based on Stage 0's branch). A later stage joins the stack on top of the one before it.
- **Merging the stack (checked 2026-12-03):**
  - The queue refuses a pull request whose base is not `master` or a release line (`mergeQueue.branches`).
  - It merges by a three-way `git merge-tree` of base and head, then one squash commit. After #730 is squashed, #732's
    common ancestor with master is the old master, and every file Stage 0 made and Stage 1 changed conflicts.
    Simulated: 76 conflicts (71 add/add). With Stage 0's tip as the ancestor, 0 conflicts, and the result is exactly
    Stage 1's tree.
  - So three commits on master need, after each merge, `git rebase --onto master <old lower tip>` of the next branch
    and a force-push.
  - #730 was red: Stage 0 lacked two fixes that Stage 1 made in `56e9296a1`. One was the service worker that
    `verify-ngsw-config` checks; the other was an Nx `test` target that ran itself. Both are fixed on Stage 0 in
    `fbf263640`.
  - GitHub does not squash a stack while one of its pull requests is red.
  - **The owner's call (2026-12-03): make #730 green, then rebase #732 and #738 onto the fixed Stage 0 (force-pushed).**
    The stages keep D2's shape: one pull request, and one squash commit on master, per stage.
- The Editor blocks (D28) are a separate piece of work with their own PR, from master. Stage 0 rebases onto them, and
  Stage 1 needs them merged.
- Stage 1 also waited for Polyglot's blockers (MintPlayer/MintPlayer.Polyglot#83, items 1–3), because it holds our
  DWG/DXF library (D9, grill Q20, Q28). #83 closed on 2026-11-30, and the library builds on Polyglot 0.10.9.

### Editor blocks, shared with Iconic (its own PR from master, before Stage 1)

- **Server library** (working name `libs/editor-hosting`, final name decided in the PR), written anew from master with
  `ProjectService.cs:287-563` on `feat/iconic` as the reference:
  - attachments: the name allow-list, magic-byte checks and capped copy;
  - per-owner quotas;
  - named snapshots with restore;
  - unlisted share tokens with the shared read, `noindex` and Remix;
  - report by mail, and takedown.

  The app plugs in its document through an interface: the snapshot content, the copy for Remix, and owner access.
- **Client package** (framework-free TypeScript), written anew with `editor-canvas.component.ts` as the reference:
  - one pointer path for mouse, pen and touch;
  - pinch zoom, two-finger pan and long press;
  - pointer capture that leaves the zoom buttons clickable (the Iconic fix of 2026-11-20);
  - the offset loupe, drawn through a callback.

  It works over a viewport interface (zoom, pan, screen ↔ world), so Iconic's Canvas2D and Mercator's WebGL2 both use it.
- **#699 adopts both** after this merges, by rebasing onto master, with no change in Iconic's behaviour (D28). Its tests
  stay green.
- **Stage 0 (#730)** rebases onto master once this merges, and its quota code switches to SC's. Stage 1 needs SC.

### Stage 0: foundations and spikes (PR 1)

- This PRD and the plan.
- Spikes S1, S2, S3, S4, S6 and S7, with results in §5.1.
- `apps/Mercator`: host, Library, Tests and ClientApp, registered in Nx and in the CI test layout. The new test
  project joins an existing job (CLAUDE.md, 20-job limit).
- Accounts (D15), the `Drawing` persistent object with its query page, and an empty editor route.
- The `libs/mercator/*` library scaffolds with vitest.

### Stage 1: viewer (PR 2)

- **Our DWG/DXF library** (D9, grill Q28):
  - `libs/mercator/cad` in `.pg`, built into TypeScript and C# (Polyglot#83 closed; the reader's state is in §5.3);
  - S13 first;
  - the S4 corpus as its conformance test, checked by ezdxf and LibreDWG on CI and in TrueView/ODA by the owner.
- **Open:** DWG and DXF in the browser, and the Mercator format. **Drawings of any size (D33):** the import streams
  into cells and rasters and uploads them as a session, and a view loads only what it shows. Spikes S14–S17.
- **Point symbols** at a fixed screen size, and the frame gate: p95 ≤ 16.7 ms at every zoom, at any size (D16, D33).
- The lab routes only in dev builds (D31).
- **Render** every common entity: lines, polylines, arcs, circles, ellipses, splines, text, multiline text, blocks,
  hatches, dimensions, leaders, points, solids, images, viewports.
- **Layers panel:** on/off, freeze, lock, colour.
- **Navigation:** zoom, pan, zoom extents and window, named views, model space and layouts.
- **Measure:** distance, area, angle, point coordinates and bearing/distance (inverse).
- **Object snaps:** endpoint, midpoint, centre, node, quadrant, intersection, perpendicular, tangent, nearest.
- **CRS:** the drawing's CRS shown, with a live coordinate readout (D20).
- **Library:** the drawing list, upload, quotas, and the cache of cells and rasters (D5, D33). Only the owner can open
  a drawing (D26).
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

**Its PRD and plan are [mercator_surveying_PRD.md](mercator_surveying_PRD.md)** (2026-12-13), which details this list and
revises it where real surveys say otherwise.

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
  - ~~free station (resection) and traverse with adjustment (Bowditch, least squares);~~ left out on 2026-12-13 (owner): the
    instruments compute them already (`docs/mercator_surveying_PRD.md` D33);
  - **Helmert and affine transformations** from identical points, with residuals, to fit old plans;
  - **parcel division by area** (parallel to a side, through a point, perpendicular), and area reports.
- **CRS:** per drawing, with re-projection on import and export (D6, D20). Lambert 72 ↔ 2008 with NGI's grid.
  TAW/hBG18.
- Grid and ground distances (D10), and angle units and bearing conventions (D10).
- **Node-aware COGO:** recomputing a survey point moves its linked linework (D11). The node model itself and both
  modes come in Stage 2, with drafting. **Parametric constraints** (D19).

### Stage 4: styles, annotation and plotting (PR 5)

**Its PRD and plan are [mercator_annotation_plotting_PRD.md](mercator_annotation_plotting_PRD.md)** (2026-12-14), which details this list.

- **Linetypes:** dashes, embedded symbols and text, e.g. fence, hedge, watercourse, railway. Plus `.lin` import and
  export.
- **Hatch patterns:** `.pat` import and export, solid and gradient fills, islands.
- **Text:** text styles with TTF/OTF/SHX fonts and multiline text formatting.
- **Dimensions:** every type in §3, with dimension styles. Leaders and multileaders.
- **Tables,** including a **coordinate table** of points on the plan.
- **Blocks:** blocks with attributes (define, insert, edit, extract to CSV). *External references come with sharing, #849 (owner, 2026-12-14).*
- **Rasters:** georeferenced raster images (world files, or by control points) and PDF underlays.
- **Plotting:** layouts and viewports at a scale, plot styles, title blocks with fields, north arrow, scale bar,
  legend, **PDF plot** (D21), batch plot, and SVG/PNG export.
- **Sharing** (D26; a finished plan is what people share). *In a pull request of its own after this stage, #849 (owner, 2026-12-14):*
  - organisations with roles (D15);
  - unlisted read-only share links, with Remix, report and takedown (the Editor blocks, D28);
  - live viewers (D4).

### Stage 5: Belgian deliverables and GIS (PR 6)

- **GRB as-built** template, export and validator (D24).
- Waltopo/PICC export, UrbIS, and the precadastration plan as S9 finds it.
- **WMS/WMTS backgrounds:** GRB, orthophotos, PICC, UrbIS and NGI CartoWeb. A server proxy is used only where a
  service lacks CORS [U].
- **Overview rasters built in a worker** (OffscreenCanvas), before GRB import makes big drawings common (D16, grill
  Q25).
- **GRB import** (GRBgis, GRBcad) and **CadGIS parcel import** (cadastral plans, as the CM macro does).
- **KLIP import** (IMKL utility data).
- **GIS formats:** Shapefile, GeoPackage, GeoJSON and GML import and export, with attributes as data fields (D23).
  Attribute tables.
- Vector PDF import.

### Stage 6: terrain (PR 7)

- Spike S12.
- **TIN** from points with breaklines and boundaries.
- **Contours** with labels, and spot heights.
- **Longitudinal profiles** and **cross sections**: moved to [mercator_3d_views_PRD.md](mercator_3d_views_PRD.md) (D26, M6).
- **Volumes**, surface against surface or against a plane (cut and fill).
- Slope analysis and arrows.
- A 3D view: built, see [mercator_3d_views_PRD.md](mercator_3d_views_PRD.md) (M2).
- TIN export: LandXML surfaces and DXF 3DFACE.

### Stage 7: point clouds (PR 8)

Its PRD and plan: [mercator_point_clouds_PRD.md](mercator_point_clouds_PRD.md) (#762).

- Spike S10.
- LAS, LAZ, COPC and E57 import into a tiled level-of-detail store.
- Views in plan and 3D, with slices and sections.
- Snapping to points and drawing on the cloud.
- Ground filtering, and points to a TIN (Stage 6).

### Stage 8: design (PR 9)

- **Road design:** horizontal alignments (lines, arcs, clothoids), vertical profiles, templates and cross
  sections.
- **Sewer design:** manholes, pipes and gradients, with the profile drawing.
- **Setting out:** stake-out lists exported to instruments (CSV, GSI, JobXML). For Trimble it is phase 4 of
  [mercator_field_data_PRD.md](mercator_field_data_PRD.md), as CSV and DXF: the controller takes no JobXML into a job.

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
- **DWG write fidelity (D9).** Our own writer has to earn trust: a DWG that AutoCAD or Pythagoras rejects breaks it
  at once. Mitigation:
  - the S4 corpus as conformance, with independent readers on CI (ezdxf, LibreDWG);
  - the owner's TrueView/ODA check each stage;
  - opaque round-tripping.
- **Dependency on Polyglot (D9).** The library is about 100k lines in `.pg`, and Polyglot's largest program so far is
  a QR encoder. MintPlayer/MintPlayer.Polyglot#83, worked in that repository, closed on 2026-11-30. Every
  Polyglot gap found while porting becomes an issue there. So far each could be worked around in the `.pg` files,
  so none has held up the port; #89–#99 are fixed in 0.10.9 and their workarounds removed (§5.3).
- **The browser does all DWG work (D9, Q21).** A phone may not hold a 1M-entity import. On desktop, S13 read one in
  12 s with a 761 MB worker heap peak (§5.2); the phone is still to measure. A no-go there reopens the server
  fallback, after the memory steps in §5.2. *Since D33:* the import streams within a fixed heap (S14), so size no
  longer decides it; a phone's time does.
- **Out-of-core (D33)** puts more in the browser:
  - OPFS, including synchronous access in a worker (Safari since 16.4 [U]);
  - WebGL2 on an OffscreenCanvas in a worker;
  - a typed stub for every reference out of a cell.

  Mitigation: S14–S17 run on desktop and on a phone before the viewer is built on them.
- **Rasters keep one layer per pixel (D33).** Hiding a layer leaves a one-pixel gap where its lines crossed a shown
  layer's, until the view zooms into vectors. S16 compares it against the vectors.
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
- ~~**Dependency on #699.** Parametric constraints (Stage 3) need the solver package on master.~~ #850 brings the solver
  to master (`mercator_image_icon_export_PRD.md` D20), so nothing waits for #699. The Editor blocks never did: they are
  written anew from master (D28, Q17).
- **SC shaped by Mercator alone (D28).** Until #699 adopts SC, no Iconic test guards it, so #699 may need a small
  interface change when it rebases. Mitigation: SC's own tests are ported from `ProjectServiceTests`' expectations,
  and only code with the same shape in both apps goes in.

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
| Q16 | Stage 1 needs the Editor blocks, which waited for #699. How does it proceed? | "First create a new pull-request from the master branch, containing the shared code (SC). Then I want to rebase the current branch onto that work (SC), after it (SC) got merged into master" | D28 |
| Q17 | Iconic's code exists only on `feat/iconic`. Where does SC come from? | Written anew from master; #699 adopts it | D28 |
| Q18 | How much goes into SC? | All of D28 now | D28 |
| Q19 | ACadSharp writes DXF attributes without 66/SEQEND. Upstream issue, post-process, own writer? | "Write/port the entire DWG/DXF library ourself in this repoistory" | D9 |
| Q20 | Vendor C#, port to TS, or write from the specs? | "Check if we can write the ACadSharp code in Polyglot (…) and have it transpiled to c# and typescript". After the check (possible once Polyglot gains features; filed as Polyglot#83): "Polyglot first, Stage 1 waits" | D9, §6, §7 |
| Q21 | Where do import and export run? | Browser only. The owner asked what the 100 MB limit was: our own `RequestSizeLimit` on the full replace | D9, S13 |
| Q22 | How does a 121 MB drawing reach the server? | gzip, with a cap on the decompressed size | D13 |
| Q23 | What proves our DWG opens in AutoCAD? | CI tools (ezdxf, LibreDWG) plus the owner's manual TrueView/ODA check | D9, D1 |
| Q24 | How big is a point symbol? | "always a fixed size (eg 0.25rem) - printing should also result in a fixed size, no matter the scale. Note that we can have custom-drawn point styles, so these should also scale the same way" | D16; amended by the styles PRD's D4 (Q4 there): print size at the drawing's scale, in three display modes |
| Q25 | Frame budget at overview? | Gate at 100k entities; 1M best-effort | D16, Stage 5 |
| Q26 | The lab pages in production? | Dev builds only | D31 |
| Q27 | How does the browser get NGI's grids (CC BY 4.0)? | Download at build, pin the SHA | D20 |
| Q28 | Where does the `.pg` library land? | Inside Stage 1's PR | §6 Stage 1 |
| Q29 | (2026-12-02) A worker's heap tops out near a 1.2 GB DXF. How far should Mercator go? | Out-of-core too, then "the user should be able to upload and view large drawings too. the rendered data can be rasterized to only render the data that's actually on the viewport. But capping the drawing size is a no-go" | D33 |
| Q30 | (2026-12-02) D29's quotas: 1M records per drawing, 512 MB per import, 500 MB per user? | Compress; no cap per drawing; keep the storage quota per user | D29, D33 |
| Q31 | (2026-12-03) Snapshots: D28 puts them in the shared Editor blocks (SC), its own PR from master, never built. In Mercator, in SC first, or later? | "Shared library, but simply in this pull-request - IconEditor doesn't exist yet, but will have to be built on top of that code" | D35 |

## 9. Open questions for the owner

1. ~~**A public deploy from Stage 1** (D26): should the viewer go live on its own, or should Mercator wait for Stage 2?~~
   Answered in grill Q11.
2. ~~**Quotas.**~~ Answered in grill Q12 (D29).
3. ~~**Trademark and domain check for "Jalon"** before the first deploy.~~ The owner chose Mercator, always hosted
   at `mercator.mintplayer.com`, so no domain is needed (D8).
4. ~~**Sample drawings for S4.**~~ Answered in grill Q13: public plus generated samples (S4).
5. ~~**Default angle unit:** gon or degrees (D10)?~~ Answered in grill Q15: it follows the regional pack.
6. ~~**Point links (D11)** are my addition, for Pythagoras-style linework. Keep them?~~ Answered in grill Q9.
7. ~~**ACadSharp's DXF block attributes (S4, D9).**~~ Answered in grill Q19–Q20: we write our own library in Polyglot,
   and it writes INSERT attributes correctly from the start (D9).
8. **Owner steps:**
   - Open `/lab/render` and `/lab/snap` on a mid-range phone, for S1's 30 fps and S2's 12 ms. The lab exists in dev
     builds only (D31), so the phone reaches the dev host over the LAN or through a tunnel.
   - Install DWG TrueView and ODA File Converter (both free). Once per stage, open a sample set of what we write, and
     compare S7's output side by side (D9, Q23).
   - **S13:**
     1. Copy the 1M-entity DWG to the phone. `S13Drawing.cs` writes it; see `apps/Mercator/spikes/README.md`.
     2. Open `/lab/dwg` on the dev host and pick the file.
     3. Note the read time, and whether it finishes or the tab crashes.
     4. With the phone on USB, `chrome://inspect` on the desktop attaches to the worker, for its heap.
