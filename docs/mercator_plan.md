# Mercator: plan

The PRD is [mercator_PRD.md](mercator_PRD.md). **Each stage is its own pull request** (D2, owner 2026-11-29). Stage *n* is
on the branch `feat/mercator-stage-<n>`. Each milestone ends type-checked and demoable. The tests run once, at the end of
the stage (D25).

### Log

- 2026-11-29:
  - Research by three agents: Pythagoras and the Belgian deliverables, file formats and licences, and web CAD
    engines (PRD §2).
  - Grill Q1–Q8 (PRD §8), giving D1–D8.
  - Mine: D9–D27, spikes S1–S12, stages 0–9.
  - PRD and plan written on `feat/mercator-stage-0`.
  - Owner: overlap with Iconic may be split off. Measured on `feat/iconic` (PRD §2.5): document hosting and touch
    interaction overlap, and the engine does not. That became D28 and the "Editor blocks" piece of work below.
  - ~~**NEXT:** the owner answers PRD §9.~~ Superseded by the grill round below.
- 2026-11-29, grill round 2 (Q9–Q15, PRD §8):
  - D11: linked (Pythagoras, the default) or free (AutoCAD) linework, per drawing.
  - §6: surveying moves before annotation.
  - D26: public from Stage 1, drawings owner-only, sharing in Stage 4.
  - D29: small quotas.
  - S4: public and generated samples.
  - D30: one command registry with three views.
  - D10: the default angle unit follows the regional pack.
  - D15: organisations come from `MintPlayer.Spark.Organizations`.
  - ~~**NEXT:** Stage 0 starts with S1 and S4. The only open item in §9 is the trademark and domain check.~~
    Superseded by the rename below.
- 2026-11-29, rename (owner): Jalon becomes **Mercator**, always hosted at `mercator.mintplayer.com` (D8). The docs,
  libraries (`libs/mercator/*`, `@mintplayer/mercator-*`), the xdata name and the branch (`feat/mercator-stage-0`)
  follow.
  - ~~**NEXT:** Stage 0 starts with S1 and S4, the two spikes that can change D7 and D9. §9 has no open questions.~~
- 2026-11-29, Stage 0 built (owner: "Run the spikes and implement all milestones"):
  - App skeleton, drawing service, live channel, the four libraries and the lab pages.
  - Spikes S1, S2, S3, S4, S6 and S7 run. The results are in PRD §5.1, and all six are a go. D9, D13, D16, D18 and
    D20 were revised from them:
    - S3 replaced spatial chunks and patch scripts with id-prefix chunks and an in-memory merge.
    - S6 rejected SharpProj, so transformations move to the browser (proj4js with geotiff.js and NGI's grid,
      0.064 mm from PROJ).
    - S4 found ACadSharp's DXF attribute and SEQEND gap (PRD §9 item 7).
  - Moved out of Stage 0, each into the stage where its feature lands:
    - **S3:** the load from IndexedDB → Stage 1; viewer latency → Stage 4.
    - **S6:** NGI's own test points and hBG18 → Stage 3.
    - **S7:** stroke and outline text, linetypes with shapes, hatch patterns → Stage 4.
  - **NEXT:**
    - The owner: the phone measurements and the DWG TrueView/ODA audit (PRD §9 item 8), and the upstream question
      (§9 item 7).
    - Me: the Editor blocks once #699 merges, then Stage 1.

## Stage 0: foundations and spikes (PR 1, `feat/mercator-stage-0`)

- [x] PRD and plan.
- [x] **S1** renderer at scale and precision (`libs/mercator/render`, bench). Result in PRD §5.1. Phone: owner step.
- [x] **S2** snapping and picking at 1M entities (`libs/mercator/snap`, bench). Phone: owner step.
- [x] **S3** storage of large drawings: chunk shape, load time, operation size, the version check. IndexedDB moved to
      Stage 1 and viewer latency to Stage 4.
