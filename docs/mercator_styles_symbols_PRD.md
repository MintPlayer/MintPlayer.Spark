# PRD and plan: Styles, symbols, planes and the drafting tools of #778 (#770, #771, #778, #752, #757)

**Status (2026-12-08):** built, M1–M18 (§6's status column says what each leaves open). Branch
`feat/778-mercator-styles-symbols`, **one pull request for all of it** (D19). D1–D19 (§3) are the owner's, from the grill
of 2026-12-07; D20–D47 are Claude's, taken from the evidence below and open to the owner's override; D48 and D49 (the
Pythagoras imports) are the owner's goals of that night. D50–D52 came from S7 and the `.pyt` checks; D53–D57 from the
owner's review in the browser on 2026-12-08. Spikes S1–S12 (§5), milestones M1–M18 (§6). What the pull request leaves
open is gathered in **#802**.

This file is both the PRD and the plan. It covers:
- #770 (linetypes);
- #771 (fill styles);
- #778 (Mercator features), except its point-cloud item (D1), carried to #762;
- #752 (custom point, line and hatch styles), except the point labels, which stay in Stage 3;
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
  - **Since #804** (`docs/mercator_line_tools_PRD.md` D15): TRIM, BREAK and LENGTHEN stay too, and Knip object and
    Verdeel object join them as Remove slice and Split.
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
  - **#811** (`docs/mercator_style_editor_PRD.md` D7): the list is the properties panel's alone, and it follows the
    library, which loads with the drawing; before, it listed only what was read when it was made, often no library.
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
  - **Amended by the library update** (`docs/mercator_library_update_PRD.md`, 2026-12-13): the command never worked for a symbol, and does
    now (its D1). A copy also finds its item after the library was deleted and uploaded again (D3), it is outdated only when it looks
    different (D16), and a message says so when the drawing opens (D17). Patterns take part too (D19).
- **D26 — A placed symbol snaps at its hotspot (`insertion`) and its snap points (`node`), and its drawn geometry does
  not snap.** That is MicroStation's point cell, and it makes D2's explicit snap points mean something. An INSERT of any
  other block keeps snapping into its geometry, as today (F3).
- **D27 — Insert symbol** (`insertSymbol`, Draw group):
  - **A picker** of the user's style drawings and the starter, with search and recent items. It shows each symbol's shape, and the folder
    of two libraries with the same name (`docs/mercator_library_update_PRD.md` D9, D18).
  - **Placement:** an insertion point; then a rotation when the item is rotatable; then a scale when it is real-world
    size. It repeats until Escape.
  - **Ctrl cycles the insertion point** through the hotspot and the snap points, as AutoCAD's dynamic blocks do (F11).
    This is Claude's addition, and the owner may drop it.
- **D28 — A point's symbol** (the Point tab):
  - **#811** (`docs/mercator_style_editor_PRD.md` D4): the Style dialog is gone; the properties panel shows the Symbol
    button when its form's shapes are points.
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
  - **#811** (`docs/mercator_style_editor_PRD.md` D3): the Plane tab is gone; its Fill and Border are `MercatorShape`'s,
    on the properties panel, and the Pattern list follows the library (D7).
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

  > **Superseded in part** by `docs/mercator_point_on_shape_PRD.md` D9 and D10: the start takes two clicks. A click on a
  > line holds the start, and a panel at the cursor asks for D (first) and the distances along that line; Enter places
  > it. The station fields in dynamic input are gone. D40's E2E test tested nothing (that PRD's F4) and was replaced.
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
- **D44 — Pythagoras' commands** (English ids; nl uses Pythagoras' labels). **Corrected by #804**
  (`docs/mercator_line_tools_PRD.md` F9, D2, D18–D20): `lengthenLine` always leaves the original *point* and the lines
  on it where they are, and Ctrl or Alt makes no copy; a typed number is the change, not the total; `lengthenLine` takes the line, then the
  end; and `connectTrim` keeps the part clicked, takes a point first (Projecteer), and offers Both beside the
  double-click.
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
- **D48 — Pythagoras' symbol library is imported into a style drawing** (the owner, 2026-12-07, during the
  implementation: "Ideally we should also be able to import pythagoras their *.lib symbol-library files").
  - **What it is:** `PYTHAGOR.LIB` is one file per installation, holding the library's symbols, line styles and
    patterns. Each is named group + name, and is scale-dependent (real size) or not (print size). A symbol can be
    rotatable and north-oriented. The library's location is set under Configure, which can also back it up and restore
    it. Source: Pythagoras' help, `symbols_line_style_pattern.htm`, `create.htm`, `configure.htm`.
  - **How it imports:** the Styles panel's Import takes a `.lib` beside `.lin` and `.pat`. Each object becomes an item
    of the open style drawing, through M14's seeds. It is M17.
  - **Into the account, one style drawing per group** (decided 2026-12-07 without the owner, who was asleep; their goal
    names "into the user's account"):
    - My drawings' Upload takes a `.lib` too. It makes one style drawing per Pythagoras group, named after the group.
      **Amended by #819** (`docs/mercator_drawing_folders_PRD.md` D7, 2026-12-10): a library of several groups puts its
      style drawings in one new folder named after the file, which opens once they are imported.
    - The reason is D23: a style drawing's name is its group, so an item keeps the key `<group>$<name>` (D24) it has in
      Pythagoras.
    - **Uploading a library that is already there** asks: Replace, Keep both or Cancel (`docs/mercator_library_update_PRD.md` D8). Replace
      keeps the style drawings, so what was placed still finds its symbol.
    - How: each group is the new-drawing template with the group's items added (`addStyleItems`, snap), written as DXF
      and imported as the starter's copy is (D46). Nothing new on the server.
    - The owner's library has 19 groups (21 since #802 reads it whole): three of 195 to 244 items, the rest 1 to 17. It uses 19 of the 100 drawings
      an account may hold (D29 of the main PRD).
    - A refusal (the quota) stops the upload; the groups made before it stay, and the message says why.
    - The trap: a user near the quota gets part of the library. The Styles panel's Import, into one open style
      drawing, is the way round it.
  - **What an item keeps** (2026-12-07):
    - **Fills:** 320 elements, each a solid HATCH. A `Draft` cannot hold one, so `SeedShape.draft` also takes a
      `SeedFill`. In the style drawing a hatch reads as its outer ring, closed (`draftOfEntity`, as a SOLID reads). The
      symbol's block keeps the hatch's own records, so the fill goes with it.
    - **Fills in a line style:** they show as their outline, because a line style's off-axis shapes are drawn from
      their drafts (`lineTypePlan`).
    - **Colours:** a shape keeps its pen colour as a true colour. Black (0, 0, 0) means "the item's own" in
      Pythagoras, so that shape stays ByLayer, which a block turns into ByBlock.
    - **Texts:** 262, dropped and counted. The parser does not find a text's position.
    - **Corrected by #802** (`docs/mercator_pythagoras_PRD.md` F17, F18, D9, D10, 2026-12-12): the fills above were counted
      but never drawn. They are now, and the texts come along as MTEXTs, at their place.
    - **Pen widths:** decoded. Their unit was unknown (S11); it is hundredths of a millimetre, and since D56 each line
      takes its pen's width as its weight.
  - **Test data:** the owner exported their own library to a local folder. It is read-only, never copied into the
    repository; the tests use synthetic bytes.
  - **Still out of scope:** the `.PYT` drawing format (§7). **Reversed by D49.**
