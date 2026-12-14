# PRD and plan: the older Pythagoras drawings (`SFS_ADW0`)

**Status (2026-12-14):** built, M1 to M6. Issue #831, branch `feat/mercator-old-pythagoras`, one pull request.
- **Mercator reads all 1,428 different older drawings of one office,** of Pythagoras 10.1 to 14, without an error in any of them.
- **Compared field by field** with what Pythagoras 2025 makes of the same drawings: 245,152 objects, in 38 pairs and the drawings of F1 that
  were saved back to versions 13 and 14. F6 names every difference that is left.
- The comparison also showed mistakes in the reader of the newer drawings (F8 to F11). They are corrected in the same pull request.

This file is both the PRD and the plan. §2 holds the findings, §3 the decisions, §4 the spikes, §5 the plan. The findings and decisions are
Claude's, unless one says otherwise.

## 1. Goal

Surveyors have most of their Pythagoras drawings in the format of before Pythagoras 15. Of one office's `.pyt` files, 1,615 start with
`SFS_ADW0` and 414 with `SFS_ADW1`, copies included, and the old ones still occur in 2025. Mercator refused them. The ways around it were a
DWG export, or saving each file again in Pythagoras, which needs its hardware key.

So:
- **An older drawing opens like a newer one:** Upload on My drawings, and Import into a drawing.
- **What isn't read is named** in the import's messages, so nothing goes missing silently.

**When is it done?** Upload an older `.pyt`. It opens with its layers, points, lines, curves, texts, symbols and line styles, in the same places
and with the same colours as in Pythagoras.

## 2. Findings

### F1 — How the format was found

- **From pairs.** Pythagoras 2025 opened 38 older drawings and saved them in the newer format, which Mercator reads already. The same drawing in
  both formats gives the answer for every field.
- **The pairs:** 25 drawings from thirteen years between 2004 and 2023, the eight examples that come with Pythagoras, and five copies of which some
  bytes were changed to ask one question, such as which colour is number 37 (F5) or where a curve bends (F7).
- **Versions 13 and 14** are rare: one real drawing is of version 14, and none is of 13. Pythagoras 2025 can still write both, so drawings were
  saved back to them.
- Only copies were opened. The drawings are clients' work: they stay outside the repository, and this file has counts and sizes only.

| Version | 10.1 | 10.2 | 10.3 | 11 | 11.1 | 11.4 | 12 | 14 |
|---|---|---|---|---|---|---|---|---|
| Different drawings | 41 | 12 | 121 | 67 | 1 | 121 | 1,064 | 1 |

### F2 — The container is a set of streams in pages, without compression

The header comment of `pyt-old-format.ts` describes the bytes. In short: pages of 8 KB, a table of streams, and per stream two levels of page
lists. The streams are the settings, the symbols, the line styles, the patterns, the objects and the pictures' pixels. All numbers are big-endian.

**Nothing in the streams is marked.** The newer format puts a tag before each value, so a reader can pass over what it doesn't know. Here the
reader must know the length of everything, in every version. That is why the versions had to be compared one by one.

### F3 — The versions differ in lengths, not in structure

| From version | What changed |
|---|---|
| 11 | Colours are red, green and blue, and no longer a number (F5). A sheet can have kept views |
| 11.1 | An object's tail is 2 bytes shorter |
| 13 | Sizes on paper are 64-bit numbers. A point's number is UTF-16, in this version only |
| 14 | Texts are UTF-8, with a longer length and no filling. An object's tail is 2 bytes shorter again |

### F4 — Fourteen kinds of object

Line, point, plane, text, user coordinate system, arc, circle, polyline, path, picture, text box, surface model and group. The numbers are those of
the newer format, except that line and point changed places and the polyline moved.

- **A point exactly on (0, 0) is a real point.** Pythagoras keeps 11 of the 13 in the pairs, so Mercator keeps them all.
- **A surface model doesn't say how long it is.** The reader looks for the first place after it from which whole objects follow.
  - From version 11 a colour takes 3 bytes, so an object can start at an odd place. The first version of the reader looked at even places only.
    The tests with made-up drawings showed it. All 41 real drawings with a surface model gave the same counts both ways.

### F5 — Colours before version 11 are numbers in a list of 256

The list isn't in the file. A copy of a drawing got all 256 numbers on its objects, and Pythagoras 2025 wrote the colour of each. The list is in the
code as `INDEXED`.

### F6 — What is still different from Pythagoras' own conversion

Of 245,152 objects compared, everything but this is the same:

| Difference | How many | Why |
|---|---|---|
| Objects' internal numbers | 6,423 | Pythagoras numbers them again. Mercator doesn't use them |
| Line style and colours | only in the drawings saved **back** to 13 and 14 | Pythagoras drops them when it saves back |
| A curve's bend | 51 polylines | F7 |
| Two points at (0, 0) | 2 | Pythagoras leaves them out |
| The height of a text box | 31 | Pythagoras measures the font again |
| A layer's name that is there twice | 1 drawing | Pythagoras gives the second one another name, and so does Mercator, later on |
| An empty text box's style | 1 | It shows nothing |
| The order of the objects | 6 drawings | One object each |

