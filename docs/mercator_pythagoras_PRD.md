# PRD and plan: what Pythagoras itself says about our files, and the `.pyt` parts not read yet (#802)

**Status (2026-12-12):** S8's second half, S1 and S2 are done (§2): everything that needs the HASP key. The build is next
(§5). One question is open for the owner (Q1, §3). Branch `feat/802-pythagoras`, one pull request.

This file is both the PRD and the plan. It picks up the Pythagoras part of #802, and it amends:
- `docs/mercator_styles_symbols_PRD.md` S8 and D6 (a survey point's attributes), D37, D42, D43, D49, S11, S12;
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
- **F8 — A plane's fill colour may be read from the wrong field.** Our solid blue hatch was drawn blue, and the `.pyt`
  Pythagoras saved has blue in g7 and white in g16 (v19 = 255, g20's v1 = 2, d9 and d10 written). Our reader takes g16 as
  the fill and g7 as the outline. To check against the surveys' hatches (182 solid, true colour) before changing it.
- **F9 — `$INSUNITS` arrives:** the import dialog offers metres for our file, and inch for AutoCAD's sample. A file without a
  unit shows `???`, and OK is refused until the user picks one.

### S1 — The four line tools, watched (2026-12-12)

A drawing with known coordinates. The results were read back from the saved `.pyt`.

- **F10 — Mercator's tools match Pythagoras but for one thing,** the neighbour in Extend (Q1). The decisions named are
  `docs/mercator_line_tools_PRD.md`'s.

  | Asked | Seen in Pythagoras | Mercator |
  |---|---|---|
  | Verbind past a crossing | the clicked part stays | same (D2) |
  | Verbind on two parallels | nothing changes and no message; the tool asks for a first line again | not compared |
  | Verleng's panel | one box: **D**, the change from the old end. Tab turns it into **L**, the total, and back. Both are in the panel's unit (m), and a negative D shortens. X, Y and Z show the new end and are locked | same values, in two boxes (D19) |
  | Verleng's order | the place is clicked first; D then has the focus with its value selected, and Enter commits | same (D4) |
  | Verleng on a shared point | **the neighbour stays.** The line gets a new point, and the old one stays because another line uses it | **differs:** in linked mode the neighbour follows (D18) |
  | Ctrl at Verleng's last click | an old end that nothing else uses stays too, as a loose point | the node stays (D18) |
  | Knip on a line | the part between the two boundaries goes | same (D5) |
  | Knip on a circle | the **clicked** part goes, whichever boundary comes first | same (D5) |
  | Verdeel at a crossing | two lines that share one new point; the crossing line stays whole | same (D8) |

  - The shared point was one Pythagoras made for an imported DXF: no number, no symbol. A numbered survey point was not tried.
  - Verleng's prompt names "lijn, boog of **polylijn**", so Pythagoras 2025 has polylines (line tools F1 says it has none).
  - **Not checked:** Knip on a polygon, and what "Shift = behoud helling" does.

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
  - g2 is its place, d3 and d4 its width and height on paper, v5 and v6 its anchor (the values are still to be matched with
    the nine attachment points), v12 the opacity.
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

## 3. Decisions (Claude's, from the evidence; the owner may override)

- **D1 — No written file has an object with handle 0.** The writers number what has none, from the handle seed, so
  drawings already stored are healed at their next export. The `.pyt` reader numbers its BLOCK, ENDBLK and SEQEND too.
- **D2 — A point's code is the ATTRIB `Comment`,** as Pythagoras' own export names it (F4, F5). It is then the same
  attribute as D42's comment. Open: what D42 shows for a point that has both.
- **D3 — A point's Z is the INSERT's Z, and its `Z` attribute is invisible** (F4). This departs from "as the DWG export
  writes it" (D49) only in what the export's own 2D option flattens (F5).
- **D4 — A UCS without an orthographic origin is written without 71** (F3).
- **D5 — A user coordinate system becomes a named UCS** (F12), as Mercator stores its own user systems (styles PRD D37).
- **D6 — A circle becomes a CIRCLE, and a text box an MTEXT** with its width, anchor and inline styles (F11, F13).

### Question for the owner

- **Q1 — Extend on a shared point, without a key:** the owner chose "the neighbouring lines follow" (line tools D18), from the
  help's "Ctrl keeps the original point". Pythagoras itself leaves the neighbour where it is (F10). Keep D18, or do as
  Pythagoras does? D18 stands until the owner answers.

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
| M1 | F1 (D1): the writers and the `.pyt` reader | — |
| M2 | F4 (D2, D3), F3 (D4) | — |
| M3 | F8, after its check | — |
| M4 | Circles, user coordinate systems, text boxes (D5, D6); images, after a look at what Mercator shows of an IMAGE | — |
| M5 | #802's `.lib` leftovers, and the symbol part of a complex line style | — |
| M6 | Docs, the one test run, the pull request | — |

## 6. Log

- **2026-12-12:** the line-tools plan (#804) is built but for S1. #802 holds the rest of the Pythagoras work. With the key
  connected, S8's second half ran first, then S1 (F10) and S2 (F11–F16). S2 corrected two earlier readings: the INSERT at
  z = 0 is an export option (F5), and kind 5 is a coordinate system, not a dimension (F12).