- **D49 — Pythagoras' drawings (`.pyt`) are imported into the user's account** (the owner's goal, 2026-12-07, late:
  "The Mercator web-app is capable to import pythagoras files (.pyt) and ideally also symbol-library-files into the
  user's account").
  - **What it reverses:** the main PRD's D3 (`.PYT` out of scope) and §7's line here. Since the owner did not ask for a
    separate pull request, it lands in this one (one pull request per task).
  - **How it imports:** a `.pyt` is read in the browser into the library's model (`CadDocument`), as a DWG or a DXF is.
    It then goes through the same upload (a new drawing) and Import into (D45) as they do. Survey points become INSERTs
    of their symbol with ATTRIBs (D6), as Pythagoras' own DWG export writes them (S8). Symbols become blocks, line
    styles linetypes, and planes hatches.
    - **The rule is "as the DWG export writes it".** Wherever the format leaves a choice (a text's height, a ring's
      closure, a built-in symbol's shape), the reader follows what Pythagoras 2025 wrote for the same drawing (S12).
    - **Built into the new-drawing template.** A bare `CadDocument`'s tables have no handles, so a drawing read alone
      could not be stored: the upload failed with "A Table without a handle is held twice". The app fetches
      `/templates/new-drawing.dxf` (`newDrawingTemplate()`), and the reader adds its layers, blocks and linetypes to that
      document (`PytReadOptions.document`, `readCadFile(…, { template })`), as a new drawing starts from it.
    - **No library needed.** Every drawing stores every symbol it uses: 0 of 24.4 million points in the owner's 124
      drawings name a symbol the drawing does not hold. The built-in symbols (CROSS, SQUARE, TRIANGLE, …, INVISIBLE) are
      drawn from shapes measured off the DWG export.
    - **Left out, and noted on the upload:** the sheet layout (frame, legend, scale box: in paper space in the DWG) and
      raster images. The automatic labels are read since D51. Circles, text boxes, coordinate systems (which S12 took for
      dimensions) and whole line styles are read since #802 (`docs/mercator_pythagoras_PRD.md` F11–F13, F19, D5–D7).
  - **The library (`.lib`) in the same upload:** one style drawing per group (D48). The items of a group are laid out in
    rows beside one another (`layoutSeeds`), so a group's 50 symbols no longer lie on top of each other at the origin.
  - **Ground truth:**
    - The owner copied 124 `.pyt` drawings into the gitignored `artifacts/pyt`.
    - Three of them were saved as DWG by Pythagoras 2025 beside the original (S8's table).
    - The decoder is checked against those DWGs: entity counts, coordinates, layers and symbols.
    - They are client data: never committed, never quoted; tests use synthetic bytes.
  - **First look:** the file starts `SFS_ADW1`, then a u16 3 and `STI FT1P`. The library starts `STI FT3P` (S11), so the
    two are of one family. A drawing stores every symbol it uses (Pythagoras' help), so S11's symbol decoder applies.
  - **The spike is S12; the milestone M18.**
- **D50 — A selection of more than 2,000 shapes is drawn on a canvas of its own** (S7, 2026-12-08, the agent's call while
  the owner slept; the owner reviews it with the pull request).
  - **Why:** a paste selects what it pasted (shortcuts PRD D11), so an Import into leaves the whole file selected. The
    page drew a selection as an SVG element per outline. Measured on S7's surveys (§9): about 1 KB of heap and 9 µs per
    outline, and the 177,151-shape survey took the page past 9.5 GB.
  - **How:** up to 2,000 shapes, the overlay's elements as before (and the E2E tests that count them). Past that, the
    `selection-layer` canvas, between the drawing and the overlay. It is drawn one primitive at a time
    (`SnapCellSet.eachPrimitiveOf`), only the items that reach into the view, in the overlay's colour, width and dashes.
    Nothing per outline is kept.
  - **A shape under two pixels across is a square of two pixels,** from its box, its primitives not decoded. Zoomed out
    over a survey, its outlines would cover the same pixels; drawing them was 18 to 20 s a frame.
  - **Either way, the outlines are drawn again only when the selection, the snaps (`SnapCellSet.revision`), the view or
    the hidden layers changed.** A pointer move draws none.
  - **Not changed:** what a paste selects, and how a selection looks.
- **D51 — A Pythagoras label is imported as the text it shows** (S12, 2026-12-08, the agent's call while the owner slept;
  the owner reviews it with the pull request).
  - **What a label is:** Pythagoras' automatic text of another object: a point's number, Z or comment, or a line's
    length (group 17, `PytLabel`). The two surveys with a DWG export hold 152 and 224 labels; one of each is on the sheet
    layout and stays out, as the sheet's objects do.
  - **How:** an MTEXT on the label's layer, centred on its place. It is as high as a text of the label's size (its
    text style's v4, 10 when left out) on the current sheet. It lies along the label's own angle (d24, written only for
    a label along its object), or else along the drawing's rotation, and is never turned half a turn. Its colour is
    the text style's, and black or none is index 7.
  - **Checked against the DWG export:** all 151 and 223 labels match in place (under 1 mm), height, direction, layer
    and centring. The colours agree: magenta as index 6, blue as 5, (104, 25, 0) as 26, none as 7. On one survey the
    DWG writes 98 magenta labels ByLayer instead; the `.pyt` holds no layer colours to compare.
  - **The text is the one the file stores,** as Pythagoras keeps it. For a Z or a line length, that has two decimals,
    and the DWG export writes the value worked out again from the point or line to three (127 and 124 labels). Which
    of the two Pythagoras shows on screen is not checked [U]. Switching to three decimals would mean working the value
    out from the labelled object.
  - **Not kept:**
    - **The link to the labelled object.** In Pythagoras a label follows its object; here the text stays as imported
      when the point moves or its Z changes.
    - **The `*D` block** the DWG export puts each label in. In AutoCAD that is a dimension's block. A plain MTEXT is
      what Mercator edits as a text.
    - **The `\Ftxt.shx|b0;` font prefix** of the DWG's MTEXTs: the text takes the drawing's default style.
- **D52 — A Pythagoras plane gets its outline, where the DWG export draws one** (S12, 2026-12-08, the agent's call while
  the owner slept).
  - **What the DWG export does:** besides the fill, a polyline over the plane's members (an arc member is a bulge), on
    the plane's layer:
    - **a plane of the first kind** (group 9): always, in its pen's colour and width (10 → 0.09 mm, 20 → 0.20 mm).
      *Corrected 2026-12-14 (#831):* this is a path and not a plane. It is an open polyline without a fill
      ([mercator_old_pythagoras_PRD.md](mercator_old_pythagoras_PRD.md) F10, D9);
    - **one of the second kind** (group 3): when its member list's v1 is 2, in its colour g7, at 0.05 mm. When v1 is
      3 there is none, and the plane lies on a polyline the drawing holds anyway (all 58 such planes of a survey).
  - **How:** the reader writes that polyline closed, after the hatch so it draws over the fill. Its corners are the
    members with an arc's bulge, where the fill samples the arc. A boundary that names its first member again closes on
    it; the DWG writes that one open, with the first vertex repeated.
  - **Checked against the DWG export:** all 6 and 124 outlines of two surveys match in corners, bulges (3 with arcs),
    weight and layer. The colours agree (blue as index 5, yellow as 2, grey 188 the same), one grey plane's ByLayer
    aside. No plane of the second kind with v1 = 3 gets one, as in the DWG.
  - **Not known:** what v1 means to Pythagoras (a setting of the plane, by the look of it).
- **D53 — Every control says what it does, in a translated tooltip** (owner, 2026-12-08: "add or correct the title
  attribute on all <input> elements and buttons … Use translations"; asked, the owner chose the whole app and a text
  that says what the control does over a repeat of its label).
  - **Mercator's own templates:** every input, button, select, checkbox, radio, toggle and link has
    `[title]="'app.…Title' | t"`, 285 new texts in en, fr and nl. A title that shows data (a layer name, a colour
    index, a CRS code) stays; a literal or a repeated label became a what-it-does text. A palette tool's title is what
    it does plus its aliases ("Draw a straight line from point to point (L)").
  - **Accessible names unchanged:** an icon-only button whose title named it got that name as its `aria-label` first,
    and the palette keeps "Line (L)" as its `aria-label`. No spec or E2E finds a control by its title.
  - **Spark's buttons:** an action's translated description (`actions.{name}.description`, which reached the client
    but was shown nowhere) is now its button's tooltip in ng-spark: the query page, the query card, the row menu and
    the detail page, Edit and Delete included. Why it cannot run (a missing `requiresClient` method) still wins.
    Mercator describes New, Edit, Delete, Upload, New style drawing, Report a file, Copy style and Paste style.
  - **Left:** ng-bootstrap's own buttons (the menu toggle, the theme switch, the dock's tabs) belong to the other
    repository. The notification bell's tooltip is its label, which no translations file translates
    (`notifications.spa.*` falls back to English in every app).
- **D54 — An ordinary drawing's Styles window is its Layers window** (owner, 2026-12-08: the Styles window showed in a
  normal drawing, "a normal drawing should just have layers, so I guess for normal drawings that panel should be
  rebranded according to normal drawings/layers"; asked, the owner chose a Layers window, and that it replaces the side
  panel there).
  - **Why the Styles window showed:** the windows' arrangement is kept once for every drawing (§5.50), so the Styles
    window a style drawing opened stood in the next ordinary drawing too, with the style drawing's panel in it. The
    Windows menu and the top bar left it out, so it could not even be closed from there.
  - **Now:** one pane (`styles`), two faces. In a style drawing it is the Styles window (D23); in an ordinary drawing
    it is titled Layers and holds the drawing's layers, their colours and states (`app-layer-list`, the side panel's
    list, which now lives in a component of its own). The Windows menu and the top bar list it in both. One pane, so a
    kept arrangement holds one window whatever the drawing it was kept in.
  - **The Layers command** shows that window in an ordinary drawing: opened when it is closed, brought to the front
    of its stack when it is open, never closed (`withToolPaneShown`). A style drawing keeps the side panel (its
    layers are its styles), and so does a viewer without the editor (the lab's).
  - **Checked in the browser:** in an ordinary drawing the window is titled Layers with its 2 layers, the top bar's
    toggle closes and opens it, and the command opens it closed or open without the side panel; in a style drawing
    the window is Styles and the command opens the side panel (6 layers). The E2E's layer test opens Layers by the
    command, and finds the same list in the window.
  - **Where it opens:** on a wide screen, left of the default windows' columns, under the toolbar. It has no default
    place, and `withToolPane` put it in the top right corner, over the Navigate window, whose Layers tool it then hid:
    the E2E's layer test could not click it after a reload (the window's state dropdown took the click). Checked at
    1280 by 800: the window at x 536–780, Navigate at 1058–1272, and the tool clicks after a reload; the same for a
    style drawing's Styles window. On a narrow screen it is a tab below the drawing, as before.
  - **The Measure readout lets touches through** (owner, 2026-12-08, asked: "Card lets touches through"). The new
    toggle wraps a phone's top bar one row taller on CI, so the canvas lost about 34 px. The readout card (top left,
    +16 to +158 px) then covered the canvas's middle, at +154 px of 308 (before, +171 of 342), and took the touch the
    E2E's phone test aims there: no loupe. A surveyor's finger would have been swallowed the same way. The card now
    passes touches and clicks to the drawing; its buttons (End, the angle unit and its menu) keep theirs, and its text
    can no longer be selected. Checked at 390 by 844: a held touch under the card shows the loupe and places the
    point, and End still ends the measuring.
- **D55 — Lines show their weights, as each user chooses, and a line's linetype scale scales its dashes** (owner,
  2026-12-08: "I changed the dash-style of the currently selected line. However, It doesn't seem to apply. dashstyle,
  line-width... Nothing is rendered"; asked, the owner chose "Let the user choose, through his global
  settings/preferences", in this pull request).
  - **Why nothing showed** (found on a drawing of a 20 m and a 3 m line):
    - The renderer drew every line one width (`u_width`, its `lineWidth` option), so a lineweight was stored and
      never drawn.
    - A line's Linetype scale and the drawing's `$LTSCALE` were stored and never applied. The shader's `u_ltscale` was
      one renderer option, never set, and only for world-size patterns.
    - The built-in ISO linetypes are print-size (D20): ISO02W100 is a 12 mm dash and a 3 mm gap, 6 m and 1.5 m at
      1:500, so the 3 m line was one dash and looked continuous. That is how it prints; the 20 m line was dashed.
  - **Now each segment and arc carries its pen**, after its geometry: its weight in millimetres and its linetype factor
    (`SEGMENT_FLOATS` 7, `ARC_FLOATS` 8). Both are resolved where the colour is (`styleOf`):
    - **Weight** as AutoCAD resolves it: the line's own; ByLayer is its layer's; ByBlock is its INSERT's (Default at
      the top); Default is 0.25 mm, `$LWDEFAULT`'s default (Mercator's header holds no `$LWDEFAULT`). W0 is the
      thinnest line.
    - **Linetype factor:** the line's Linetype scale times the drawing's `$LTSCALE`, for world-size and print-size
      patterns alike, and for a shaped linetype's period and geometry (D32). Under "as printed, at least 8 px" the
      floor is the scaled pattern's, so the smallest dash drawn stays 8 px.
  - **The display is each user's, in their settings** (`MercatorUserSettings.LineWeightDisplay`, on every device they
    sign in on), chosen on a new **Display** page in the account area, beside Keyboard shortcuts:
    - **As printed** (the default): the weight at the drawing's scale, 0.5 mm at 1:500 is 0.25 m, so a line widens as
      the user zooms in, as on paper.
    - **Fixed on screen:** the weight's millimetres at 96 dpi, whatever the zoom.
    - **Off:** every line one pixel, as before.
    - A line is never thinner than the renderer's line width. An open editor follows a choice at once (a broadcast
      channel, as the shortcuts do). The drawing's own `$LWDISPLAY` is not read: the user's choice decides.
  - **What stays without weights:** a stored raster's image and the lab benches. The renderer's option defaults to off,
    and only the editor's view sets the user's display. A tile's box is widened for culling and for its overview raster
    by the widest weight, 2.11 mm, as the display shows it.
  - **A dashed segment's square caps take the dash or gap at its ends**, half a pixel inside them. A cap's distance ran
    past the segment and wrapped into the pattern: invisible at one pixel, but at 1 m wide the 3 m line showed a
    stray 0.2 m piece of dash before its start, and a 0.5 m one after its last gap (it is exactly two periods long).
  - **Checked in the browser** (a 20 m and a 3 m line, both 2 mm, ISO02W100, the 3 m one at Linetype scale 0.2; 1:500,
    device-pixel ratio 1.25):
    - **As printed:** both lines are 1 m wide; the 20 m line has 6 m dashes and 1.5 m gaps, the 3 m line 1.2 m and
      0.3 m, and it ends on its gap.
    - **Fixed** draws both about 7.6 device pixels wide, and **off** one pixel, the dashes the same.
    - Each choice was saved through the service the page uses, and the open editor redrew with it at once. The page
      shows the three choices with their descriptions, "As printed" chosen for a user who never chose.
    - Setting the 20 m line's lineweight to 0.5 mm in the Properties panel redrew it a quarter as wide, and the
      drawing saved.
