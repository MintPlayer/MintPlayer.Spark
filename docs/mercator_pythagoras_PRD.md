# PRD and plan: what Pythagoras itself says about our files, and the `.pyt` parts not read yet (#802)

**Status (2026-12-12):** S8's second half is done (§2); S1 and the undecoded `.pyt` kinds are next (§5). Nothing is built
yet. Branch `feat/802-pythagoras`, one pull request.

This file is both the PRD and the plan. It picks up the Pythagoras part of #802, and it amends:
- `docs/mercator_styles_symbols_PRD.md` S8 and D6 (a survey point's attributes), D37, D42, D43, D49, S11, S12;
- `docs/mercator_line_tools_PRD.md` S1 (watching Pythagoras' four line tools);
- `docs/mercator_PRD.md` §9 item 8: Pythagoras 2025 reads DWG and DXF through the ODA library, so it is an ODA audit.

## 1. Goal

The owner (2026-12-12): "I want to continue working on the pythagoras plan. Probably just check what's still
un-implemented and pick up from there", and then: "The windows mcp is up again. The hasp key is now connected too".

## 2. Findings (S8's second half, 2026-12-12)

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
- **F5 — Pythagoras' own DWG export** writes `Pointnumber`, `Comment` and `Z`, all visible, and the INSERT at z = 0, though
  the point has a Z (94 of 94 and 252,710 of 252,920 points of two surveys; the other 210 have none). So it loses the Z
  of its own files on the way back.
- **F6 — Layer states (D43) confirmed:** locked (Mercator's Snap and Frozen) is Pythagoras' P (protected), and frozen
  (Mercator's Hidden) is V (visible) switched off.
- **F7 — User systems (D37) do not arrive:** no name of them in the saved file. Pythagoras has nothing to map them to.
- **F8 — A plane's fill colour may be read from the wrong field.** Our solid blue hatch was drawn blue, and the `.pyt`
  Pythagoras saved has blue in g7 and white in g16 (v19 = 255, g20's v1 = 2, d9 and d10 written). Our reader takes g16 as
  the fill and g7 as the outline. To check against the surveys' hatches (182 solid, true colour) before changing it.
- **F9 — `$INSUNITS` arrives:** the import dialog offers metres for our file, and inch for AutoCAD's sample.

## 3. Decisions (Claude's, from the evidence; the owner may override)

- **D1 — No written file has an object with handle 0.** The writers number what has none, from the handle seed, so
  drawings already stored are healed at their next export. The `.pyt` reader numbers its BLOCK, ENDBLK and SEQEND too.
- **D2 — A point's code is the ATTRIB `Comment`,** as Pythagoras' own export names it (F4, F5). It is then the same
  attribute as D42's comment. Open: what D42 shows for a point that has both.
- **D3 — A point's Z is the INSERT's Z, and its `Z` attribute is invisible** (F4). This departs from "as the DWG export
  writes it" (D49), which loses the Z.
- **D4 — A UCS without an orthographic origin is written without 71** (F3).

## 4. How to check a file in Pythagoras

- `pythagoras.exe "<file>"` hands the file to the running instance. Its "DXF / DWG Import" dialog means the file was read.
  Post `WM_COMMAND` with 1 to accept or 2 to cancel.
- Save the import as `.pyt`, and read it with `parsePythagorasDrawing`.
- Always run a file known to be refused as well, and give each file a fresh name (F2).
- Synthetic files only. The owner's tab `naamloos 1` stays untouched.

## 5. Plan

| # | Milestone | Status |
|---|---|---|
| M0 | S8's second half | Done 2026-12-12 (§2) |
| S1 | Watch the four line tools (`docs/mercator_line_tools_PRD.md` §6): Verleng's panel fields, Ctrl and Alt, Knip on a closed shape, Verdeel at a crossing, Verbind on parallels | Next: needs the HASP key |
| S2 | Draw one synthetic drawing in Pythagoras with a text box (kind 12), dimensions (5), an image (10) and what kind 7 is; save it as `.pyt` and export it as DWG: known values on both sides | Next: needs the HASP key |
| M1 | F1 (D1): the writers and the `.pyt` reader | — |
| M2 | F4 (D2, D3), F3 (D4) | — |
| M3 | F8, after its check | — |
| M4 | The kinds S2 decodes: text boxes, dimensions, images, kind 7 | — |
| M5 | #802's `.lib` leftovers, and the symbol part of a complex line style | — |
| M6 | Docs, the one test run, the pull request | — |

## 6. Log

- **2026-12-12:** the line-tools plan (#804) is built but for S1. #802 holds the rest of the Pythagoras work. With the key
  connected, S8's second half ran first (§2).
