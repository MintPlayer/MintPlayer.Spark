# PRD and plan: what Pythagoras itself says about our files, and the `.pyt` and `.lib` parts not read yet (#802)

**Status (2026-12-12):** the spikes and the build are done (§5), and the owner answered Q1 (§3). §3 also lists what stays out.
Branch `feat/802-pythagoras`, one pull request.

**Drawings and libraries imported before this are not repaired:** what the import lost (a `.pyt`'s point numbers, codes and
heights, F20; a library's filled areas and texts, F17) comes back only with a new import. The owner (2026-12-12): "The data
in the database isn't important", so there is no migration.

The drawings of before Pythagoras 15 have a PRD of their own: [mercator_old_pythagoras_PRD.md](mercator_old_pythagoras_PRD.md) (#831). Its
F8 to F11 also correct how the newer drawings are read: left-out values, the program's own line styles, and kind 9, which is a path.

This file is both the PRD and the plan. It picks up the Pythagoras part of #802, and it amends:
- `docs/mercator_styles_symbols_PRD.md` S8 and D6 (a survey point's attributes), D31, D37, D42, D43, D48, D49, S11, S12;
- `docs/mercator_line_tools_PRD.md` S1 (watching Pythagoras' four line tools);
- `docs/mercator_PRD.md` §9 item 8: Pythagoras 2025 reads DWG and DXF through the ODA library, so it is an ODA audit.

## 1. Goal

The owner (2026-12-12): "I want to continue working on the pythagoras plan. Probably just check what's still
un-implemented and pick up from there", and then: "The windows mcp is up again. The hasp key is now connected too".

## 2. Findings

### S8's second half — our files in Pythagoras (2026-12-12)

Checked by handing synthetic files to Pythagoras 2025, saving what it imported as `.pyt`, and reading that with our own
parser. So the values below are read from bytes, not from a screen.

- **F1 — A DWG exported from an imported `.pyt` is refused by Pythagoras** (a production defect).
  - No message: no import dialog, and an empty `<name>.err` beside the file.
  - **Cause:** the `.pyt` reader gives its blocks' BLOCK and ENDBLK no handle. `records.ts` stores a zero-handled object
    inside its owner, so the app's export (`exportDrawing`) writes handle 0.
  - **Proved by intervention,** on the app's path (`.pyt` → template → `toRecords` → `exportDrawing`):

    | Numbered before the export | Pythagoras |
    |---|---|
    | nothing (16 BLOCK, 16 ENDBLK, 10 SEQEND at 0) | refused |
    | BLOCK and ENDBLK | read |
    | SEQEND alone (the script did not reach them: still 10 at 0) | refused |

  - The DXF of the same drawing is read: ODA numbers those records itself.
  - **Fixed and checked (2026-12-12), on the same path:** Pythagoras reads the DWG and the DXF of a drawing with points, and
    of one with circles, text boxes and a coordinate system. It also reads the DWG of a drawing stored before the fix, its
    handles 0, so that one needs no new import for this. The old output, run beside them under a fresh name, is still refused.
  - Our DWGs of the new-drawing template, and of AutoCAD's AC1032 sample read and written back, are read.
- **F2 — A trap of the check, not a defect:** after a refusal Pythagoras keeps `<name>.err` open, and every later file with
  the same stem is refused too. Our DXF looked refused for that reason alone. Each file needs a name of its own.
- **F3 — A UCS is written with group 71 and without its 13/23/33 triple.** Once, ODA's audit reported a garbage Z
  (5.87e250) on such a record; a second run of the same file reported nothing. It does **not** block the file (first
  thought so, and wrong: the same record is read under a fresh name). The DXF reference has 71 only together with
  13/23/33, and AutoCAD's sample has no UCS to compare with.
- **F4 — A survey point's attributes (D6),** as Pythagoras imports an INSERT:

  | We write | Pythagoras reads |
  |---|---|
  | ATTRIB `Pointnumber` | the point's number |
  | ATTRIB `Code` | a loose text beside the point |
  | ATTRIB `Comment` (or D42's `COMMENT`) | the point's comment, which is what our reader calls its code |
  | ATTRIB `Z`, visible | a loose text; the point has no Z |
  | ATTRIB `Z`, invisible (flags 1) | nothing |
  | the INSERT's own Z | the point's Z |

  With `Comment`, the INSERT's Z and an invisible `Z`, all four points arrive exactly (number, code, Z, symbol, layer).
- **F5 — The surveys' own DWG exports** have `Pointnumber`, `Comment` and `Z`, all visible, and the INSERT at z = 0, though
  the point has a Z (94 of 94 and 252,710 of 252,920 points of two surveys; the other 210 have none).
  - **This is an option, not a loss by design.** The export dialog has "Objecten in 2D" and "Maak puntkenmerken zichtbaar",
    both ticked on this PC. That the INSERT gets its Z with the first one unticked is read from its name; it was not tried.
  - **The export is in the active coordinate system,** which the dialog names. A survey exported in a user system has other
    coordinates than its `.pyt`.
- **F6 — Layer states (D43) confirmed:** locked (Mercator's Snap and Frozen) is Pythagoras' P (protected), and frozen
  (Mercator's Hidden) is V (visible) switched off.
- **F7 — User systems (D37) do not travel through DWG or DXF,** in either direction. No name of ours is in the saved file,
  and Pythagoras' own export of a drawing with a user system has no UCS. Pythagoras does have them: they are the `.pyt`'s
  kind 5 (F12).
- **F8 — A plane's fill colour was read from the wrong field.** Our solid blue hatch was drawn blue, and the `.pyt`
  Pythagoras saved has blue in g7 and white in g16 (v19 = 255, g20's v1 = 2, d9 and d10 written). Our reader took g16 as
  the fill and g7 as the outline. **Checked:** g7 is the fill of 182 of the 182 hatches of a survey's own DWG export.
- **F9 — `$INSUNITS` arrives:** the import dialog offers metres for our file, and inch for AutoCAD's sample. A file without a
  unit shows `???`, and OK is refused until the user picks one.

### S1 — The four line tools, watched (2026-12-12)

A drawing with known coordinates. The results were read back from the saved `.pyt`.

- **F10 — Mercator's tools match Pythagoras in the plan.** The neighbour in Extend was the one difference on 2026-12-12, and
  Q1 closed it. Two more were found on 2026-12-14: the heights of a sloped line (#842), and which part of a closed polyline
  Knip takes. The decisions named are `docs/mercator_line_tools_PRD.md`'s.

  | Asked | Seen in Pythagoras | Mercator |
  |---|---|---|
  | Verbind past a crossing | the clicked part stays | same (D2) |
  | Verbind on two parallels | nothing changes and no message; the tool asks for a first line again | not compared |
  | Verleng's panel | one box: **D**, the change from the old end. Tab turns it into **L**, the total, and back. Both are in the panel's unit (m), and a negative D shortens. X, Y and Z show the new end and are locked | same values, in two boxes (D19) |
  | Verleng's order | the place is clicked first; D then has the focus with its value selected, and Enter commits | same (D4) |
  | Verleng on a shared point | **the neighbour stays.** The line gets a new point, and the old one stays because another line uses it | same since Q1 (D18); before, the neighbour followed in linked mode |
  | Ctrl at Verleng's last click | an old end that nothing else uses stays too, as a loose point | the keys do nothing: the node always stays (D18) |
  | Knip on a line | the part between the two boundaries goes | same (D5) |
  | Knip on a circle | the **clicked** part goes, whichever boundary comes first | same (D5) |
  | Knip on a closed polyline (2026-12-14) | the click does **not** count, and neither does the order of the boundaries: the part without the polyline's first point goes | the clicked part goes (D5), as on a circle |
  | Knip on a polygon, a filled area (2026-12-14) | refused: a click inside it or on its edge does nothing, and the tool keeps asking for the line to cut | refused too, with a message |
  | Verdeel at a crossing | two lines that share one new point; the crossing line stays whole | same (D8) |
  | Verbind or Verleng onto another line: the new end's height (2026-12-14) | the **other line's** height at that place; none when that line has none | same since the leftovers PRD (its D2); before, the height of the line's start at both ends (#842) |
  | The same with Shift, "behoud helling" (2026-12-14) | the line's **own slope** goes on | same since then (#842) |
  | Verleng to a free place: the new end's height (2026-12-14) | the line's own slope, without Shift | same since then (#842) |

  - The shared point was one Pythagoras made for an imported DXF: no number, no symbol. A numbered survey point was not tried.
  - Verleng's prompt names "lijn, boog of **polylijn**", so Pythagoras 2025 has polylines (line tools F1 says it has none).
  - **The second look (2026-12-14, with the owner's go)** closed what was left open: Knip on a polygon, and "Shift = behoud
    helling". Again a drawing with known coordinates, read back from the saved `.pyt`.
    - **The heights.** A line from (0, 0, 100) to (10, 0, 105) was brought to a line at x = 25 that has height 53 there. Its
      new end got 53, and 112.5 with Shift, which is its own slope. Verbind and Verleng gave the same. Against a line without
      heights, the new end had no height; with Shift it had its slope's. Verleng to a free place at x = 20.291 gave 110.145,
      the slope's.
    - **The closed polyline.** Two rectangles that start at their lower left corner. One was cut twice across its top edge:
      the stretch between the cuts went, whether that edge or the left one was clicked. The other was cut at its top and at
      its bottom, with the left edge clicked: the **right** part went. Swapping the two boundaries changed nothing. The rule
      in the table is what these five cuts have in common; a polyline that starts elsewhere was not tried.
    - **Mercator keeps D5 there** ("click what you cut"). It is Pythagoras' own rule on a circle, and it lets the user choose;
      the first point of a polyline is not visible on the screen. Rejected: following Pythagoras on closed polylines only.
      (Claude's call, 2026-12-14; the owner can still turn it.)
    - **The heights are a defect of Mercator's own.** Ten tools give both ends the height of the start: Connect, Remove slice,
      Split, Break, Join, Trim, Extend, Offset, Fillet and Lengthen, each run on the line above. In a sample of 99 real DWG and
      DXF drawings, 6,737 of the 23,439 lines (29 %) slope by more than 1 mm. Issue #842 has the table and a proposal. Lines
      from a `.pyt` are not touched by it, because the import puts them at height 0. *That is a defect too (2026-12-14):* the
      file has the heights, on the line's two points. Both are repaired: [mercator_leftovers_PRD.md](mercator_leftovers_PRD.md) D1 to D7.

### S2 — The kinds our `.pyt` reader passes over (2026-12-12)

From synthetic drawings with known values, saved as `.pyt` and exported as DWG by Pythagoras itself. The counts are of the
123 drawings in `artifacts/pyt`.

- **F11 — Kind 7 is a circle** (236 in 21 drawings): g5 the pen, g6 the centre, g7 a point on it. AutoCAD's sample gave 8 for
  its 8 CIRCLEs. The export writes a CIRCLE.
- **F12 — Kind 5 is a user coordinate system,** not a dimension (133 in 54): v5 and v6 are the sequence numbers of its origin
  point and its X-axis point, g7 and g8 their places.
  - Its name in the panel was `*-*`, for two points without a number. That it joins the two points' numbers is a guess.
  - Until now an import told the user it left out "dimensions".
- **F13 — Kind 12 is a text box** (82 in 20). An imported MTEXT became one when its style changes inside it, or when it came
  from a table or a leader; one with a single style became an ordinary text.
  - g2 is its place, d3 and d4 its width and height on paper, v5 and v6 its anchor (0 left, 1 centre, 2 right; 0 bottom, 1
    middle, 2 top), v12 the opacity.
  - g13 is the text: g4 the fonts by number (the first two are Courier and Arial), g7 the paragraphs, then lines, then words.
    Each word has runs of one style: the font's number, flags (1 italic, 2 bold, 4 underlined) and the text s3.
  - The export writes an MTEXT with a width, and the anchor as its attachment point.
- **F14 — Kind 10 is a raster image** (153 in 41): g2 its **top left** corner, d3 and d4 its size on paper, d5 and d6 the
  scales, d7 and d8 pixels per metre, v20 and v21 its pixels, v16 the opacity (255), d17 the angle, g18 the source.
  - **Linked** (g18 v1 = 2, s2 the file): a `.ptif`, which is a plain LZW TIFF.
  - **Embedded** (g18 s3 the name, v4 the bytes): a type 4 stream in a format of its own, `STI FTIP`: a header with the pixels
    and the resolution, padding, then RGBA pixels. How it tiles and packs a large picture is not known yet.
  - The export writes an IMAGE at the bottom left corner, with the picture as a PNG in `<name>_files/`. Measured: one pixel is
    d3 × 500 ÷ v20 wide on a 1:500 sheet.
- **F15 — Kind 18 is a mesh** (points with a Z, and faces), from AutoCAD's two MESH entities.
- **F16 — Annotations are the labels we read** (group 17), with the measured geometry in extra fields. Of four, this export
  wrote the radius as a DIMENSION, the length and the angle as INSERTs of `*D` blocks, and none that we found for Delta X.
  The surveys' older exports have MTEXT.

### The symbol library and the line styles, read whole (2026-12-12)

From the owner's library (read-only, outside the repository) and the 123 drawings. Counts and structure only.

- **F17 — A `PYTHAGOR.LIB` is read whole.** The 1,178,196 bytes are used up to the last one, and each of the 713 items (653
  symbols, 39 line styles, 21 patterns) ends exactly where the next one starts. Before, 21 were not read. Two of those were alone in their group, so the library
  now makes 21 style drawings, not 19. The layout is in
  `lib-format.ts`' header comment. What S11 had wrong:
  - **An element starts with its pen** (8 bytes), it does not end with one. What looked like a circle's second double was
    the next element's pen.
  - **Points are (x, y).** Only a path's vertices are stored the other way round. Of the fills' points, 109 lie on a point of
    their symbol's lines read so, and 8 read as (y, x).
  - **A fill is one outline,** of corners, arcs and whole circles. S11 read it as N outlines of one point, and an outline of
    one point is dropped. So **all 320 filled areas were counted as imported, and not one was drawn.**
  - **Tag 3 is an arc** round the current point, counter-clockwise. It came in as a loose, mirrored line. Of 392, 390 have
    both ends at the same distance from that point.
  - **A line style holds one to three lines** drawn side by side, each with its own period. A line that just runs on has the
    largest double there is as its period.
  - **A pattern is an AutoCAD `.pat` pattern:** families with an angle, an origin, a shift and dashes. The origin is in the
    family's own turned frame. Turned back, AR-CONC's are the published ones. The old import made a wrong tile from the first
    family alone.
  - **Not understood:** two doubles of 0.005 in two lines of one style, and a vertex's u16, 1 on the horizontal parts of a
    line style (by the look of it, the parts that stretch).
- **F18 — A library text has a place.** The u16 after the element count is the number of texts.
  - 170 of the places lie inside their symbol's bounds only as (x, y), and none only as (y, x).
  - A letter's height is the line's height ÷ 2.14. A text held at its bottom stands 0.445 of its height above its place.
  - **Checked** against the surveys' own DWG exports: centred texts exactly on their point, the bottom-left ones raised by
    that much.
- **F19 — A drawing stores its symbols and line styles as the library does,** element by element, in the tagged tree: v5 is
  the tag, g4 and v2 the pen, and so on (`shapesOf` in `pyt-format.ts`).
  - **Checked:** all 35 symbols and all 19 line styles that the library and the drawings share, by group and name, come out
    the same from the two readers.
  - A width that is left out is 0, not 10 (102 of 102 lines).
  - A fill's entry count that is left out is 1. Such a fill, one circle, was lost.
  - **A line style sized on paper has its lengths in metres on paper.** The import wrote them as metres in the model: a 9 mm
    period on a 1:200 sheet became 0.009 m, where Pythagoras' DWG export gives 1.8 m. Now all 11 line types of the three
    surveys have the period of their DWG export.
  - 26 of the 38 line styles in the drawings draw something beside the line; 1,019 objects use one.
- **F20 — An imported `.pyt` lost its points' attributes** (a production defect). The import stores each entity as soon as the
  reader hands it over, and the reader put the ATTRIBs on a point only after that. Measured on a synthetic drawing of 10
  points: 0 ATTRIBs stored, 18 after the fix. The whole-document read, which the tests used, kept them.
- **F21 — A text's line breaks were raw carriage returns** (216 texts). An MTEXT's are `\P`.
- **F22 — Two defects of the display, found on the way:**
  - A hidden ATTRIB (a symbol's comment, D42) was drawn.
  - A print-size symbol drew each arc as its whole circle, and left out its solid hatches.

## 3. Decisions (Claude's, from the evidence; the owner may override)

- **D1 — No written file has an object with handle 0.** The writers number what has none, from the handle seed
  (`updateHandles`; an export in parts takes a range set aside for it), SEQENDs included. So drawings already stored are
  healed at their next export. The `.pyt` reader numbers its BLOCKs and ENDBLKs too.
- **D2 — A point's code is the ATTRIB `Comment`,** as Pythagoras' own export names it (F4, F5). It is one comment with
  D42's: the tag is looked up whatever its case, so "Comment…", the tooltip and quick select show an imported point's code,
  and an edit changes that ATTRIB. No point has both.
- **D3 — A point's Z is the INSERT's Z** (F4). Its `Z` ATTRIB stays, and stays visible, as the DWG export writes it (D49):
  surveyors read the heights in the drawing. Pythagoras' import then shows it once more, as a loose text beside the point.
  The INSERT's Z departs from the export only in what the export's own 2D option flattens (F5).
- **D4 — A UCS without an orthographic origin is written without 71** (F3).
- **D5 — A user coordinate system becomes a named UCS** (F12), as Mercator stores its own user systems (styles PRD D37).
- **D6 — A circle becomes a CIRCLE, and a text box an MTEXT** with its width, anchor and inline styles (F11, F13).
- **D7 — A line style keeps what it draws beside its line.** Its LTYPE holds the dashes, and one period of the rest is a
  block `<name>$LT` the LTYPE names, as Mercator's own complex line styles are (styles PRD D32). So it is drawn, and exploded
  at an export, by what is there already. A style sized on paper is as long as the current sheet draws it, as the texts are.
  It does not follow the drawing's scale afterwards.
- **D8 — One model for both files:** `shapes.ts` makes the shapes of the library's elements and of a drawing's (F19), so a
  symbol looks the same whichever file it comes from.
- **D9 — A library pattern goes through the `.pat` import.** A pattern that no tile repeats is refused, as a `.pat` file's is
  (5 of 21 in the library studied; the import counts them, it does not name them).
- **D10 — A symbol's filled areas and texts are its own shapes** in a style drawing (a solid HATCH and an MTEXT). A line style
  or a pattern leaves a text out.

### What stays out

- **Raster images** (F14): Mercator has no storage for a picture's bytes, and the embedded format is not fully known. The
  import still counts them in its notes, as it does meshes (F15).
- **The link from a label to its object, and the sheet layout** (frame, legend, scale box): not started, #802 keeps them.
- **The symbol part of a DWG's complex line style:** that shape is in an `.shx` file beside the DWG, which is not uploaded with
  it. From a `.pyt` it is read now (D7).
- **A print-size symbol in several colours** is drawn in one on screen, and without its texts: an instance has one colour
  (styles PRD D31). The library studied has one such symbol. An export has them all.

### Question for the owner, answered

- **Q1 — Extend on a shared point:** the owner had chosen "the neighbouring lines follow" (line tools D18), from the help's
  "Ctrl keeps the original point". Pythagoras itself leaves the neighbour where it is (F10). **Answered 2026-12-12: "Do as
  pythagoras does."** Line tools D18 is revised and built: the neighbour stays, and Ctrl and Alt do nothing in Extend.
  - The order the owner described with it is the one built (D4, D20): click the line, click its end, then move the cursor or
    type the change.

## 4. How to check a file in Pythagoras

- `pythagoras.exe "<file>"` hands the file to the running instance. Its "DXF / DWG Import" dialog means the file was read.
  Post `WM_COMMAND` with 1 to accept or 2 to cancel.
- Save the import as `.pyt`, and read it with `parsePythagorasDrawing`.
- Always run a file known to be refused as well, and give each file a fresh name (F2).
- Export (Bestand, Exporteer) works on the selection: Ctrl+A first, and set the coordinate system to "Lokaal".
- The green check mark in the control panel switches "Puntbevestiging", a setting of the user's, when no value is being asked.
- Synthetic files only. The owner's tab `naamloos 1` stays untouched.

## 5. Plan

| # | Milestone | Status |
|---|---|---|
| M0 | S8's second half | Done 2026-12-12 (F1–F9) |
| S1 | Watch the four line tools (`docs/mercator_line_tools_PRD.md` §6) | Done 2026-12-12 (F10, Q1) |
| S2 | What kinds 5, 7, 10 and 12 are, with known values on both sides | Done 2026-12-12 (F11–F16) |
| M1 | F1 (D1): the writers and the `.pyt` reader | Done 2026-12-12; read by Pythagoras |
| M2 | F4 (D2, D3), F3 (D4), F20, F21 | Done 2026-12-12 |
| M3 | F8, after its check | Done 2026-12-12 (182 of 182) |
| M4 | Circles, user coordinate systems, text boxes (D5, D6); images | Done 2026-12-12; images stay out (§3) |
| M5 | #802's `.lib` leftovers (F17, F18), and the symbol part of a complex line style (F19, D7) | Done 2026-12-12; read by Pythagoras |
| M6 | Docs, the one test run, the pull request | Done 2026-12-12 |

## 6. Log

- **2026-12-12:** the line-tools plan (#804) is built but for S1. #802 holds the rest of the Pythagoras work. With the key
  connected, S8's second half ran first, then S1 (F10) and S2 (F11–F16). S2 corrected two earlier readings: the INSERT at
  z = 0 is an export option (F5), and kind 5 is a coordinate system, not a dimension (F12).
- **2026-12-12, Q1 answered** ("Do as pythagoras does") and built: Extend leaves the neighbour (line tools D18, revised).
- **2026-12-12, the build (M1–M5).** The largest finds were not on the list: the attributes lost in every import (F20), and
  the library's 320 filled areas that were counted and never drawn (F17).
  - **The library was checked by eye too,** on this machine only: sheets of its symbols, line styles and patterns drawn from
    the imported items. North arrows, dimension arrows, street furniture and letters in circles look as they should.
  - **The import of that library now:** 708 of 713 items; the 5 refused are patterns without a tile (D9).
  - **The `.pyt`'s line styles were first going to be left out.** Their elements turned out to be the library's, so both files
    now share one model (D8), and the paper-size defect (F19) came out of the comparison.
  - **Last check in Pythagoras:** the DWG and the DXF of a synthetic `.pyt` with two complex line styles and a symbol of every
    element kind are read; the known bad file beside them is refused.
  - **Tests run on this machine:** `mercator-cad`, `mercator-render` and `mercator-snap`, the app's specs, and the C# round
    trip, which rewrote `s4-written.golden.txt`: two lines, the DXF files whose UCS no longer has group 71.
