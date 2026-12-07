# PRD and plan: Styles, symbols, planes and the drafting tools of #778 (#770, #771, #778, #752, #757)

**Status (2026-12-07):** designed, not built. Branch `feat/778-mercator-styles-symbols`, **one pull request for all of it**
(D19). D1–D19 (§3) are the owner's, from the grill of 2026-12-07; D20–D47 are Claude's, taken from the evidence below
and open to the owner's override. Spikes S1–S10 come first (§5), then milestones M1–M16 (§6).

This file is both the PRD and the plan. It covers:
- #770 (linetypes);
- #771 (fill styles);
- #778 (Mercator features), except its point-cloud item (D1);
- #752 (custom point, line and hatch styles);
- #757 (custom symbols library).

It amends `docs/mercator_PRD.md`:
- **§5.18 and grill Q24 (D16):** point symbols were always a fixed size. They become per item, with a toggle (D4).
- **§5.21:** layer state was session-only. It becomes four saved states (D14).
- **§5.35:** PAR and PERP (D12).
- **§5.37 and §5.40:** extend and connect (D15).
- **§5.54 and §5.55:** the Style dialog's linetype list and Plane tab (D7, D21, D34).
- **§6:** Stage 3's point styles and Stage 4's linetypes, hatch patterns, TEXT and MTEXT move into this pull request.

Those sections get a pointer here in M16.

## 1. Goal

The owner (2026-12-07):