- [x] **S4** ACadSharp round trip on generated (ezdxf) and public samples, audited with ezdxf; the generator script and
      the coverage golden committed. Owner step: the DWG TrueView/ODA audit and ODA's conversion into DWG.
- [x] **S6** proj4js with NGI's grid against PROJ; SharpProj is a no-go. NGI's test points and hBG18 moved to Stage 3.
- [x] **S7** SDF text, shader linetypes and earcut hatches. Stroke and outline text, linetype shapes, hatch patterns and
      the side-by-side with DWG TrueView moved to Stage 4.
- [x] `apps/Mercator/{Mercator,Mercator.Library,Mercator.Tests}`, ports https 5021 and http 5022, database `Mercator`.
- [x] Nx: the `project.json` files, `@spark-apps/mercator`, and the root `package.json` `workspaces`. CI: `Mercator.Tests`
      joins "App suites", `@mintplayer/mercator-*` joins "Angular suites".
- [x] `libs/mercator/{core,render,snap,formats}` scaffolds with vitest.
- [x] Accounts (D15): `LocalCredentials.Full` plus the external providers.
- [x] The `Drawing` persistent object, its query page, row security, the model and security synchronized.
- [x] An empty editor route (`/d/:key`), plus the lab pages `/lab/render` and `/lab/snap`.

## Editor blocks, shared with Iconic (own PR, after #699 merges; D28)

- [ ] Server library from `ProjectService.cs:287-563`: attachments with magic-byte checks, quotas, snapshots, share
      tokens and Remix, report and takedown, behind an app interface.
- [ ] Client package from `editor-canvas.component.ts`: pointer path, pinch, pan, long press, loupe, over a viewport
      interface.
- [ ] Iconic adopts both; `ProjectServiceTests` and the route snapshot are unchanged and green.

## Stage 1: viewer (PR 2)

- [ ] Open DWG and DXF through ACadSharp (D9), with opaque round-tripping.
- [ ] Render every common entity type (PRD §6, Stage 1).
- [ ] Point symbols at overview scale. Seen on `/lab/render` (2026-11-29): at the whole drawing, 200k symbols of a fixed
      pixel size cover the view about 18 times over, and it reads as one solid field. Size them as AutoCAD's PDSIZE
      does (drawing units, or a share of the view), or shrink them to a dot below a density.
- [ ] Layers panel, navigation, named views, model space and layouts.
- [ ] Measuring tools and object snaps.
- [ ] CRS display and live coordinate readout (D20).
- [ ] Drawing list, upload, quotas, IndexedDB cache; only the owner opens a drawing (D26).
- [ ] S3 carry-over: the load time from IndexedDB (target under 5 s on desktop), and a 1M-entity replace under the
      100 MB limit (DWG/DXF converted on the server; a client-side replace sent gzip-compressed).
- [ ] D9's import repairs (header references, colour-book colours).
- [ ] Privacy policy, terms with a liability disclaimer, deletion of an account with its drawings (D26).
- [ ] Opt-in "this file didn't open right" report: consent, deleted after 30 days, admin only (Q13).
- [ ] Touch navigation and the loupe (D5).
- [ ] E2E host for Mercator with desktop, tablet and phone viewports.
- [ ] Deployment (D26): Dockerfile, compose, workflows, certificate; CLAUDE.md entry for production.

## Stage 2: 2D drafting (PR 3)

- [ ] **S5** touch CAD UX prototype; the owner decides.
- [ ] **S8** geometry robustness corpus.
- [ ] Drawing tools, including tangent arcs and the parallel line through a point.
- [ ] Modify tools.
- [ ] Grips, properties panel, quick select, match properties.
- [ ] Full object snaps, polar tracking, ortho, object-snap tracking, grid.
- [ ] Command registry (D30): task toolbar, command line with aliases and dynamic input, Ctrl+K palette, both
      selection orders.