### F7 — A curve is stored without its bends, and the rule was found by fitting

An older drawing says that a polyline is a curve through its points, and no more. The newer format stores the two control points of each step, so the
rule could be fitted to what Pythagoras writes:

- **In a point between two steps,** the curve has made half of the turn. Next to two steps in a straight line it follows that line, and makes the whole
  turn after it.
- **At an open end** it leaves at the angle it comes in with at the other side of the step, 0.3 radians at most.
- **The file can hold a point before the first and after the last one,** when the curve was cut from a longer one. Then the end runs straight at
  that point.
- **How far the control points lie** follows from the two angles: half the step times sin(other) / sin(own + other), and never more than half the step.

Of 5,544 steps, 5,441 are the same to a millionth of the step. The largest difference is 6.7% of a step. `curveThrough` in `pyt-old-format.ts` has the
rule.

### F8 — The newer format leaves values out, and Mercator filled in the wrong ones

A value that is the usual one isn't written. The pairs show which one that is, and three were wrong in the reader of the newer drawings:

| Left out | Mercator took | It is | Evidence |
|---|---|---|---|
| A point's symbol | 0, no symbol | 1, the cross | The same points in the older drawings |
| A pen's width | 10 (0.09 mm) | 1 | All 215 polylines and arcs of width 1 leave it out; a width of 10 is written 2,606 times |
| A curve step's control points | (0, 0) | A straight step | The steps that have none are straight in the older drawing |

**The texts in a symbol** weren't read from the newer drawings either. Those of the library were. Both go through one function now (`symbolText`).

### F9 — Pythagoras' own line styles are dashed, and Mercator drew them solid

Line styles with a number below 32 come with the program and aren't in the file. Mercator drew them solid, with a message. 728 of the older
and 126 of the 346 newer drawings have them.

A copy with all sixteen on its lines was exported to DXF by Pythagoras:

| Number | Name in the DXF | Pattern on paper |
|---|---|---|
| 1 | DASHED | Dashes of 4 mm, gaps of 0.5 mm |
| 2 | DOT | Dots |
| 3 | DASHDOT | Dash, dot |
| 4 | DASHDOTDOT | Dash, dot, dot |
| 5 | INVISIBLE | Dots, 2.5 mm apart |
| 0 and 6 to 15 | – | Solid |

The lengths are on paper, so in the drawing they depend on the sheet's scale.

### F10 — Kind 9 is a path, not a plane

Mercator filled kind 9 as an area and drew a closed line around it. The styles PRD's D52 called it "a plane of the first kind". It is what Pythagoras
calls a path ("pad"): a chain of lines and arcs, made to measure a length or to draw a cross section along.

- **Its number is half its length,** not an area: in all 8,531 older and 696 newer cases.
- **It doesn't close:** 5 of 9,783 come back to their start.
- **Pythagoras says so.** "Select all paths" selects exactly these objects. Exported to DXF, each is an open polyline in its own pen, without a fill
  (2026-12-14: 4 paths, 4 open polylines, 0 hatches).
- **The exports that were there agree.** 64 drawings have as many hatches in their DWG as they have planes of kind 3 (878), and none for their 290
  paths.

So roads' edges became filled areas in Mercator. And 4,229 older and 65 newer paths of two points weren't drawn at all: they have no area. Under 2,490
of those there is no other line.

### F11 — A plane can be bounded by one circle

174 planes in the older drawings and 43 in the newer ones name one circle as their boundary. Mercator looked for points, lines and arcs only, so it
left them out, with a message.

### F12 — What is in the files and isn't read

| What | Older drawings with it | What the user is told |
|---|---|---|
| Objects of the sheet layout (frame, legend, scale box) | 364 | Named in a message, as for a newer drawing |
| Pictures | 363 | Named in a message, as for a newer drawing |
| Surface models | 41 | Named in a message |
| Patterns | Not counted | A plane is filled evenly, as for a newer drawing |

## 3. Decisions

- **D1 — The older drawings have a reader of their own, which gives the same model** (`PythagorasDrawing`). Everything after the reader stays as it
  is. *Rejected:* one reader for both formats. They share no byte of their structure.
- **D2 — What the two formats and the library do share is written once** (`elements.ts`): the elements of a symbol and a line style, and a symbol's texts.
  Before, the library's reader had it for itself.
- **D3 — The content decides which reader runs, never the name or the date.** `parse` in `pyt-document.ts` looks at the first 8 bytes, and so do
  `readCadFile` and the import's worker.
- **D4 — A damaged object doesn't cost the drawing.** The reader looks for the next place from which whole objects follow, and says how many bytes it
  passed over. A damaged stream is named, and the others are read.