> (1) Basic line-styles: solid / dash / dot / dash-dot / dash-dot-dot / ... (#770)
> (2) I don't think the user can set the fill-style for a plane (polygon, circle, ellips, ...) (#771)
> (3) #778
> (4) Custom point-styles, line-styles, hatch-styles. Figure out how AutoCAD and pythagoras let users build their own
> symbol library. They can probably design some point-drawings in the same editor and retrieve/manage/store them in
> their symbol library. A user can probably have several symbol libraries. A symbol should have a single
> reference-point, but maybe also some snapping points? Not sure about that. Is that something that exists in other CAD
> applications?
>
> Can we create a single pull-request that adds these missing features or makes it easier for the user to find them?

#778's list (verbatim): "perpendicular starting from a specific line + when clicking we should be able to snap to a line
+ then enter the distance to specific point on that shape"; "Importeer into current drawing: dxf/dwg"; "Multiple
assenstelsels"; "2nd parallel line tool"; "Any shape: add comment"; "Freeze layers/make layer unsnappable";
"connect/extend"; "Point cloud => doorsnede van x millimeter (10 mm) => export to dxf".

So this pull request ships:
- **Linetypes (#770):** a built-in set (solid, dashed, dotted, dash-dot, dash-dot-dot and the rest of ISO 128), which
  can be picked whether or not the drawing holds it yet (D20–D22).
- **Planes (#771):** a Plane tool with Pythagoras' polygon gestures, which makes an associative HATCH. Its fill style
  is set in the Style dialog: solid, pattern or shading, with colour, background, transparency, scale and angle. The
  hatch follows its boundary through every edit (D7, D33–D36).
- **Style drawings (#752, #757, item 4):** a drawing marked as a style drawing holds one item per layer:
  - a symbol: one hotspot and any number of snap points;
  - a line style: a segment between two hotspots;
  - a fill pattern: a tile with hotspots on two opposite corners.

  A user can have several style drawings. A starter style drawing is shared, read-only, with every user (D2–D5, D17,
  D23–D32).
- **Using them:**
  - a point's symbol style, and an Insert symbol command; both place an INSERT;
  - library line styles in the linetype list, and library patterns in the Plane tab;
  - a per-drawing scale, and a size toggle in Navigate (D4, D6, D29–D31).
- **#778:**
  - Pythagoras' perpendicular and parallel tools, with a distance along the line (D12, D40, D41);
  - user coordinate systems, with a Plan view and an axis indicator (D8–D10, D37, D38);
  - TEXT and MTEXT (D11, D39);
  - a comment on every shape (D13, D42);
  - four saved layer states: Edit, Snap, Frozen and Hidden (D14, D43);
  - Pythagoras' extend, trim and connect commands (D15, D44);
  - importing a DXF or DWG into the open drawing (D16, D45).

## 2. Findings

Five investigators ran on 2026-12-07:
- the styles in Mercator's code;
- the drafting tools of #778 in Mercator's code;
- Pythagoras' installed help (`C:\Program Files\Pythagoras 2025\Manuals`, 656 pages);
- AutoCAD's and other CADs' linetypes, hatches and symbol libraries;
- AutoCAD's and other CADs' drafting tools.

Their notes are in the session scratchpad (`team/*.md`). Line numbers are at `81331a90d`. **[A]** marks a fact an
investigator reported that was not re-read by hand. **[U]** marks one not confirmed from a primary source. `app/` is
`apps/Mercator/Mercator/ClientApp/src/app/`.

### F1 — Linetypes: five ISO patterns in the shader, and only the drawing's own can be picked

- **The shader's table** (`libs/mercator/render/src/linetypes.ts:1-16`): `MAX_LINETYPES = 16` (index 0 is continuous)
  and `MAX_ELEMENTS = 6`. A full table maps an unknown name to continuous (`:33-36`, `:42`). A pattern is cut to 6
  elements (`:44`).
- **The ISO patterns:** five, in drawing units at LTSCALE 1:
  - ISO02W100 `[1.2, -0.3]`;
  - ISO04W100 `[2.4, -0.3, 0, -0.3]`;
  - ISO05W100 `[2.4, -0.3, 0, -0.3, 0, -0.3]`;
  - ISO07W100 `[0, -0.3]`;
  - ISO10W100 `[1.2, -0.3, 0, -0.3]`.

  A drawing's own pattern of the same name wins (`:26-31`).
- **They apply only by name.** The patterns exist only in the shader. An entity shows one only when the drawing's LTYPE
  table holds a record of that name [A: `draw.ts:137`, `:378-379`].
- **The list a user picks from** is the drawing's LTYPE table and nothing else: `view.worker.ts:898` (the properties
  panel) and `:921` (the Style dialog). So a dash-dot-dot the drawing lacks can't be chosen. `MercatorLinetype` is
  read-only [A: `shape-object.ts:268-277`].
- **Adding a linetype record:** `table-add.ts`'s `lineTypeAddCommand` only copies one from another drawing (the paste);
  nothing builds a new one [A: `table-add.ts:85-87`].
- **Complex linetypes:** the record holds text and shape segments (`linetype.pg:11-43`), but the renderer takes only
  the lengths, so they draw as plain dashes [A].
- **Nothing reads `.lin`**, and `.pat` is "not ported yet" (`hatch.pg:12`).

### F2 — Planes: only a HATCH or SOLID from a file, one line family drawn

- **The kinds** (`libs/mercator/snap/src/styles.ts:37-55`): a plane is a `Hatch` or a `Solid`. A closed polyline,
  circle or ellipse is a line, with no fill.
- **The Plane tab's rows:** layer, colour, transparency, pattern scale and angle (`styles.ts:10-14`), plus §5.55's Border.
- **Drawing a hatch** (`libs/mercator/render/src/draw.ts:755-765`): a solid fills. A pattern is drawn by the shader as
  **one family of lines, the first** (`pattern.lines[0]`): its angle and spacing, with no dashes. A pattern without
  lines gets 45° at a default spacing. Gradients are records but are not drawn [A].
- **No command makes a plane.** There is no hatch, solid or wipeout command (`drafting-commands.ts:547-569`), and a
  pattern can only be rescaled or rotated, not chosen.
- **Associativity:** nothing in `libs/mercator/snap` or `core` keeps a hatch on its boundary when the boundary is
  edited. `isAssociative` is read only for the Border (`styles.ts:30`).
- **In real drawings** (§5.55, S7 of #753): 25 % of the corpus's 24,156 hatches are associative.

### F3 — Points and blocks: one symbol per drawing, no block commands

- **Points:** a POINT draws the drawing's `$PDMODE` symbol at 0.25rem (§5.18). The Style dialog shows it read-only
  (`view.worker.ts:922`), and the Point tab sets only layer, colour and transparency (`styles.ts:11`).
- **Blocks:** no command defines or inserts a block [A]. An INSERT renders, has grips and explodes.
- **Snaps reach into an INSERT's geometry,** and its insertion point is an `insertion` snap. `PrimitiveSink` collects
  everything `drawEntity` draws, the block's content included (`libs/mercator/snap/src/primitives.ts:80-87`).
- **The clipboard carries a block's name only** (`libs/mercator/cad/src/clipboard.ts:36-48`). An insert whose block
  the target lacks is not pasted (§5 of `docs/mercator_shortcuts_PRD.md`, D32).

### F4 — Storage: drawings, and one settings document per user

- **`Drawing`** (`apps/Mercator/Mercator.Library/Entities/Drawing.cs:25-45`): name, CRS, vertical datum, linework mode,
  entity count and content bytes. It has no kind and no scale. Only its owner opens it (D26 of the main PRD).
- **`MercatorUserSettings/{userId}`** (`apps/Mercator/Mercator/Entities/MercatorUserSettings.cs:11-31`): `LinkedByDefault`,
  `ShortcutPreset`, `ShortcutChanges`. Account deletion and "Download my data" cover it (shortcuts PRD D23).

### F5 — The drafting tools #778 names

- **PAR** (`drafting-commands.ts:370-386`): pick a line (an arc is refused), then a point it passes through, then its
  end, held parallel. One line per run.
- **PERP** (`:388-413`): pick a line or curve, then a start anywhere, then an end held perpendicular. The start is not
  tied to the picked line, and nothing takes a distance along it.
- **OFFSET** (`modify-commands.ts:216-227` [A]) copies at a distance or through a point.
- **Point entry** [A: `libs/mercator/core/src/commands.ts:124-157`]:
  - typed points are `x,y`, `@dx,dy`, `d<a`, `@d<a` and a lone distance from the last point;
  - there is no FROM, no temporary tracking point, and no "distance along the picked line".
- **EXTEND** [A: `modify-commands.ts:233-247`]: pick near an end, and the line grows to the first shape it actually
  reaches. It offers no boundary choice and no extension of the boundary's own line. **FILLET** at radius 0 brings two
  lines to their corner, one pair per run [A: `:250-269`].
- **CONNECT** (`node-commands.ts:32` [A]) only links vertices that already coincide (§5.42); it moves nothing.
- **There is no text command** [A]: no TEXT, MTEXT, dimension or leader. The `annotate` group is empty. TEXT and MTEXT
  from files render.

### F6 — Coordinate systems: in the model only

- **The DWG model has them:** the UCS table, the header's UCS fields and the viewports' UCS round-trip
  [A: `cad/src/generated/document.ts:29`, `header/cadheader.ts:113-129`].
- **Nothing in `app/`, `core`, `render` or `snap` uses them** [A].
  - Ortho, polar and the grid are world-aligned.
  - The readout shows the drawing's CRS and a second one (§5.25).
  - The renderer has no rotation: the view is centre plus pixel size, and the shaders have no matrix (#762 §3).

### F7 — Comments: none, but Mercator's xdata round-trips

- **No comment field anywhere** [A]. Groups have a description (§5.41).
- **MERCATOR xdata** already carries node links. It is kept beside other applications' xdata, travels with a copy, and
  is written to DWG and DXF [A: `snap/src/nodes.ts:11`, `:70-104`; main PRD §5.7].

### F8 — Layers: the panel's state is session-only, and lock does nothing

- **The state is never saved.** `setLayer` (`app/viewer/drawing-viewer.component.ts:2827-2832`) changes the page's
  signal and the GPU's state texture. §5.21 said "Stage 2 saves it with the drawing"; it never did.
- **Off and frozen** layers are left out of snaps, picking, selection and extend boundaries
  (`libs/mercator/snap/src/cell-snaps.ts:38-48`, `layerFilter`).
- **Lock** shows and toggles, and nothing reads it [A].
- **No layer is visible but unsnappable.** `LayerState` is `{name, rgb, on, frozen, locked}` [A].

### F9 — Import: whole drawings only; the clipboard is the nearest path

- **An import makes or replaces a whole drawing** [A: `app/import/drawing-import.service.ts:161-214`]. It streams into
  OPFS cells and uploads them as a session at a base version.
- **The shape clipboard** [A: `view.worker.ts:1440-1540`]:
  - it matches layers, linetypes and text styles by name and adds the missing ones;
  - it refuses a different CRS;
  - it drops inserts and dimensions whose block or dimension style the target lacks;
  - it gives the shapes new handles, all in one command.

### F10 — Pythagoras (its installed help, by page)

Three pages were re-read by hand: `perpendicular_line.htm`, `parallel_line.htm` and `trim_extend_project.htm`. The rest
is [A].

- **Line styles** (`line_page.htm`, `create_line_styles.htm`, `symbols_line_style_pattern.htm`):
  - **Built in:** Normaal, Streep, Punt, Streep-punt and Streep-punt-punt.
  - **A user's own:** draw ONE repeating segment and mark its start and end with "Hotspot" points. "Creëer lijnstijl"
    then repeats it, stretched in X so that a whole number of segments fits. At most 3 lines of about 64,000 elements.
  - **Size:** each is *schaalafhankelijk* (real size, e.g. a railway's 1.7 m gauge) or *schaalonafhankelijk* (print
    size, e.g. a fence's 1 mm crosses every cm).
  - **Export:** "Behoud lijnstijl" writes complex styles to an `.shx` beside the DWG, or they are written as solid lines
    or exploded.
- **Planes** (`polygons.htm`, `polygon4.htm`, `polygon_page.htm`, `create_pattern.htm`):
  - **There is no "plane"; the fillable object is the *polygoon*.** It is a closed area bounded by lines, arcs or
    clothoids, and it stays tied to its boundary.
  - **Making one:** click points in order and the start again; or click a point, then each line or arc; or click a
    point and double-click a line, which follows connected lines to a junction; or click inside an enclosed area (Ctrl
    finds islands). A circle becomes a polygon when clicked. Backspace removes the last pick.
  - **Fill:** none, horizontal, ±45°, cross, *bies* variants, 100/75/50/25/12 % shading, or a library or document
    pattern. Plus scale, rotation, colour and background. No transparency is documented.
  - **A user pattern** is a tile rectangle with hotspots on two opposite corners.
  - **DXF export:** a HATCH, or an anonymous block when that fails.
- **Symbols** (`create.htm`, `symbol_manager.htm`, `symbol2.htm`):
  - **Made in the same editor:** select the shapes and ONE "Hotspot" point (the insertion point), then "Creëer symbool".
  - **Flags:** *Roteerbaar*, *Schaalafhankelijk* and *Noord Symbool*. Named group + symbol.
  - **Storage:** one library file, `PYTHAGOR.LIB`. A drawing stores every symbol, line style and pattern it uses, so it
    opens without the library. "Beheer symbolen" moves, renames and deletes items.
  - **No per-symbol snap or connection points are documented.**
  - **DXF:** export writes POINT, BLOCK (number, comment and Z as ATTRIBs) or exploded. Import reads blocks as points,
    as symbols or exploded.
- **Perpendicular and parallel** (`perpendicular_line.htm`, `parallel_line.htm`, re-read by hand):
  - **The start** may be an existing point, a point on an existing line, or coordinates. On a line, the user types
    either the distance to one of that line's end points or the perpendicular distance to the reference line. The
    perpendicular distance's field comes first; Tab moves to the others.
  - **The end** follows the mouse, held perpendicular or parallel. Near a line, the intersection is taken. Elsewhere, a
    click asks for the length.
  - **PAR on a circle or arc** draws a tangent line.
  - **Two more parallel tools:** "Teken parallel" (take a line's direction, then draw) and "Parallel Object" (an offset
    copy).
- **Coordinate systems** (`the_user_coordinate_system.htm` and others): the local system, up to 32 *Eigen* systems by 2
  points (origin, then the X or N axis), one temporary system that is not saved, page and global.
- **Commentaar:** every object has one. "Commentaar aanpassen" sets it on the whole selection. It is filled by imported
  ATTRIBs and field codes, and exported as an ATTRIB.
- **Layers:**
  - Visible, *Beschermd* (no changes) and *Wallpaper* (shown, but not selectable or editable).
  - A per-layer scale range.
  - No freeze, and no unsnappable layer.
  - A *subdocument* set to wallpaper can't be snapped to.
- **Verleng / Verkort / Verbind** (`extend_line2.htm`, `extend_selected_lines.htm`, `trim_selected_lines.htm`,
  `trim_extend_project.htm`, the last re-read):
  - "Verleng lijn": click a line, then an end, and move it. Ctrl or Alt keeps the original point.
  - "Verleng/Verkort geselecteerde lijnen": select the lines, run the tool, then click the boundary.
  - "Verbind/Verkort/Projecteer": "Klik eerst op de lijn die verlengt of verkort dient te worden. Klik vervolgens op een
    ander object. Wanneer gedubbelklikt wordt op het tweede object, zal dit object ook verbonden worden tot aan het
    snijpunt."
- **Import into the current drawing** (`import_autocad_drawing.htm`):
  - The file's coordinates are taken to be in the ACTIVE system.
  - Options: blocks (as points, as symbols, or exploded), hatches (as patterns, exploded, or skipped), the scale of
    texts, symbols, line styles and hatches, the units, and a missing `.shx`.
- **Point clouds:** sections and section boxes; no slice thickness and no slice-to-DXF is documented (D1 leaves them
  out anyway).

### F11 — AutoCAD and other CADs

- **Linetypes:**
  - **The `.lin` format:** `*NAME,description` then `A,d1,d2,…`. A positive value is a dash, a negative one a gap, and
    0 a dot; at most 12 elements, and `A` is the only alignment. Complex elements are `["text",style,S=,R=|A=|U=,X=,Y=]`
    and `[shape,file.shx,…]`; a shape needs a compiled `.shx`.
  - **Scaling:** LTSCALE × the object's own scale. PSLTSCALE makes viewports scale them. PLINEGEN runs the pattern
    across a polyline's vertices.
  - **The families:** CENTER, DASHED, PHANTOM, DASHDOT, DOT and DIVIDE (dash-dot-dot), each with its 2 and X2 variants
    (ezdxf, MIT, lists them).
  - **ISO 128-2 defines the ISO line types 02–15 themselves** (the `ACAD_ISOnnW100` names [U]).
  - **No licence for `acad.lin` or `acad.pat` was found.** D16 already says Mercator ships its own.
- **Hatches:**
  - HATCH picks an internal point or selected objects. It has island styles, predefined, user-defined and custom
    patterns, solid, gradient, associativity, a background colour (HPBACKGROUNDCOLOR) and transparency.
  - The `.pat` format: `*NAME`, then lines of `angle, x, y, dx, dy[, dashes…]`.
  - **A closed polyline, circle or ellipse has no fill of its own** in AutoCAD; a HATCH or a SOLID supplies it.
- **Symbol libraries:**
  - **AutoCAD's Blocks palette** has Current Drawing, Recent, Favorites and Libraries tabs. A library is a DWG, or
    possibly a folder [U].
  - **Dynamic blocks** can have several insertion points, cycled with Ctrl while inserting (BCYCLEORDER).
  - **Annotative blocks** keep a paper size.
  - **MicroStation:** `.cel` cell libraries, several searched in order (MS_CELLLIST). A *point cell* snaps only at its
    origin; a *graphic cell* snaps to everything in it.
  - **BricsCAD** (COMPONENTSPATH) and **QCAD** take several library folders.
  - **Civil 3D:** a point style's marker is a POINT, a custom marker or a block, at an absolute size or relative to the
    screen. Description keys map a code to a point style, a label style and a layer.
  - **Explicit connection points** exist in Visio (a list of x/y points per shape) and nowhere in CAD. CAD has dynamic
    blocks' alternative insertion points and MicroStation's snapping inside graphic cells.
- **Coordinate systems:** AutoCAD's UCS prompt is `[Face/NAmed/OBject/Previous/View/World/X/Y/Z/ZAxis] <World>`, with
  the 3-point origin as default. Named UCSs live in the UCS table. PLAN turns the view to the UCS.
- **Comments:** HYPERLINK keeps a URL and a description as xdata `PE_URL`; its group layout is undocumented [U].
- **Unsnappable layers:** AutoCAD has none (locked layers still snap; OSOPTIONS can ignore hatches). BricsCAD has a
  feature request for it. MicroStation has a per-reference Snap toggle.
- **Extend and connect:** FILLET at radius 0 (or Shift on the second pick) brings two lines to their corner. EXTEND's
  Edge mode (EDGEMODE 1) extends to the boundary's extension.
- **Inserting a drawing:** INSERT makes the file a block; an existing definition of the same name wins [U]. Units come
  from INSUNITS × the source's units. XATTACH keeps it as a reference; Bind renames `X|Y` to `X$0$Y`.

## 3. Decisions

### The owner's (grilled 2026-12-07)

- **D1 — Point clouds stay out** (Q1). #778's "doorsnede van 10 mm → DXF" belongs to #762 and Stage 7.
- **D2 — A style drawing** (Q2, the owner's own design): "A drawing stored in the database, marked as Symbol-drawing.
  Each symbol can be drawn in a separate layer, on each layer there must be exactly one hotspot, but there can be several
  snapping/reference points."
  - A user can have several style drawings, each a library.
  - A drawing that uses an item carries its own copy (D25), so it opens without the library.
- **D3 — Line styles and fill patterns live in the same drawing, a layer each** (Q3):
  - a **symbol** layer has one hotspot;
  - a **line style** layer has one repeating segment between two hotspots, which is repeated and stretched so that
    whole segments fit, as in Pythagoras;
  - a **fill pattern** layer has a tile with hotspots on two opposite corners.

  A layer's kind is set explicitly. `.lin` and `.pat` files can be imported into a style drawing.
- **D4 — Sizes** (Q4; amends grill Q24 and D16 of the main PRD):
  - **Each item is real-world size or print size.** A manhole is always 1.2 m; a triangle is 2 mm on paper.
  - **A print-size item is its print size × the drawing's scale,** which is new (D29).
  - **Three display modes:**
    1. as printed: it zooms with the drawing;
    2. a fixed size on screen;
    3. as printed, but never smaller than about 8 px.
  - **Line-style dashes and patterns follow the same rule.**
  - **Print and export** always use print size × the drawing's scale.
- **D5 — "Add layer" in a style drawing asks** (Q7): the name, the kind, the size kind, **the display mode of this item**,
  and for a symbol, *Rotatable* and *Always north* (Pythagoras' flags). These are stored on the layer and can be changed
  later in its properties.
- **D6 — A placed symbol is an INSERT of its block** (Q5).
  - The owner first chose "both", then corrected it to "the option that's compatible with AutoCAD and Pythagoras".
    AutoCAD draws an INSERT, and Pythagoras imports blocks "als symbool".
  - Both ways in write an INSERT: giving a point a symbol (the Point tab), and the Insert symbol command. The block
    definition is copied into the drawing's BLOCKS.
  - Stage 3's number, code and Z become ATTRIBs.
- **D7 — A plane is an associative HATCH, made with Pythagoras' polygon tool** (Q6). The owner, after Q6: "the user needs
  to create a closed path of lines, by clicking them one by one (pick the UX from Pythagoras), and then turn it into a
  new plane. Then the user can choose the fill-style of that plane."
  - **The gestures (F10):**
    - pick the lines and arcs one by one;
    - Backspace undoes the last pick;
    - a double-click on a line follows the lines connected to it;
    - a click on the start closes the path;
    - a click on a circle makes it a plane;
    - a click inside an enclosed area finds its boundary, and Ctrl finds its islands.
  - **The fill style** is then set in the Style dialog's Plane tab.
  - **The hatch stays on its boundary** through every edit (D35).
- **D8 — User coordinate systems** (Q8). The owner: "It's pure about rotations when drawing text and mirroring actions
  etc."
  - A system is named, defined by two points (origin, then the X axis) or by a line, and stored in the DWG's UCS table.
  - The active one rules text angles, MIRROR, ortho, polar, the grid, typed coordinates and the readout.
  - World is one click away, and there is Pythagoras' one temporary system, which is not saved.
- **D9 — The screen does not turn by itself** (Q9). The crosshair, ortho, polar, the grid and text angles follow the
  active system. A **Plan view** action, and a setting, turn the view so that the system's X axis is horizontal.
- **D10 — The axis indicator** (the owner, during Q12): "a white div of 3rem x 3rem that shows the orientation of the
  axis. Pressing it shows the axis on the drawing." It sits in the toolbar. It is not a button in look, but pressing it
  works.
- **D11 — TEXT and MTEXT** (Q10), MTEXT with its paragraph text and editing in place, pulled forward from Stage 4.
- **D12 — Pythagoras' perpendicular and parallel set** (Q11):
  - **PAR and PERP become Pythagoras':** after the reference line, a distance along a line from its nearer end and/or
    the perpendicular distance; the line ends at the first line it meets, or at a typed length.
  - **A new Draw parallel** holds LINE and PLINE to a picked line's direction.
  - **OFFSET stays** as "Parallel object".
- **D13 — Pythagoras' Commentaar** (Q12):
  - a text property on every shape, stored as MERCATOR xdata;
  - edited in the properties panel and from the shape menu, and set on a whole selection at once;
  - searchable in quick select, and shown in a tooltip on hover;
  - a symbol's INSERT also carries it as an ATTRIB.
- **D14 — Four layer states in one dropdown, saved with the drawing** (Q13, Q13b): **Edit / Snap / Frozen / Hidden**, a
  Spark LookupReference. The owner: "The export to dwg/dxf/pyt is a trivial mapping between the available states." PYT
  stays out (D3 of the main PRD); the mapping is D43.
- **D15 — Pythagoras' extend, trim and connect commands** (Q14: "Pretty much exactly the commands Pythagoras offers"):
  Verleng lijn, Verleng/Verkort geselecteerde lijnen, and Verbind/Verkort/Projecteer (D44). AutoCAD's EXTEND and FILLET
  stay beside them (D30 of the main PRD: one registry).
- **D16 — A DXF or DWG imports into the open drawing as loose shapes** (Q15), as Pythagoras does (D45).
- **D17 — A starter style drawing** (Q16): drawn by us, shared read-only with every user, and copied to be changed (D46).
- **D18 — No backward compatibility** (the owner, with Q13): "You don't need to provide backward compatibility. Nothing
  currently stored in the database (dev/prod) is important."
  - The records' schema changes without a migration.
  - Drawings stored before this pull request may stop opening; they can be deleted.
- **D19 — One pull request** for all of it (the owner's request).

The questions as asked, with Claude's recommendation each time:

| Q | Question | Chosen |
|---|---|---|
| Q1 | The point-cloud section: a section-only path now, a spike only, or out? | Out (not the recommendation, a section-only path) |
| Q2 | Where do custom symbols, line styles and patterns live? | The owner's design: a style drawing, a layer per symbol, one hotspot and several snap points per layer, and a size toggle (recommended: a library is a drawing) |
| Q3 | Line styles and patterns: the same drawing, dialogs, or both? | The same drawing, a layer each (recommended) |
| Q4 | Sizes: kinds plus a 3-mode toggle, the toggle only, or 2 modes? | Kinds plus 3 modes (recommended) |
| Q5 | A placed symbol: a POINT with a symbol style, an INSERT, or both? | First "both", then "the option that's compatible with AutoCAD and Pythagoras": an INSERT (recommended: a POINT with a style) |
| Q6 | A fill: an associative HATCH or a property on the shape? | Associative HATCH (recommended), made with Pythagoras' polygon tool (the owner's) |
| Q7 | What "Add layer" asks in a style drawing | Also the display mode per item (recommended: name, kind and size kind) |
| Q8 | Which coordinate systems? | User systems (recommended), "pure about rotations" |
| Q9 | Does the view turn with the system? | Both: the crosshair turns, and a Plan view action turns the view (recommended: the view turns) |
| Q10 | A text command? | TEXT and MTEXT (recommended: TEXT only) |
| Q11 | The second parallel tool | Pythagoras' set (recommended) |
| Q12 | What is a comment? | Pythagoras' Commentaar (recommended) |
| Q13 | Layers: save the state and add a Snap toggle, Wallpaper, or two toggles? | A dropdown of Edit / Snap / Frozen (the owner's), and no backward compatibility |
| Q13b | Does Frozen still show? | A fourth state: Edit / Snap / Frozen / Hidden (the owner's) |
| Q14 | Connect and extend | "Pretty much exactly the commands Pythagoras offers" (recommended: Pythagoras' Verbind plus an EXTEND upgrade) |
| Q15 | Import into the open drawing: merged, as a block, or as a reference? | Merged as loose shapes (recommended) |
| Q16 | A starter library? | A starter style drawing (recommended) |

### Claude's (from the evidence; the owner may override)

**Linetypes (#770)**

- **D20 — The built-in linetypes are our own ISO 128 set, 02 to 15** (D16 of the main PRD: `acad.lin` is never shipped).
  - **Names:** `ISO02W100` … `ISO15W100`, as Mercator names them today.
  - **Lengths:** as print size (D4), in multiples of the pen width. S9 checks the element lengths against the standard
    before they are written; the five in `linetypes.ts` change if they are wrong.
  - **Labels in the list (en, fr, nl):** Solid (Continuous), Dashed (02), Dotted (07), Dash-dot (10), Dash-dot-dot (12),
    Long dash-dot (04) and Long dash-dot-dot (05). The rest follow under their ISO descriptions.
- **D21 — The linetype list offers every linetype a user can have,** grouped:
  - the drawing's own;
  - the built-in ones;
  - the line styles of the user's style drawings, and of the starter (D46).

  Choosing one the drawing lacks adds its LTYPE record in the same command as the style change, so one undo takes both
  back. The ByLayer/ByBlock/Specific value mode group (D72–D73 of the main PRD) is unchanged.
- **D22 — The shader's linetype table becomes a data texture.** It holds any number of linetypes, at up to 12 elements
  each (the `.lin` maximum), and the "full table draws continuous" fallback goes (F1).

**Style drawings (#752, #757)**

- **D23 — The style drawing's model:**
  - **The drawing:** `Drawing.Kind` is `Drawing` or `StyleDrawing`. "New style drawing" makes one. The drawing list
    filters by kind, and a style drawing counts against the quota (D29 of the main PRD).
  - **An item is a layer** carrying MERCATOR xdata: `kind` (symbol, line style or pattern), `size` (real-world or
    print), `display` (D5), `rotatable` and `north`. The layer's name is the item's name, and the style drawing's name
    is its group (Pythagoras' group + name). Layer 0, and a layer without a kind, are scratch.
  - **A hotspot or a snap point** is a POINT on the item's layer with a MERCATOR xdata role (`hotspot` or `snap`). Two
    commands, **Hotspot** and **Snap point**, place them, each with a marker of its own.
  - **A Styles panel** lists the items with their state. A symbol needs exactly one hotspot. A line style needs exactly
    two. A pattern needs exactly two, on opposite corners of a rectangle of non-zero size. An item that fails says why,
    and is not offered anywhere.
- **D24 — What an item becomes in a drawing that uses it:**
  - **A symbol becomes a BLOCK** with the hotspot as base point. Its shapes move to layer 0, and a ByLayer colour,
    linetype or lineweight becomes ByBlock, so that the INSERT's own properties apply (AutoCAD's convention, and
    Pythagoras' "recolourable when one colour"). Its snap points stay in it as POINTs with the `snap` role, which Mercator
    does not draw.
  - **A line style becomes an LTYPE.**
    - Dashes on the line between the two hotspots become its elements, and a POINT on that line becomes a dot (0).
    - Anything off that line is the complex part. Mercator draws it (D32); how it leaves in a DWG or DXF is S2's
      question.
  - **A pattern becomes a HATCH pattern:** the tile's straight lines become line families. An arc becomes chords, as a
    DWG pattern holds lines only (S2).
  - **Block names** are `<group>$<name>`. A clash with a different definition gets a suffix.
- **D25 — An item is copied on use, with its source.**
  - The copy carries MERCATOR xdata naming its source: the style drawing's id, the layer's handle and the style drawing's
    version.
  - A drawing never needs its library to open (Pythagoras and DWG agree).
  - **Update from library** is a command; it never happens by itself.
- **D26 — A placed symbol snaps at its hotspot (`insertion`) and its snap points (`node`), and its drawn geometry does
  not snap.** That is MicroStation's point cell, and it makes D2's explicit snap points mean something. An INSERT of any
  other block keeps snapping into its geometry, as today (F3).
- **D27 — Insert symbol** (`insertSymbol`, Draw group):
  - **A picker** of the user's style drawings and the starter, with search and recent items.
  - **Placement:** an insertion point; then a rotation when the item is rotatable; then a scale when it is real-world
    size. It repeats until Escape.
  - **Ctrl cycles the insertion point** through the hotspot and the snap points, as AutoCAD's dynamic blocks do (F11).
    This is Claude's addition, and the owner may drop it.
- **D28 — A point's symbol** (the Point tab):
  - "Symbol" is the drawing's `$PDMODE` or a library symbol.
  - **Choosing a symbol** replaces each selected POINT by an INSERT at the same place, with its layer, colour and comment
    (D6). A node that links linework to the point moves to the INSERT's insertion point (S4).
  - **Choosing `$PDMODE` again** writes POINTs back.
- **D29 — Each drawing has a scale,** `1:n`, 1:500 by default (Pythagoras' import default). It is set in the drawing's
  properties and shown in the status bar. It is kept where AutoCAD keeps one, `$CANNOSCALE` and its scale list, if our
  model has them; otherwise in MERCATOR data in the named-object dictionary (S3).
- **D30 — The Navigate size toggle has four states:** "As each item says" (the default, D5), then the three modes of D4
  as overrides for the whole view. The browser remembers it, as it does the drafting toggles. Print and export ignore it.
- **D31 — How print-size items are drawn** (S1):
  - **A symbol drawn "as printed"** goes into the tiles as an INSERT does today.
  - **A fixed or "at least 8 px" symbol** is an instance of its block's geometry, which the GPU places each frame, as the
    `$PDMODE` points are (§5.18).
  - **Dash lengths** take a per-linetype scale in the shader.
  - **Patterns** are already drawn by the shader (F2), so their spacing scales the same way. Every line family is drawn,
    not only the first.
- **D32 — A complex line style draws its off-line geometry once per period along the path,** as instances, with its
  dashes in the shader.

**Planes (#771)**

- **D33 — The Plane command** (`plane`, Draw group; Pythagoras' *polygoon*):
  - D7's gestures build a closed boundary from pieces of the picked entities, between consecutive intersections.
  - The result is an associative HATCH whose boundary names those entities, with the current fill style.
  - Whether an associative hatch may name entities that only part of the boundary uses, as AutoCAD's pick-point hatches
    do, is S4's question.
- **D34 — The Plane tab:**
  - **Fill:** Solid, Pattern or Shading (12–100 %).
  - **Pattern:** chosen from the built-in ones (D36) or the user's libraries.
  - **Fill colour:** ByLayer, ByBlock, Index or True colour (D72 of the main PRD).
  - **Background colour:** DXF group 63, AutoCAD's HPBACKGROUNDCOLOR.
  - **Also:** transparency, scale and angle.
  - **Border** stays as D79 of the main PRD.
  - A plane's fill can be set to **None**. How a DWG stores a HATCH with no fill is S2's question (d).
- **D35 — Associativity** (S4):
  - A command that changes a boundary entity regenerates its associative hatches in the same command, as one undo step.
  - A command that breaks the boundary open (BREAK, TRIM inside it, EXPLODE, ERASE) makes the hatch non-associative and
    leaves it where it was. That is AutoCAD's behaviour [U]; S4 confirms it.
- **D36 — The built-in fill patterns** are Pythagoras' set, drawn by us: horizontal, ±45°, cross, the *bies* variants,
  and shading at 12, 25, 50, 75 and 100 %. Whether shading is a dense pattern or a transparent solid is S2's question.

**#778's drafting items**

- **D37 — The coordinate systems:**
  - **Stored:** the named systems in the DWG's UCS table, the active one in the header (`$UCSNAME`, `$UCSORG`,
    `$UCSXDIR`, `$UCSYDIR`; F6).
  - **The UCS command** uses AutoCAD's prompts: Origin (one point moves it, two points also turn it; the default),
    Object (a line), Named, World and Previous.
  - **A temporary system** (Pythagoras') is not saved.
  - **A Coordinate systems panel** lists the systems to activate, rename and delete, with **Plan view**.
  - **What follows the active system** (the risk of Q8: a path that is missed silently mixes world and user
    coordinates):
    - typed coordinates, absolute and relative, and dynamic input;
    - ortho and polar, and the grid;
    - the readout, labelled with the system's name;
    - TEXT's default angle and RECTANGLE's axes.

    M8 lists every point-entry path and tests each.
- **D38 — The axis indicator** (D10):
  - **What it shows:** a white 3rem × 3rem square at the toolbar's end, with the active system's X (red) and Y (green)
    arrows turned as they stand on screen. Its name is in the tooltip.
  - **Pressing it** toggles the axes on the drawing: two lines through the origin, labelled X and Y. While they show, the
    square looks pressed.
- **D39 — TEXT and MTEXT:**
  - **TEXT** uses AutoCAD's prompts: a start point (with Justify and Style), a height, and a rotation that defaults to the
    active system's X axis. Then the text is typed in place.
  - **MTEXT:** two corners, then the in-place editor (S6). It takes paragraphs, line breaks, bold, italic, underline, and
    height and colour per run, as MTEXT codes.
  - **Editing:** a double-click edits either.
  - **Styles:** the drawing's current text style (`$TEXTSTYLE`). New text styles and fonts stay in Stage 4.
- **D40 — PERP and PAR, Pythagoras' way:**
  1. **The reference:** pick a line. PAR on an arc or circle draws a tangent line (F10).
  2. **The start:** an existing point, a point on a line (any line, snapped), or coordinates. On a line, the command
     line and dynamic input offer three fields: the perpendicular distance (first), the distance from that line's nearer
     end, and the distance from its other end. Tab moves between them.
  3. **The end:** it follows the mouse, held perpendicular or parallel. Near a line, it takes the intersection, which the
     marker shows. Elsewhere it takes a typed length.

  That is #778's first item exactly.
- **D41 — Draw parallel** (`drawParallel`): pick a line, then LINE or PLINE is held to its direction until the command
  ends. It is a direction lock, like ortho along any axis.
- **D42 — The comment:**
  - **Stored** as a MERCATOR xdata string (1000), split into strings of at most 255 characters [U: the DXF limit].
  - **On a symbol's INSERT** it is also an invisible ATTRIB `COMMENT`. Pythagoras' import then puts it in the point's
    comment, and AutoCAD shows it.
  - **Set from:** "Comment…" on the shape menu (for the whole selection, as "Commentaar aanpassen"), and a Comment row
    in the properties panel.
  - **Found by:** "Comment contains" in quick select, and a tooltip on hover (on touch, the properties panel).
- **D43 — The layer states** (D14):
  - **The lookup:** `MercatorLayerMode`.
  - **DWG and DXF:**

    | State | Written as | Read from |
    |---|---|---|
    | Edit | no flag | no flag |
    | Snap | Locked | Locked |
    | Frozen | Locked plus MERCATOR xdata `noSnap` on the LAYER record | Locked with `noSnap` |
    | Hidden | Frozen | Off or Frozen |

    An untouched layer keeps its flags as they were read (D32 of the main PRD).
  - **What each state allows:**

    | State | Drawn | Snaps | Picked, selected and edited |
    |---|---|---|---|
    | Edit | yes | yes | yes |
    | Snap | yes | yes | no |
    | Frozen | yes | no | no |
    | Hidden | no | no | no |
  - **A change is an edit:** it needs the lease, is undoable and saved, and live viewers see it. A tab that only views
    changes its own view, for the session, as today.
  - **New shapes go on Edit layers only.** The layer picker marks the others.
  - **The panel's controls:** the dropdown replaces the on, freeze and lock toggles. Per-viewport freezing in layouts
    is unchanged.
- **D44 — Pythagoras' commands** (English ids; nl uses Pythagoras' labels):
  - **`lengthenLine`** ("Verleng lijn"): click a line near an end, and the end follows the cursor along the line, or
    takes a typed length. Ctrl or Alt keeps the original and draws a copy.
  - **`extendSelected` and `trimSelected`** ("Verleng/Verkort geselecteerde lijnen"): the selection, then the boundary.
    Each line extends or trims to the boundary's line, extended.
  - **`connectTrim`** ("Verbind/Verkort/Projecteer"): a line, then an object. The line extends or trims to their
    intersection, extended. A double-click on the object brings both to it. The command repeats. The help says nothing
    about "Projecteer" beyond those two clicks (re-read).
  - **The node command `connect` becomes `linkVertices`,** and the keymap presets follow (D18: no compatibility).
- **D45 — Import into** (`importInto`, and an item beside the toolbar's export):
  - **The options dialog** (Pythagoras'):
    - blocks as symbols (INSERTs with their definitions; the default), as points, or exploded;
    - hatches as planes (the default), exploded, or skipped;
    - the scale of texts and symbols, and the units.
  - **Placement:** when both CRSs are known, the file's is transformed to the drawing's (proj4, §5.25), which replaces
    the clipboard's refusal. Otherwise the coordinates are taken in the active system, as in Pythagoras.
  - **Names:** the drawing's own win, and missing ones are added.
  - **Blocks travel with their definitions:** the clipboard learns to carry them, which symbols need too (D24).
  - **Undo:** a file that fits in memory is one command; a larger one takes S7's append path.

**The starter, and the rest**

- **D46 — The starter style drawing:**
  - **Access:** the system owns it, every user (anonymous included) reads it, and nobody edits it. It is an exception to
    D26 of the main PRD that holds for this drawing alone. "Copy to my style drawings" makes a user's own copy.
  - **Source:** our own source, never Pythagoras' or Autodesk's files. Startup seeds it through the C# build of our
    DWG/DXF library (S10).
  - **Contents (the owner reviews the list):**
    - point symbols like Pythagoras' built-ins;
    - survey symbols: tree, pole, manhole, hydrant, lamp post, boundary stone;
    - line styles: fence, hedge, railway, slope and wall;
    - fills: D36's, plus brick, grass, water and concrete.
- **D47 — Translations and commands:**
  - Every new command joins the registry with en, fr and nl labels (`translations.json`) and a place in a tool window:
    - Plane, Insert symbol, TEXT, MTEXT and Draw parallel in Draw;
    - the Pythagoras commands in Modify;
    - UCS in Navigate.
  - No preset binds a key to a new command unless Pythagoras or AutoCAD has one (shortcuts PRD §2 F8).

## 4. Where each piece lands

| Piece | Files |
|---|---|
| Linetype table, built-ins, data texture | `libs/mercator/render/src/linetypes.ts`, `shaders.ts`, `renderer.ts` |
| Linetype list and adding a record | `app/viewer/view.worker.ts` (`:898`, `:921`), `app/viewer/shape-object.ts`, `style-objects.ts`, `libs/mercator/cad/src/table-add.ts` |
| Layer states | `libs/mercator/snap/src/cell-snaps.ts` (`layerFilter` split by purpose), `app/viewer/layers-panel.component.*`, the worker (a `layerState` edit), `App_Data/Model` (`MercatorLayerMode`) |
| Style drawings | `Mercator.Library/Entities/Drawing.cs` (`Kind`, `Scale`), the drawing list's query, a new `libs/mercator/snap/src/styles-library.ts` (items, validation, item → block/LTYPE/pattern), a Styles panel in `app/viewer/` |
| Symbols | `insertSymbol` in `drafting-commands.ts`, `primitives.ts` (snap points, D26), `clipboard.ts` (block definitions), `render/src/points.ts` and `renderer.ts` (instances, D31) |
| Planes | `plane` in `drafting-commands.ts`, `render/src/draw.ts` (every line family, shading), the snap library's modify commands (associativity), `styles.ts` (Plane tab) |
| Coordinate systems | `libs/mercator/core/src/commands.ts` (point entry), `snap/src/tracking.ts` (ortho, polar), the grid, `app/viewer/` (the readout, the indicator, the panel), `render` (Plan view, S5) |
| TEXT and MTEXT | `drafting-commands.ts`, an in-place editor in `app/viewer/`, `render/src/text.ts` |
| PAR, PERP, Draw parallel | `drafting-commands.ts`, `core/src/commands.ts` (the station fields) |
| Pythagoras' extend, trim and connect | `modify-commands.ts`, `more-modify.ts`, `node-commands.ts` (renamed command) |
| Comments | `snap/src/properties.ts`, the shape menu, `selection-commands.ts` (quick select) |
| Import into | `app/import/`, `stream-import.worker.ts`, the worker's paste |
| Starter | a seeder in `apps/Mercator/Mercator/Services/`, its source under `apps/Mercator/Mercator/App_Data/` or a generator (S10) |

## 5. Spikes

Each spike ends with its findings written into this file, with their evidence.

- **S1 — Print-size styles on the GPU.**
  - **Question:** can fixed and "at least 8 px" symbols, scaled dashes, every pattern family and complex line styles'
    geometry hold the frame gate (p95 ≤ 16.7 ms, §5.19 of the main PRD)?
  - **Measure** with 100,000 symbol instances on the densest corpus view (`D:\Papa\Opmetingen`: read it, never copy it
    into the repository).
  - **Output:** D31 and D32 confirmed, or the instancing changed.
- **S2 — Our styles in DWG and DXF.**
  - **(a)** A line style's dashes as an LTYPE.
  - **(b)** Off-line geometry three ways: written as an `.shx` beside the export, as Pythagoras does; exploded into
    geometry on export; or both, as an option.
  - **(c)** A tile as `.pat` line families, and the chords for an arc.
  - **(d)** A plane with no fill.
  - **(e)** Shading as a pattern or as a transparent solid.
  - **Checked** with ezdxf and LibreDWG (CI), in Pythagoras (driven through windows-mcp, our files only), and in
    TrueView or ODA by the owner.
  - **Output:** D24's line style and pattern rules, D34's None and D36's shading.
- **S3 — The drawing's scale in DWG.**
  - **Question:** does our model hold `$CANNOSCALE` and the scale list (`ACAD_SCALELIST`)? What do AutoCAD and
    Pythagoras do with them?
  - **Output:** D29's storage.
- **S4 — Associativity.**
  - **List** every command that edits a boundary entity (move, rotate, scale, mirror, stretch, grips, offset, trim,
    extend, break, join, explode, erase, and D44's), with what happens to its hatch.
  - **Measure** a regeneration on the corpus's associative hatches.
  - **Check** partial-boundary associativity (D33), and a node that moves from a POINT to an INSERT (D28).
  - **Output:** D35.
- **S5 — Plan view.**
  - **Question:** what turning the view costs:
    - the renderer's matrix;
    - tiles whose screen boxes turn, and the rasters;
    - the gestures, the zoom window and the selection rectangle (a turned rectangle in the world);
    - the loupe.
  - **Measure** the frame gate.
  - **Output:** D9's Plan view as planned, or limited.
- **S6 — The MTEXT editor.**
  - **Question:** does a DOM overlay over the WebGL canvas work, turned, with IME and a phone's keyboard, on desktop and
    at 390 × 844?
  - **Output:** D39's editor.
- **S7 — Import into a drawing of any size.**
  - **Compare** a streaming append, cell by cell, with one command, for undo, the save and memory, on a 100 MB DWG of
    the corpus.
  - **Output:** D45's large-file path.
- **S8 — The round trip through Pythagoras.**
  - **Open in Pythagoras** our DXF and DWG of symbols (INSERT and ATTRIBs), comments, layer states, user systems and
    planes. Open Pythagoras' own export of the same in Mercator.
  - **Output:** the mappings of D6, D42, D43 and D37, confirmed or corrected.
- **S9 — The ISO 128 lengths.**
  - **Read** the element lengths of line types 02–15 from a primary source (ISO 128-2 or a published table of it). The
    investigator's were from memory [U].
  - **Output:** D20's table.
- **S10 — The starter.**
  - **Questions:** how it is authored (a hand-drawn DXF as source, or a generator), how it is seeded (our library's C#
    build on the server, at startup, when its version changes), and how its read-only sharing fits D26.
  - **Output:** D46's mechanism, and the contents list for the owner.

## 6. Plan

TDD: a red test first for every behaviour. By the owner's Mercator rule
(`feedback_mercator_subagents_worktrees_allowed`):
- Agents write each milestone's code and tests, and run only their own unit-test files.
- The main thread merges, then runs the Nx app build and the E2E tests once, at the end.
- Shared files (`translations.json`, the worker, the viewer, this PRD) are written by one agent at a time, or in the
  main thread.
- A worktree resolves `@mintplayer/mercator-*` from the main checkout, so an agent works inside one library, or tests
  after its change lands.

| # | Milestone | Depends on | Red tests first | Status (2026-12-07) |
|---|---|---|---|---|
| M0 | Spikes S1–S10 | — | — | Not started |
| M1 | Linetypes (#770): the built-in set, the data texture, the grouped list, a record added on choice (D20–D22) | S9 | Unit: `LinetypeTable` past 16 types and 6 elements; the list's groups; the style command adds the record and one undo removes both. E2E: Dash-dot-dot set on a line of a drawing that lacks it | Not started |
| M2 | The four layer states, saved (D14, D43) | — | Unit: the filters per purpose; the DWG mapping both ways. E2E: a Snap layer's line snaps but can't be picked; a Frozen one neither; Hidden doesn't draw; the state survives a reload | Not started |
| M3 | Style drawings: `Kind`, New style drawing, the Add layer dialog, Hotspot and Snap point, the Styles panel and its checks (D2, D3, D5, D23) | — | Unit: item validation. E2E: a symbol layer with two hotspots is refused, and with one is listed | Not started |
| M4 | Symbols: block from item, copy on use, Insert symbol with Ctrl cycling, the Point tab's symbol, snaps (D6, D24–D28) | M3, S4 | Unit: block from layer (ByLayer → ByBlock, snap points kept); the snaps of a placed symbol. E2E: insert a symbol, snap to its snap point; a point given a symbol becomes an INSERT | Not started |
| M5 | The drawing's scale, the display modes, the Navigate toggle (D4, D29–D31) | S1, S3, M4 | Unit: a print-size item's size per mode at 1:500. E2E: the toggle's four states change a symbol's size on screen | Not started |
| M6 | Line styles from style drawings, complex line styles drawn (D24, D32) | S2, M1, M3, M5 | Unit: segment → LTYPE elements; off-line geometry per period. E2E: a fence style set on a polyline | Not started |
| M7 | Planes: the Plane command's gestures, the HATCH, the Plane tab, built-in and library patterns, every family drawn, associativity (D7, D33–D36) | S2, S4, M3 | Unit: boundary from picks, islands; each S4 command regenerates. E2E: three lines and an arc picked, a plane made, Pattern chosen, a boundary line moved and the hatch follows | Not started |
| M8 | Coordinate systems: UCS, the panel, the temporary system, every point-entry path, the indicator, Plan view (D8–D10, D37, D38) | S5 | Unit: each point-entry path under a turned system. E2E: a system by two points; ortho follows; the indicator turns; pressing it shows the axes | Not started |
| M9 | TEXT and MTEXT (D11, D39) | S6, M8 | Unit: TEXT's default angle under a system; MTEXT codes. E2E: a TEXT placed and edited by double-click; an MTEXT with two paragraphs | Not started |
| M10 | PAR, PERP and Draw parallel, Pythagoras' way (D12, D40, D41) | M8 | Unit: the three station fields; the end at the first line met. E2E: #778's first item, typed | Not started |
| M11 | Verleng lijn, Verleng/Verkort geselecteerde lijnen, Verbind/Verkort/Projecteer; `connect` → `linkVertices` (D15, D44) | — | Unit: each on lines and arcs, extended intersections, the double-click. E2E: two lines connected to their corner | Not started |
| M12 | Comments (D13, D42) | M4 | Unit: the xdata string split; the ATTRIB on a symbol. E2E: a comment set on two shapes at once, found by quick select | Not started |
| M13 | Import into (D16, D45) | S7, M4 | Unit: names, CRS transform, blocks travel. E2E: a DXF imported into an open drawing, undone | Not started |
| M14 | `.lin` and `.pat` import into a style drawing; a style drawing's export | M6, M7 | Unit: both parsers on hand-written files of our own | Not started |
| M15 | The starter style drawing (D17, D46) | S10, M4, M6, M7 | Unit: the seeder; read-only access. E2E: a new user sees the starter and copies it | Not started |
| M16 | Docs: pointers in `mercator_PRD.md` (§5.18, §5.21, §5.35, §5.37, §5.40, §5.54, §5.55, §6, grill Q24), this file's log; then the one build and test run, and the pull request | all | — | Not started |

## 7. Out of scope

- **Point clouds** and #778's section item (D1; #762, Stage 7).
- **#758** (CSV/XML import through the symbol library) and **#759** (projections).
- **`.PYT`** (D3 of the main PRD).
- **Pythagoras' layer groups and per-layer scale ranges.**
- **Dimension and leader commands; new text styles and fonts** (Stage 4).
- **Organisation-shared libraries.** Sharing comes in Stage 4; only the starter is shared before then.
- **Dynamic blocks' parameters**, beyond D27's Ctrl cycling.
- **Stage 3's survey points** (number, code and Z as ATTRIBs). D6 only prepares them.

## 8. Risks

- **Size.** This is the widest Mercator pull request after the stages. Mitigation: the spikes first, then milestones by
  library, in worktrees, and one build and test run at the end.
- **Associativity across about 25 commands (D35).** A missed command leaves a hatch behind its boundary. S4's list, with
  a test per command, covers it.
- **Coordinate systems touch every point-entry path (D37).** A missed path mixes world and user coordinates silently.
  M8's list, with a test per path.
- **Plan view (S5)** reaches the renderer, the tiles, the rasters and the gestures.
- **Complex line styles in DWG (S2).** AutoCAD needs an `.shx` for anything off the line; until S2 decides, a fence
  style may leave as plain dashes.
- **Pythagoras compatibility** is checked only by S8, by hand.
- **The starter's drawing work (D46)** is judged against Pythagoras' and AutoCAD's sets.
- **D18 drops compatibility.** Drawings stored since the deploy of 2026-12-03 may stop opening; the owner accepts that.

## 9. Log

- 2026-12-07:
  - Five investigators read the code (styles; #778's tools), Pythagoras' installed help, and AutoCAD's and other CADs'
    linetypes, hatches, symbol libraries and drafting tools (§2).
  - Checked by hand: the shader's table, the style kinds, the hatch drawing, the linetype lists, PAR and PERP, the layer
    filter, the clipboard's blocks, the snaps inside an INSERT, the session-only layer state, the user settings, and
    Pythagoras' perpendicular, parallel and Verbind pages.
  - The owner was grilled: Q1–Q16 and Q13b, giving D1–D19. Claude's D20–D47 follow from the evidence.
  - This PRD and plan written on `feat/778-mercator-styles-symbols`.
