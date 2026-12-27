# Mercator PCB: the follow-ups from the production demo (#876–#901) — PRD and plan

**Status (2026-12-18):** built, merged as #902 (`a730b4873`) and deployed; the hand checks are done but for I8 (§0). D1–D31 in §3,
where "owner" marks the owner's answers and the rest are Claude's, open to the owner's override.

- **Where it comes from:** the PCB unit (#851, `docs/mercator_pcb_PRD.md`) is merged in full (P0–P8, #864–#875). On
  2026-12-17 Claude demonstrated it on production, from a schematic to the board in 3D. Every problem and missing feature
  the demo met became one issue: #876–#901 (§2).
- **Investigation:** six read-only agents, one per area (Update from library, the packs' 3D models, the 3D view, the router
  and the board's tools, the library and parts, the editors' UI). Their causes, with file and line, are in §2. The main
  thread checked the central claims in the code; those are marked "checked".
- **Delivery (owner, 2026-12-17: "We'll now pick them all up in a single pull-request"):** one pull request,
  `feat/851-pcb-followups`, that closes all 26 issues. It starts with the spikes in §5, then the milestones in §6.

## 0. Resume here

- **NOW (2026-12-18):** #902 is merged and deployed, and the model mirror on production is filled (36 sampled models all
  answered 200). The hand checks are done, and what they found is fixed on `fix/851-pcb-hand-checks`. Only I8 is left, for the owner.