- [ ] Undo and redo (D12).
- [ ] Nodes (D11): linked/free mode toggle, Alt override, Detach, Connect coincident vertices, Detach all.
- [ ] Save as operations, lease across one user's tabs and devices (D4), snapshots.
- [ ] DWG and DXF export, with D9's export workarounds; the DXF attribute fix (PRD §9 item 7) first.

## Stage 3: surveying and coordinates (PR 4; before annotation, grill Q10)

- [ ] **S9** research: Belgian deliverables, field formats, angle unit.
- [ ] **S11** constraint solver at CAD scale (needs #699 on master).
- [ ] Survey points, the points grid, renumbering, duplicate checks.
- [ ] Point styles and labels (number, code, Z), label placement.
- [ ] Field-data import (D22) and code tables with automatic linework.
- [ ] COGO tools (PRD §6, Stage 3).
- [ ] Helmert and affine transformations with residuals.
- [ ] Parcel division by area, area reports.
- [ ] CRS per drawing, re-projection, Lambert 72 ↔ 2008, TAW/hBG18 (D6, D20).
- [ ] S6 carry-over: NGI's published test points (1 cm horizontal and vertical) and hBG18 through geotiff.js.
- [ ] Grid and ground distances, angle units and bearings (D10).
- [ ] Node-aware COGO (D11) and parametric constraints (D19).

## Stage 4: styles, annotation and plotting (PR 5)

- [ ] Linetypes with symbols (`.lin`), hatch patterns (`.pat`).
- [ ] S7 carry-over: SHX/Hershey stroke text, TTF outlines (opentype.js), linetypes with shapes and text, hatch
      patterns, side by side with DWG TrueView.
- [ ] S3 carry-over: a viewer's latency on the live channel under 500 ms.
- [ ] Text styles (TTF/OTF/SHX), multiline text, dimensions and dimension styles, leaders.
- [ ] Tables and the coordinate table.
- [ ] Blocks with attributes, external references.
- [ ] Raster images and PDF underlays.
- [ ] Layouts, viewports, plot styles, title blocks, north arrow, scale bar, legend.
- [ ] PDF plot (D21), batch plot, SVG/PNG export.
- [ ] Sharing (D26): organisations with roles, share links with Remix, report and takedown, live viewers.

## Stage 5: Belgian deliverables and GIS (PR 6)

- [ ] GRB as-built template, export and validator (D24).
- [ ] Waltopo/PICC, UrbIS and precadastration exports, as S9 finds them.
- [ ] WMS/WMTS backgrounds.
- [ ] GRB, CadGIS and KLIP import.
- [ ] Shapefile, GeoPackage, GeoJSON and GML, with attribute tables (D23).
- [ ] Vector PDF import.

## Stage 6: terrain (PR 7)

- [ ] **S12** constrained Delaunay with breaklines.
- [ ] TIN, contours, spot heights.
- [ ] Profiles and cross sections.
- [ ] Volumes, slope analysis, 3D view.
- [ ] LandXML surface and DXF 3DFACE export.

## Stage 7: point clouds (PR 8)

- [ ] **S10** point-cloud pipeline and storage cost.
- [ ] LAS/LAZ/COPC/E57 import into a tiled store.
- [ ] Plan and 3D views, slices, sections, snapping to points.
- [ ] Ground filter, points to TIN.

## Stage 8: design (PR 9)

- [ ] Road design: alignments with clothoids, vertical profiles, templates, cross sections.
- [ ] Sewer design: manholes, pipes, gradients, profile drawing.
- [ ] Stake-out export to instruments.

## Stage 9: automation and more regions (PR 10)

- [ ] Scripting API in a sandboxed Worker, macro recorder, batch conversion (D27).
- [ ] Netherlands pack: RD New, NAP, RDNAPTRANS.
- [ ] Publish `@mintplayer/mercator-*` to npm (D7).