- **D5 — The curve is computed and not left straight** (F7). *Rejected:* straight steps with a message. It would change the look of every contour line.
- **D6 — Points at (0, 0) stay** (F4). *Rejected:* leaving them out as rubbish. Pythagoras keeps most of them, and a drawing on a local grid can have a
  real one there.
- **D7 — The mistakes in the reader of the newer drawings are corrected here too** (F8 to F11). They are the same model and the same code, and the
  comparison can't be read without them. A drawing that was imported before keeps what it has; importing it again gives the right one.
- **D8 — The program's own line styles become line types with Pythagoras' names,** with their lengths at the sheet's scale, as its DXF export has them
  (F9). A drawing that has a line type of that name already keeps its own.
- **D9 — A path is an open polyline in its own pen, without a fill** (F10). One that comes back to its start is closed. This replaces what D52 of the
  styles PRD says about planes of the first kind.
- **D10 — A plane bounded by a circle is filled,** with 64 pieces for its edge; its outline is a real circle of two arcs (F11).
- **D11 — Tests use made-up drawings only.** `pyt-old-synthetic.ts` writes any version. Bytes the reader passes over are filled with junk, so a wrong
  length fails a test.

## 4. Spikes

| # | Question | Result |
|---|---|---|
| S1 | Can Pythagoras 2025 make the pairs, and is the hardware key enough? | Yes: open and save (F1) |
| S2 | Do the versions differ, and can the rare ones be made? | In lengths only (F3). It saves back to 13 and 14 |
| S3 | How are the streams and the objects laid out? | F2, F4 |
| S4 | Which colours are the numbers of before version 11? | F5 |
| S5 | How does a curve run through its points? | F7 |
| S6 | What are the line styles below 32? | F9 |
| S7 | Is kind 9 filled? | No: it is a path (F10) |
| S8 | Is it fast enough? | Yes: §6 |

The scripts are in `tmp\sourcefiles\_probes\pyt-old`, which git ignores.

## 5. Plan

| # | Milestone | Needs | Tests | State |
|---|---|---|---|---|
| M1 | Spikes S1 to S8 | – | – | Done 2026-12-14 |
| M2 | The reader (D1, D2, D4, D5, D6) | S1–S5 | `pyt-old-format.test.ts`: every kind of object in every version, the settings, the definitions, a damaged object and stream, a file that is cut off, the curve rule | Built 2026-12-14 |
| M3 | The newer reader's left-out values and symbol texts (D7) | M2 | `pyt-format.test.ts` | Built 2026-12-14 |
| M4 | Line styles, paths and planes round a circle in the document (D8, D9, D10) | S6, S7 | `pyt-document.test.ts` | Built 2026-12-14 |
| M5 | Import and Upload recognise the older drawings (D3) | M2 | `content.test.ts`, `import-format.spec.ts` | Built 2026-12-14 |
| M6 | All real drawings as Mercator documents, and the documents | M2–M5 | By hand, counts only: §6 | Done 2026-12-14 |

## 6. The real drawings

Every different `.pyt` of the office, read as Upload reads it (2026-12-14):

| | Older drawings | Newer drawings |
|---|---|---|
| Different files | 1,428 | 346 |
| Refused, or failed | 0 | 0 |
| Entities | 51.7 million | 18.4 million |
| The slowest one | 1.4 s | 1.9 s |
| Entities with a place or size that is no number | 0 | 0 |
| Damaged places reported | 0 | 0 (in 3 files an arc's end points are missing) |
| Planes and paths left out, before F10 and F11 | 4,403 in 156 files | 132 in 25 files |
| Planes and paths left out now | 0 | 23 in 7 files: the objects they name aren't in the file |

After it, the messages that are left are those of F12, and library symbols that the run didn't hand over.

## 7. Out of scope

- **Pictures, the sheet layout and patterns** (F12). They aren't read from the newer drawings either.
- **Surface models.** Mercator has none yet.
- **A symbol library in the older format.** The issue asks for it, and there is none among the office's files. The symbols and line styles a drawing holds
  itself are read.

## 8. Risks

- **A version nobody has seen.** 10.1 to 14 were tested. Pythagoras 9 and before may write other lengths. Such a drawing gives messages about damaged
  places and is not read wrongly in silence, because every object has to be followed by a whole one.
- **Version 13 was only seen as Pythagoras 2025 saves it,** and not from a real Pythagoras 13.
- **Drawings imported before this** have filled paths and solid lines (F9, F10). Importing again is the way to correct one.

## 9. Log

- 2026-12-13: #831 filed, for after the surveying stage (the owner).
- 2026-12-14: started, after #836. The owner connected the hardware key, offered all files in `tmp\sourcefiles`, and let Claude work in Pythagoras on the
  screen.
- 2026-12-14: pairs made, the format read version by version, and all 1,428 drawings read without an error.
- 2026-12-14: the comparison showed F8 in the reader of the newer drawings. The message "drawn solid" on 728 drawings led to F9, and the 4,403 planes
  that weren't carried over led to F10 and F11.