- **Checked by hand, right:** both transforms of a library model (S3, S4, by measurement); a copy that fetches its model, one whose
  model can't be had (it says so and takes the generated body), and one whose model is still being downloaded; #901's offer (Conn_01x04 lists the 1x04
  connectors in about 2 s; SW_DIP_x04 offers none, because KiCad's own filter `SW?DIP?x4*` matches none of its footprints).
- **Found and fixed by it:** the models endpoint answered without a sign-in (§8); the list of fitting footprints scrolled
  sideways on a long name.
- **Found and fixed too:** a copied component never knew its version (#903). It was stored, but the parts page read it from its
  query, and a query sends only the columns it draws (Spark's #264 G-Q4). So every copied component said "Copied before versions
  were kept", and none could say that a newer one exists. `GET /api/mercator/library/component-versions` now answers them.
  Symbols and footprints were right: they come from Mercator's own drawing list.
- **#895 was half fixed.** On a sheet the LED's designator and value touched, and were too big. A LibrePCB symbol's text height is its
  font's size, and we took it for the height of the capitals. On the two pictures of LibrePCB's symbol conventions the capitals are 0.7 of
  it, and 0.4 of it stays clear of the anchor. The converter now does the same. 48 of the 727 symbols with both texts hang them on one
  line like the LED. The parts page's preview had hidden it: it drew a text's height as a font size, so KiCad's texts were too small
  there; it now draws the capitals as high as a sheet does.
  - The packs change with it, so a copy of such a symbol made before says that the library has a newer version (#903), rightly.
- **Checked by hand since, right (2026-12-18):**
  - #895 on a sheet, with the corrected text; and #903's notice and update, on the LED copied before the correction.
  - A copied connector in BOARD3D: its library model stands on its pads, beside the LED's generated body.
  - D9: an autorouted track reads as a faint ridge under green, matte black and white. White silkscreen on a white mask is nearly
    invisible, as on a real board.
  - #889: in the footprint editor, Hidden takes away that layer alone, Snap and Frozen change nothing on screen, and Edit brings back the
    same picture to the byte. A line drawn in between stays.
- **Still to check by hand, by the owner:** I8 from #851 (`kicad-cli`, a Gerber viewer, real EAGLE and EasyEDA files).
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

**#878's cause, as S1 found it (2026-12-17; the investigation's three causes below were partly wrong, kept for the record):** the
board's sync ran, and threw nothing. It read an empty netlist. `stateDecoder` (`worker/pcb-followers.ts`) decodes the gates the
command changes from the command's own records, and the records they refer to come along (`withReferredRecords`), the new symbol
block's record among them. `detached` (`libs/mercator/cad/src/records.ts:494`) resolves a reference among the given records to its
own copy. But no record lists a block's entities (`records.ts:957`, cad D33): each entity holds its place instead. So the gates
stood on an empty copy of their block, with no pins, and the netlist had no pins on them. The sync then wrote `design.nets = []` and
every pad's net 0. The evidence fits every symptom:
- ZONE offered "No net" only: it lists `design.nets` (`pcb-probe.ts:190`, the zone dialog's `facts.nets`).
- Freeze showed "8 waiting": the board's state, read afterwards from the document's real blocks, found the nets again.
- Unfreezing gave the nets new ids: no pad held an old id any more, and `design.nets` had no names to match.
- Tracks and the zone kept the old ids: nothing remaps copper, so DRC found shorts between a dead id and a real net, and the zone on
  a dead net filled nothing.

A second cause shows only with D3's redefinition. A block whose record is put again makes the builder open the document anew from
its records (`libs/mercator/render/src/cell-scenes.ts:271-275`), and the reopened header is the head's: the design as it was. So the
follower read the old components. The update op now puts its refreshed design back on the open document (`pcb-modify.ts`), as every
other op changes it in place ahead of its command.

**#878's three causes, as the investigation first read them:**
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
- **D10 (owner, grill Q6, 2026-12-17: "A + C", the dock first) (#900): the dock maximises, and the 3D view goes full
  screen.**
  - **A maximise in the dock itself**, filed as MintPlayer/mintplayer-ng-bootstrap#507 (the dock is
    `@mintplayer/ui-core/dock`, 1.20.0, from that repository; it is changed there, not from here). The owner: "we'll do
    that first", so this pull request bumps ui-core to the release with #507 and closes #900 itself.
  - **Scope: every pane (grill Q10, 2026-12-17; the owner: "I'll let them all be maximized").** Docked documents (the
    main region), docked tool windows and floating windows all maximise; never toolbars or an auto-hidden slide-out. The
    gesture works wherever the user put the pane, so it never seems to break at random.
    - **The caption button is opt-in (D of the scope question):** a double-click on the caption or tab, the context menu
      and Shift+Alt+Enter work on every pane that allows it; the button appears where the app asks for it
      (`maximizeButton: true`). Mercator asks for it on the **3D view only**, which keeps a third button off the small
      palettes (Draw, Modify, Layers).
    - **Not on the drawing (found reviewing mintplayer-ng-bootstrap#508, which implements #507):** the dock never
      maximises a stack that is the whole docked tree (its D5, `dockStackCanMaximize`), and on a wide screen Mercator's
      tool windows float by default (`tool-windows.ts`, `defaultWindows`), so the drawing is the whole tree and there is
      nothing for it to take. A docked maximise also leaves floating windows where they are.
    - **The 3D view stays a floating tool window** (`tool-windows.ts:125`), as P7 made it.
    - Briefly decided as "the main region only" with the 3D view moved to a document pane (the owner had said "I was
      gonna pick A, but I'll let you decide"); the owner's "I'll let them all be maximized" replaced that the same hour,
      and #507 has both comments.
  - **Full screen** for the 3D view, through the browser's Fullscreen API (Esc returns); the button hides itself where
    the API is missing (iPhone Safari offers it for video only).
  - **Fit gets another icon:** Zoom Extents uses Bootstrap's `arrows-fullscreen` (`editor/tool-icons.ts:247`), the 3D
    window's Fit button with it, and in the demo it read as a maximise.
  - **Why (the owner asked):** only the 3D window needs to be big; it opens at a list window's size (`LIST_WINDOW`,
    `tool-windows.ts:313-316`), and making it big took dragging two corners, after which it covered the toolbar. Nothing
    in Mercator maximises, hides all tool windows or goes full screen today.
- **D11 (owner, grill Q1, 2026-12-17: a copy, never a link) (#876): LibrePCB's models ship with the packs, and a copied
  footprint gets its own copy of its model.** The reader keeps each footprint's model (id, name, and the footprint's
  offset, rotation and scale). The pack build copies the model files beside the packs (content-addressed, served
  compressed like the packs). "Copy to my parts" copies the model as a file of the user's footprint drawing and sets its
  BODY3D, so a copied part needs nothing from the pack afterwards and the viewer stays as it is. D20 of #851 is amended:
  LibrePCB is the first source (CC0, already downloaded, 36.5 MB). KiCad's come too, through the mirror (D29, D31);
  "beside the packs" became "in the mirror" (D29).
  - **Why a copy (the owner's case):** "when userA shares a pcb design with userB, userB decides to fork/copy it to his
    account, personA modifies the component (footprint/3d model/schema symbol), personB should probably initially keep his
    own footprint/3D model/schema symbol, and perhaps just get a notification that asks whether he wants to update his
    symbols accordingly. Sharing is not yet in scope, not by a long shot. But if we make the wrong decision here, we'll
    never be able to provide such a feature." A link would make every copy follow its origin at once and unasked.
  - **Evidence:** PLACE takes components of the user's own library only (`ComponentSource.libraryId`, `pcb-place.ts:148`),
    so a pack part is always copied first; the body points to a file of the footprint drawing.
- **D28 (owner, grill Q1, 2026-12-17: A2 and an issue for it, #903): every copy remembers its origin's version, and My
  parts offers the origin's newer version.**
  - **The stamp:** a copied symbol, footprint (with its model) and component record their origin and a content hash of
    the origin at copy time. Today a copy records only which part (`upstream`, `source/library:name`,
    `pcb-parts-library.service.ts:126-162`, `DrawingService.cs:434`), not which version, and packs keep no history: the
    version is the one thing that can't be added later.
  - **The notification, now:** when a new pack build changes a copied part, My parts says so ("LibrePCB has a newer
    version of 3 of your parts") and offers the update; nothing changes until the user says so.
  - **The update** reuses Update from library's path one level up (pack → my parts, as PCBUPDATE is my parts → design),
    which D1–D3 make keep names and nets.
  - **Ready for sharing (#849):** a fork's origin is another user's drawing; the origin reference takes "drawing `<id>`"
    beside `source/library:name` without changing shape.
  - **The hash is of the converted part**, so a fix of a reader (e.g. #895) also reaches the users who copied the part,
    as a newer version. Copies made before have no stamp: "version unknown" (no backward compatibility for Mercator's
    data).
- **D29 (owner, grill Q2 and Q3, 2026-12-17): the libraries' 3D models live in a mirror on a volume, downloaded once.**
  - **The owner's three options:** (1) "Not in the docker-image since that would make the docker-image massively large";
    (2) not "downloading them at runtime, even once on each reboot", which "slows down the container massively" and
    "increase[s] the network traffic on each reboot"; (3) "Downloading them at runtime/boot, one single time, and perhaps
    incremental, and storing them in a docker volume mapped folder": a single download, persisted between reboots,
    checked. Then: "either in a docker volume or in the ravendb database". Q3's answer: **a volume (A)**.
  - **Why not RavenDB:** the mirror is a cache that can always be downloaded again, not user data. On production the
    shared RavenDB's volumes already take 101.9 GB, and its storage and backups would grow by gigabytes for nothing.
    What a user copies still goes into their own drawing through `IFileStore` (D11, D28).
  - **Like the `tiles` cache** (`TileStore`, `/var/lib/mercator/tiles`): rebuildable, served as static files, with a disk
    guard that stops downloading when the disk is low and says so.
  - **Where (production, measured 2026-12-17):** the root disk has 22 GB free of 150 GB (85 % used). The attached 10 GB
    Hetzner volume `/mnt/HC_Volume_105198417` is empty and unused (only `lost+found` from March 2026; mounted by
    `/etc/fstab`, mounted by no container, named by no compose file, script or cron job; the owner: "I think so"). The
    mirror goes there. A Hetzner volume grows on its own without rescaling the server, so the grandfathered CPX32 rate is
    kept; S4 measures KiCad's models before the volume is sized.
  - **Checked:** the pins are content hashes, so every download is verified; a changed pin fetches only what changed.
  - **The mirror holds the 3D models only, LibrePCB's and KiCad's (owner, grill Q4: A).** The packs stay in the image
    (592 MB on production, of which the packs are 22 MB, `/app/packs`), built and checked in the Docker `packs` stage, so
    a broken pin or reader fails the build, never production, and the running container converts nothing. One path for
    every model; D11's "model files beside the packs" becomes "in the mirror".
  - **When it fetches (owner, grill Q5: C):** LibrePCB's models **eagerly**, in the background at first boot (36.5 MB),
    checked complete against the pins, so the main library never depends on GitHub at copy time. KiCad's **lazily**: a
    model is fetched the first time anyone copies a part that names it, then kept for every later copy, so the volume holds
    what users use, not several GB nobody copies. If gitlab.com can't be reached then, the part is copied with the
    generated body and the model is added when it can be fetched (D28's stamp). Only STEP files: the 3D view reads STEP,
    and KiCad's WRL files are its own render format.
  - **One `pins.txt` ties them:** after a deploy that changes a pin, the packs may name models the mirror has not
    fetched yet. A copy then waits for its model or says "the 3D model is still being downloaded", never copies without
    it silently; D28's stamp lets the model be added later.
  - **As built (#876, 2026-12-17).**
    - **The pack build** writes `models.json.gz` beside the packs (`PackModels.cs`): `kicadCommit`, `kicadRaw`, the LibrePCB
      `archives` (id, url, the pin's content hash) and every `models` entry (`id`, `source`, `archive`, `path`, `size`,
      `eager`). A footprint's `model.sha256` is the entry's `id`: LibrePCB's, the SHA-256 of the file; KiCad's, the file's git
      blob id at the commit of tag 10.0.9 of kicad-packages3D (`706ebf83…`), read from GitLab's tree API (one request per
      `*.3dshapes` folder, cached in the archive cache). **Why the blob id:** a lazily fetched file must be verified, and the
      commit pins every blob in it, so no manifest of hashes is committed (it would be some 3,000 lines that change with
      each pin). The build fails on a LibrePCB model its archive lacks; a KiCad model that kicad-packages3D lacks is left off its
      footprint and listed in `report.json` (`modelsMissing`), because that is upstream's to fix.
    - **The mirror** (`ModelMirror`, `ModelStore`, `Services/ModelMirror.cs`) is configured by `Mercator:Models` (`Root`,
      `MinFreeBytes` 1 GB, `Eager`, `RetryAfter`). A file is stored as `{Root}/{id}.step` after its hash matched; LibrePCB's
      archives are checked with the pack build's content hash. A missing, unset or read-only `Root` switches the mirror off
      with a log line.
    - **The endpoint** `GET /api/mercator/models/{id}`: 200 the file (immutable); **202** `{"state":"downloading"}` with
      `Retry-After: 5` (the first request of a KiCad model starts its fetch); **503** `{"state":"unavailable"}`; **404** an id the
      packs do not name. "Copy to my parts" waits on 202 (`app.pcbModelDownloading`) and copies with the generated body on 503
      (`app.pcbModelUnavailable`, as `CopyOutcome.notice`).
  - **One-time server step (for the owner; nothing here was done on the server).** The compose file binds
    `/mnt/HC_Volume_105198417/mercator-models` to `/var/lib/mercator/models`. Before the first deploy that carries it, on the
    host: `mkdir -p /mnt/HC_Volume_105198417/mercator-models` and `chown 1654:1654` on it (1654 is the `app` user of the .NET
    images; `docker run --rm mcr.microsoft.com/dotnet/aspnet:11.0 id app` confirms it). Without it Docker creates the folder as
    root, the container cannot write to it, and the mirror stays off (the log says so) while everything else works.
- **D12 (#877): the wizard's footprints get generated bodies.** D20 of #851 already says so ("Our own gap parts get
  generated 3D bodies"). The wizard stores its family and dimensions on the footprint; BOARD3D builds the body from them:
  a chip with its end terminals, SOT, SOD and SOIC with gull-wing leads, QFN with its pads, a THT LED with dome and legs,
  a pin header with its pins. No file, nothing to download.
- **D13 (#887): a placeholder without a value prints nothing.** An unknown or empty field renders empty, on the sheet, the
  silkscreen and every output. LibrePCB's `{{MPN or DEVICE}}` keeps all its names and takes the first one with a value.
  The BOM's Comment is the value, else the MPN, else the component's name (JLCPCB's Comment is the value).
- **D14 (#897): Copy to my parts copies the variant the user wants**, through the package catalogue (D30): a component is
  a function plus one package, and the copy brings the land pattern chosen, not every variant. The copies run batched,
  not one at a time.
  - **Why 45:** a LibrePCB *component* ("LED") is generic; the parts a user picks are its *devices* ("LED 5mm red,
    vertical"), each with one package. The reader merges every device of a component into one pack component and adds
    each device's package footprints as choices (`librepcb.pg:1287-1329`, `addChoices` `:1129`). LED packages are per
    colour, because the model's colour sits in the package. In LibrePCB Base, 96 components have 129 devices (most
    one; "Capacitor Unipolar" 32, "Resistor" 14).
  - A LibrePCB device becomes a variant of its package's row, under its own name, which is also the `{{DEVICE}}`
    fallback of `{{MPN or DEVICE}}` (D13) and keeps its package's model colour (D11).
- **D30 (owner, grill Q7, 2026-12-17: A; #904): the parts page is a package catalogue, merged across the libraries.**
  - **The owner:** "Can we not merge part-packages, footprints and symbols from several libraries? When the user searches
    for 0805 or 0402, he only wants to see a single item."
  - **One row per package**, e.g. "0805 (2012 metric)", which opens to its land patterns: per kind (resistor, capacitor,
    inductor, diode, LED, fuse; their pads differ slightly), per source (LibrePCB, KiCad, the wizard) and per variant
    (nominal, hand-solder, density level), one preferred by default. Symbols merge by function (one "Resistor", IEC or
    ANSI style); a component is a function plus a package.
  - **The merge key comes from systematic names, for the standard families only:** chip sizes 01005–2512, SOD, SOT,
    SOIC/SSOP/TSSOP, QFP/QFN, DIP, TO, pin headers. A parser per source reads KiCad's names (`R_0805_2012Metric`,
    `SOT-23-3`, `SOIC-8_3.9x4.9mm_P1.27mm`) and LibrePCB's IPC-7351 names (`RESC2012X…`) into one key, imperial and
    metric resolved. A name it can't parse with certainty stays a row of its own. Not by geometry (KiCad's and
    LibrePCB's 0805 pads differ by hundredths of a millimetre, so real equivalents would not merge), not by a hand-kept
    table (maintenance on every pin bump).
  - **Evidence (production pack index, 71,640 entries, 2026-12-17):** "0805" matches 35 rows (18 KiCad footprints, 7
    LibrePCB footprints, 5 KiCad symbols, 5 KiCad components); "0402" matches 69, among them KiCad's
    `C_01005_0402Metric`, the *metric* 0402 (imperial 01005, four times smaller): the case a careless parser gets wrong.
  - **Safety:** the parser is tested against every footprint name in the pinned packs; imperial/metric pairs never meet.
    Each variant keeps its own source, licence and origin stamp (D28).
  - **The source catalogues stay (owner, after Q7):** "Maybe we could still ship several catalogs: kicad, ..., ..., and
    then the unified catalog (which is the default). Then the user can still select the correct one if the merge turns up
    an error." The parts page has a selector, **Unified** (default) · **KiCad** · **LibrePCB**; a source view shows its raw
    rows as today. The unified catalogue is a view over the same index entries, not a second copy, so this costs a
    selector. A copy from either view is the same copy with the same origin stamp (the stamp names the raw item). It is
    the escape hatch for a wrong merge, for whoever knows KiCad's names, and the parser's check while it is built; it
    helps only who notices, so the parser stays strict.
- **D33 (found while checking D32, 2026-12-25): a copied schematic part is a part of its own.** COPY, ARRAY, Paste, Duplicate and a copied sheet
  give it a new part id and the next free designator (`worker/part-copies.ts`). The gates of one part that are copied together stay one part.
  A part that was cut and pasted in the same design keeps both.
  - **Before:** the copy of C1 was C1 with the same id. The netlist reads an id as one part, so it joined the wires of both, the board got one
    footprint for the two, and the check could not see it.
  - **Not corrected in stored designs:** which of two symbols was meant as the copy can't be told, and a new id would change nets the user has
    routed. Deleting the copy and copying again gives it its own.
- **D32 (owner, 2026-12-25: "users should be able to just wire up the components without bumping into this kind of issues"): what an edit
  moves on a schematic sheet lands on the 1.27 mm grid, and WIRE reaches a pin that is off it.** It extends D10 of
  `mercator_pcb_PRD.md` (pins always snap to the schematic grid), which held only while a part was placed.
  - **Moving:** MOVE, COPY, ROTATE, MIRROR, ALIGN, ARRAY, STRETCH, the grips, the Properties window, Paste, Paste special and Duplicate put
    a part, wire, label, junction, flag or symbol on the grid by its connection points, whatever SNAP (F9) says
    (`settleOnGrid`, `worker/sheet-grid.ts`). Texts and other drawing on a sheet stay free, and so does everything on a board.
  - **Nothing comes loose:** an item that already joins something off the grid stays there. A whole imported sheet can be off the grid.
  - **Wiring:** WIRE, BUS, LABEL, GLABEL, HLABEL, POWER, NC and JUNCTION go to a pin off the grid when it is nearer than the grid's own
    point, with object snap or without it (`nearestJoint`). That covers what the grid can't take: a part turned by 30°, a symbol drawn off it,
    an imported sheet.
  - **Refused:** a wider join tolerance in the netlist (as in #942, it would join what is apart), and rounding every command on a sheet (it would
    pull a board connection symbol off the wires of an imported sheet).
- **D31 (owner, grill Q8, 2026-12-17: B): a merged row offers KiCad first**, then LibrePCB, then the wizard. KiCad is the
  largest library and the one people know. Within the row, the kind follows the context (a resistor symbol chosen →
  the resistor land pattern).
  - **The consequence for models (owner, grill Q9: A):** KiCad's are fetched on first use (D29), so the default part's
    model would depend on gitlab.com exactly when someone first tries it. So the mirror fetches the models of the
    standard families' KiCad footprints (below) **eagerly** at first boot, like LibrePCB's; the other 11,585 KiCad
    footprints stay lazy. Estimated at a few hundred MB, one time (chip and SOT models of 20–150 KB, QFN/QFP and long
    headers up to 1–2 MB); S4 measures it first, and above about 1 GB it falls back to the merged rows' defaults only,
    reported in S4 rather than asked again.
  - **Counted (production pack index):** of 15,226 KiCad footprints, the standard families' libraries hold 3,641
    (3,546 without the hand-solder and pad variants, which share their nominal's model): DFN/QFN 764, inductors 694,
    SO 403, DIP 281, 2.54 mm headers and sockets 278 each, TO/SOT THT 237, TO/SOT SMD 128, fuses 123, capacitors 103,
    QFP 102, LEDs 100, diodes 83, resistors 67.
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

The first list, as written before the grill; the grill (§4.1, its own numbering) answered every one.

| # | Question | Recommendation |
|---|---|---|
| Q1 | **KiCad's 3D models too, or LibrePCB's only?** | **Answered (grill Q2–Q5): both, through a mirror on a volume** (D29): LibrePCB's eagerly, KiCad's on first use, STEP only. (A LibrePCB model can't stand in for a KiCad footprint: a model is placed against its own library's footprint.) |
| Q2 | **Does a copied footprint get its own copy of the model, or refer to the pack's?** | **Answered (grill Q1): a copy, with a version stamp and the pack notification now** (D11, D28, #903). |
| Q3 | **Maximise the 3D window: in the dock (`@mintplayer/ui-core`, every tool window gets it) or in the 3D panel only?** | **Answered (grill Q6): in the dock, first (mintplayer-ng-bootstrap#507), plus full screen** (D10). |
| Q4 | **Copy to my parts: the one footprint shown, or let the user pick several?** | **Answered (grill Q7): through a package catalogue merged across the libraries** (D14, D30, #904). |
| Q5 | **The sidebar fix (#899) goes into ng-spark in this pull request?** It is in a published package, not in Mercator. | **Answered by the owner's standing rule** ("one pull request per task, including fixes found along the way"): yes. ng-spark is in this repository (`libs/node_packages/ng-spark`); its release follows from the merge, as a minor. |

### 4.1 Grill (2026-12-17)

| # | Question | Answer | Decision |
|---|---|---|---|
| Q1 | Where does a library part's 3D model live once the user has it: a copy, a link, or both? | A copy (the owner's case: a fork keeps its own parts and is told of the origin's changes); then A2: a version stamp on every copy **and** the pack notification now, with an issue (#903) | D11, D28 |
| Q2 | KiCad's models: none, fetched at copy time, or shipped? | None of those: a mirror, downloaded once, persisted, checked, incremental; "either in a docker volume or in the ravendb database" | D29 |
| Q3 | The mirror on a volume or in RavenDB? | A volume (the empty, unused 10 GB Hetzner volume; "I think so") | D29 |
| Q4 | Models only in the mirror, or the packs too? | Models only; the packs stay in the image | D29 |
| Q5 | When does the mirror fetch: eagerly, lazily, or mixed? | Mixed: LibrePCB eagerly, KiCad lazily | D29 |
| Q6 | How does the 3D window get big? | "A + C": a maximise in the dock (mintplayer-ng-bootstrap#507, done first) and full screen | D10 |
| Q7 | What is a part on the parts page? | Not per device: "merge part-packages, footprints and symbols from several libraries" into a package catalogue, keyed by systematic names (A); and keep the source catalogues beside the unified one | D14, D30 |
| Q8 | Which source does a merged row offer first? | KiCad (B) | D31 |
| Q9 | Are KiCad's standard families' models fetched up front? | Yes (A); above about 1 GB only the rows' defaults | D31 |
| Q10 | Where can a pane be maximised (the question #507's own grill asked too)? | "I'll let them all be maximized": **every pane**, with the caption button opt-in (Mercator: the 3D view and the drawing); the 3D view stays a floating tool window. Recorded on #507 | D10 |

## 5. Spikes

Each spike answers one question, records the answer here with its evidence, and leaves a test where it can.

- **S1 (#878, #879): Update from library, reproduced.** A failing worker spec (`pcb-followers.spec.ts`): a routed board with
  a zone, a library update of its components. Answers: does `boardFollowers` throw, or does the second header write
  overwrite the first? Can a block be redefined in place in one undoable command with its inserts live? Which entities
  carry `net`, and are zone fills stored or derived?
  - **Done (2026-12-17), by reading the code paths:** a worker spec needs a live document, cells and the edit layer, so a stub
    host would test the stubs. The reproduction is the E2E of M7 instead.
  - **Neither a throw nor the second header write.** The follower decoded the new symbols without their entities (§2.2, the
    cause). Both header writes hold the same design object, changed in place, so the second only adds the nets.
  - **A block can be redefined in place:** `blockReplaceCommand` (`libs/mercator/cad/src/style-records.ts:214`), which the
    symbols' Update from library uses, keeps the record's and the BLOCK's handles and puts new shapes. The worker draws every
    insert of it again (`worker/definition-change.ts`).
  - **Copper:** `PcbShape.net` (`pcb.pg:125-127`) on a track (polyline), a via, a pour (hatch) and a copper shape, all in model
    space. Fills are derived: the page fills each zone (`boardWithFills`).
- **S2 (#885): pours in 3D, reproduced.** A unit test that builds `board3d` from a fab board with a full-board pour and
  many clearance holes, counting the pieces and triangles that reach the mesh. Answers: where the pour is lost.
  - **Done (M3, written without running code; the owner's final run is the proof):** `board-3d.test.ts` "keeps a full-board
    pour with many clearance holes, down to its triangles" feeds a 48 x 38 mm pour with 130 round holes through
    `holeFreePieces` (`pours.ts:266`), `board3d` (`board-3d.ts` regions union) and `flatPolygon` (`view3d/src/mesh.ts`, earcut),
    and compares the area of the pieces and of the triangles with the pour's. If a stage drops the pour, that test names it.
  - **Reading found no loss in the geometry:** the strips abut along their cuts, the non-zero union merges them, and
    `collect` keeps every hole. What reading did find is why a pour that does reach the mesh is invisible: covered copper
    was a 30 % tint of the mask colour, 0.012 mm under a 0.9-alpha mask (`Z_COVERED` 0.018, `Z_MASK` 0.03), so a pour (always
    under the mask) was close to indistinguishable from the bare mask. That is #886's cause too, and D9's colours and mask
    alpha (over copper 0.6) are the fix for what the eye sees. If the test fails, the failing stage is the cause: record it here.
- **S3 (#876): the models in the packs.** Measure LibrePCB's models across every pinned library (Base, Connectors, the
  vendor libraries): count, size, compressed size, how many footprints name one. Confirm the footprint's model transform
  against BOARD3D (the demo's turned SOT-23 and SOD-123 were our footprints, not LibrePCB's).
  - **Done (2026-12-17, measured on the 39 pinned libraries).** 1,317 STEP models for 1,413 packages: 87.6 MB raw, 15.6 MB
    zipped (LibrePCB Base 746 models, 36.5 MB; Connectors 474, 40.3 MB). A `package.lp` lists `(3d_model <uuid> (name ...))`; each
    footprint has `(3d_position x y z)`, `(3d_rotation x y z)` (mm and degrees) and `(3d_model <uuid>)`; the file is
    `pkg/<package uuid>/<model uuid>.step`. So the reader keeps the path and the placement, and the pack build, which has the
    archive, fills the file's SHA-256 (`PackModel.sha256`). The footprint's position and rotation go into BODY3D as they are
    (LibrePCB's axes are the footprint's: y up, z up from the board).
  - **Checked by measurement (2026-12-18).** With the app's STEP reader and BOARD3D's matrix, the models of 16 through-hole
    and 16 SMD footprints spread over the libraries sit on their footprints: every lead below the board comes out through a
    hole, every SMD part stands on its pads, centred to 0.01 mm. **The order of the rotations does not matter today:** every
    LibrePCB model that ships is at position 0 and rotation 0. The archives hold four packages with another placement (GCT
    USB4105, Lolin D1 mini, Pulse J30xxG21DNL at `90 0 90`, CUI PJ-037B[H]), and none of them ships a model file. If a later
    pin brings one turned about two axes, the order needs LibrePCB's own rendering to compare with.
- **S4 (#876, D29, D31): KiCad's models for the mirror.** The size of the STEP files the standard families' 3,641
  footprints name (the eager set; above about 1 GB, only the merged rows' defaults), how the mirror fetches one file at
  the pinned commit and checks it, and the `(model ...)` transform in KiCad's axes, checked on a rendered part.
  - **Done (2026-12-17); the size.** Method: the 16 standard-family footprint libraries of the pinned footprints archive
    (Resistor_SMD, Capacitor_SMD, Inductor_SMD/THT, LED_SMD/THT, Diode_SMD, Fuse, Package_DFN_QFN/SO/DIP/QFP/TO_SOT_SMD/TO_SOT_THT,
    Connector_PinHeader/PinSocket_2.54mm: 4,021 footprint files, which is more than D31's 3,641 because that count was from the index
    after the reader's skips) name **3,433 distinct STEP files** (KiCad 10's footprints name `.step` themselves). A HEAD request of each at
    commit `706ebf83…` of kicad-packages3D (tag 10.0.9) gave `Content-Length`, no download. **2,297 exist: 941.7 MB** (median
    134 KB, largest 8.7 MB, three above 5 MB). **1,131 do not exist in kicad-packages3D at that tag** (Diode_SMD's `D_0402_1005Metric`,
    318 of Package_DFN_QFN, 145 of Package_TO_SOT_THT, 161 of Inductor_SMD, and so on: the footprints name a model that repository does not
    have), and five more answered no at the second try. So the whole standard set is **under 1 GB (about 0.94 GB, plus LibrePCB's
    88 MB, 1.03 GB with it)**, and D31's fallback to the merged rows' defaults is **not needed**: the eager set stays the standard
    families. The pack build leaves a missing model off its footprint and lists it (`modelsMissing`), which makes the footprint a
    copy with the generated body (#877), not a broken one. A 10 GB volume holds it with room; the mirror's floor is 1 GB free.
  - **The fetch and the check:** `GET https://gitlab.com/kicad/libraries/kicad-packages3D/-/raw/<commit>/<path>`, checked against the
    git blob id (`SHA-1("blob <length>\0" + bytes)`) that GitLab's tree API lists at that commit (`PackModels`, `ModelMirror.GitBlobId`).
  - **The transform:** KiCad's viewer places a model by T(offset)·Rz·Ry·Rx·S with its angles negated; `kicad.pg` (`kcModelOf`) therefore
    takes the offset (mm) as it is, negates the angles and keeps the scale 1 (the STEP is in mm; the WRL's `scale` is not its).
  - **Checked by measurement (2026-12-18): the sign is right.** Only 83 footprints turn their model, all DIP switches
    (Button_Switch_SMD and _THT), all by 90° about z; two more shift it. On 12 of the turned through-hole ones 100% of the leads
    come out through the holes and every hole is used; with the other sign 4–50% do. The SMD switches are symmetric, so they
    can't tell the signs apart, but the same line reads them. The two shifted ones and 28 unturned ones fit too.
- **S5 (#882): a via into a pour.** Where the router may place it (beside the pad, inside the fill, clear of the rest), and
  how the fill's thermal relief and clearance treat it.
  - **Done (2026-12-17), by reading.** The router (`autoroute.pg`) knows pads, tracks and vias, and no pour: a connection is
    two pad ids (`buildConnections`, :608). So the pour stays outside the router. The worker picks the via's spot and hands it
    to the router as a round pad on every layer of the via's size, which also keeps the other nets clear of it.
  - **The spot:** rings round the pad from its reach plus the clearance plus the via's radius, a quarter millimetre apart, up
    to 6 mm, 16 angles each. The via's disc lies wholly in the pour's fill (inside the outline, outside its holes, off every
    edge by the radius), and it keeps the clearance to the other nets' pads, tracks and vias on every layer.
  - **The fill:** the disc stands in copper of its own net, so the next fill counts the via as same-net copper. It joins it by
    the pour's own connection rule (thermal or solid, `sameNetCopper` in `pours.ts`), and the island test keeps the piece. The
    spot needs no clearance to the fill it stands in.
  - **Lines no via can serve** (no room in the fill, no pad at the end) are counted in AUTOROUTE's total, so "8 of 9" shows them.
- **S6 (#900): not needed.** The dock gets its own maximise (mintplayer-ng-bootstrap#507, D10); the 1.20.0 dock has
  none (no maximise or full screen in its declarations or README).
- **S7 (#895): LibrePCB's LED, converted.** Convert the LED symbol and compare each text's place with LibrePCB's own
  drawing of it.
  - **Found by reading (M5, 2026-12-17), not by running: the branch's generated twins do not build.** `polyglot-generate`
    stops on `autoroute.pg:1698` (`polylineLength` is in `meander.pg`, which `autoroute.pg` does not import) and on
    `drc.pg:686` (`naturalKey`, `orderByKeys` undeclared), both from other work on this branch; the LED was not converted
    by the reader itself, so the finding rests on the archive's file and the code.
  - **The two texts are right.** LibrePCB Base's LED (`sym/cb442e56-0ec7-4486-8c43-7bdfa9b47d9a`, read from the pinned
    archive with `unzip -p`) has `{{NAME}}` `(align left bottom) (position 1.7 0.0) (rotation 0.0)` and `{{VALUE}}`
    `(align left top)` at the same point, 0.43 mm clear of the diode's right corner (1.27). `lpAlign` (left and bottom
    -1, right and top +1), the y sense (LibrePCB's y is up, as the pack's), the rotation (counter-clockwise degrees to
    radians) and the DXF mapping (`alignY` -1/0/1 to bottom/middle/top, `design-drawing.ts`, `pack-drawing.ts`) all agree
    with LibrePCB's own rules, so the name stands above the line and the value hangs below it, right of the body.
  - **What does lie over the diode is the pin names.** Each LED pin has `(name_position 2.54 0.0)`, which LibrePCB measures
    along the pin from its free end: the middle of the body. LibrePCB draws it only when the component's gate says so, and the
    LED's gate says `(pin ... (text none))` (`cmp/...`, gate 80e56299...). The reader ignored `(text ...)` and left every
    pin's `showName` on, so "C" and "A" were drawn inside the diode, beside the designator and the value.
  - **Fix (D27):** the reader's pins start with `showName` off (`pinsByUuid` on `LpSymbol`), and a gate pin with
    `(text pin_name)` or `(text component_signal)` turns it on. Test: a hand-written LED-shaped symbol and its two gates
    (`librepcb.test.ts`, "where a symbol's texts and pin names sit").
- **S8 (#901): footprint filters.** How many KiCad symbols name no footprint, and how often their `ki_fp_filters` with the
  pin count give a short, right list.
  - **Measured (M5, 2026-12-17)** on the built pack set (356 KiCad libraries, 22,937 components, 15,226 footprints) and the
    pinned symbol archive (`ki_fp_filters` and `Footprint` read from the files, through `extends`); the script is not committed
    (KiCad's files are CC-BY-SA), and the globs are matched as `footprint-filters.ts` does:
    - 4,704 components (20.5%) name no footprint; 4,641 of them have pins (the rest are power flags and the like).
    - 3,525 of those 4,641 (76%) have `ki_fp_filters`; 1,116 have none and offer nothing.
    - With the pin count as well, the 3,525 give: no footprint 727 (21%), exactly one 147 (4%), two to twenty 1,981 (56%), more
      than twenty 670 (19%). The median list has 7 footprints, the 90th percentile 42, the longest 890.
    - **Reading:** the filters plus the pin count give a list a user can choose from for 60% of the filtered symbols (1 to 20),
      and for the large lists (`DIP?24*` with 24 pins: 23 footprints, all DIP-24 widths) the choice is the package's width.
      The empty lists are mostly symbols whose pin count differs from the package (4xxx `DIP?14*` with 12 pins: the supply pins
      are unplaced in the symbol), so D15 lists them without the pin count as a second step: **proposal for the owner**, if
      no footprint fits, offer the matches with any pin count and mark them as not fitting. Not built.
- **S9 (#889): the footprint editor's redraw.** Reproduce it in the browser and find which mode change drops the tiles.
  - **Found by reading (M6, 2026-12-17), not yet in the browser; the hypothesis is half right.**
    - Refuted, for the drawing: the baked tiles and the edit layer are both built with `layers: 'all'` (`view.worker.ts:594`,
      `:2242`), so every layer's primitives are in them, each carrying its layer index. Whether a layer draws is the layer
      texture (`renderer.setLayers`, `renderer.ts:410`), which the worker re-posts on any layer put (`noteLayers`,
      `view.worker.ts:2807`, message `layers`, handled at `drawing-viewer.component.ts:6318`). A mode change moves no entity between
      tiles and edit layer, so no tile needs rebuilding to be drawn.
    - Confirmed, for the rest: `setLayerMode` passed no owners to `applyEdit`, so `postEdited` posted no `layers` for any owner and
      the page kept the edit layer's tiles **and snaps** (`snaps.setEdits`) it had built before the change. Snap geometry follows the
      layer's state, so the page's copy of the session's own shapes went stale on exactly the layer that changed.
    - Fix (D26): `setLayerMode` now passes the owners that hold an entity on that layer (`ownersOnLayer`, `layer-mode-edit.ts`), so
      their edit layers and snaps are rebuilt and posted with the change. Left for the hand check: whether this alone cures the
      reported blank footprint editor; if not, the page's `layers` handler (`sessionModes`) is the next place to look.

## 6. Milestones (one pull request)

- **M1, Update from library (#878, #879, #880):** S1; D1–D4. Tests: the worker spec from S1 passes; a `pcb-board-sync`
  test keeps net ids and remaps copper; DRC wording tests.
- **M2, the router and the board's tools (#882, #893, #884, #881, #894, #892):** S5; D5–D7, D19–D21. Tests: autoroute with
  a pour on the other layer routes every connection; pull-tight keeps clearances; RIPUP all / net / picked; Quick select
  finds tracks, vias, zones.
- **M3, the 3D view (#885, #886, #900):** S2; D8–D10. The maximise waits for the ui-core release with
  mintplayer-ng-bootstrap#507; full screen and the Fit icon don't.
- **M4, 3D models and the copies' versions (#876, #877, #903):** S3, S4; D11, D12, D28. The pack build reads and checks
  the models; Copy to my parts gives the footprint its model and stamps every copy; My parts offers a newer pack version;
  the wizard's families get bodies. A test per body family; the pack checks fail on a model that doesn't resolve; the
  update from a pack keeps the user's names.
- **M5, the library and parts (#904, #887, #897, #901, #895, #883, #890):** S7, S8; D13–D16, D22, D27, D30. The package
  catalogue first: the name parsers and their test over every pinned footprint name, then the catalogue rows, then the
  copy of one variant.
- **M6, the editors and the app (#889, #891, #896, #898, #899, #888):** S9; D17, D18, D23–D26.
- **M7, the whole:** the model sync and security verify if the model changed; translations in three languages; E2E for the
  update (#878) and the 3D models (#876); then push, the checks, and ready for review. Afterwards on production: the
  demo's design updated from the library keeps its board.

## 7. Plan

- [x] The demo on production (2026-12-17); its findings in `tmp/pcb-demo/attention.md`.
- [x] One issue per finding: #876–#901 (2026-12-17).
- [x] Six agents investigated (2026-12-17); causes in §2, the central ones checked.
- [x] This PRD and plan, on `feat/851-pcb-followups`.
- [x] Grill (2026-12-17): Q1–Q9 answered (§4.1); issues #903 and #904 filed, and mintplayer-ng-bootstrap#507.
- [x] mintplayer-ng-bootstrap#507 released (2026-12-17, its pull request #508): ui-core 1.21.0, ng-bootstrap 22.42.0,
  web-components 3.17.0.
- [x] #900 wired: the versions bumped (root and the SparkApp template, as #863 did), the 3D window's `maximizeButton`
  (`tool-windows.ts`), the dock's new words translated (`editor.component.ts` `labels`, `app.window*` in
  `translations.json`), full screen on the window's own element (`pcb-board3d-panel`), Fit on `bounding-box-circles`.
  `translations.json` is not among `modelHashes`' files and Mercator has no translation golden, so neither needs a run.
  Not yet type-checked (with the rest, at the end).
- [x] S1 (§5): the cause found (§2.2), and the redefinition's mechanism.
- [x] M1 written (2026-12-17), not yet type-checked or run:
  - #878: `stateDecoder` keeps the document's blocks;
  - D1: the name breaks a tie, `BoardSyncPlan.renumbered`, and `applyBoardPlan` moves copper (`ownerEntities`, `readShapes`);
  - D2: the follower logs and says `pcbBoardFollowFailed`, and the update op puts its design back after a reopen;
  - D3: `createBlocks` redefines (`redefine`, `blockReplaceCommand`), the page leaves the copy's own names free
    (`PcbComponentFacts.blocks`), and the board's footprints keep their place, their pads read from the block (`BoardPartFacts.pads`);
  - D4: `markerNetNames` (`drc.pg`): a first pad's name, `#id` for an id nothing names, and net 0 as `noNetName()` ("∅"), which
    the Checks window words (`app.pcbDrcNoNet`).
  - Tests: `pcb-board-sync.test.ts` (ids kept through an update, a merge, the name tie, the block's pads), `drc.test.ts` and
    `pcb-checks-state.spec.ts` (the words).
- [x] M6 written (2026-12-17) on `m6-pcb-editors`, not yet type-checked or run:
  - #891 (D17): `addLayers` gives each part layer the board's colour (`boardLayerColor`) and silk and fab 0.13 mm (the nearest
    standard weight to 0.12), the courtyard 0.05 mm; a symbol's one layer is left as it was.
  - #896 (D18): a footprint has the Checks window; `pcbFootprintCheck` reads it as a board of one part and runs DRC's silk-to-pad
    and silk-width passes, plus `courtyardAroundPads` (new: DRC had no such pass, only courtyard against courtyard).
  - #898 (D23): a click on the name in the toolbar edits it, saved through Spark's `get` and `update` of the `Drawing`. The
    command is `renameDrawing` with the alias RENAMEDRAWING: RENAME is AutoCAD's, for named objects, and is no Mercator alias yet.
  - #899 (D24): `spark-shell` reads the state `bs-shell` starts in (`isShellOpen`) after the first render. Not the width: the
    shell's doc says nothing there re-derives a pixel width. ng-spark minor release.
  - #888 (D25): `refresh(signal)`, tied to the viewer by `StylesPage.detach`; an abort is not logged.
  - #889 (D26): S9 above; `ownersOnLayer`.
- [x] M3 #885, #886 (2026-12-17, the M3 agent): covered copper 0.7 of the copper's colour, the mask 0.6 over it and 0.9
  elsewhere (`maskedLooks`), and S2's loss test through `holeFreePieces`, `board3d` and `flatPolygon`. No loss found by
  reading; the test decides (§5 S2).
- [x] M2 written (2026-12-17), not yet type-checked or run:
  - #892 (D21): PLACEBOARD's prompt names the part, its component and how many wait (`PointRequest.fills`).
  - #894 (D20): the pours are tile sets drawn under the vectors (`TiledFrame.underlay`, `pcbFillsBelow`, `pcbFillsActive`), the
    current layer's on top; the SVG fills are gone.
  - #881 (D19): a click or Enter on a check's row goes to it and marks it (`shownMarkPath`); a marker with no place uses its
    part's first gate (`designSchematic` `anchors`), and one with neither says `pcbChecksNowhere`.
  - #884 (D7): RIPUP all, of the picked items' nets, or the picked; Quick select's `PCB_TRACK`, `PCB_VIA`, `PCB_ZONE` and its
    query-only Net (`quickSelectQueryProperties`), so MercatorShape's model is unchanged.
  - #882 (D5, S5): see §5 S5. `ratsnestConnections` gives each line to a pour a via spot (`viaSpot`) that stands in the router's
    input as a pad on every layer, and `pourVias` places the via when its connection is routed. A line no connection stands for
    has its net in `ratsnestLeft`, which AUTOROUTE adds to its total.
  - #893 (D6): the router's last step (`tighten`, `autoroute.pg`), after everything is kept and rescued, so a pulled track is
    checked against all the copper kept after it too. From each point it takes the farthest later point that the shortest
    octilinear way reaches (one leg, or a 45° and a straight one in either order), clear by `trackOk` and the kernel's
    `violates` under the track's own id, and no longer than the run it replaces (as long only when it saves points: a
    zig-zag). The ends stay where the pads and vias are.
- [x] #903 (D28) written (2026-12-17), not yet type-checked or run:
  - The pack build stamps each index entry with `PackIndexEntry.hash` (`PackHash`, C#): 32 hex digits of the SHA-256 of the part's
    own pack JSON (declaration order, numbers rounded to six decimals), a component's covering its own data only.
  - A copy records it: `Drawing.UpstreamVersion` and `PcbComponent.UpstreamVersion` beside `Upstream` (`upstreamVersion` in the
    create request, the list and `PUT .../meta`); a copy made before has none, "version unknown". `Upstream` stays one string, so
    "drawing <id>" can sit beside `source/library:name` for #849.
  - My parts says when a pack has a newer version ("`pcbPartsNewer`") and offers "Update from the library" per part
    (`PcbPartsLibraryService.update`): a snapshot, the drawing's content replaced at its version (`replacePcbPart`), re-stamped; a
    component keeps its name and library and takes the pack's other data, pointing at the user's copies of its symbols and footprints.
- [x] #877, #890, #883 written (2026-12-17, the bodies agent), not yet type-checked or run:
  - #877 (D12): `PackBody` on `PackFootprint` and the same members on `PcbBody3D` (`family`, `sizeX`, `sizeY`, `centerY`,
    `leadLength`, `leadWidth`; `height` was there). The wizard stores them (`bodyOf`), `footprintToDrawing` copies them into the
    part's body, PLACE keeps them through `Body3DSettings.shape`, BODY3D's form passes them on, and `board3d` builds the body
    from them and the part's pads (`body-shapes.ts`, `Part3D.shape`): chip with end terminals, SOD, SOT, SOIC and QFP with
    gull-wing leads (shoulder, riser, foot), QFN with flat terminals, DIP, pin header with its pins, and a new wizard family, the
    through-hole LED (`WizardFamily.Led`, `pcbFamilyLed`), with flange, barrel, dome. Without a model; a model still replaces it.
  - #890 (D22): the symbol preview's label and caption are the symbol's name (the footprint's way).
  - #883 (D16): Newstroke is shipped (`libs/mercator/text`); a text style whose font is `Newstroke` resolves to it at its own
    widths and is not reported as a replacement (`NEWSTROKE_FONT`). `partTemplate` and `designTemplate` add the style
    (`addNewstrokeStyle`), make it current, and the text of generated parts and imported designs uses it. Other fonts keep the notice.
- [x] #876 written (2026-12-17), not yet type-checked or run (the readers' two test files ran: 42 pass):
  - `PackModel` and `PackFootprint.model` (`pack.pg`); `librepcb.pg` and `kicad.pg` keep each footprint's model (tests in
    `librepcb.test.ts`, `kicad.test.ts`);
  - the pack build resolves and checks the models (`PackModels.cs`, `models.json.gz`);
  - the server's mirror and `GET /api/mercator/models/{id}` (`ModelMirror.cs`, `ModelMirrorTests.cs`), compose and Dockerfile;
  - Copy to my parts fetches the model and stores it as a file of the copy, with its body (`pcb-model-fetch.ts`,
    `makePcbPart`'s `model`), `app.pcbModelDownloading` and `app.pcbModelUnavailable` in three languages.
  - Left to the main thread: the endpoint's route snapshot and CSRF surface test, the parts page showing `CopyOutcome.notice`, and
    the hand check of both transforms (S3, S4).
- [x] #904, #897 written (2026-12-17, the M5 catalogue agent), not yet type-checked or run (D14, D30, D31):
  - the parsers: `packagename.pg` (`parseKicadPackage`, `parseLibrepcbPackage`, `parsePackage`, `packageLabel`): a merge key per
    standard family (chip, SOT-23/89/223, SOD, SOIC, SSOP, TSSOP, QFN, DFN, LQFP, TQFP, DIP, TO-92/220/252/263, pin headers), the
    land kind of a chip and the variant; imperial and metric through one table (`PK_CHIPS`), a name whose two codes disagree is
    flagged `conflict` and has no key; LibrePCB's span over the leads becomes KiCad's body width only where the two are one standard
    (SOIC 6.0 = 3.9 and 10.3 = 7.5, TSSOP 6.4 = 4.4 and 8.1 = 6.1), else the key says `span` and merges with nothing;
  - the index: `PackIndexEntry.packageKey`, `.landKind`, `.variant` (a footprint's; `package` is reserved in Polyglot's TypeScript),
    written by `PackOutput`; `PackChecks.CheckPackages` fails the build on a conflict or a key two families make;
  - D14: `PackFootprintChoice.device` (the LibrePCB device a choice comes from; two devices of one footprint are two choices);
  - the page: Unified (default) · KiCad · LibrePCB, Unified's footprints one row per package (`parts-catalogue.ts`), a variant is the
    index entry's own row; a component's footprint choices are a picker and Copy brings the one chosen (`withVariant`), its parts
    made as one batch (`Promise.allSettled`); `app.pcbPartsVariant*`, `app.pcbPartsKind*` and four more words in three languages;
  - tests: `packagename.test.ts`, `parts-catalogue.spec.ts`, the copy of one variant in `pcb-parts-library.service.spec.ts`,
    `PackChecksTests.cs`.
  - Measured on the production pack index (71,640 entries, 2026-12-17; 15,226 KiCad and 2,521 LibrePCB footprints): KiCad 3,008
    keyed (19.8 %; 2,070 of them pin headers and sockets), LibrePCB 1,480 (58.7 %), 1,442 distinct keys, 92 of them made by both
    sources; 0 conflicts. "0805": 12 KiCad and 6 LibrePCB land patterns in one row; the metric 0402 (`chip:01005`) is its own row.
  - Left out, to decide: the wizard's offer as a third source of a row (D31's "then the wizard": the wizard builds a footprint,
    it is no index entry), merged component rows by function (only the footprints merge), and the same component copied again
    with another variant (the copy the user has is answered).
- [x] M5 readers (2026-12-17, the readers agent): written, not yet type-checked or run:
  - #887 (D13): `fillPlaceholders`, `partValue` (`pcb-placeholders.ts`): the BOM's Comment, KiCad's value and `componentValue` are the
    value with its placeholders filled, else the MPN, else the component's name. LibrePCB's `{{MPN or DEVICE}}` stays `{MPN or
    DEVICE}`; any other `{names}` text of a part drawing becomes an attribute `FIELD:<names>` (`placeholderTag`, `fieldValues`),
    empty when the component has no such parameter; KiCad's export writes none of them.
  - #895 (D27, S7): see §5 S7: the pin names, not the texts, lay over the diode.
  - #901 (D15, S8): `PackComponent.fpFilters` (`ki_fp_filters`), `footprint-filters.ts` (`fittingFootprints`). The picker in the
    copy and the wizard is not wired (the copy service and translations are another agent's): call `fittingFootprints(component,
    symbols, libraries)` for a component whose `footprints` is empty and let the user pick.
- [x] M7 wiring (2026-12-17, main thread), after the agents' work was cherry-picked:
  - #901's picker (D15): a built-in component that names no footprint lists, in the details, the footprints its `ki_fp_filters`
    match with its symbols' pin count (`PcbPartsLibraryService.fittingVariants`: the index is matched by name first, so only the
    libraries a filter names are read), the first preselected and previewed; Copy brings the one picked (`withFootprint`: each pin
    on the pad of its number, as KiCad's reader maps them). **S8's proposal taken:** when none fits, the name matches are listed as
    "Footprints by name" with a sentence saying none has the pin count, and none is preselected (the copy brings no footprint unless
    the user picks one); 21% of the filtered symbols would otherwise offer nothing. The list scrolls (up to 890 in S8).
    D15's "or choosing it in the wizard" has nothing to filter: the wizard makes its own footprint from the package the user sets,
    and its symbol is a pin table or one of the user's symbol drawings, which carry no `ki_fp_filters` (the filters are kept on the
    component, which is what is copied).
  - #876: a copy made without its model says so after "copied" (`CopyOutcome.notice`).
  - #903: both `UpstreamVersion`s are hidden (`showedOn: None`), so each is protected against the generic save
    (`HiddenAttributesStayProtectedTests`). A drawing's is `isReadOnly`: only the create and `/meta` endpoints write it,
    and both refuse anything but a hash on a copy. A component's is written by the copy's own save, so it is allow-listed
    beside `PinPads`: `PcbComponentActions` refuses the same.
  - Polyglot: `drc.pg` imports `naturalKey`, `orderByKeys` from `schematic.pg`, `autoroute.pg` imports `polylineLength` from
    `meander.pg` (the generate failed on both).
- [x] Spikes S3, S4, S7 (found by reading; the eye check is the owner's), S8 (§5).
- [x] M4, M5, M7 (§6). The E2E host has no packs (they are built in the image only), so #876's copy is proven by the service
  spec (the model fetched and stored, waited for, left out with a notice), not by an E2E; #878's E2E is
  `MercatorPcbBoardTests.An_update_from_the_library_keeps_the_board`, run locally and passing. It first edited the component at
  its page's URL + `/edit`, but that URL ends in the name's slug (`/po/pcbcomponent/{id}/{slug}`), so the route did not match
  and the app went home: the edit URL is `/po/pcbcomponent/{id}/edit`.
- [x] Checked locally (2026-12-17), once, after the agents' work was in:
  - the libraries: pcb 520 passed, snap 1,468, cad 963 (the stored-records golden gained PcbBody3D's six members), render;
  - the app: 1,544 specs, its production build and the spec type-check;
  - Mercator.Tests' touched classes (PackHash, PackChecks, ModelMirror, DrawingService, PcbComponent, RouteTableSnapshot with
    the models route, MercatorRefusal): 137 passed;
  - `--spark-verify-model` and `--spark-verify-security`; the Polyglot generate.
  - What the run caught, fixed by cause: the pack summary's `Append` (a merge leftover), a nullable block in `pcb-board.ts`,
    two `fieldValues` in snap's index (the readers' is `partFieldValues`), the rename box outside a `<bs-form>`, and tests
    that had not followed D9, the QFN's paste windows, RIPUP and D10's one maximise button.

## 8. Risks

- **The board sync is the riskiest change** (M1): it runs on every edit of a schematic with a board. D2 makes its errors
  visible instead of swallowed, which may surface failures that were silent before. The tests of P3 (#868) must stay
  green.
- **The models are not in the image** (M4, D29): the server mirrors them on the volume. The one-time server step is **done
  (2026-12-17)**: `/mnt/HC_Volume_105198417/mercator-models`, owned by the app's uid and gid (1654), mode 755. Since
  2026-12-27 the volume is mounted `nosuid,nodev,noexec` (`docs/mintbeats_PRD.md` §6, "The server"): it holds data only. Without the
  folder the mirror answers 503, and a copy keeps its generated body and says so.
- **The model endpoint was open to anyone** (found 2026-12-18; #902's description said it needed a sign-in). The files are
  public library data, but asking is what makes the server fetch a KiCad model, and a volume at its floor stops the mirror
  for everyone. It now answers 401 before the mirror is asked. Mercator has no fallback policy: an endpoint that needs a
  sign-in checks it itself, and a line of the route snapshot without `authorize(...)` proves nothing about it.
- **The Docker `packs` stage needs network** (#876): KiCad's model blob ids come from GitLab's tree API per `.3dshapes`
  folder, cached in `.cache`, even under `--offline`.
- **KiCad's model licence** (CC-BY-SA-4.0 with the design exception) is credited on the licences page beside the
  footprints': "KiCad · kicad-packages3D" at the footprints' tag (`MercatorLegalPages.PcbPackages`, tested). LibrePCB's
  models are inside its libraries' archives, credited with them.
- **One pull request for 26 issues** is a large review. The milestones are separate commits so it can be read in parts.

## 9. Log

- **2026-12-25, found by the owner: a capacitor could not be wired.**
  - **The part was off the grid, not its pins.** C1 stood at (103.51878…, 118.68318…); the other two parts were on multiples of 1.27.
    PLACE rounds, so an edit after it moved the part: none of them rounded, and SNAP is off by default. WIRE rounds even a point that was snapped
    to a pin, so it ended up to 0.9 mm from the pin.
  - **The libraries are right.** The packs on production were checked, all 395 libraries: 28,197 KiCad, 743 LibrePCB and 47 Basics symbols,
    841,888 pins, and none ends off the grid. No part gets a new version.
  - **D32** is the fix. Pasting also puts the junctions and the boards in step at once now, and not at the next edit.
  - **`M_202612251400_SchematicPartsOnGrid` corrects the stored designs:** a part off the grid that nothing is joined to goes to the grid with
    its texts, when it joins nothing there either. No net changes. A wired part stays, because WIRE reaches it now. Snapshots stay as they were
    taken: a part that comes back with one can be wired as well.
  - **It reaches every server.** It uses the app's own stores, so also a server on PostgreSQL or SQL Server, or with `Mercator:Files:Root`; the
    two migrations before it did nothing there. The migration and the editor are both in the image: whoever hosts Mercator pulls it and starts it
    again. Nobody has to update a part from the library.

- **2026-12-24 (#942), found while building the design for the PCB guide:**
  - **Wires did not join the shipped pin headers.** The pack build wrote every number with six decimals, a pin's angle too, so π became
    3.141593 and the end of a 3.81 mm pin lay 1.32 nm off; the netlist joins within 1 nm. Measured in the packs: 7 of 47 Basics, 9,980 of
    28,197 KiCad symbols and 112 of 743 LibrePCB symbols. `netlist()` gave two nets for the rounded angle and one for π.
  - **The data is corrected, not the tolerance.** A pin's angle keeps twelve decimals in a pack (`PackOutput.KeepPinAngles`), which also gives
    the part a new version (D28). The editor reads an angle within 1e-6 rad of a quarter turn as that quarter turn (`pinDirection`), so placed
    copies work at once, and `M_202612241200_PcbPinsPointExactly` corrects the stored records. A wider tolerance was refused: it would join
    points that really are apart, and leave the data wrong.
  - **Every import stores the exact angle** (owner's question, same day). The KiCad, Eagle and LibrePCB readers did; the EasyEDA reader
    rounded to six decimals itself (`ezSnap`) and no longer does. `pinEntity`, the one place that makes a drawing's pin from a library's or
    an imported file's, also corrects a rounded quarter turn, so a new reader cannot bring it back.
  - **A pin's number and name are drawn** (`pinMark`), on the sheet and in an exported DXF or DWG. They were in the data, and only the
    wizard's preview drew them.
  - **A part's value has its own row in Properties** (`partValue`, `MercatorShape.PartValue`). Its attribute's row had no attribute in the
    model, so the panel dropped it.

- **2026-12-17:** the demo on production, from schematic symbols and footprints to the board in 3D with LibrePCB's models
  attached by hand. Update from library then broke the routed board (#878), which a freeze, rip-up and route repaired.
- **2026-12-17:** issues #876–#901 filed; six agents investigated; this file written.
- **2026-12-17:** grilled (§4.1). Measured for it: production's disk (22 GB free of 150 GB; an empty 10 GB volume), the
  image (592 MB, packs 22 MB), the pack index (71,640 entries; "0805" 35 rows, "0402" 69), LibrePCB Base (96 components,
  129 devices, 713 packages) and KiCad's standard families (3,641 of 15,226 footprints).
- **2026-12-24 (#944), found while recording the PCB guide:**
  - **A value typed on a sheet is the part's own.** ATTEDIT and the Properties row changed only the VALUE text, and the parts list and the fab
    files read the part's `Value` parameter: 14 resistors of four values came out as one line "R". Both now set the parameter
    (`setOwnValue`), and the part's other copies follow in the same command (`valueFollowers`). A board that is frozen or that another tab holds
    gets it when it is brought in step (`applyDesignPlan`). An emptied value leaves the part its component's.
  - **A footprint's drawing gets the layers its shapes need** (`Edge.Cuts`, `KeepOut`, `User.1`), and a shape without a layer goes to the fab
    layer, never to the copper. Before, the top copper was the fallback: 830 KiCad footprints had a guide drawing on it, 181 a board edge and
    27 LibrePCB footprints a keep-out (counted in the shipped packs).
  - **`M_202612242000_PcbValuesAndGuides` corrects the stored drawings, snapshots too.** The text on the sheet wins over the part's value, except
    when it is only the component's name. That also holds for a text that went stale because the component's default changed later; the two can't
    be told apart, and the sheet is what the user sees. A shape leaves the copper only when the shipped footprint has a guide, an edge or
    a keep-out of the same geometry and no copper there, so what a user drew stays.
  - **The migration adds no layer.** A shape goes to the layer of its role, or to `F.Fab` when the drawing has none: a new layer would need a
    handle and a head record that the server otherwise never makes (D32). Updating the part from the library gives it the exact layers.
  - **A migration that ran stays as it is.** Its cell helper is copied, not shared, and stands inside the migration, as SPARK069 asks.