- **D56 — A Pythagoras symbol's lines keep their pens' widths, and every wide line has round ends and joins** (owner,
  2026-12-08, on the style drawings of a real `PYTHAGOR.LIB` in daily use: "The lines seem too wide, Maybe there should
  be a line-cap specified to rounded too?"). Three read-only passes: Pythagoras' manual, the import's code with the
  library itself, and the renderer with AutoCAD's documentation.
  - **Why the lines were too wide:** the `.lib` import kept each pen's colour and dropped its width (`draftsOf`), so every
    line of a symbol fell back to ByLayer, then ByBlock, then Default: 0.25 mm, 0.125 m at 1:500, on symbols about a
    metre across. A `.pyt`'s library symbols (`librarySymbol`) dropped it too. The symbols' size is right: their
    coordinates are metres (the "Inspectieput" circles have radii 0.5 and 0.7, every symbol of the library is scale
    dependent, and the median symbol is 5 m across).
  - **A pen width is hundredths of a millimetre on paper.** The manual (`line_page.htm`): "De mogelijke waardes moeten
    tussen 0.01mm en 2.55mm liggen, met sprongen van 0.01mm", one byte. The DWG export agrees: it draws width 10 at
    0.09 mm and 15 at 0.15 mm (D52). In the owner's library 11,106 elements have width 10 and 6,708 width 1; 25, 35,
    20, 9 and 0 are rare. Line thickness is one of Pythagoras' scale-independent attributes (`viewports.htm`), so it
    does not grow with a symbol's scale factor, as a DWG lineweight does not.
  - **Now each line, polyline and circle of a symbol has its pen's weight**, the nearest of AutoCAD's
    (`pythagorasLineWeight`, shared by both formats): width 10 is 0.09 mm (4.5 cm at 1:500), width 1 and 0 the thinnest
    line. A `SeedShape` carries it as `weight`; a style drawing's entity keeps it, and so does the block a placed symbol
    becomes (only a ByLayer weight turns ByBlock). Fills keep no weight. A library imported before this keeps its
    0.25 mm lines: import it again.
  - **Round ends and joins.** A segment drew a square cap (its quad runs half the width past each end, and the coverage
    was the distance to its line), so a thick polyline showed a notch at every outer corner. An arc ended flat.
    - AutoCAD's plot styles default to the object's end and join style, which Autodesk describes as round
      ([DWG TrueView 2023](https://help.autodesk.com/cloudhelp/2023/ENU/DWGTrueView/files/GUID-1778B6B5-3356-4CA8-912A-794EC0C56D71.htm)).
      DXF stores no cap or join per entity. QCAD draws lineweights with round corners.
    - A segment's coverage is now the distance to the segment, not to its line: a capsule, so two segments that meet
      make a round join. Blending is opaque inside a line, so the overlap at a join adds nothing.
    - An arc's strip reaches past each end by the cap's angle (never more than a full turn). Its fragment shader finds
      how far round the arc it is from the angle, and past an end measures to the nearer end point. The dash distance is
      taken from that angle too, exact instead of interpolated along the strip.
    - Dashes keep square ends inside a line; a line's own ends take the dash or gap at that end, as in D55.
    - Pythagoras' manual says nothing about line ends or about how its screen shows a thickness.
  - **Checked in the browser** (a DXF of a closed triangle at 2 mm, a V of two 1 mm lines, an open quarter arc at 2 mm and
    a 0.5 mm circle; 1:500, as printed): the triangle's corners and the V's tip are round, the free ends are half discs,
    the arc's two ends are round, and the circle has no seam. No shader error.
- **D57 — A Pythagoras line style that is not scale dependent is print-size, its lengths metres on paper** (owner,
  2026-12-08, after importing the library again with D56: "what the massive white bowl is that's currently in the center
  of the window? There seem to be many lines inside it too").
  - **The bowl was the line style "Riool gemengd"**: a 6 mm period, its dash drawn with a 0.40 mm pen. The import made
    every line style world-size, so the item was 6 mm long in the world, under a line 0.2 m wide at 1:500. "Riool
    regenwater" (3.5 mm, also 0.40 mm) is the same.
  - **A line style's header holds the flag.** Our parser read the 24 bytes before the period as zeros. Over the 24
    decoded line styles of the library, the u16s at body + 46 and + 48 are both 1 on the 12 whose periods are metres
    (0.15 to 5 m: "Draad", "RioDWA", "Dashed 1-1", ...) and both 0 on the 12 of the group "Voorbeeld", whose periods are
    1 to 22 mm and whose heights 0.5 to 1 mm. Lengths like those are only sensible on paper: a 10 mm period is 5 m at
    1:500. The manual gives line styles the same "schaalafhankelijk" option as symbols (`create_line_styles.htm`).
    `sizeFlag` is the u16 at + 46; what the one at + 48 means is not known, it was 1 exactly when + 46 was.
  - **Now such a style imports print-size**, its geometry and its period times 1000: Mercator's print-size item is in
    millimetres on paper (`unitsOf`: scale / 1000 per unit). A pen width stays a thickness on paper.
  - **A symbol without its size flag is scaled the same way.** It was already print-size, but unscaled, so it would
    have been a thousandth of its size. The library has no such symbol: this follows the line styles, unverified.
  - **Not decoded:** the first u16 and the two doubles after it are 1, 0.5 and 0.5 on five of the Voorbeeld styles (the
    sewer lines) and 0 elsewhere; perhaps a dash pattern. Each of those five has one element.
  - A library imported before this keeps its world-size line styles: import it again.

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
  - **Findings (2026-12-07; Chrome, Intel Iris Xe through ANGLE D3D11, 1920 × 1080, the dev build):**
    - **Bench:** the lab bench's synthetic drawing (`/lab/render?n=100000&auto=1`) at 1:500, run once per sizing mode
      (`setSizing(500, mode)`). It is not the corpus's densest view.

      | Mode | Frame p95 (ms) | Sync p95 (ms) | CPU p95 (ms) | Sync p95 by band: overview / district / parcel / detail (ms) |
      |---|---|---|---|---|
      | printed | 16.6 | 15.1 | 0.5 | 97.8 / 5.8 / 4.2 / 6.1 |
      | fixed | 16.5 | 17.5 | 0.6 | 88.9 / 6.0 / 3.8 / 5.9 |
      | printedMin | 16.7 | 15.6 | 0.5 | 88.0 / 5.7 / 4.2 / 5.6 |

    - **Gate:** the frame p95 holds the gate in all three modes, at its edge. The overview band's 88–98 ms are its cold
      frames, the tile rasters being made (main PRD §5.19), not the sizing. No shader errors were logged.
      **D31 stands.**
    - **Not measured:** every pattern family; complex line styles' geometry (D32); background colours; an A/B against
      master on the same machine.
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
  - **Findings (2026-12-07; our writers and readers, and ezdxf; AutoCAD, LibreDWG and Pythagoras not run):**
    - **(a)** An LTYPE takes a line style's dashes (positive draws, negative gaps, 0 a dot); both writers write it and
      both readers read it back (`cad/src/export-styles.test.ts`, `lin.test.ts`).
    - **(b)** Our writer cannot produce an `.shx` (a compiled binary). **Decision:** the off-line geometry is exploded on
      export, by default (`ExportOptions.explodeLineStyles`): the `<group>$<name>$LT` block is copied along each line,
      arc, circle and LWPOLYLINE once per period, on the path's layer and colour, while the path keeps the LTYPE's
      dashes. Other entity types are skipped with a warning (`explode-linestyle.test.ts`). A `.lin` shape element is
      dropped on import and counted.
    - **(c)** `tileFamilies` turns each straight tile line into a `.pat` family when a short lattice vector runs along
      it; an arc becomes chords by a sagitta tolerance (`pat.test.ts`, numbers only, no reader drew it).
    - **(d)** A HATCH with fill None is a pattern hatch with no families plus `MERCATOR_STYLE fill=none`; our DWG and DXF
      round trips and ezdxf accept it. **Not verified in AutoCAD:** if it rejects a hatch with no families, the fallback
      is to write the boundary alone.
    - **(e) Decision (D36):** shading is a SOLID hatch with transparency 100 − level; DXF 440 and the DWG value round-trip.
- **S3 — The drawing's scale in DWG.**
  - **Question:** does our model hold `$CANNOSCALE` and the scale list (`ACAD_SCALELIST`)? What do AutoCAD and
    Pythagoras do with them?
  - **Output:** D29's storage.
  - **Findings (2026-12-07):** our model holds both. **Decision (D29):** the scale `1:n` is AutoCAD's `CANNOSCALE`, a
    DICTIONARYVAR in the root's `AcDbVariableDictionary` (value `1:n`), plus a SCALE (paper 1, drawing `n`) in
    `ACAD_SCALELIST`. The header holds no `$CANNOSCALE`, as AutoCAD's does not. The template has no variable dictionary,
    so `drawingScaleCommand` creates what is missing; `drawingScaleOf` falls back to 500. DWG (AC1018, AC1032) and DXF
    round trips keep the value and the list (`cad/src/drawing-scale.test.ts`, 15 tests). Not opened in AutoCAD.
    Pythagoras' help names no document scale, only an import default of 1:500; to it the value is an ordinary
    dictionary entry.
- **S4 — Associativity.**
  - **List** every command that edits a boundary entity (move, rotate, scale, mirror, stretch, grips, offset, trim,
    extend, break, join, explode, erase, and D44's), with what happens to its hatch.
  - **Measure** a regeneration on the corpus's associative hatches.
  - **Check** partial-boundary associativity (D33), and a node that moves from a POINT to an INSERT (D28).
  - **Output:** D35.
  - **Findings (2026-12-07):**
    - A hatch names its boundary by the source handles in its paths. `BoundaryIndex` finds the hatches that name a
      changed handle; `updateAssociative` regenerates them in the same command, and a command that breaks the boundary
      open (BREAK, TRIM inside, EXPLODE, ERASE) detaches the hatch and leaves it in place (D35, AutoCAD's behaviour).
    - **Measured** (node, vitest, this machine, synthetic): the index of 10,000 hatches builds in 31–45 ms; 10,000
      hatches regenerate in one call in 777–1,106 ms (three runs), 78–111 µs each, none detached; one hatch alone in
      0.08–0.09 ms; a boundary of one 502-segment polyline in 4.9 ms. The cost follows the named entities' segments, not
      the number of hatches: a command touching 100 hatches costs about 10 ms.
    - **Not done:** the corpus's associative hatches were not counted again (main PRD §5.55 has 25 % of 24,156). A
      boundary entity can be named by a hatch in a cell that is not loaded; the index knows only the loaded cells. A
      side table in the head (handle → hatch, cell) would close that; it is not built.
- **S5 — Plan view.**
  - **Question:** what turning the view costs:
    - the renderer's matrix;
    - tiles whose screen boxes turn, and the rasters;
    - the gestures, the zoom window and the selection rectangle (a turned rectangle in the world);
    - the loupe.
  - **Measure** the frame gate.
  - **Output:** D9's Plan view as planned, or limited.
  - **Findings (2026-12-07; the S1 bench, device and build, mode printed):**
    - **A measurement trap:** the bench's `setView` replaces the whole view, and that drops the rotation. The first
      measurement was therefore of an unturned view and is discarded. A wrapper kept the angle through `setView`, and
      the rotation was read back after each run.

      | Angle | Frame p95 (ms) | Sync p95 (ms) | Sync p95 by band: overview / district / parcel / detail (ms) |
      |---|---|---|---|
      | 0.3 rad | 20.7 | 15.2 | 86.0 / 5.4 / 3.8 / 6.2 |
      | π/4 | 16.8 | 13.7 | 88.6 / 6.3 / 4.1 / 6.1 |
      | π/2 | 16.8 | 14.5 | 71.2 / 6.1 / 4.3 / 5.8 |

    - **Result:**
      - At π/4 and π/2 the frame p95 is 0.1 ms over the unturned 16.7 ms.
      - At 0.3 rad it is 4 ms over, from one run.
      - The bands' sync times are the unturned ones.
      - **D9 stands as planned.** The 0.3 rad run is to be repeated before it counts as a regression.
    - **Not checked here:** the gestures, the zoom window, the selection rectangle and the loupe in a turned view.
- **S6 — The MTEXT editor.**
  - **Question:** does a DOM overlay over the WebGL canvas work, turned, with IME and a phone's keyboard, on desktop and
    at 390 × 844?
  - **Output:** D39's editor.
  - **Findings (2026-12-07; Chrome, the dev build, Playwright):**
    - **At 390 × 844:**
      - The MTEXT editor opens at the box's corner, inside the screen (the field at x = 20 px, its bar's buttons 28 px).
      - Typing, Enter for a new paragraph and Done store the text.
      - **Defect found and fixed:** the floating tool windows cover the right half of a phone's drawing, and the bar ran
        under the Navigate window. That hid H, Done and Cancel. Done and Cancel now come first in the bar, by the
        corner, and a tap on Done was checked to hit it (`elementFromPoint`).
    - **On desktop:** the editor is the E2E suite's (`MercatorUcsTextImportTests`).
    - **Not tested:** an IME and a real phone keyboard (Playwright types keys, not compositions), and a turned editor at
      phone size.
    - **D39 stands.**
- **S7 — Import into a drawing of any size.**
  - **Compare** a streaming append, cell by cell, with one command, for undo, the save and memory, on a 100 MB DWG of
    the corpus.
  - **Output:** D45's large-file path.
  - **Findings (2026-12-07; Chrome, the dev build, through the Import dialog into an open drawing):**
    - **Files:** two corpus DWGs, 13.4 MB (177,151 entities) and 2.45 MB (15,521 entities).
    - **Both failed before any measurement,** with "Record … is referred to, but missing". There were three paste
      defects (§9 log), which pastes between drawings shared:
      - extended data named the file's APPID records by handle;
      - a reactor pointed outside the shape;
      - other references pointed out of the shape.

      Fixed in `clipboard.ts`, with tests.
    - **One command, 15,521 entities:**
      - Laps in the worker (ms): decode 414, new entities 158, placing 72, `applyEdit` 1,578.
      - Undo after 5.8 s, saved after 9.1 s, 15,414 shapes pasted.
    - **One command, 177,151 entities:** the worker was still busy after 8 minutes. The cause is quadratic:
      `applyOperations` checked each put against the batch with `puts.some(…)`, about 2·10¹⁰ comparisons here. A set
      of the batch's handles makes it linear; `applyEdit` on the smaller file fell to 763 ms.
    - **The large file after that fix, measured 2026-12-08** (§9): Undo after 40 s, saved after about 60 s, the page's
      longest task 398 ms, the browser's largest process at most 3.6 GB. That needed a fix in how the page draws the
      selection the paste leaves (D50): before it, the page passed 9.5 GB and never finished.
    - **One command it stays** for a file of this size: the worker held it, and the save went through. A chunked append
      is not built; a file several times larger is still untested.
    - The page's heap stayed at 143–186 MB during the paste; the worker's heap cannot be read from the page.
- **S8 — The round trip through Pythagoras.**
  - **Open in Pythagoras** our DXF and DWG of symbols (INSERT and ATTRIBs), comments, layer states, user systems and
    planes. Open Pythagoras' own export of the same in Mercator.
  - **Output:** the mappings of D6, D42, D43 and D37, confirmed or corrected.
  - **The second half ran on 2026-12-12** (`docs/mercator_pythagoras_PRD.md` F1–F9): D42 and D43 are confirmed, D6 is
    corrected (a point's code is the ATTRIB `Comment`, its height the INSERT's Z), and D37's user systems do not travel
    through DWG or DXF.
  - **Findings, Pythagoras' export in Mercator (2026-12-07):** the owner saved three survey `.pyt` files as DWG with
    Pythagoras 2025. Our reader reads all three (AC1032, header version 33) with no notes:

    | DWG | Read in | INSERTs | ATTRIBs | Symbol blocks (largest) | Complex line types | Other entities |
    |---|---|---|---|---|---|---|
    | 17.6 MB | 6.6 s | 253,143 | 253,791 | 24 (41) | 4 | 1,484 polylines, 1,132 lines, 182 hatches, 67 arcs, 42 MTEXTs |
    | 8.7 MB | 3.5 s | 126,384 | 126,616 | 19 (32) | 3 | 161 lines, 26 polylines, 17 hatches, 17 arcs, 11 MTEXTs |
    | 28 KB | 71 ms | 94 | 97 | 16 (32) | 1 | 13 lines, 3 polylines |

    By structure:
    - **Survey points** are INSERTs of a symbol block with attributes. A block holds lines, circles, arcs, hatches and
      ATTDEFs. That is D6's shape: a symbol is a block, its point data ATTRIBs.
    - **The largest is also S7's case:** a real survey that is a quarter of a million INSERTs.
    - **Complex line styles** (a wall, fences, wire) are LTYPEs with one shape element each. The shape is in an `.shx`
      that Pythagoras writes beside the DWG (76–206 bytes), named in a text style. **Our import drops that element
      (M14 counts it), so a Pythagoras complex line style arrives as its dashes alone.** Reading the `.shx` beside the
      file would close this; it is not built.
    - **Planes** are HATCHes; one pattern is named "Diagonaal 45°", and 12 have no pattern name in the reader's record.
    - **Pythagoras writes no extended data of its own** (APPID ACAD only). Its comments, layer states and user systems
      therefore do not travel through DWG to be mapped.
  - **Not done:** our own DXF and DWG of symbols, comments, layer states, user systems and planes opened in Pythagoras
    through windows-mcp. D42, D43 and D37's mappings are confirmed only by our own round trips.
    - **2026-12-08, the files are ready, the check is not.** A throwaway test (deleted, not committed) built one
      synthetic drawing through the libraries' own paths and wrote it with our DWG (AC1032) and DXF writers:
      - four survey points read from synthetic Pythagoras bytes, so four INSERTs with Pointnumber, Code and Z ATTRIBs;
      - a comment on the first, so also an invisible `COMMENT` ATTRIB (flags 1), and a comment on a line (xdata only);
      - the layer states through `applyLayerMode`: Edit, Snap (Locked), Frozen (Locked + `noSnap`), Hidden (Frozen);
      - two named user systems in the UCS table, one turned 45°, and that one active in the header;
      - a plane: a HATCH over four lines.

      The files were not built by the app's export (`exportDrawing`). The handles of the new ATTRIBs and APPIDs were
      given by hand.
    - **Blocked:** the PC was locked when Pythagoras was to be driven, so nothing was opened. The owner's Pythagoras
      tab was left alone. The files are handed over in the final report of 2026-12-08.
    - **What to look at in Pythagoras:**
      - each point's number, code and Z;
      - the comment in the first point's comment field;
      - the layers' lock, freeze and off;
      - the two systems;
      - the plane's fill.
- **S9 — The ISO 128 lengths.**
  - **Read** the element lengths of line types 02–15 from a primary source (ISO 128-2 or a published table of it). The
    investigator's were from memory [U].
  - **Output:** D20's table.
  - **Findings (2026-12-07), read from two primary sources:** ISO 128-2:2022(E), Table 4 "Lengths of graphical basic
    elements" (the iTeh preview of clauses 1–5), and IS 10714 (Part 20):2001, the Indian adoption of ISO 128-20:1996,
    Table 3. With `d` the line width: dot **d**, gap 3d, short dash 6d, dash 12d, long dash 24d, space 18d. The 1996
    edition has the dot as **< 0.5d**; every other length is the same. The investigator's dashes and gaps were right;
    the dot (0) was AutoCAD's convention. **Decision (D20):** the current edition, dot = d. The renderer draws squared
    ends, which the table's lengths describe. A 0-length dot in a drawing's own record still draws one pixel.
- **S10 — The starter.**
  - **Questions:** how it is authored (a hand-drawn DXF as source, or a generator), how it is seeded (our library's C#
    build on the server, at startup, when its version changes), and how its read-only sharing fits D26.
  - **Output:** D46's mechanism, and the contents list for the owner.
  - **Findings and decisions (2026-12-07):**
    - **Who owns it:** an ordinary Drawing with a fixed id (`Drawings/00000000-0000-4000-8000-000000000d46`) and
      `CreatedBy = "mercator-system"`, which is no user's id. Every write path compares `CreatedBy` with the caller, so
      nobody can write it, administrators included. Reads have one exception, in `DrawingService.LoadReadableAsync`: the
      starter for any caller. Open, cells and rasters use it; the live channel does not (the starter never changes).
      It is listed apart (`GET /api/mercator/starter`), never among "my drawings", and counts against no quota.
    - **How it is made:** the stored content is the editor's TypeScript record format, which the server cannot write.
      So the server makes a **DXF**: `StarterCatalogue.cs` lists the items and `StarterDxf.cs` writes them into the
      committed `new-drawing.dxf` template, at startup, in memory. It is served at `GET /api/mercator/starter/source`
      with an ETag of its hash. `MercatorStarterSeeder` keeps the starter's Drawing document (metadata only) in step.
      Opening the starter answers an empty head with `readOnly` and the source; the browser imports the DXF in memory,
      as Upload does, and nothing is stored for it. `POST /api/mercator/starter/copy` makes the caller's own empty style
      drawing (quota-checked) and the browser imports the source into it through the upload session.
    - **Contents, for the owner to review** (names are data, in English): Pythagoras' point styles (Cross point, X cross,
      Measuring point, Round, Round open, Square, Square open, Triangle, Triangle filled) and a North arrow; Tree, Pole,
      Manhole, Hydrant, Lamp post, Boundary stone; Fence, Hedge, Wall, Slope and Railway line styles; Horizontal,
      Vertical, Diagonal 45, Diagonal minus 45, Cross, Diagonal cross, Brick, Grass, Water and Concrete patterns. The
      symbol "Cross" became **"Cross point"**: an item's name is its layer's, and the pattern has the same name (caught
      by `StarterStyleDrawingTests`). "Measuring point" (a circle with a cross) is a guess at Pythagoras' Maatpunt.
    - **Not verified:** that `If-None-Match` answers 304 through `TypedResults.File(..., entityTag:)`.
- **S11 — Pythagoras' `PYTHAGOR.LIB`** (D48; added 2026-12-07).
  - **Question:** the file's format, undocumented: its header, its objects, each one's kind and flags, its elements,
    colours, and how a line style stores its dashes and its repeated symbol.
  - **Source:** the owner's library, exported to a local folder (1,178,196 bytes), read-only.
  - **First look:** the file starts `STI FT3P` and is big-endian. A name is a u32 length and its bytes: a group
    ("Voorbeeld") and the object's name. Coordinates are IEEE 754 doubles.
  - **Output:** `libs/mercator/snap/src/pythagoras-lib.ts` (parser and seeds) and M17.
  - **Findings (2026-12-07; an agent, by hypothesis and dump over the owner's file; the full layout is in the parser's
    header comment):**
    - **Header:** `STI FT3P`, then u16 `0x00F0` and u32 0.
    - **Sections:** three, each a u16 count and its objects: symbols, line styles, patterns.
    - **An object:** a u16 id (from 32 upward), the group and name strings, then a body with no stored length. The
      parser reads the body to its end. On an object it cannot read, it resynchronises on the next id, so one object
      does not spoil the rest.
    - **Coordinates:** pairs are stored (y, x); a symbol's bounding box is stored (x, y).
    - **A symbol:**
      - A header of 82 bytes: u16 rotatable, a u16 (1 on every symbol), u32 north, the bounding box (8 doubles), a
        double, and an element count.
      - The elements, each followed by 10 bytes of pen width and RGB colour (the last one 8 bytes short). The tags:
        0/1 a move or a draw vertex, 2 a circle round the previous vertex, 3 a loose segment, 4 a filled area of one or
        more rings.
      - Then the texts, untagged: 58 fixed bytes and a string.
    - **A line style:** a 74-byte header holding the number of lines (offset 18), the element count (24) and the period
      (50).
    - **A pattern:** two u16s, the family count, and per family: an angle, its origin, a shift and the tile's two sides,
      then a vertex list.
    - **The owner's library:** 713 objects (653 symbols, 39 line styles, 21 patterns), the whole file consumed.
      - **Decoded:** 648 symbols, 24 line styles, 20 patterns. The symbols hold 17,277 paths, 235 circles, 338
        segments, 320 fills and 262 texts.
      - **Not decoded (21):**
        - 13 line styles of two or three parallel lines;
        - 2 line styles of another variant;
        - 5 symbols with a variant of the filled area;
        - 1 pattern.
      - **The import:** 688 items (646 symbols, 24 line styles, 18 patterns), with 4 refused because no tile repeats.
        It dropped 320 fills and 262 texts, which an item's seed cannot hold.
    - **Uncertain:**
      - The scale-dependent flag. The u16 that is 1 on every symbol cannot be it, so every symbol imports as `world`
        size. The flag must be elsewhere.
      - The (y, x) order. It was inferred from line styles and one symbol; check a symbol by eye.
      - A circle's second double, non-zero on 8 circles. It may be an arc's sweep; they import as full circles.
      - The pattern tile's order, inferred from a hexagon pattern.
      - The pen width's unit, and a few header fields.
      - Colours and pen widths are decoded but not used.
    - **Superseded by #802** (`docs/mercator_pythagoras_PRD.md` F17, F18, 2026-12-12): the file is read whole, all 713 items,
      and the layout above is wrong in places: an element starts with its pen, the pairs are (x, y) but for a path's
      vertices, tag 3 is an arc, a fill is one outline, and a pattern is a `.pat` pattern.
    - **Where it lives:** the format parser moved to `libs/mercator/cad/src/pythagoras/lib-format.ts`, so the `.pyt`
      reader (S12) can share it. The mapping to style items stays in `snap/src/pythagoras-lib.ts`.
- **S12 — Pythagoras' drawings, `.pyt`** (D49; added 2026-12-07).
  - **Question:** the container (`SFS_ADW1` …), its streams, and the drawing's objects: layers, points with their
    symbols and attributes, lines and polylines with their line styles, planes, texts, and the coordinate system.
  - **Ground truth:** S8's three DWGs that Pythagoras wrote of three `.pyt` files, compared by entity counts,
    layers, blocks and a sample of points (position, ATTRIB values).
  - **Output:** `libs/mercator/cad/src/pythagoras/` (`parsePythagorasDrawing`, `readPythagorasDrawing`, `streamPyt`) and
    M18.
  - **Findings (2026-12-07, late; an agent wrote the decoder, the main thread checked it against the three DWG exports
    and fixed what did not match). The full layout is in `pyt-format.ts`' header comment.**
    - **Container:** `SFS_ADW1`, a directory of streams (type, id, offset, size). Stream 1/1 holds the settings (the
      layer table, the sheets), 2/1 the definitions (symbols, line styles), and 3/k the objects.
    - **A stream is a tagged tree:** the top two bits of a byte give the class (a group with a count, a varint, an IEEE
      754 double, a string), the low six its field number. A field at its default is left out; a colour component left
      out is 0.
    - **Strings are UTF-8** ("ë" is C3 AB). The reader took them one byte per character at first, so three texts of one
      survey showed "Ã«" where the DWG has "ë". The library's strings are decoded the same way, with Windows-1252 for
      bytes that are not UTF-8 (`decodePytText`).
    - **The object header (g1):** v1 the sequence number (the objects refer to one another by it), v3 the code, v8 the
      layer, v10 the id. **v6 = 255 marks the sheet layout's objects:** on the two large surveys every object of the
      sheet writes it and no object of the survey does. The decoder first went by coordinates (under 1000 units is the
      sheet's), which a survey on a local grid breaks; with that rule, 53 legend symbols near (0, 0) made the large survey
      open zoomed out.
    - **Sheets:** each sheet (format, size, scale, rotation) is a group 3 in the settings; the group's v2 is the current
      sheet. The drawing's rotation is the first sheet's.
    - **A stored symbol's elements:** a move, a draw (its width in v2), a circle round the current position (d9), an arc
      round it (counter-clockwise from g10 to g11), and a fill with its corners. An element's g4 is its own colour. The
      head's g4.v11 = 0 means the symbol takes the point's colour (ByBlock); without it the symbol keeps its own colours.
      A width maps to the nearest standard line weight (10 → 0.09 mm, 15 → 0.15 mm), as in the DWG.
    - **Texts:** v8 is the size on paper (10 when left out), d17 the angle in radians, g9 the colour; the point is the
      text's centre. The DWG's height is size × 0.18875 mm ÷ the current sheet's scale, and a text that would read
      upside down on the turned sheet is turned half a turn. The decoder took d17 for the height at first, so a street
      name stood 6 m high.
    - **Polylines:** a polyline that ends where it starts is closed in the DWG, without its last vertex (1,228 of the
      1,230 rings of a survey). g7 and g8 are its bounding box.
    - **Built-in symbols, measured off the DWG:** CROSS, XCROSS and SLASH ±0.125; SQUARE and FILLED_SQUARE ±0.108333;
      TRIANGLE (−0.125, −0.108333), (0, 0.108333), (0.125, −0.108333); ARROW 0.35 long; FILLED_CIRCLE a circle with a
      solid hatch of two half arcs; INVISIBLE a cross of ±0.0125. Weights 0.09 or 0.20 mm. BATTERPNT is colour 5,
      REFERENCEPNT 6, HOTSPOT 1; the others ByBlock.
  - **Checked against the DWG exports** (S8's three surveys; the large one is 255,825 entities after the import):
    | | Matches the DWG | Differs |
    |---|---|---|
    | Points (INSERTs) | Every position exactly; rotation, layer and attribute values on at least 99.9 % | ~~The DWG names the code attribute `Comment`, Mercator `Code` (D6).~~ Both `Comment` since #802. The DWG gives a point its layer's colour; we keep its symbol's own colours |
    | Stored symbols (blocks) | All 18, 16 and 22 blocks, element by element | The north arrow's red fill: a true colour for us, index 1 in the DWG |
    | Lines, arcs | 1,132 of 1,132 and 67 of 67 on one survey; 153 of 161 lines on another (to the mm) | — |
    | Polylines | 1,374 of the DWG's 1,484 have one of ours on the same corners, closed as the DWG closes them; all 26 of 26 on another survey (2026-12-08, the planes' outlines included) | 110 do not, though none is missing: 106 share their ends with one of ours, with other vertices between (curves sampled at other points, by the look of it); 4 closed rings of 64 vertices share 6 to 8 corners with ours. None has an arc |
    | Planes (hatches) | 182 of 182 on one survey | 11 hatches of a complex line style's symbol part on another |
    | Planes' outlines (D52, 2026-12-08) | All 124 and 6: corners, bulges, weight, layer; colours the same | — |
    | Texts | 49 of 49 matched: place, height, angle, centring | One text box (kind 12) not decoded |
    | Labels (D51, 2026-12-08) | All 151 and 223: place, height, direction, layer, centring; colours the same | The DWG puts each in a `*D` block, we write a plain MTEXT; a Z or length has three decimals in the DWG, two in the file and here (127 and 124 labels) |
    | Left out | — | Sheet layout, raster images, kind 14. Kinds 5 (coordinate systems), 7 (circles) and 12 (text boxes) are read since #802 |
  - **Speed:** uploading as a new drawing took 1.8 s, 12.0 s and 5.7 s for the three `.pyt` files, against 1.0 s,
    79.4 s and 31.5 s for their DWGs.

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
| M0 | Spikes S1–S12 | — | — | Done: S1–S6, S9–S12 (S11's and S12's findings in §5). S7: three paste defects and a quadratic apply fixed, and the selection a paste leaves drawn on a canvas past 2,000 shapes (D50); the 177,151-entity DWG imports in about a minute, the page's longest task 398 ms (§9). S8: Pythagoras' exports read in Mercator; our files for Pythagoras written (2026-12-08), not opened: the PC was locked. |
| M1 | Linetypes (#770): the built-in set, the data texture, the grouped list, a record added on choice (D20–D22) | S9 | Unit: `LinetypeTable` past 16 types and 6 elements; the list's groups; the style command adds the record and one undo removes both. E2E: Dash-dot-dot set on a line of a drawing that lacks it | Done |
| M2 | The four layer states, saved (D14, D43) | — | Unit: the filters per purpose; the DWG mapping both ways. E2E: a Snap layer's line snaps but can't be picked; a Frozen one neither; Hidden doesn't draw; the state survives a reload | Done |
| M3 | Style drawings: `Kind`, New style drawing, the Add layer dialog, Hotspot and Snap point, the Styles panel and its checks (D2, D3, D5, D23) | — | Unit: item validation. E2E: a symbol layer with two hotspots is refused, and with one is listed | Done |
| M4 | Symbols: block from item, copy on use, Insert symbol with Ctrl cycling, the Point tab's symbol, snaps (D6, D24–D28) | M3, S4 | Unit: block from layer (ByLayer → ByBlock, snap points kept); the snaps of a placed symbol. E2E: insert a symbol, snap to its snap point; a point given a symbol becomes an INSERT | Done. Not done: picking a symbol by its drawn lines (it is picked at its points) |
| M5 | The drawing's scale, the display modes, the Navigate toggle (D4, D29–D31) | S1, S3, M4 | Unit: a print-size item's size per mode at 1:500. E2E: the toggle's four states change a symbol's size on screen | Done |
| M6 | Line styles from style drawings, complex line styles drawn (D24, D32) | S2, M1, M3, M5 | Unit: segment → LTYPE elements; off-line geometry per period. E2E: a fence style set on a polyline | Done. No `.shx`: export explodes the off-line geometry (S2) |
| M7 | Planes: the Plane command's gestures, the HATCH, the Plane tab, built-in and library patterns, every family drawn, associativity (D7, D33–D36) | S2, S4, M3 | Unit: boundary from picks, islands; each S4 command regenerates. E2E: three lines and an arc picked, a plane made, Pattern chosen, a boundary line moved and the hatch follows | Done; library patterns in the Plane tab came at the integration. Not done: a hatch in a cell that is not loaded does not follow its boundary (S4) |
| M8 | Coordinate systems: UCS, the panel, the temporary system, every point-entry path, the indicator, Plan view (D8–D10, D37, D38) | S5 | Unit: each point-entry path under a turned system. E2E: a system by two points; ortho follows; the indicator turns; pressing it shows the axes | Done; dynamic input's angle, the tracking tip and the loupe's cross follow the system (integration) |
| M9 | TEXT and MTEXT (D11, D39) | S6, M8 | Unit: TEXT's default angle under a system; MTEXT codes. E2E: a TEXT placed and edited by double-click; an MTEXT with two paragraphs | Done. Limits in S6 |
| M10 | PAR, PERP and Draw parallel, Pythagoras' way (D12, D40, D41) | M8 | Unit: the three station fields; the end at the first line met. E2E: #778's first item, typed | Done |
| M11 | Verleng lijn, Verleng/Verkort geselecteerde lijnen, Verbind/Verkort/Projecteer; `connect` → `linkVertices` (D15, D44) | — | Unit: each on lines and arcs, extended intersections, the double-click. E2E: two lines connected to their corner | Done |
| M12 | Comments (D13, D42) | M4 | Unit: the xdata string split; the ATTRIB on a symbol. E2E: a comment set on two shapes at once, found by quick select | Done |
| M13 | Import into (D16, D45) | S7, M4 | Unit: names, CRS transform, blocks travel. E2E: a DXF imported into an open drawing, undone | Done for a file that fits in the worker's memory. Not built: the chunked append for larger files (S7) |
| M14 | `.lin` and `.pat` import into a style drawing; a style drawing's export | M6, M7 | Unit: both parsers on hand-written files of our own | Done |
| M15 | The starter style drawing (D17, D46) | S10, M4, M6, M7 | Unit: the seeder; read-only access. E2E: a new user sees the starter and copies it | Done |
| M16 | Docs: pointers in `mercator_PRD.md` (§5.18, §5.21, §5.35, §5.37, §5.40, §5.54, §5.55, §6, grill Q24), this file's log; then the one build and test run, and the pull request | all | — | Pointers and log done. The local E2E run of the Mercator classes found two defects and three test faults, fixed (§9, 2026-12-08); rerun locally, all 18 pass. The pull request: open |
| M17 | Import Pythagoras' `PYTHAGOR.LIB` into a style drawing: its symbols, line styles and patterns (D48) | S11, M3, M14 | Unit: the parser over synthetic bytes, one per kind and flag | Done: the Styles panel's Import takes `.lib`, and the upload makes one style drawing per group (19 from the owner's library, checked in the browser), its items laid out in rows; fills as solid hatches, colours kept. 2026-12-08: pen widths as line weights (D56) and paper-size line styles (D57). Open: the 21 undecoded objects, the 262 texts, line styles of two or three lines, a print-size symbol's unit (D57) |
| M18 | Import a Pythagoras drawing (`.pyt`) as a new drawing and into an open one (D49) | S12, S11, M13 | Unit: the decoder over synthetic bytes. Checked by hand against the three DWG exports | Done: the upload and Import into take `.pyt`; the three surveys uploaded and checked against their DWGs (S12's table). 2026-12-08: the automatic labels (D51) and the planes' outlines (D52) too, each checked one by one against two DWG exports. Open: what S12's table leaves out (sheet layout, raster images, text boxes, dimensions), and D51's third decimal [U] |

## 7. Out of scope

- **Point clouds** and #778's section item (D1; #762, Stage 7). The section item is a comment on #762.
- **#758** (CSV/XML import through the symbol library) and **#759** (projections).
- ~~**`.PYT`** (D3 of the main PRD).~~ In scope since D49 (the owner, 2026-12-07).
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
- 2026-12-07, implementation:
  - Twelve agents, each in its own worktree and library, wrote M1–M15 with their unit tests: render (two), cad, snap
    (four), server, and the app (four). The main thread merged their branches, keeping both sides of every conflict.
  - The one build and test pass then found what the agents could not, since none of them compiled the app or the E2E
    project: a constant inside an interface, missing imports, the header operation typed where the worker expects record
    operations, a spec that expected the grid to vanish where it coarsens, two keys that meant two things, a starter
    symbol and pattern both named "Cross", and banned `Assert` calls in two E2E classes. The production build did not
    report the worker's type errors; the spec build did.
  - Closed at the integration: library patterns in the Plane tab (D34; `PropertyTables.pattern`, `patternPlanLines`),
    the plane's and the Style dialog's fills at the drawing's scale instead of 1:500, and the active system for dynamic
    input's angle, the tracking tip and the loupe's cross (D37).
  - Local runs: the five libraries' vitest (1,562 passed, 49 skipped), the app's specs (191), Mercator.Tests filtered to
    the starter, the drawing service and the route snapshot (65).
- 2026-12-07, the Mercator E2E run and the spikes:
  - **Eleven E2E failures, sorted by cause.** Fixed in the app:
    - The axes overlay was not recomputed when the axes were toggled.
    - The text editor's target was set after the overlays were.
    - Insert symbol and Hotspot drew on the current layer, not the style's (the modify request now carries the current
      style, `current`).
    - A new layer from the style dialog did not become current.
    - The starter's filled symbols were invalid: snap's reader did not know SOLID. The app and snap read a style shape
      through one function now (`styleShapeOf`).

    Fixed in the tests: an always-mounted modal counted, the rotation prompt skipped, a missing shape and Enter, the
    starter's URL, the layer panel's selectors, and an extra Enter that repeated ARC.
  - **Owner's review:**
    - The import, style-layer and UCS modals lacked `BsFormControlDirective`.
    - The Styles panel's buttons were loose; they are a `<bs-button-group>` now.
  - **S7 found three defects in the paste**, each failing a survey DWG's import into a drawing with "Record … is
    referred to, but missing":
    - A file's extended data names its APPID records by handle. The clipboard now carries the application ids as a
      head kind (`appIds`), and a paste registers the missing ones, mapped by name like a layer.
    - A copy kept reactors that point outside the shape, as AutoCAD's COPY does not (`withoutOutsideReactors`).
    - A paste into another drawing kept every reference out of the shape that is no head row. Such a reference names
      nothing in the target, or another record with the same handle. They are dropped (`shapeRemapper`, since the
      surveying PRD's F11).

    The clipboard format is version 2; a paste refuses another version as an empty clipboard. Pastes between drawings
    had the same defects since the shortcuts PRD.
- **2026-12-07, late: Pythagoras into the account (D48, D49), worked on while the owner slept.**
  - **The owner's goal:** "The Mercator web-app is capable to import pythagoras files (.pyt) and ideally also
    symbol-library-files into the user's account". It added D49 and S12/M18, and the per-group upload to D48.
  - **The library's parser moved** to `libs/mercator/cad/src/pythagoras/lib-format.ts`, so the `.pyt` reader can share
    it; `snap/src/pythagoras-lib.ts` maps it to seeds. `Point` became `PythagorasPoint` (cad has a POINT class).
  - **Seeds took fills and colours:** `SeedFill` (a solid HATCH, `fillEntity`), `SeedShape.color`, `StyleItemSeed.group`.
    A hatch reads as its outer ring in a style drawing (`draftOfEntity`).
  - **The upload of a `.lib`:** `addStyleItems` and `seedsByGroup` (snap, `style-document.ts`) build one style drawing
    per group from the new-drawing template; `upload-drawing.ts` writes each as DXF and imports it. The CAD libraries load
    on demand there, because the upload is in the app's first bundle.
  - **Measured on the owner's library:** 19 groups, no name repeated across them, 18,919 shapes in all.
  - **S7, a second look:**
    - The 177,151-entity DWG pasted into an empty drawing in under a minute after the quadratic fix. The page's longest
      task was 14.4 s, measured with a `longtask` observer.
    - The run could not be profiled: the profiler session did not survive between two browser calls, and a reload the
      agent's library edits started stopped the page at its unsaved-changes prompt.
    - The edit layer keeps every record edited since the drawing was opened (`CellScenes.edits`). Each later edit rebuilds
      its scene and snaps whole (`postEdited`), so after a bulk import every edit pays for all of it.
    - Next: profile the 14.4 s and decide between folding saved entities into their cells and a chunked append.
  - **A Spark defect found on the way:** one RavenDB 500 while renewing the messaging lease stopped the whole host
    (`StopHost`). Filed as #800, outside this pull request.
  - **S12 and M18, the `.pyt` import:**
    - An agent wrote the decoder and the document builder over synthetic bytes. The main thread then compared each
      kind with the three DWG exports and fixed what differed (S12's findings): stored symbols' circles, arcs, fills and
      colours, the built-in symbols' shapes and weights, colour components left out, the sheet layout by its header
      flag, texts' size, angle and centring, UTF-8 strings, and closed rings.
    - The first upload in the browser failed: a bare document's tables have no handles. The reader now builds into the
      new-drawing template.
    - Checked in the browser: the three surveys uploaded as new drawings (the large one opens on the survey, its texts
      at the DWG's size), a `.pyt` imported into an open drawing (110 shapes pasted and saved), and `PYTHAGOR.LIB`
      uploaded as 19 style drawings, its symbols laid out in rows.
- **2026-12-08, the local E2E run of the Mercator classes** (UCS/text import, symbols, style drawings, drafting styles,
  account): 13 of 18 passed. Each failure was located before it was changed:
  - **A layer's state never reached the page (a defect, D43).** `applyOperations` puts a record by removing it and
    loading it again as a new object, and the layer table kept listing the old `Layer`. Only a put of the whole table
    swapped its entries (`replaceTable`). So `layerStatesOf` read every layer in its old state, and the Layers panel
    stayed on Edit whatever was chosen. `PartialDocument.load` now puts an entry put on its own in its table, in the old
    one's place and under its name (`replaceEntry`, `records.ts`). Red test first: `layer-mode.test.ts`, "reaches the
    open document". Checked in the browser: Snap, Frozen, Hidden and Edit each show on the row.
  - **`/licenses` opened the app instead of the server's page (a defect on master too).** The service worker's
    `navigationUrls` excluded `/privacy`, `/terms` and `/about`, not `/licenses`. Once the worker controls the page, a
    navigation there gets the SPA's `index.html`, which has no such page. `ngsw-config.json` excludes it now. Only a
    production build registers the worker, and on CI's slower runs it was not active yet, so master's run passed.
  - **The upload-cancel test waited for a POST its route never saw.** With the worker active, the worker makes the
    upload's POST itself, and Playwright's `page.RouteAsync` does not see that request. The test now reads the new
    drawing's key from `GET /api/mercator/drawings`, polled from C#.
  - **The plane test could not work as written.** It had four faults, and the rewrite was tried step by step in a browser
    at the E2E's desktop size before the rerun:
    - A point inside an enclosed area makes the plane and ends the command (`plane`, snap's `plane.ts`), and the test
      sent one more Enter. In the browser the plane was made: 349 to 354 entities (three lines, the arc, the hatch).
    - Its square lay 30 units above the file's lines, off screen.
    - Its right click opened the shape menu and left it open, so the typed Move never started.
    - Move cannot select by a typed point: a select prompt takes clicks, windows and ALL.

    The test now draws the square on screen, with lines that run past its corners. It right-clicks just inside the
    plane's edge, where the plane wins the tie with the line because its box holds the point. It sets Pattern and a
    pattern in the Plane tab and reads them back after the save. Then it picks the bottom line where it runs past the
    plane and moves it a unit down, noun-verb. In the browser the hatch followed to the new bottom, and one Undo took it
    back.
  - **The Insert symbol test clicked too early.** Before the command asks for the insertion point, a click on the canvas
    is a selection. The picker's modal also still covers the page while it fades out, and a click at page coordinates
    lands on it. The test now waits for the prompt and presses the canvas through its locator, as `MercatorDraftingTests`
    does.
  - **The reruns, locally:** the five classes 16 of 18 after the first fixes, then the two classes left, 8 of 8. The cad,
    render and snap unit suites pass with the `load` change (382, 264 and 704 tests).
- **2026-12-08, a cut erased nothing (a regression of S7's paste fix, found by the pull request's E2E).**
  - `MercatorDraftingTests.A_cut_line_is_erased_in_one_command…` found 3 entities after the cut, not 2. The class was
    not among the five run locally.
  - **The cause:** since the S7 fix, `buildClipboardPayload` stores copies of the shapes' records
    (`withoutOutsideReactors`). The worker's cut chose the shapes to erase with `shapes.includes(f.records)`, by
    identity, so it found none. It still said "1 shape cut".
  - **The fix:** `skipUnsupported` also says where each kept shape was (`places`), and the cut erases by place.
    Red test first: `clipboard.test.ts`, "says where each kept shape was among the ones given". Checked in the browser:
    3 entities, 2 after the cut, 3 after Undo. `MercatorDraftingTests` rerun locally: 34 of 34.
- **2026-12-08, S7's large import, profiled (D50).** Chrome, the dev build, through the browser tool. The survey DWGs stay
  in the session's scratch folder, outside the repository.
  - **What a paste leaves:** every pasted shape selected (shortcuts PRD D11). The page drew a selection as an SVG
    element per outline (an Angular `@for`), and built the outlines again on every pointer move.
  - **The 15,521-entity DWG** (79,855 outlines when all selected):
    - A pointer move cost about 130 ms in `selectionOverlay`. A third of it was `cssAt` reading `devicePixelRatio` and
      the canvas's size for each point. The rest was the outline strings and the primitives decoded again.
    - Drawing the selection was a 733 ms task and 69 MB of heap. The sampling heap profiler put 60 % of the 244 MB it
      allocated in the outline pipeline: 94 MB the template's views, 38 MB `decode`.
  - **The 177,151-entity DWG** imported into a new drawing:
    - The worker's part stayed under 1.3 GB. Then the page climbed about 0.3 GB/s, to 9.5 GB in two and a half minutes,
      without finishing.
    - A watchdog (free memory under 4 GB) stopped the browser. It is the browser tool's own Chrome; the owner's was not
      running.
    - The first try, with the CPU profiler on, reached 11 GB before it was stopped by hand.
  - **The changes:**
    - `cssMapper` (render): the pixel ratio and the canvas's size are read once a frame.
    - The selection's outlines are kept while the selection, the snaps (`SnapCellSet.revision`), the view and the
      hidden layers stay. A pointer move builds none; on the 15,521-entity file the overlay left the profile.
    - Past 2,000 shapes, the selection layer (D50): one primitive at a time (`eachPrimitiveOf`), only the items in
      view. On the 15,521-entity file the selection drew in a 203 ms task with 27 MB of heap, and 5 elements instead of
      79,860.
    - **Shapes under two pixels as squares.** Zoomed out over the whole survey, the layer first drew 2,007,806
      outlines, 18.7 to 20.7 s a frame. A CPU profile put 93 % of that in `decode`, mostly the spread of a chord's
      segment. Now:
      - a small item is a square from its box (`PrimitiveWalk.under`);
      - its layers are read from the packed headers (`anyShown`), and nothing is decoded;
      - `decode` builds a chord without a spread.
      Selecting the whole survey (153,570 squares) is now a 287 ms task, and a zoom step redraws it in about 60 ms.
  - **The large import after the changes:** Undo after 40 s, saved after about 60 s, the longest task 398 ms. The
    browser's largest process peaked at 3.6 GB during the worker's part and came back to about 1.5 GB.
  - **Open:** a file several times larger. While the selection is all in view and larger than a pixel or two (zoomed in
    on a dense part), each redraw still costs about 10 µs per outline.
  - **Tests:**
    - render: `cssMapper`;
    - snap: `revision`, `eachPrimitiveOf` (window, small items, hidden layers).
    - The E2E classes that count the overlay's outlines, `MercatorDraftingTests` and `MercatorDraftingStylesTests`,
      rerun locally: 39 of 39.
    - The layer itself was checked in the browser, by numbers rather than screenshots (the survey is client data): its
      box and size match the drawing's canvas, it draws in the selection colour, it redraws with the view, and it
      empties on Escape.
- **2026-12-08, Pythagoras' labels read (D51).** The largest gap S12's table left in the `.pyt` import.
  - **What the DWG export does with a label:** one anonymous `*D` block per label, holding one MTEXT (`\Ftxt.shx|b0;`
    and the text), inserted once on the label's layer (151 and 223 INSERTs; the two labels on the sheet layout are not
    in model space). A probe of the two surveys' label objects against those MTEXTs, by counts only, gave the fields:
    the text style g20 holds the size (v4) and the colour (g5), and d24 is the angle, not a height as the decoder had
    named it.
  - **Built:** `PytLabel` has `size`, `angle` and `color`, and the reader writes each label as an MTEXT through the
    text's own path (`centred`). The note "automatic labels are not carried over" is gone.
  - **Tests (synthetic):** the parser reads a label's fields and the defaults; the reader places, sizes, turns and
    colours two labels, and leaves the sheet's out. Both written red first.
  - **Checked against the DWG export** of both surveys: D51's numbers. The 11 and 41 texts still match as before, and
    the one DWG MTEXT left unmatched is the text box (kind 12), still not decoded.
- **2026-12-08, S8's Pythagoras check not run.** The files for it were written, but the PC was locked (S8).
- **2026-12-08, Pythagoras' plane outlines (D52).** S12's table had about 58 DWG polylines on planes' corners that the
  import did not write.
  - **Probed** per plane: our hatch's ring against the DWG's 2D polylines by their corners, and the plane's raw fields.
    The member list's v1 split the second kind exactly (2: 124 outlined, 3: 58 not), and the first kind's pen gave the
    colour and width.
  - **Built:** `PytPlane.outline`, and the reader's `outline` after each plane's hatch, the corners with bulges.
  - **Tests (synthetic):** a plane of each kind, outlined or not, with an arc member as a bulge; `plane3` writes the
    second kind. Red first. The stream test's model count rose by one: the sample's plane has its outline now.
  - **Checked against the DWG export:** D52's numbers.
- **2026-12-08, what the import still leaves, counted over the owner's 123 drawings** (33.8 million objects; counts by
  kind only): 8,027 labels and 10,362 planes, both read now. Not decoded: kind 14, 1,003 objects in 72 drawings; kind 7,
  236 in 21; raster images (10), 153 in 41; dimensions (5), 133 in 54; text boxes (12), 82 in 20.
  - **Kind 14 is a group,** not a drawing object: a header alone, on layer 4095, and every object with a parent (header
    v11) names one (125,364 and 254,004 on the two surveys with a DWG export). The decoder passes over it, so 72
    drawings no longer note "objects of kind 14 are not decoded".
  - **The upload's note names the kinds it knows** ("2 raster images are not carried over"), instead of "(images,
    sheet boxes, ...)", which kind 3 (a plane) and 14 (a group) had made wrong.
  - **Kind 7** on one survey is a red pen and two points; every DWG LINE of both surveys has one of ours, so it is not
    a line in the export. Left as it is.
  - Tests: a group is neither an object nor counted; the notes name raster images and say nothing of groups.
  - **Kind 12, the text box, looked at and left** (one on each survey with a DWG export): rich text, a run list
    (g13's g4, one g1 per run, over a hundred for a short note) next to g2 {its place}, d3 its width and d4 its height
    in the sheet's metres. The DWG export writes it as one MTEXT with formatting codes, top left, its rectangle d3 ÷ the
    sheet's scale (0.0667 at 1:100 is the DWG's 6.673). One of the two is on the sheet layout. Reading the runs (fonts,
    line breaks) is the work left.
- **2026-12-08, the owner's review in the browser:** the style drawing's Add layer dialog is a large modal (`size="lg"`),
  and every control got a translated what-it-does tooltip (D53).
  - **The Styles panel scrolls inside its window.** Its column was capped at 60vh and the dock clips its pane, so in
    the floating window (145 px, its content 196 px) the bottom items were cut off with no scroll bar. The panel now
    fills its pane and scrolls there (checked: 145 px tall, scrolls the 51 px left, its bottom on the pane's).
  - **An ordinary drawing's Styles window is its Layers window** (D54).
  - **The Layers window scrolls sideways** (owner: "make the layers panel horizontally scrollable"). It had a minimum
    width of 18rem in a pane the dock clips, so a narrower window cut off the state dropdowns. Now the window takes
    the pane's width and scrolls both ways, and its list is as wide as its widest row (full names, no ellipsis; the
    side panel keeps its ellipsis). Checked: at 215 px both rows fit; narrowed to 120 px, it scrolls 117 px, and
    the dropdown's right edge meets the window's.
  - **The Styles window scrolls sideways too** (owner, 2026-12-08, asked: yes). Its column takes the window's width
    and its items keep 17rem (the panel's 18rem less its padding), so a narrower window scrolls to their edit
    buttons. Its items are not as wide as their widest, as the Layers rows are: an invalid item's reason is a sentence
    that wraps. Checked: 288 px wide as it opens, nothing to scroll; narrowed to 150 px, it scrolls 138 px and the
    edit buttons end inside the window.
  - **The text editor's height input opts out of `BsFormControlDirective`** (`no-form-control`): it styles itself
    outside any `<bs-form>`. ng-spark's guard (`form-control-directive-imports.spec.ts`) scans the apps' templates too,
    and runs only when ng-spark is affected, which D53 made it.
  - **Checked in the browser** (Dutch): in a style drawing, 170 controls and 99 palette tools, none showing a raw key.
    On My drawings, New, Edit, Delete, Upload, New style drawing and Report a file show their descriptions.
  - **Test:** ng-spark's query list shows an action's description as its tooltip, also while a selection rule disables
    it; a missing client method's reason wins; an action without one has no title.
  - **Line weights drawn, and a line's linetype scale applied to its dashes** (D55; owner: the dash style and line
    width of a selected line changed nothing on screen). The weight display is each user's, on a new Display page.
  - **Tests:**
    - render: the weight resolves as AutoCAD's (own, ByLayer, ByBlock, Default, W0); the linetype factor is the
      line's scale times `$LTSCALE`; a shaped linetype's posts come twice as often and half as tall at scale 0.5;
      a tile's segment and arc carry the weight and the factor after their geometry; a weight's pixels per display;
      `worldPerMm` with a factor keeps the 8 px floor.
    - server: the display defaults to printed, is stored alone, and anything else is refused.
    - client: the service's default for a visitor, a user's load, a failed load and a save.
    - E2E: a user turns the weights off on the Display page, and the choice survives a reload.
  - **The legal footer no longer overlaps My drawings' table** (owner: "why isn't it all the way at the bottom").
    ng-spark's query list gave its host `flex: 1; min-height: 0` on every list. That is right for a virtual-scrolling
    list, which fills `main` and scrolls its own viewport, but a paged list was then squeezed to the space left in
    `main` (502 px of its 835), its rows spilled out of the box, and the footer followed the squeezed box, over the
    table. `min-height: 0` is now the virtual list's alone; a paged list keeps its rows' height and still grows, so a
    short one keeps the footer at the bottom. Checked (1536 by 674, Dutch): ten rows, the footer 94 px under the last
    row and the pager; one row, the footer at the window's bottom, nothing to scroll.
  - **D56: a Pythagoras symbol's thin lines, and round line ends** (owner, on their library's style drawings: "The lines
    seem too wide"). Three read-only agents read Pythagoras' manual, traced the import over the library itself, and read
    the renderer beside AutoCAD's documentation. Tests:
    - cad: a `.pyt`'s library symbol draws its path at 0.09 mm and its circle at 0.35 mm; widths 1, 15 and 255 map to
      0, 0.15 and 2.11 mm.
    - snap: a `.lib` symbol's seeds carry their pens' weights (10 to 0.09 mm, 25 to 0.25 mm); a style drawing keeps a
      shape's own weight through DXF, and a shape without one stays ByLayer.
    - The shaders have no unit tests; the round ends and joins were checked in the browser (D56).
  - **D57: the "white bowl" in the re-imported library was a print-size line style imported as world-size** (owner:
    "what the massive white bowl is"). Found by reading the library's 24 line-style headers with the repo's parser (a
    script outside the repo; the library stays out of it). Tests (snap): the parser reads the size flag; a style without
    it imports print-size, a 6 mm period and a 4 mm dash becoming 6 and 4, its pen kept; a symbol without it is scaled
    the same.
  - **Before the merge: the docs and the coverage** (owner: "Are the PRD/Plan files up-to-date? Is the documentation
    up-to-date? How's the code-coverage?").
    - `mercator_plan.md` had no entry for this pull request: it has one now, and its Stage 3 and Stage 4 checklists
      mark what came here (point styles; `.lin` and `.pat` linetypes and patterns; TEXT and MTEXT). `mercator_PRD.md`
      no longer lists a per-entity linetype scale as not drawn (D55). This file's status names D50–D57.
    - Patch coverage at D56's commit: 55.2 % of the measured added lines (2,504 of 4,538); the branch 87.2 % overall.
      Most of the rest is the editor's UI (`drawing-viewer.component.ts`, `view.worker.ts`, the styles services),
      which the Mercator E2E classes drive, and E2E runs are not measured.
    - **One gap was the measurement's:** `lib-format.ts` showed 176 lines unrun, because its parser's tests lived in
      snap, whose coverage counts snap's files only. They moved to cad (`pythagoras/lib-format.test.ts`); the byte
      writer they share with snap's import tests is cad's `pythagoras/lib-synthetic.ts`, exported as
      `pythagorasLibSynthetic`, as `synthetic.ts` is for the benches.
    - Left for the owner: the privacy policy and terms still name "DWG or DXF" uploads, not a Pythagoras drawing or
      library, and list no user settings (the shortcuts, since #763, and the Display page). A legal text's change bumps
      its version and effective date.
  - **The linked issues checked against the build** (owner: "Check if the linked issues are actually resolved").
    - #770, #771 and #757 are built whole. #771 includes a circle, an ellipse or a closed polyline made a plane with one
      click (`plane.ts`).
    - #752 is built except the point labels (number, code, Z) and their placement. They need Stage 3's survey points
      (§7), and a comment on #752 says so.
    - #778 is built except the point-cloud slice (D1). Its ask, a slice of a given thickness exported to DXF, is now a
      comment on #762.
    - **Every leftover is one issue, #802:** these two, §6's open items, the `.pyt` and `.lib` parts not decoded, the
      checks not run (S8), and two questions for the owner: the legal texts, and style drawings counting toward the
      drawing quota. A `.lib` upload makes one style drawing per group and checks no quota up front, so at the quota it
      stops halfway (`uploadLibrary`).
