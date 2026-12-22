# PRD and plan: surveying and coordinates (Mercator's Stage 3)

**Status (2026-12-13):** part 1 is being built on `feat/mercator-surveying`: its spikes and M1 to M4 are done, M5 is next (§7).
Nothing is live before the whole stage is (grill 9).

This file is both the PRD and the plan of Stage 3 (`docs/mercator_PRD.md` §6). It covers:
- #758, importing coordinate lists, plain and through a symbol library;
- #759, projections: Pythagoras' "Plakken speciaal" (D31);
- the main PRD's D6, D10, D11, D20 and D22, which it details or revises where it says so.

What comes after this stage, on the way from the field controller to a drawing (one step for a survey and its code file, corrections, setting out), is in
[mercator_field_data_PRD.md](mercator_field_data_PRD.md) (#928). The owner took D33 back on 2026-12-22: the job is kept, and corrections compute with its measurements ([mercator_field_scans_PRD.md](mercator_field_scans_PRD.md) D32, D33).

Point clouds (#746, #762) stay in Stage 7. Parametric constraints (the main PRD's D19 and S11) wait for #699.

## 1. Goal

A surveyor drops the file from the field into Mercator and gets the drawing: points with their number, code and height,
the lines drawn, every object on its layer with its own symbol. After that they compute what is missing, adjust what was
measured twice, divide the parcel, and hand over coordinates in the system the client asks for.

## 2. Findings

Four investigators, and probes over the owner's real surveys. The surveys are client data: only counts and structure are
recorded here, never a name, a place or a coordinate. **[U]** marks what no primary source confirmed.

### F1 — What comes from the field is a coordinate list with codes

This finding is about the surveys of 2020 to 2026. Of their CSV and TXT files, 199 different ones are coordinate lists, with
26,245 points. F7 covers the years before.

| Property | Found |
|---|---|
| Columns | number, X, Y, Z, code, in that order. 129 lists have all five, 49 stop at Z, 2 at Y, and 19 have 7 to 28. Eight of those carry GPS quality behind the code |
| Separator | comma 147, semicolon 30, tab 22. A decimal comma in 11, never with a comma as separator |
| Header | none in most. 47 start with `:Nr,X,Y,Z,Commentaar` or a close variant |
| Coordinates | Lambert 72 in 137, a local system in 57, other in 5. **None in Lambert 2008** |
| Point numbers | digits only in 94, some or all with letters in 105. 8 lists hold a number twice |
| Heights | on every point in 160; in 33 some are exactly 0; 6 lists have none |
| Size | coded lists: median 159 lines, largest 2,271 |
| Characters | ASCII, or UTF-8 with or without a byte order mark; 18 text files use a one-byte code page |

**There is not one JobXML, GSI, SDR33, RW5 or LandXML file among these.** There are 183 different Trimble `.job` files, a
closed binary format, and 95 copies of two Trimble feature libraries (`.fxl`). A JobXML turned up in a later survey (F6).

### F2 — The code says what to draw, in a small grammar

58 lists hold line codes. Their last column is a feature code and, after a space, at most one control code:

| Text | Meaning |
|---|---|
| `aa s` | start a line of feature `aa` at this point |
| `aa` | the line of `aa` that is open continues to this point; a point feature just stands there |
| `aa e` | continue to this point, and end the line |
| `aa c` | continue to this point, and close the line to its first point |

- **The library says what `aa` is.** A `.fxl` file (XML) gives for every code: point, line or polygon, a name, a category,
  a layer, a colour, a line style or a symbol, and attributes with their choices. It also names the control codes. The one
  in use has 43 features, 40 symbols and 29 line styles.
- **The lists follow it closely.** In a first count, over 66 lists with 19,416 coded points, 44 points used a code the
  library doesn't hold.
- **Codes are not typed in one case:** 14,552 lower, 3,684 mixed, 390 upper.
- **Never used here:** the library's arcs, its symbols placed by two or three points, and two codes on one point. Two
  points carry a second word that is in no library.

**The grammar is proven (S1).** 33 lists have beside them the DXF that Trimble drew from the same codes. Reading the codes
as in the table gives **10,453 of the 10,459 segments** Trimble drew, within 1 cm, and 29 of the 33 drawings exactly. The
rules that matter:
- Every feature code has its own open line, so two lines can be measured in turns. About 2 % of the steps have other
  points in between, once 1,206 of them.
- A start while a line of that code is open begins a new line. The old one ends where it was (42 of 45 times).
- A line that is never ended is still drawn.

**After an end, the next point starts a new line (S4, 2026-12-13).** Whatever stands behind the code, a point of a line code
without an open line starts one; it is never joined to the line that ended.
- This adds 20 segments to the reading, and Trimble drew 19 of them. They include a code that never had a start in its whole
  list, and one end without a line, after which Trimble went on from that point.
- The library decides which codes are lines. A code it doesn't hold is drawn as nothing but a point, even with `s` and `e`.
- **With this reading, 7 of 10,761 segments differ, and none points to another rule:**
  - 4 were changed by hand: one line lost a corner, and two lines have their tails swapped;
  - 2 are one segment, in a drawing and its copy, beside points that were measured twice within a centimetre;
  - 1 is the last point of a list, which was not joined. It has no explanation.

**Symbols (S4):** 1,755 symbols in 35 drawings.
- A symbol stands exactly on its point. 17 stand at no point of their list.
- **None is turned.** A symbol that should stand along a wall is turned by hand afterwards.
- Each code has one symbol with one size, and that size is in the library, in metres on the ground: 0.7 for a manhole, 0.1 for a
  boundary mark.

### F3 — Other programs' grammars fit one model

| Program | What it adds to F2's grammar | Source |
|---|---|---|
| Trimble | tangent and three-point arcs, smooth curves, circle, rectangle, offset lines, join to a named point, no join, symbols by 1–3 points | [line control codes](https://help.fieldsystems.trimble.com/tbc/23446.htm), [blocks](https://help.fieldsystems.trimble.com/tbc/23449.htm) |
| Pythagoras | the same start, end and close; arcs and curves; perpendicular and parallel lines; points off the prism; a separator between two codes on one point; several lines of one kind by a digit in the code (`#`) | its own sample code files, installed with it |
| Civil 3D | `BC`, `EC`, offsets with values, several figures on one point, a comment after `/` | [linework codes](https://help.autodesk.com/cloudhelp/2024/ENG/Civil3D-UserGuide/files/GUID-8E383908-73D0-44E0-BC5E-39A1EDD75E3F.htm) |
| Leica | a line flag beside the code, not in it | vendor pages only [U] |

- Trimble has not published the `.fxl` schema, so the reader works from real files and ignores what it doesn't know. The
  schemas inside Trimble's program are not ours to use.
- Pythagoras' geocoding is a paid module. Its code file is text, with a layer, colour, style, symbol and label per code. The
  office has one of its own (F7).

### F4 — How Pythagoras works, and where others are better

From its installed Dutch manual. To match:
- **Import:** a line that can't be read opens in an editor at that line; after a fix the file is imported again. Watched with a
  test list of ten points (S8, 2026-12-13):
  - the dialog asks for XYZ or one of three kinds of angles and distance, and one of three fixed column orders, before the
    file is chosen. There is no preview, and its file window doesn't list a `.csv`;
  - it stops at no error: the readable lines come in, and the editor marks **only the first bad line**. That is the header,
    so a wrong line further on stays unseen. Our list lost two points that way, one with an empty height;
  - for a number used twice it says only that there are some, and keeps both points;
  - a height of 0 stays 0. The `.pyt` file leaves a height of 0 out;
  - the code becomes the point's comment. No line is drawn from it.
- **Point numbers** are free text of up to 16 characters. The next number counts on from the last one, with a prefix, a
  suffix or leading zeros. Renumbering goes by start and step, by an offset, or around a polygon, and asks whether to skip
  or reuse a number that exists.
- **Labels** for number, comment, height, coordinates, bearing, length and area follow the object.
- **Helmert and affine:** least squares, with the scale free, fixed or 1; a residual per point, a tolerance, and a tick to
  leave a point out and compute again.
- **Angles are in gon by default**, so the main PRD's D10 default stands. No law or Belgian standard was found for it [U].

Better elsewhere, or missing:

| Task | Pythagoras | Better |
|---|---|---|
| A wrong code | the lines are ordinary objects after the import; a corrected comment redraws nothing | Trimble Business Center rebuilds the lines from the codes on the points |
| Free station | exactly three points and two angles, no check | least squares over any number of points, with residuals |
| Traverse | adjusts, but the manual names no method | a choice of method, with a report |
| Dividing a parcel by area | none found; the user drags a side and watches the area | Civil 3D: slide a side, or turn it around a point, to a given area |

### F5 — What Belgian deliverables ask of this stage

- **A cadastral plan needs a coordinate file.** Every plan filed before a deed comes with a text file in three parts: a
  header (author, the surveyor's federal number, plan date, parcels, lot number), a line of nine `=`, and a table with the
  x and y of every corner, separated by tabs
  ([ministerial decree of 18 November 2013](https://etaamb.openjustice.be/nl/ministerieel-besluit-van-18-november-2013_n2013003401.html),
  art. 6 § 2; [amended 31 August 2021](https://www.ejustice.just.fgov.be/cgi/article_body.pl?language=nl&caller=summary&pub_date=21-08-31&numac=2021031920)).
  - Since 2021 it names Lambert 72 and Lambert 2008 side by side. The plan states which one it uses.
  - The plan itself lists every corner's name and coordinates, every side's length, and each new parcel's area to the m².
- **No other rule for a plan's content was found**: not from the Federale Raad, nor in Brussels [U].
- **Lambert 2008 is coming, at different speeds:** Wallonia's PICC since April 2026, with Lambert 72 ending after 2029;
  Flanders by 31 December 2028; the GRB as-built plan still asks for Lambert 72. Both regions use NGI's grid, which
  Mercator has. A Helmert transformation is off by up to 20 cm.
- **Heights** are Ostend heights (TAW/DNG, EPSG:5710): EPSG:6190 with Lambert 72, EPSG:8370 with Lambert 2008. EPSG:9909,
  the hBG18 operation the main PRD names, is deprecated in the registry. The grid file is unaffected.

### F6 — A GPS survey of 2026: JobXML holds all of it, and our conversion is right

The owner handed over a survey measured with GPS through a correction network. Trimble Business Center keeps a JobXML copy
of the job in the project's `InternalData` folder: a file without extension, named by the SHA-1 of the `.job`.

- **It holds the points with their codes,** `s` and `e` included. Its 60 measured points equal Trimble's own drawing to
  0.01 mm, and F2's grammar gives exactly the 48 segments of that drawing.
- **Our conversion to Lambert 72 agrees with Trimble's.** From its latitude and longitude, our definitions with NGI's grid
  come within 1.1 mm of its Lambert coordinates (0.5 mm on average). Without the grid the difference is 130 mm.
- **Heights arrive as Ostend heights,** computed with hBG18, beside the ellipsoidal ones. The public hBG18 grid (199 KB, CC
  BY 4.0) gives the same surface, 10.9 mm lower everywhere. The cause of that constant is open [U].
- **Each point carries its quality:** fixed or not, precision in plan and height, satellites, PDOP, number of epochs.

What an importer must know:
- The ids are hexadecimal. Read that way, the order of the file, of the ids and of the GPS time are the same.
- The time stamp can be months off: 29 of the 60 points carry the date of an earlier session. The GPS week and second are
  right.
- The units in the file (gon, degrees) describe the instrument's screen. The values are metres and decimal degrees.
- The first point can be the network's reference position, typed in and kilometres away. It is no survey point.
- The file also has a record with the login of the correction service. It is never read, kept or reported.
- Take the points from the file's reductions. They hold every point that counts once: 33,373 in the 106 files below. The 231
  points with only deleted measurements are not among them.

**105 more such copies are in the surveys' `InternalData` folders, and 88 of the 106 hold total station measurements**
(2026-12-13). They settle the import for both instruments:
- **The points are the same as in the exported lists.** 38 files have their list beside them. All 17,332 points with the same
  name stand at the same place within 2 mm, and 17,300 have the same code.
- **So are the lines:** 11,847 of the 11,873 that the lists' codes give. The lists have the setup points in another place, and
  nothing else of the order matters.
- **Heights** differ only by a constant in two files, 7 cm in one and a few millimetres in the other.
- **The raw measurements are there too:** 31,787 readings with both angles, the distance, the station and the backsight, over
  807 setups, 36 of them by resection.

### F7 — From 2004 to 2019 the control word was glued to the code

The office's older surveys write the same codes without the space. **230 different lists do so, in every year from 2004 to
2019.** The spaced form of F2 starts in 2019 and is in 63 lists. No list mixes the two.

| Years | Glued (`mls`) | Spaced (`ml s`) |
|---|---|---|
| 2004–2018 | 228 | 0 |
| 2019 | 2 | 6 |
| 2020–2026 | 0 | 57 |

**The office's own Pythagoras code file states the grammar** (dated 2015, found among the surveys on 2026-12-13). It was found
after the tests below, and agrees with all of them:
- A code is two characters, or one (`c`, `v`, `z`). **Option letters follow without a space:** `s` starts a line, `e` ends it, `c`
  closes it, `b` is a point on an arc, `l` and `r` draw a perpendicular to the left or right. So `kvb` is no code of its own but
  an arc point of `kv`.
- **Behind a space** stands a number for a parallel line, positive to the right, or a text, a width, or an offset of the
  point itself along, left or right.
- **40 codes:** 15 points, 3 points inside a running line (a threshold, a gully), 16 lines, 5 rectangles with a width, and
  `c` for text. So `c 20` writes "20" at that point.
- **Every code has** a layer, a colour, a line style or symbol, a line width, and labels that can hold the text or the height.
- **The codes are Pythagoras' own.** The sample code file installed with it has the same ones, plus `gv` and `ov`, and the same
  option letters. The office changed layers, colours and styles.
- It names `am` a wall, `ad` a wire fence, `ab` a concrete one, `aw` a meadow fence and `ah` a hedge. The same letters in the
  lists: 8,834 `s`, 7,941 `e`, 1,120 `b`, 447 `c`, and 195 with two of them (`be`, `bs`, `sb`).

**Arc points come in threes: the arc's start, a point on it, and its end.** Laid on the drawings of 48 lists, whose DWG export
cut the arcs into short pieces:

| Arc points in a row | Groups | What is drawn |
|---|---|---|
| 3 | 282 | in 269 the arc through the three |
| 6 | 14 | two arcs of three in 7; in 6 all lie on one circle, which can't tell |
| 2 | 14 | the arc from the point before them, in 9 of 11 |
| 4, 5, 7, 8, 11 | 29 | too few and too mixed for a rule [U] |

Two lists of a 2008 survey were taken apart first: 267 points from an older Trimble total station, in a local system.
- **The same letters, without the space:** `mls` starts a line of `ml` and `mle` ends it. A close does not occur in these two.
- **It reads cleanly:** 44 starts, 44 ends, none left over. F2's reading with a space finds no line at all in them.
- **The finished drawing confirms it.** The codes give 108 segments. 75 of them stand in the surveyor's DWG as they are, and
  25 more lie along a longer line there. So the lines from the codes are a first draft that was completed by hand.
- **It holds over the years** (S10). 209 of the 230 lists have a DWG in their project, and 139 could be laid on one. Of those
  lists' 25,996 segments, 21,428 (82 %) are in the drawing: 15,744 as they are, and 5,684 along a longer line.
  - Read with the code file's grammar, 20,675 of 24,924 straight segments (83 %) are.
  - Per year it is 71 to 93 % from 2007 to 2014, and 60 to 79 % from 2015 to 2019. The seven lists of 2004–2006 say little.
  - Why the rest is missing was not checked. In the 2008 survey, the lines were completed by hand.
- **A close does occur elsewhere:** 447 in all lists, against 8,929 starts and 7,995 ends. So at least 487 lines are never
  ended, and a reader has to accept that.
- **The code family is the same.** 11 of the 17 codes are in today's library, and cover 222 of the points.
- **The finished drawing uses them as the code file says.** Opened in Pythagoras, and read by our reader after saving it in the
  new format, `ab`, `ad` and `ah` have the line styles of their fences and hedge. `klh` and `nok` are not in the code file: the
  drawing's legend has them as the heights of the eaves and the ridge. The points keep their number, and their code as the
  comment.
- **The drawing goes further than the codes:** buildings are closed and filled, and the points stand on layers by theme.
- **A number behind a start code asks for a parallel line** (2026-12-13). `mls -20` draws the measured line, and one 20 cm to
  its left; `+20` puts it on the right, and `20` without a sign too. Several numbers give several lines (`bss -12-30`), each
  counted from the measured line. The corners are mitred. This replaces our first reading of seven such codes, which found
  no meaning. Laid on the drawings of 82 lists, with the number made 7 cm too large as the control:

  | Vertices of | Drawn | With a wrong number |
  |---|---|---|
  | the measured line itself | 4,290 of 4,843 | 114 |
  | minus, to the left | 1,975 of 2,471 | 21 |
  | plus, to the right | 1,313 of 1,701 | 11 |
  | no sign, to the right | 458 of 671 (to the left: 20) | 19 |
  | the second number, from the measured line | 330 of 468 (from the first line: 34) | 6 |
  | the third number, from the measured line | 106 of 177 (from the second line: 0) | 0 |

  1,435 starts have such a number. The spaced lists have none at all. Behind the code of a single point (`c 20`,
  `z 20`; 362 points) it is a text.

**Mistakes are common in the field** (counted on 2026-12-13, with the office's two libraries as the known codes). 162 of the
298 coded lists hold at least one, apart from codes of the other library:

| Problem | Glued lists (249) | Spaced lists (49) |
|---|---|---|
| a second start right after the first | 429 | 20 |
| a second start later in the line | 81 | 43 |
| an end or a close without a start | 146 | 16 |
| a line never ended | 46 | 14 |
| a code in neither library | 683 | 17 |
| *a code that only the office's other library has* | 1,905 | 55 |

- **Many unknown codes are no mistake: they are just a point with a word,** such as `piket` and `nagel` (confirmed by the owner),
  `profiel` or `gras`. Others are typing mistakes
  (`amls`, `bml`), or the glued form in a spaced list (`kve`, `gbe`).
- **The two libraries share 25 codes, and contradict each other in one:** `aw` is a meadow fence in the older one and the axis
  of a road in today's. The older one has 16 codes of its own, today's has 22. The glued lists
  also use `kb` (1,607 times) and `af` (281), which only today's library defines.
- **A second start has two meanings.** In the 51 glued lists that could be laid on a drawing, this is whether the drawing joins
  the point before it to the new start:

  | Case | Joined | Not joined |
  |---|---|---|
  | the second start comes later in the line | 3 | 38 |
  | it comes right after the first start | 105 | 127 |
  | *control: from an end to the next start* | 100 | 2,355 |
  | *control: from a start to its next point* | 1,931 | 724 |

  So later in the line, the end was forgotten and a new line starts. Right after the first start it is either, about as often,
  and only the surveyor can tell.

### F8 — The scan of 2020 belongs to Stage 7

A LAS file of 118 million coloured points, 3.1 GB, written by Trimble's software. The file doesn't name the instrument; the
owner says an SX10.
- **It is in a local system,** and so is the drawing beside it. That drawing was measured apart: 7 % of its points have a
  scanned point within 2 cm.
- **The extent in its header can't be trusted:** 982 × 940 m, while 99.9 % of the points lie within 170 × 180 m.
- **It has to be thinned.** One point per 1 cm cube leaves 25 million points, per 2 cm 10 million, per 5 cm 2.8 million. As
  LAZ that is estimated at 290, 115 and 33 MB, against today's 500 MB per user.
- **A 10 mm slice** (#746, #762) holds 100,000 to 140,000 points between 0.5 and 2 m above the floor.

Nothing of it changes this stage, except that drawings and lists in a local system are ordinary work (D10).

### F9 — Trimble's `.job` can be read, for GPS points (S9)

With F6's JobXML as the key, the layout of the binary file could be worked out from the data alone.
- **The file is plain:** a row of records without compression, every number an ordinary 8-byte float.
- **It decodes exactly:** all 61 names, 57 of 61 codes, the 60 GPS vectors to 5 × 10⁻¹¹ m, the base position, the precision
  and the coordinate system's parameters. The four codes that differ have attributes behind them.
- **Other jobs have the same layout:** all 183 different files of F1's surveys parse, in one version. 106 hold GPS vectors and
  126 total station measurements, 53 of them both.
- **It holds no computed coordinates.** Mercator would compute them from the base, the vector, NGI's grid and hBG18.
- **Total station points are not decoded yet:** the angles and distances are there, but not which record sets up a station.
  The key now exists: 88 total station jobs with their JobXML (F6).
- **The risk is a wrong number that looks right.** The records carry no length, and their checksum is unknown. So only the
  one known version may be read, and an unknown record must stop the import. M10 found the checksum since (D34).

### F10 — What Mercator has, and what is missing

Ready:
- `parseCoordinateList` (`libs/mercator/formats/src/coordinates.ts`), which nothing uses yet;
- bearings, polar points, line and circle intersections, the foot of a perpendicular, areas, the Lambert scale factor;
- NGI's grid; nodes that tie lines to points (D11); style drawings with symbols and line styles; commands with a preview
  and undo; importing into an open drawing as one undoable step.

Missing:
1. **Finding a point.** Cells load with the view (D33), and the server never reads a record, so nothing knows where
   point 123 is. The only whole-drawing search reads every cell, eight at a time (`collectEntities`, `view.worker.ts`).
2. **A survey point of our own.** The Point tool draws a POINT without number, code or height (`edits.ts`). An imported
   `.pyt` point is an INSERT with the attributes `Pointnumber`, `Comment` and `Z`. The properties show none of them, and
   exploding it turns them into loose texts.
3. **Re-projecting a drawing.** Only an import is fitted to another system, by one similarity. Nothing handles heights.
4. **Adjustment.** No least squares, Helmert, traverse or parcel division exists in the code.
5. **Most Pythagoras drawings.** Our `.pyt` reader knows the format `SFS_ADW1`, which this office's files have from 2022 on.
   The older `SFS_ADW0` is refused (*since 2026-12-14 it is read:* #831, [mercator_old_pythagoras_PRD.md](mercator_old_pythagoras_PRD.md)). Of the office's `.pyt` files, 1,615 have the old format and 414 the new one, copies
   included. Files in the old one still occur in 2025.
   - The old format is not compressed, and its numbers are big-endian. All 420 points and 184 lines of one drawing stand in it
     as plain numbers (2026-12-13, against the same drawing saved in the new format). #831 has the rest.

### F11 — A survey point with three attributes is cheap enough (S2)

Measured on 2026-12-13 in the local app (a development build) with invented points: an INSERT of a point symbol with
`Pointnumber`, `Comment` and `Z`.

| | 5,000 points and 625 lines | 100,000 points |
|---|---|---|
| Import into a new drawing | 2.7 s | 23.3 s in the worker, then 0.7 s to upload |
| Import into an open drawing: drawn after | 2.5–2.8 s | 44 s |
| … and saved after | 4.6–5.1 s, in 3 saves | 78 s, in about 50 saves |
| Undo, saved again after | 2.4–2.5 s | not measured |
| Opening it: first complete frame | | 1.5 s (imported as new), 1.1 s (imported into an open drawing) |
| Worst frame while importing | 150 ms | 321 ms |

- **A point is four records**, 0.9–1.0 kB as JSON and about 98 bytes compressed. A bare POINT is 173 and 33 bytes. 100,000
  points are 9.8 MB compressed.
- **So D1 stands:** both gates are met (5,000 in under 3 s; 100,000 open within 2 s, frames p95 at most 4.3 ms).
- **The 44 s is mostly the DWG**: reading it, passing it on and copying it take over half. M1's import makes its points
  itself, so it doesn't pay for that.
- **Zoom to what came in (done in M1).** The view stayed where it was, so after an import into an empty drawing the canvas
  looked empty. Now it goes to what came in when none of that is in view. Zoom extents had the same gap: it knew only what was
  there when the drawing opened. It now includes what was drawn since.

**The measurement met seven faults in what Mercator already does.** All are fixed on this branch, because a survey import
goes the same way.

| Fault | Cause | Fix |
|---|---|---|
| **A paste or import from another drawing could fail, or refer to the wrong record.** An INSERT's block came out as the INSERT's own end record. | The two drawings' handles were mixed: the block was looked up by name first, and the number found was then taken for a handle of the source. Two drawings often use the same handles. | `shapeRemapper` (`clipboard.ts`) maps the shape's own records and the references to the target in one pass. |
| **The import window closed without a word** when the import failed or held nothing. | It was answered before the paste. | The answer comes after it. The window stays open and says what went wrong. |
| **Layers and blocks made in this session were missing** from the overviews drawn after a save, from a layout's viewports and from **the exported file**. | They used the head as it was when the drawing was opened. | They use the head with the session's edits (`CellScenes.currentRecords`, `savedHead`). |
| **A save could stop between an entity and its attributes.** A tab closed at that moment left a drawing with missing records. | A save stopped at 10,000 operations, wherever that was. | `EditSaves.groups`: a save stops between entities. New layers and blocks go first, removed ones last. Checked: the page was reloaded during a large import, and the drawing opens. |
| **100,000 points never finished** (stopped after 4 minutes). | The undo list was built from the front, so its time grew with the square of the count. | Built from the back, then turned round (`edits.ts`, `style-records.ts`). |
| **A large import into an open drawing made one cell of everything.** Every save wrote that cell again (1.5 s each at the end), and the drawing then opened in 8–9 s. | A save never divided a cell (main PRD §5.36). | `CellPlacement.placeAll` divides several new entities as an import does, and a full cell passes new ones on to the cells under it. |
| **The overviews were drawn again after every save**, and each read its cells again. | One redraw per save, one loading per raster. | One redraw after the last save, with cells shared by the rasters of a batch. The 145 overviews of 100,000 points take about a minute in the background, where 64 took 95 s. |

What stays open: a drawing whose cell was already too full keeps that cell until it is imported again. Nothing is moved out
of it.

### F12 — Finding a point in a million shapes is instant after one read (S3)

Measured on 2026-12-13 in the local app, on this computer:

| | 100,000 points | 100,000 points among 1,000,000 shapes |
|---|---|---|
| Cells to read | 127, 16.6 MB | 414, 74.3 MB |
| First read, everything | 3.2 s | 6.8 s |
| … of which picking out the points | 2.5 s | 3.6 s, at most 74 ms per cell |
| Finding 1,000 numbers after it | 2 ms | 2 ms |
| Finding every number that contains "4321" | 7 ms | 8 ms |

- **The index is small:** 3.4 MB compressed for 100,000 points, and read back in 0.8 s. So D3 keeps it per cell, with the cell's
  version. A second visit reads the index, not the drawing.
- **A download takes longer than the reading** on a normal line: 74 MB is 12 s at 50 Mbit/s. So the first read shows its
  progress, goes on in the background, and uses the cells already in the browser's cache.
- **Only lines that can hold a point are parsed** (an INSERT or an attribute): parsing all of them took 10.4 s, against 6.0 s.

### F13 — A `.fxl`'s symbols and line styles can be read exactly (S5)

- **Symbols are lines and arcs only.** All 11 that occur in Trimble's drawings have exactly the shapes the `.fxl` gives: every
  one of their 151 lines, arcs and circles, within a millimetre. All 40 have the same structure.
- **Dashed styles are exact too:** Trimble's DXF has the same dashes, in the same lengths, as drawing units (metres).
- **Styles with figures in them are better read from the `.fxl`** (hedge, top of bank, stormwater, centre line, fence).
  Trimble's own DXF holds only a placeholder of 50 and 50 for them. The `.fxl` has their lines and arcs.
- **Mercator has the place for it.** A style drawing has a layer per item: one hotspot makes it a symbol, two make it a line
  style (styles PRD D24, D32, D48). So the reader draws each item there, as the one for Pythagoras' library does.
- Two styles are stretched once over a whole line instead of repeated (a gate and an arrow). No code uses them. They come in
  as a repeated style, and the report says so.
- The office's two versions of the library have the same 40 symbols and 29 styles.

**Found while building the readers (M4):**

- **A Trimble line can name its style and colour twice, and the inner one is what gets drawn.** Compared with Trimble's own DXF:
  the four codes with two styles all had the inner one. Of 3,160 lines, 1,248 had the inner colour and 140 the feature's own.
  The layer is the one the feature names (3,145 lines).
- **"By layer" means a layer of the file.** The import therefore takes that layer's colour, style and width, so nothing depends on
  which layers a drawing has.
- **In a `.CDF` a width of 1 is 0.1 mm,** 2 is 0.2 and 5 is 0.5: the sample that comes with Pythagoras says so itself. The
  `.LIB` counts in hundredths.
- **A `.CDF` draws with numbered styles of its own, or with a named one of a library** (`STIJL("library", "item")`). Only the
  named ones can be taken over.
- **Codes of two figures have their own words:** 01 starts a line, 09 ends it, 07 closes it, 03 is an arc point.
- Not known: what the colour on a Trimble symbol itself does (it is not used here), and the keywords of a French or English
  `.CDF` (only Dutch files were at hand).

### F14 — Converting a drawing keeps arcs good to a millimetre, up to about 100 m (S6)

Measured through NGI's real grid at six places (Brussels, Antwerp, Ostend, Liège, Arlon, Hasselt). How far a shape is off when it
stays the same kind of shape, in mm, lowest to highest place:

| Shape | 10 m | 100 m | 1 km | 5 km |
|---|---|---|---|---|
| Circle, by its radius | 0.007–0.13 | 0.08–1.3 | 1.3–16 | 14–55 |
| Arc of a quarter circle, by its radius | 0.004–0.13 | 0.04–1.3 | 0.5–12 | 2–22 |
| Arc in a polyline, fitted through its middle | 0.003–0.03 | 0.03–0.2 | 0.1–3 | 2–20 |
| Ellipse, by its long half-axis | 0.007–0.13 | 0.08–1.3 | 1.3–15 | 19–83 |
| Spline, by its length | – | 0–0.7 | 0.07–1.3 | 3–9 |

- **A straight line bends too:** 0.001 mm over 100 m, at most 1.6 mm over 1 km, and 2 to 31 mm over 5 km. Its ends are right.
- A text or a symbol is turned by 0.007° and scaled by some 20 millionths. Its place is right.
- **There and back** over 20,000 random points: at most 0.003 mm. The repository's 168 reference points, which come from PROJ, are met
  within 0.07 mm. That passes S6's bounds. Not compared: points that NGI itself publishes.
- **Outside the grid** only the seven-parameter shift is left, which is 11 to 30 cm off. Convert counts the shapes there (under D25,
  "How M9 is to be built").
- 100,000 points take 0.2 s.
- **An arc isn't exactly the same after converting there and back:** a circle of 1 km is still off by millimetres. Undo must put the
  old shape back, not convert it back.

**A converted drawing doesn't fit the way an edit is saved.** 100,000 shapes are 10 saves and as many survey points are 40, and a
browser that closes halfway would leave half a drawing in the other system, 500 km away. The records are also grouped by place: a
moved record keeps its group, so every group's box would become hundreds of kilometres long. The import already has the answer: it
writes a whole new generation of the drawing, and one step makes that the drawing (main PRD §5.10). M9 does the same.

**What else holds a place, besides the shapes:** the header's extents, limits and origins; the named coordinate systems, views and
viewports; a viewport's view on a sheet (its place on the sheet stays); the places that node links remember; and the mark of a
parallel line's shape. A block is local and stays as it is, unless it holds a map in real coordinates.

### F15 — A total station's `.job`: what is read is right, and about half of the jobs are refused (S11)

*Since #836 (2026-12-14) none is refused: [mercator_survey_upload_PRD.md](mercator_survey_upload_PRD.md), F5 to F13, corrects what this says of free stations,
renamed points and the checks.*

**First round: the readings and the computation are known.**

Measured on 104 different pairs of a `.job` and its JobXML, with 31,901 readings.

- **The raw readings are decoded:** the angles, the slope distance, the face, the precisions, and the ids of the station, the target and
  the backsight each reading belongs to. So are the station's height, the target's height, the prism constant, the weather, the keyed
  points and the stored result of a free station.
- **The instrument's computation is reproduced to 1.2 mm,** when the station and the orientation come from the JobXML:
  - the distance gets the weather correction and the prism constant, then goes to the horizontal;
  - in a job on Lambert coordinates it is multiplied by the projection's scale and brought to sea level, with a radius of 6,371 km. In a
    job with a scale of 1 neither happens;
  - the height takes the earth's curvature and the refraction along.
  - An SX10 with a prism needs 20.2 mm more on its height reading. Other instruments don't, as far as these files show.
- **From the binary file alone it isn't reliable yet.** Share of the points within 2 mm of the JobXML:

  | Job | Station | In plan | In height |
  |---|---|---|---|
  | Scale 1 | a keyed point | 98.6 % | 98.9 % |
  | Scale 1 | a point measured before | 85.7 % | 88 % |
  | Lambert | a keyed point | 70–93 % | 99 % |
  | Lambert | a point measured before | 32–45 % | 97 % |

  The misses come from names that are taken from the wrong place in a record, not from the computation. A wrong station then spoils
  every point measured from it.
- **Not decoded:** the orientation of a free station, scan stations, and the byte that tells the kinds of station apart.
- 37 of the 104 jobs start from GPS points, so they need the GPS part first (F9), with NGI's grid and hBG18.

**Second round (2026-12-13): the right records are found, and a check tells when the result can be trusted.** It counts the points read
in a direct reading that the JobXML has a grid position for; "right" is within 2 mm in plan and in height.

| Jobs | Points | Computed and right | Refused | Wrong and not refused |
|---|---|---|---|---|
| 50 with a scale of 1 | 14,126 | 11,706 | 2,418 | 2 |
| 54 on Lambert coordinates | 17,772 | 0 | 17,772 | 0 |

- **What was missing:**
  - The place of a point's name in its record, which is right for 34,299 of 34,390 points. The other 91 were renamed afterwards in a
    record that doesn't say which point it renames.
  - The byte that tells a station on a known point, a free station and a scan station apart (right in all 789).
  - A record can be stored more than once. The last version counts for every reading, also for the earlier ones.
  - The SX10's correction is 20.13 mm along the line of sight's slope and 14.81 mm in the distance, and it depends on the angle. A fixed
    20.2 mm was wrong on steep shots.
- **The check:** the shot back to a known point, computed from the station that was found, has to land on that point: within 2 mm across
  the line and 15 mm along it. A station whose own point was refused is refused too. So is a reading made before its target was
  changed. Without the check 47 points were wrong, with it 2, which are 12.5 and 6.8 mm off. The check also refuses some 275 points
  that were right.
- **Why every Lambert point was refused:** 15,438 of them are measured from a GPS point, whose coordinates a `.job` doesn't hold (F9); 2,235
  are measured from a free station, and 99 from a name without an earlier point.
- **Still unknown:** a free station's orientation, scan stations, which point a renaming record means, and whether a point was deleted.

**Third round (2026-12-13): the Lambert jobs with their GPS points given.** The JobXML's GPS points stood in for what Mercator computes
itself.

| 54 jobs on Lambert coordinates, 17,772 points | Computed and right | Refused | Wrong and not refused |
|---|---|---|---|
| With the GPS points as they are | 14,481 | 3,175 | 116 |
| With those points moved at random, 1 mm in plan and 2 mm in height | 14,486 | 3,170 | 116 |

- **What our own GPS computation is off by changes nothing.**
- **The 116 wrong points are 5 to 50 mm off and pass the check.** They are in two files, on stations that were measured points. The cause
  isn't known. As long as it isn't, D34 has no "never wrong".
- **Whole files,** which is what D34 asks for: 18 of the 45 plain jobs with points and 20 of the 37 Lambert jobs come out complete. 9 and 4
  more miss under 5 % of their points. Most of the others fail on one station.
- **A free station's orientation** can be computed from its readings to known points, but some come out wrong. So a job with one is refused.

**Fourth round (2026-12-13): two more checks refuse every wrong point.**

| | Points | Right | Refused | Wrong and not refused |
|---|---|---|---|---|
| 54 jobs on Lambert coordinates, with their GPS points given | 17,772 | 10,853 | 6,919 | 0 |
| 50 jobs with a scale of 1 | 14,126 | 8,366 | 5,760 | 0 |

- **The instrument stores how far the known point was off when it set up.** Our own station has to give the same difference, within 2 mm.
  That refuses 103 of the 118 wrong points. Their station stood on a point of which the instrument used another version.
- **A job in which a point was renamed is refused whole.** The record doesn't say which point it renames, so no name in that job is
  certain. 15 of the 104 jobs have one, and the other 15 wrong points were in two of them.
- **The deletions are known:** 342 of the 342 deleted points of the JobXML have their record. And the record that changes a reading's target
  does name the reading (40 of 40), so the readings before it no longer need refusing.
- **Read whole: 32 of the 82 jobs that have such points.** The other 50 get the explanation and the way to a JobXML.
- **What this doesn't prove:** the checks were found in the same files they were tested on. One reading of 12 mm isn't explained. So before
  it ships, the finished reader is run once on jobs that only have a coordinate list, which no round has used.

**Fifth round (2026-12-13): the finished reader, also on jobs no round has used.** The jobs with only a list gave no answer: they are older
formats, or hold no points. So the points were compared with the 126.8 million coordinates in the office's 5,845 drawings and lists.

Against the JobXML, over all 104 pairs, matched by the record's id:

| | |
|---|---|
| Jobs read whole | 49, of which 28 have total station points |
| Points | 6,576, the same set with the same names as the JobXML |
| In plan | 6,561 within 2 mm, the largest 3.3 mm |
| In height | all within 0.02 mm |

Against the drawings. "On the spot" is within 2.5 mm in plan. A point moved by half a metre lands on the spot less than once in 1,000.

| Total station points | Jobs | Points | On the spot |
|---|---|---|---|
| With a JobXML, so known to be right | 28 | 5,113 | 5,106 |
| Without one: Lambert, the shot back checked | 5 | 958 | 958 |
| Without one: Lambert, no shot back | 5 | 354 | 344 |
| Without one: coordinates of its own | 19 | 1,536 | 994 |

- **No point was shown to be wrong.**
  - The 10 others on Lambert are one station. Its drawing holds another measurement of the same things, in exactly the same direction.
  - Of the 542 others, 522 are in two jobs that are in no drawing at their own coordinates, so those say nothing.
  - 19 have nothing at their place and height within 0.1 m, so the office seems to have left them out. One is 5.5 mm off in plan and 17 mm
    in height, which isn't explained.
- **A station without a shot back is right too:** 2,176 such points have their place and their height in a drawing. Without a shot back
  the instrument has no correction to apply, so there is none to miss. But nothing in the job confirms the direction (D34).
- **GPS:** 1,191 of the 1,191 points of 37 jobs without a JobXML are on the spot in plan, and 1,178 have the same height. The other 13 are
  in two jobs, each off by one constant: +42.3 and −70.7 mm. That the office levelled those jobs on a known height would explain it. It
  isn't proven.
- **Found on the way, and fixed:**
  - An antenna's record can be stored twice, and the last version counts. This gave two wrong heights in the GPS half.
  - A point can be deleted and restored.
  - A point's record says whether it is a normal point, a shot back or a check.
  - A code's attribute can look like the mark behind a name, so the word before it was taken for the name. The mark is now searched from
    the end, where it stands in 46,747 of 46,790 records.
- **Refused of the 104:** 16 have a free station, 15 a renamed point, 11 a station name with more than one place, 7 a shot back that misses,
  3 another coordinate system, 2 a reading with a missing part, and 1 is built differently.
- **Of the 138 jobs with neither a JobXML nor a list, 69 are read.** 30 of the others were written by another version, and 4 are no jobs.

## 3. Decisions (Claude's, from the evidence; the owner may override)

### Points

| # | Decision | Why |
|---|---|---|
| D1 | **A survey point is an INSERT with the attributes `Pointnumber`, `Comment` and `Z`**, whoever makes it: an import, the Point tool or a computation. The height in the insertion point counts; the `Z` text follows it. A plain POINT stays legal, as an unnumbered point. | It is what `.pyt` imports make, and what AutoCAD and Pythagoras open. Nodes took only our own symbols; since M1 they take any survey point. Number and code in our own xdata would be lost elsewhere. S2 checked its cost (F11). |
| D2 | **No height is not height 0.** A point without a height has no `Z` attribute. An import asks what a height of exactly 0 means, "no height" by default. | 33 lists have such heights. Pythagoras rejects an empty height and keeps 0 as 0.000 (S8), so a list made for it has to write 0 for "none". |
| D3 | **An index of points in the browser**: number, code, height, position and cell, per cell, kept beside the cached cells with the cell's version. The first search reads the drawing; after that only changed cells. | No change to the server or to the stored format. S3 measured it (F12). |
| D4 | **The points window**: a grid of all points, sorted and filtered. Number, code and height are edited in place, and a click zooms to the point. It also marks numbers used twice. | The plan's "spreadsheet view". It uses ng-bootstrap's virtual datatable. |
| D5 | **Numbers count on by themselves** (`12` → `13`, `P09` → `P10`), per drawing. Renumber works by start and step, by offset, or around a polygon, and asks whether to skip or reuse a number that exists. | F4 |
| D6 | **A number works wherever a point is asked for:** `#123` at any prompt. | Surveyors compute from numbers, not clicks. The `#` keeps it apart from a typed distance. |
| D7 | **Labels for number, code and height** are the attributes themselves, switched on or off per kind for the drawing, and movable one by one. An automatic placement avoids overlaps. | They export as they look. |

**How D1, D5 and D7 are built (M1, 2026-12-13).** Checked by hand in the local app; a DWG and a DXF exported from it and read
back have every number, height, code and label layer.

- **Each kind of label has a layer of its own**: "Point numbers", "Point heights" and "Point codes", in the user's language.
  The first survey point of a drawing adds them, in the same undoable step.
  - A drawing finds them by a mark in the layer (`MERCATOR_LAYER`, `pointLabel`), so a renamed layer still works. A layer that
    has the name already is taken and marked.
  - This needs no setting of our own: the layer window switches a kind off, at once, and every other program shows the same.
  - Hiding the layer of the point itself hides its labels too, as AutoCAD does.
  - A `.pyt` import puts its labels on them. A DWG or DXF import is left as it is.
- **One record per point.** An attribute without a handle of its own is stored in its INSERT's record. S2 measured four records,
  as an imported DWG has them.
- **The block of a point without a symbol is `SURVEYPOINT`**: one POINT, drawn by the drawing's `$PDMODE`, and a definition of
  each attribute. A point that gets a symbol swaps the block and keeps its labels.
- **The code is the comment.** It lives in the attribute alone, so another program that changes the label changes the code.
- **The Point tool** gives each point the next number. Its options are Number, Code and Height. A number and a height are for one
  point, a code for the points that follow. A number that exists is drawn, and the command line says so. On a sheet and in a
  style drawing the tool draws a plain POINT.
- **A plain POINT that gets a number in the properties becomes a survey point**, with its place, layer, height and comment. So
  does a symbol that gets a number or a height.
- **Explode leaves a survey point whole** and says so. An import never explodes one or turns it into a plain point.
- **Each label that shows has a grip**, which moves that label alone. **Arrange labels**, in the new Survey window, puts the
  labels of the selected points where they cover each other the least.
- **The first point reads the drawing's points** (D3's index), from the moment the tool starts. In the drawing of 100,000 points
  the first one is there 2.8 s after the command, typing included.
- **Open until part 1's end:** how Pythagoras reads the block `SURVEYPOINT`. It needs the owner's key.

**How D3 to D6 are built (M2, 2026-12-13).** Checked by hand in the local app, in a drawing of 7 points and in S2's drawing of
100,000 points.

- **The index is kept beside the cells (D3).** Each cell's points are a small file in the browser's cache, named by the cell's
  version. On the first visit the list of 100,000 points fills in 5.4 s, and shows the points as they come in. On a later visit it
  is there in 0.1 s. A search takes 0.06 s and a sort 0.16 s.
- **The points window (D4)** is a dock pane, opened from the Survey window or by typing `points`. It never opens by itself.
  - A click on a row selects the point and goes to it, as near as its labels can be read. The point comes in the part of the
    drawing that the window leaves free. A view that shows the point already stays.
  - A double click or F2 changes a number, code or height in its place. Enter and Tab take it, Escape does not. Text that is no
    height stays open and is marked.
  - A change made in the list keeps the list's order until the next sort. Sorting at once took the row, and the focus, away from
    who was typing.
  - A number used twice is red, and "Number used twice" shows only those.
  - "Select all" selects what the list shows, so also what a search found. The list draws only the rows in view, and its own
    header then has no box for it.
  - A row clicked while a command asks for a point answers that prompt.
  - A point on a layer that is not in the Edit state cannot be changed, and the command line says so.
- **Renumber (D5)** counts from a number, adds an amount, or counts around a shape.
  - It takes the selected points, or asks for them.
  - Around a shape, it starts at the corner nearest to the click and goes clockwise or the other way. The shape is one polyline:
    separate lines that touch do not count as one.
  - Only the points that are not renumbered themselves can hold a number. A point that cannot get one keeps its own, and the
    command line counts those.
  - A number keeps its width only if it was written with zeros: `0100` counts down to `0099`, and 100 to 99.
- **`#123` (D6)** answers any prompt for a point, also of a measurement, and adds the point at "Select objects". Without a
  command it goes to the point. A number at two places is refused and said. So a point is moved with five typed lines.
- **The focus stays in the command line after a typed command, so Ctrl+Z works there** while nothing is typed. It also works
  after a click on a checkbox. Before, both took the key and did nothing with it.

**Large edits are faster (found here, for every command).** Renumbering 3,970 of the 100,000 points took 7.2 s, and its undo 6.1 s.
They now take 5.5 s and 0.25 s. With the cells on the screen it took 19 s; that case is not measured again.

- Replacing a record went through all shapes of the sketch, once per record. What an edit replaces now leaves and loads together,
  which took that step from 4 s to 0.1 s.
- A cell that an edit changes and draws again was read twice. The edit now keeps those cells until it ends.
- What is left of the 5.5 s is the one read of the 117 cells those points lie in.

**A cell could be lost to a browser for good (found here, older than this stage).** The browser creates a cache file empty and
fills it when the write ends. A tab that closed in between left an empty file, which the cache then gave as the cell on every later
visit. An empty file now counts as not there, and the next read replaces it (`ByteCache`).

### Import

| # | Decision | Why |
|---|---|---|
| D8 | **One dialog for a coordinate list, with a preview.** It detects the separator, decimal sign, header, character set and columns, shows the first lines in a table, and lets the user change every choice. It lists every line it can't read, with the reason, before anything is imported. Dropping the file on the drawing opens it. | F1: all of it varies between real files, and all of it can be detected. F4: Pythagoras shows only the first bad line. |
| D9 | **Any column can go to any axis**, so X and Z can become the drawing's x and y. | A measured façade becomes an elevation drawing. D31 does the same for what is already drawn. |
| D10 | **The coordinates tell their system.** Lambert 72 and Lambert 2008 can't be mistaken for each other, so a list that doesn't fit the drawing's system is reported before it is imported, with the conversion offered. | F1, F5. Mixing them up moves a survey by 500 km. |
| D11 | **A bad line is shown and can be corrected in the dialog.** Nothing is dropped silently. | F4 |
| D12 | **A number that exists already:** skip, move the existing point, or renumber the new ones. One choice per import, and the dialog names the numbers. | 8 lists even hold a number twice themselves. Pythagoras doesn't say which (F4). |

**How D8 to D12, D29 and D30 are built (M3, 2026-12-13).** Checked by hand in the local app, with made-up lists and two real JobXML files. 12,000 points are read and compared in 0.2 s,
imported in 1.5 s and undone in 0.1 s. The largest JobXML (5.4 MB, 2,216 points) is on the screen in 0.4 s.

- **One dialog for a list and a JobXML (D8, D29).** It opens from the Survey window, the points window, by typing
  `importPoints`, or by dropping the file on the drawing. A dropped or chosen drawing goes to the Import dialog, and that one
  hands a list over to this dialog.
- **What it tells by itself,** and lets the user change: the character set, the separator, the decimal sign, the lines above the
  points, and what each column holds. The file's own header words stand under each choice.
  - The character set is UTF-8, else Windows-1252. The older lists hold no other special character than `ë` and a
    non-breaking space, so a third set is not needed.
  - A header word decides the order: `N` and `O` are north and east. Without a header the first coordinate is X, as in 228 of the
    253 lists of Lambert 72 without one. The other 25 start with the north, and are caught by their place (below).
  - A first point with a fault in it is no header. It is a bad line, and can be corrected.
  - On the 2,045 different lists among the owner's files that hold points, 1,896 have no line that can't be read. What is left is
    mostly a number without a position.
- **A bad line is listed with its number, its reason and a field (D11).** A corrected line is read like any other. One that is not
  corrected is left out, and the dialog says so.
- **A height of exactly 0 is "no height" unless the user unticks it (D2).** The question is only there when the list has one.
- **The system (D10)** comes from the job's projection, else from the area of each Lambert system: 90 % of the points must lie in
  it.
  - Points of the other Lambert are converted point by point through NGI's grid. Without the grid nothing is imported: the points
    would be 10 to 30 cm off.
  - Points that fit no system go into the active coordinate system when one is set.
  - Points more than 10 km from what is drawn get a warning. When they would fit with X and Y exchanged, a button does that.
  - A list is in metres. It is scaled to the drawing's unit.
- **Numbers that exist (D12).** The dialog names them before the import. The choice offered first gives the new point the next free
  number, because nothing is lost then.
  - A point at the same place (5 mm) with the same number is the same point. It is not added again, so a list that grew in the
    field can be imported again.
  - With "move", the last measurement counts. A list without codes leaves the code as it is. A point on a layer that is not in the
    Edit state, or a number that two points have, is left out and named.
  - The points come in the order of the file, as one undoable step.
- **The quality (D30)** is kept in metres on the point itself (`MERCATOR_SURVEY`), and survives a DWG and a DXF. The points window
  has a column for it as soon as one point has a quality, and a filter for the points without a fixed solution.
- **A JobXML is read on the page,** by the browser's own XML reader, which a worker doesn't have. Points without a position are
  named. The base station's position is imported only when asked. Nothing else of the file is shown or kept.

**A DWG lost what Mercator writes on a shape (found here, older than this stage).** A comment, a plane's style and a label layer's
mark are stored under an application id. The DWG writer wrote that id's handle, which data made in the session doesn't have, so
other programs and Mercator itself found nothing there. The writer now looks the id up by its name. A DXF was right already, as it
writes the name.

### Codes

| # | Decision | Why |
|---|---|---|
| D13 | **A user has one or more code libraries** (owner, grill 3, 2026-12-13).<ul><li>Each is a Spark object with two lists: features (code, name, kind, layer, colour, line style, symbol) and control codes (word, action). So each has its own way of writing (D15).</li><li>The import picks the library that fits the list best, shows which one, and lets the user change it.</li><li>A code that only another library has is named as such, and copied over with one click (D18).</li><li>Its symbols and line styles live in a style drawing. It is edited on an ordinary Spark page.</li></ul> | F7: the office's two libraries share 25 codes, and `aw` is a meadow fence in one and a road axis in the other. Merged into one, half of the surveys would be drawn wrong without a warning. Rejected: one library per user. |
| D14 | **It is imported from a `.fxl`**, with its symbols and line styles. Pythagoras' code file (`.CDF`) is the second source: a text file that gives codes, layers, colours and line widths. Its symbols and line styles stand in Pythagoras' own libraries: a `.LIB` is already imported on My drawings (styles PRD D48), and those in an old `.pyt` wait for #831. | F2, F7. The office has both, and typing 43 features over is no start. How its symbols and styles come in: F13. Both are world-size, in metres. |
| D15 | **The grammar is data:** a table of words with their action, and whether a word stands behind a space (`ml s`) or is glued to the code (`mls`).<ul><li>The import tries both, shows how many lines each gives, and picks the better one.</li><li>A glued word is split off only when the whole is not a code itself.</li><li>A point of a line code without an open line starts a new one, also right after an end (S4). An end or a close without a line is listed too (D18).</li><li>A number behind a start code draws a parallel line at that many centimetres: minus to the left, plus or no sign to the right, each from the measured line. It has the measured line's layer and style, and is redrawn with it (D17).</li><li>In the glued form `b` is an arc point: three in a row are one arc, six are two, and two take the point before them. Any other count is drawn straight and reported (D18).</li><li>What else stands behind a code is kept with the point as its text.</li><li>Symbols by 2–3 points, perpendiculars, and two codes on one point follow when a real file shows them.</li></ul> | F2, F3, F7: this covers every list we have. The rule after an end was seen in the spaced form; the glued form follows it. |
| D16 | **The drawing keeps the codes' rows it used.** | A library that changes or goes away must not change a finished drawing. |
| D17 | **Lines are redrawn from their codes on request** (owner, grill 1, 2026-12-13).<ul><li>After the import they are ordinary lines, and Mercator remembers which codes they came from.</li><li>"Redraw lines from codes" first shows what it would add and remove; the user accepts or cancels. A line changed by hand is left alone and listed.</li><li>Until then, the points window shows how many codes changed since their lines were drawn.</li><li>Moving a point still moves its lines at once, in linked mode (main PRD, D11).</li><li>Every point keeps its place in the order of measurement, which the lines depend on.</li></ul> | Only 61 % of the coded lines stand in the finished drawings as the codes give them (F7), so lines that redraw themselves would work against the surveyor. Rejected: always live; and once only, as in Pythagoras, where a wrong start code means redrawing by hand. |
| D18 | **What the codes leave open is one list of problems, in the import dialog and afterwards in the points window** (owner, grill 2, 2026-12-13).<ul><li>It holds: a code not in the library, a second start in an open line, an end or a close without a start, a line never ended, and arc points that make no arc (D15).</li><li>Each has a suggestion, and Mercator never applies one to a code by itself. The user takes it, types another code, adds the code to the library, copies it from another library of theirs (D13), or says it is just a point; for one point, or for all points with that code.</li><li>A second start later in a line starts a new line, and is listed. One right after the first is a question.</li><li>Nothing has to be solved before importing, and the file itself is never changed. In the drawing, a click goes to the point, and the window keeps counting what is open.</li></ul> | F7. A code typed wrong 40 times is corrected once, before 40 points are drawn; two starts in a row can only be judged by seeing where the points lie. Rejected: only in the dialog; only in the drawing. |
| D32 | **New users get three starter libraries, each separate** (owner, grill 4, 2026-12-13: "the union of autocad, pythagoras, A, B", and then "4 or 3 or 2 starters, some will probably overlap or be the same").<ul><li>**Pythagoras:** its codes, written `mls`.</li><li>**Trimble:** today's library of the office, written `ml s`. The office agreed on 2026-12-13 (Q4).</li><li>**Neutral:** some twenty common features, written as in AutoCAD Civil 3D (`ml B`, `ml E`, `ml CLS`). Civil 3D has no codes for features of its own, so the fourth one would be the same list.</li><li>All symbols, line styles and descriptions are made anew. Nothing is copied from a Trimble or Pythagoras file.</li><li>Of the office's list, Mercator ships the codes and what each stands for.</li></ul> | They can't be one list: `aw` has two meanings (F7), and `b` is an arc point in Pythagoras but begins a line in Civil 3D. D13 allows several. |

**How D13, D14 and D32 are built (M4, 2026-12-13).**

- **Code libraries is a page of its own,** beside My drawings. A library has a name, its way of writing, its notes, its codes and
  its words. Each is seen and changed by its owner only. There can be 50 of them, with up to 2,000 codes each.
- **The server checks every library the same way,** whether it was typed, imported or copied. A code or a word has no spaces and
  occurs once, whatever its case. Trimble and Pythagoras don't tell `GB` and `gb` apart either.
- **The three starters belong to nobody,** as the starter style drawing does: everyone reads them, and "Copy" makes one's own.
  - A deploy that changes a starter changes it for everyone. A copy stays as it is.
  - They are Pythagoras (43 codes, glued), Trimble (47, spaced) and Civil 3D (26 of our own, spaced, with Civil 3D's words).
  - Trimble's are the office's 47 codes, since it agreed (Q4): each is the same kind (28 lines, an area and 18 points) and means the
    same. The layers, colours, symbols and line styles are Mercator's own, and so is the spelling. The office's words for a circle
    and for symbols placed by one to three points are not in it: Mercator has no such actions (D15).
  - Their symbols and line styles are the starter style drawing's, and two of Mercator's own linetypes. Names and layers are
    Dutch, as the codes are short for Dutch words.
- **Import reads the file in the browser,** as every import does. The symbols and line styles a `.fxl` holds go into a new style
  drawing with the file's name, or the first free number after it, because a code finds its symbol by the drawing's name. If the
  library is then refused, that drawing is deleted again.
  - All of them come in, also those no code uses, so they can be chosen for another code.
  - The office's own file gives 47 codes. The sample that comes with Pythagoras gives 41.
  - One symbol in the office's file is drawn 119 by 237 from its insertion point, at the place it was surveyed. No code uses
    it. A symbol that lies further away than ten times its size is centred on its point, and the notes name it.
  - Trimble draws two of the line styles (`OneToPath`) once along the whole line. Here they repeat, and the notes say so.
- **What can't be taken over stands in the library's notes,** with the codes it is about: words without a counterpart, a code that
  occurs twice, rectangles and texts that became points, numbered styles, fillings, labels and extra questions to the surveyor.
  A `.CDF` also names there the style drawings it needs.
- **A copy asks the row rules by its own name** (`CopyCodeLibrary`), as every custom action does. They let it at the caller's own
  libraries and the starters. Found in the app: the first version refused the copy of a starter.
- **A code or a word is never a document of its own.** The rights on those two types only give the lists their buttons.
  `CodeFeatureActions` and `CodeWordActions` refuse every one outside a library, or a signed-in user could store codes past the
  checks and the quota. Without them the app doesn't start.
- **Black and white stay colours.** Read as "no colour", a black line would be red on a layer that a red code made.
- **A code's symbol and line style are chosen from a list** of the user's style drawings and the starter's. One that isn't there is
  kept, and marked. The colour is the layer's, or one of its own.

**Changed in ng-spark for it** (found on this page, true for every app):

- A list inside a page showed a choice's stored key (`ArcStart`) instead of its text. It now shows the text, as a query does.
- The form passed a list's custom cell the column under an old name, so a cell could not tell that it stood in a list.
- `columnSpan` of 3 or more now gives an attribute the whole row on a page and a form, with its label above, as it already did on a
  dashboard. The codes have nine columns: beside their label, at 1600 pixels wide, the row's buttons were only reached by
  scrolling sideways.

**Set for M5:** a layer the drawing doesn't have is made with the code's colour. A line or point follows its layer when that has the
same colour, and gets its own colour otherwise. The drawing keeping the rows it used (D16) is built there too, since nothing uses
a row before that.

**How D15 to D18 are to be built (M5, designed 2026-12-13).** Every part rests on something that exists:

- **Reading the codes is pure code in `libs/mercator/survey`** (D19; `survey-codes.ts`, `coded-lines.ts`): points in the order of measurement and a
  library go in; lines and problems come out. The dialog, the points window and the worker all use it. **Built, and laid beside
  the 33 drawings Trimble made from the same codes:** 10,754 of 10,761 segments, with S4's seven exceptions. All 64 spaced lists
  are told to be spaced.
- **The order of measurement is the order of the handles** (D3's index gives it). An import also gives its points a run number, so
  a line that was never ended doesn't go on into the next survey. A list that grew in the field continues its own run: its new
  points get the run of the points that were there already.
- **A line remembers its points by its node links** (main PRD D11): each vertex names its survey point. Those links survive a DWG, a
  DXF and a copy, and linked mode moves the line with its points. A mark on the line names its code.
  - "Changed by hand" is then: a vertex without a link or away from it, another number of vertices, or other arcs.
  - A parallel line has no point under it. It names its measured line, and keeps a checksum of its shape.
- **A point remembers the code it was drawn with,** so the points window can count the codes that changed since. It also remembers a
  problem the surveyor accepted, until its code changes.
- **The drawing keeps its codes (D16)** in a record of its own in the drawing's dictionary, as the link mode is kept: the words, the
  way of writing, and the rows it used.
- **The import and "Redraw lines from codes" are one algorithm:** what the codes give now, against the lines that stand there. The
  import takes the result at once; the redraw shows it first. A line whose code stays the same is changed in its place, so it keeps
  a layer or colour the surveyor gave it.
- **A point of a point code gets that code's symbol, layer and colour.** A point of a line code is a plain survey point on the
  current layer, so a layer with lines can be switched off without its points.

**What building it decided (M5, 2026-12-13):**

- **Each survey of a drawing keeps its own codes.** One drawing can hold surveys of two offices, and `aw` is a fence in one and a
  road axis in the other (F7). The record is a list, each entry with the numbers of the surveys that were drawn with it.
- **When a list goes on with a survey:** at least half of that survey's points come by again in the file. A few fixed points that
  two surveys share don't join them. A survey that goes on keeps the rows it was drawn with, and takes the library's other rows.
- **A redraw reads with the drawing's rows, unless the user picks a library.** The kept rows win from the library's of today (D16);
  codes the library got since are added. Picking the library itself counts as "draw it as the library is now", so lines whose row
  changed get their new layer, colour, width and style.
- **At most 400 vertices of a line are linked to their points.** A link is 37 bytes of extended data, and a DWG or DXF allows 16 KB
  an entity. The vertices past it are drawn, and a redraw doesn't take them for a change by hand.
- **A copied or pasted point or line leaves its survey.** It keeps its number, code and quality, and no redraw finds it. Otherwise a
  copy of a house beside itself would be drawn as one line through both.
- **What lies on a layer that isn't in the Edit state stays as it is,** and the message names the layer. Its points keep the mark of
  the code they were drawn with, so a redraw after unlocking finds them.
- **"It is right" and "Just a point" are one mark on the point:** the code as it was then. Another code makes it a question again.
- **A code for a starter, or for a library that is gone, is added for this drawing alone.** It is in the drawing's record once a line
  or point is drawn with it.
- **An unknown code is grouped without the text behind it,** and the row that is proposed leaves the word off when the survey shows
  it is one: `hgs` with `hg` beside it is the start of a line `hg`.
- **The preview is three paths, not an element per line.** They are made once, relative to their first point, and a pan or a zoom
  only moves them: a survey has thousands of lines, and a browser's paths are too coarse for Lambert coordinates.
- **M9's Convert moves lines and points together,** so it must write the mark of each line's shape anew, or every parallel line
  counts as changed by hand.

### Computing

| # | Decision | Why |
|---|---|---|
| D19 | **A library of its own, `libs/mercator/survey`**, without Angular: the code grammar, the constructions, the adjustments and the parcel division. File readers stay in `libs/mercator/formats`. | Generic code gets its own library, and it must be testable against published examples. |
| D20 | **Constructions as commands, each with a live preview:** polar point, the three intersections, foot of a perpendicular, distance along and beside a line, and the inverse. Each makes a numbered survey point. | The scope in the main PRD, on functions that exist (F10). |
| D21 | **One least-squares core of our own** for Helmert and affine. Each shows the residual per point, marks those outside the tolerance, and lets the user leave one out and compute again. | F4. The systems are small, so no dependency is needed. S7 checks the numbers. |
| D22 | **A report for every adjustment**, to save as text or HTML. | A surveyor has to be able to show it. |
| D23 | **Dividing a parcel to an area:** move a side parallel, or turn it around a point, until the area is right. The side follows the pointer while the target is shown. | Pythagoras has none. |
| D24 | **The cadastral coordinate file is an export** of chosen parcels: F5's three parts, with the coordinate system in the header. | Required with every plan, and small. The rest of that plan is Stage 4 and 5. |
| D33 | ~~**Mercator computes with coordinates, not with measurements** (owner, grill 6, 2026-12-13).~~ *Taken back by the owner on 2026-12-22* ([mercator_field_scans_PRD.md](mercator_field_scans_PRD.md) D32).<ul><li>No free station, no traverse, and no angles and distances from a job file in this stage. This revises the main PRD's Stage 3; they can come later, when a user asks.</li><li>The points window raises or lowers the heights of the selected points at once, for a prism height entered wrong. A wrong station is corrected in Trimble's program and exported again.</li></ul> | The 88 total station jobs have 807 setups: 751 on a known point, 50 free stations and 6 scan stations. The instrument had computed every one, and no job holds an adjusted traverse. Rejected: a form to type angles and distances; computing jobs again, which is the largest piece of work of all and which Trimble's program does. |

**What building the constructions decided (M6, 2026-12-13):**

- **Each command goes on until Enter,** as the Point tool does: a surveyor computes several in a row. "Foot of a perpendicular" and
  "Points along a line" keep their line.
- **Where two points fit** (two distances, or a bearing and a distance), both are drawn. A click takes the nearest, Other swaps them,
  and Enter takes the first. Circles that touch give their one point at once.
- **An angle from a reference** turns clockwise, as an instrument reads it. A bearing is typed in the user's unit and in the active
  coordinate system.
- **A distance beside a line is to the right** of it, looking along it. Left turns that round, and it stays so for the next point.
- **Bearing and distance** writes ΔX, ΔY, the distance and the bearing on the command line, in the units of the readout. It draws
  nothing, so it also works while the drawing is open for editing elsewhere.
- What can't be computed is said, and only the last value is asked again: parallel bearings, or a distance that meets nothing.
- The points are ordinary survey points, with the next number. They take no height.

**How M7 is to be built (designed 2026-12-13).** One table of pairs serves the fit and paste special:

- **"Fit onto points"** (Helmert and affine) is one command. The shapes to move are chosen first. A form then shows the pairs: every
  survey point among the shapes whose number another point of the drawing has too. "Pick points" goes back to the drawing to click
  or type a pair, and returns with what was there.
- The form has the way of fitting (move and turn; with a scale that is computed; with a scale that is given; affine), the tolerance,
  and per pair a tick, dx, dy and the distance left over. It computes at every change. "Fit" moves the shapes as one step that can
  be undone; "Save the report" writes it as text or HTML.
- A fit without its affine is a similarity, so shapes move exactly. Under an affine an arc stays an arc, fitted at its centre as in
  F14, and the message names the largest difference.
- **Paste special** works on Mercator's clipboard. Its form has the scale in percent, the mirror, the axes (from above, from the
  front, from the side), the coordinate system whose axes count, and the place: at its own coordinates, at a point, or onto the
  points with the same number, with the table of pairs.
- **Seen from the front or the side, a corner needs a height.** It comes from the survey point the corner is linked to, else from the
  shape itself. An arc is then seen on its edge, so it becomes a straight line. What has no height is left out, and the message
  says how much.

**What building M7 decided (2026-12-13):**

- **The axes are a quarter turn of the space, nothing mirrored.** From the front (x, y, z) becomes (x, z, −y), from the side (y, z, x),
  as D31 says (z → y and −y → z; x → z). The worker brings each shape into the active system, exchanges there, then mirrors and
  scales about the system's origin, and then places it. Without exchanged axes all of that is one matrix, which the paste already
  takes as its placement.
- **A corner's height** is the survey point's that stands where it does (a millimetre; a link is a place), else the shape's own z when
  that is not zero. A corner without one leaves the whole shape out: "LINE (no height) 3" in the message. A flat sketch is z = 0, and
  0 is no height. Only survey points keep a third coordinate (their height); every other shape of the elevation has z = 0.
- **Per kind:** line, polyline and 3D polyline need every corner, and a polyline's arcs become chords; a circle or an arc is a line
  as wide as it reaches, at its centre's height; a point, a text and a symbol go to the place of their anchor, upright and the same
  size; a survey point keeps its number and code and gets the new height. Hatches, ellipses, splines, rays and solids have no rule
  and are counted as left out. Links are dropped from what is exchanged.
- **A fit's way** is move and turn (scale 1), computed scale, given scale, or affine. Pairs are the survey points among the shapes
  whose number one other point outside them has; a number twice on a side is named and not paired. An affine that mirrors is refused in
  the form, because `convertEntity` refuses it. Helmert moves exactly (`transform`); an affine goes through `convertEntity`.
- **Paste special** has no picking of pairs: its pairs come from the numbers alone.
- **The shapes follow the cursor until the click puts them down** (owner, 2026-12-13). Pythagoras pastes them at once, at the same x and at
  the top of the page, after which they have to be moved. Here "At a point" is the window's default, and "Paste at a point" shows them
  the same way. What follows the cursor is the paste itself, made by the worker but not recorded, so it is what the click gives. More
  than 20,000 outlines are shown as one box.
- **They hang by the point they were copied with, or else by their own lower-left corner,** without the labels. The box round them had
  the labels in it, which stay upright in a mirror: the shapes hung 60 pixels from the cursor. And an elevation's corner needs the
  heights, so it stood 21 m above the click.
- When nothing can be pasted, the message comes at once and no click is asked for.
- **In the World system, "from the front" gives a survey point a height of −170,008:** that is its −y, as D31 has it. With a coordinate
  system along the façade it is the distance behind it. The window names the system.
- **One tick in the table's header takes all pairs or none.** Who picks pairs by hand usually wants only those, and not the ten that were
  found by their numbers.
- **Messages name shapes in the user's language:** "Polylijn (geen hoogte): 4", where a file says LWPOLYLINE. That holds for every copy,
  paste and conversion.
- **A pair is called "leave out first" only when something is outside the tolerance.** There always is a largest difference, and naming it
  after a good fit invites leaving out good points.
- **Found while checking: copying a symbol or a survey point did nothing once the drawing had been opened again, and said nothing.** The
  copy loaded the blocks a second time, which the document refuses. It is older than this stage (styles PRD D45), so production has it
  too. A command that stops on an error now says so on the command line.
- **Not built:** a live preview of the fit in the drawing (the modal covers it), and the largest difference of an affine's arcs
  in the message (the worker has no unit to write it in).

**How M8 is to be built (designed 2026-12-13):**

- **"Divide a parcel"** asks for a closed shape; the click also chooses the side that moves. The dividing line then follows the
  pointer, parallel to that side, and the area it cuts off stands beside it. A click takes the place; a typed area is met exactly.
  Options turn the line around a point instead, or divide into equal parts.
- The shape becomes as many closed shapes as there are parts, in one step. The first keeps its identity, and all keep its layer and
  style.
- **"Parcels: areas and coordinates"** takes closed shapes and opens one form: each parcel with its name, area and perimeter, and its
  corners. A corner is called after the survey point on it, else it gets a letter. From there the area report is saved as text or
  HTML, and the cadastral coordinate file after its header is filled in. What is missing in it is named.

**What building M8 decided (2026-12-13):**

- **The part on the side that was clicked keeps the handle,** and so its links and data. The others are new shapes on the same layer, in the
  same style.
- **The typed number is an area in the user's unit squared,** and `40 m²` works in any unit. The area beside the pointer stands above it,
  because dynamic input is below.
- **The parcels are named A, B, … in the order they were drawn,** so the same parcel has the same letter each time. A corner gets the number
  of the survey point on it (within 1 mm), else a letter, and a corner two parcels share has one name.
- **The report gives areas to the hundredth, with their unit,** as the form does. Rounded to the m², as a plan prints them, the parts
  wouldn't add up to the whole. There is no sum of the perimeters, since a shared side would count twice.
- The surveyor's name and number stay in the browser (`localStorage`), not in the drawing. An open shape, a circle and anything else are left
  out and counted.
- **Not checked against a real file:** the cadastral coordinate file follows F5's description. We have no example that the administration
  accepted.

**What S7 found (2026-12-13).** The core reproduces the printed digits of four published examples:

| Example | What |
|---|---|
| Gargula and Gawronek, 2023 | Helmert with a free scale, 3 points |
| Landesamt für Geoinformation und Landesvermessung Niedersachsen, 2012, §7.5 and §7.6 | Helmert and affine, 4 points |
| Habib, Purdue CE 59700 | Affine, two images |

- The second one prints scales that differ from ours by one constant factor, 0.999594. That fits a map scale it applies and doesn't
  print, but nothing says so. One of its coordinates holds a typing error.
- **Targets on one spot or on one line are refused too,** like sources: the drawing would collapse onto them.
- **Three points a few millimetres off a line count as one line for an affine.** The bound is a thousandth: 10 cm over 100 m.
  Otherwise those millimetres become a scale across the line.
- Still open: Pythagoras' own Helmert on the same points, which needs the owner's key. A published example with a fixed scale wasn't
  found; that case is tested with invented points whose answer is known.

### Projections

| # | Decision | Why |
|---|---|---|
| D31 | **Paste special** (#759): one window, as Pythagoras' "Plak speciaal" (owner, grill 5, 2026-12-13).<ul><li>Scale in percent; mirror over the X or the Y axis; exchange the axes: from the front (z → y, −y → z), and from the side (x → z) for #759's second line; and fit a sketch by points with the same number.</li><li>**The axes are those of the current coordinate system,** which the window names. For a façade, the surveyor sets one along it first. Mercator has named coordinate systems already.</li><li>Fitting uses D21's Helmert, and shows the difference per point before pasting. A point can be left out.</li><li>That a part of the drawing is a projection is for the surveyor to indicate.</li></ul> | The owner showed the window: the same one is cheap, and known to Pythagoras users. Rejected: only the axes; fitting without scale and mirror; a line to click for the façade ("not a real problem for us"), although a façade at 30° comes out 13 % too narrow in world axes. Whether Pythagoras also stretches a sketch to fit is not in its manual [U]. |

### Coordinate systems

| # | Decision | Why |
|---|---|---|
| D25 | **Two commands, never one:** *Set* says which system the coordinates are in and moves nothing; *Convert* moves everything. | Confusing the two ruins a drawing. |
| D26 | **Convert goes point by point through NGI's grid.** An arc or circle stays one, fitted at its centre. The largest difference is shown before it is applied. | D20 of the main PRD. S6 measures the difference and the size of the save. |
| D27 | **Heights stay as they are** between Lambert 72 and 2008, since both use Ostend heights. A JobXML's computed height is taken, not its ellipsoidal one. hBG18 comes for data that has nothing but ellipsoidal heights, which a GPS `.job` is (D34). | F5, F6, F9. |
| D28 | **Distances show grid and ground side by side**, from the scale factor and the height. | D10 of the main PRD. |
| D29 | **Instrument formats are built when there is a real file to test with.**<ul><li>**JobXML comes with the coordinate lists** (M3): its schema is [public](https://ww2.trimble.com/schema/JobXML/6_2/JobXMLSchema-6.27.xsd), and there are 106 real files, from both instruments (F6). The points come from its reductions. It needs no column choices and names its own system.</li><li>LandXML, GSI and the rest wait for a file.</li><li>A `.job` is read directly too (D34).</li></ul> | F1, F6, F9. This revises the main PRD's D22, which ranked them without evidence. |
| D30 | **A point keeps the quality it was measured with**, when the file has it: fixed or not, and the precision in plan and height. The points window shows it, and the import marks points without a fixed solution. Since #836 it also keeps what has to be checked of it, until somebody did ([mercator_survey_upload_PRD.md](mercator_survey_upload_PRD.md) D11). | F6, and eight lists in F1. A surveyor answers for those numbers. |
| D34 | **Trimble's `.job` is read directly, GPS and total station** (owner, grill 8, 2026-12-13).<ul><li>It holds only measurements, so Mercator repeats the instrument's computation to get the points: the base and the vector for GPS; the station, the angles and the distance for a total station, free stations included. This is part of opening the file. There is no window to edit measurements (D33).</li><li>It needs NGI's grid and hBG18 (D27), and D21's core for a free station. So it comes after both.</li><li>**A file Mercator doesn't fully understand is refused:** another version, or a record it doesn't know. It names what it was, and explains how to get a JobXML. Never a part of the points.</li><li>**Amended by S11 (Claude, 2026-12-13):** a job with a free station is refused, because its orientation can't be computed reliably. A station without a shot back to a known point is read, and named in a warning: nothing in the job confirms its direction, but 2,176 such points are right in the office's drawings, and a JobXML would hold the same points (F15).</li><li>**Amended by #836 (the owner, 2026-12-14): every job is read, "no exclusions".** A free station, a renamed point and the version of 2019 are read too. A point or station that isn't certain is named or marked, and no longer refuses the file. Another version, or a record Mercator doesn't know, still does. Upload takes these files as well: [mercator_survey_upload_PRD.md](mercator_survey_upload_PRD.md).</li><li>When the JobXML is at hand, that one is better: it holds the instrument's own results.</li><li>Connection settings in a job or JobXML, such as a login for a correction service, are never shown, kept or sent.</li></ul> | Of 265 different `.job` files, 104 have their JobXML, at most 24 only a list, and 137 neither. My advice was not to: the format is undocumented and its records have no length or known checksum, so a misread file gives numbers that look right. The owner chose to read both. S11 is the safeguard. |

**How M9 is to be built (designed 2026-12-13):**

- **Two commands with a small window each** (D25), in the palette and behind the system's name in the status bar.
  - *Set the coordinate system* writes the drawing's `Crs` and nothing else. It warns when the shapes lie outside the area of the
    system that is chosen, because then the choice is probably wrong.
  - *Convert coordinates* moves the whole drawing. What Convert does can't be undone with Ctrl+Z (F14), so it takes a snapshot first,
    "Before converting to …". When there is no room for a snapshot, Convert stops and says so.
- **A snapshot remembers its system, and restoring it sets that system again.** Until now it didn't: a snapshot from before a conversion
  would have put the old coordinates under the new system, 500 km away.
- **The steps of Convert:** save what waits; write the whole drawing to a file in the browser's private storage, as records; the
  import's worker reads that file, converts each shape, and builds cells and overviews as for any import; the window shows the largest
  difference and what can't be converted; then the snapshot, the upload and the commit. The commit sets the new system in the same
  write as the new content. Every tab of the drawing then opens it again, as after a restore.
- **What moves** is decided per owner. Model space always converts. A block converts when its contents lie in the system's area (a map
  in real coordinates, a dimension's drawn block); else it is a symbol and only its insertion moves. A sheet stays, but a viewport's
  view on it follows the drawing.
- **Shapes outside NGI's grid** no longer refuse the whole drawing (F14 said so). One forgotten text at 0, 0 would block every
  conversion. They are converted with the seven-parameter shift, the window counts them, and says they are 11 to 30 cm off. When no
  shape at all lies in the grid, Convert refuses: then the drawing isn't in the system it says it is.
- **Kinds that can't be converted** (a solid, an object of another program) are named with their number. They would stay 500 km away, so
  the surveyor either leaves them out or stops.
- **Grid and ground distances** (D28): the distance commands show the length on the ground beside the one in the drawing. It is computed
  in one way whichever system the drawing is in: the two places in Lambert 2008, divided by its scale factor there, and brought to the
  height. So both systems give the same ground distance. The height is the mean of the two survey points' heights; without them it is
  0 m, and the line says which height was used. 100 m of height makes 1.6 mm over 100 m.

**What building M9 decided (2026-12-13):**

- **Sizes on paper stay exact:** a text's height, an arrow and a symbol keep their size, where F14 would scale them by 20 millionths.
  A label that reads 2.5 mm has to stay 2.5 mm. Their place and angle follow the conversion.
- **The page reads NGI's grid, and hands its values to the worker that converts** (2026-12-13). The worker read the file itself at first,
  which worked on the dev server and failed in the production build. The end-to-end test found it.
  - Both bundles held geotiff.js, with shared scripts of the same name. Angular's chunk optimizer removes the page's scripts by name, and
    took two of the worker's along. Built with that step off, no script is missing; with it on, nine scripts ask for the two.
  - `production-build.test.mjs` now checks that every script a script imports is there.
- **Convert counts the shapes outside NGI's grid** and says how far off they are; only a drawing with nothing inside it is refused.
- **While the drawing is replaced, the window can't be closed:** by then the snapshot is made, and the new content is on its way.
- **The ground distance** uses Lambert 2008's scale factor along the line (Simpson's rule), an earth radius of 6,382 km and 43 m between the
  ellipsoid and the sea. 100 m drawn at a height of 21 m is 100.005 m on the ground. It is the same in both systems.
- 31 shapes with survey points and styles took 2.3 s in the app, and 100,000 points take 7.5 s in the test.
- A restored snapshot brings its system back, and every open tab of the drawing opens it again.

**What building the GPS half of M10 decided (2026-12-13).** A `.job` opens in the import window, like a JobXML.

Compared with the JobXML of 16 real jobs that have only GPS, 1,360 points and 17 base stations:

| | Median | 99 % within | Largest |
|---|---|---|---|
| In plan | 0.6 mm | 1.1 mm | 3.3 mm |
| In height | – | 0.005 mm | 0.005 mm |

- The set of points and all names are the same. The four points over 2 mm are in one job on one spot. There our place on the ellipsoid is
  the JobXML's own, so the difference is in Trimble's step from there to Lambert 72.
- **Every record ends in a checksum** (CRC-16). 279,863 records of 211 real files hold it. A record that doesn't is damaged or was split in
  the wrong place, and the job is refused. One record, the job's own state, is rewritten by the software without it.
- **Refused,** each with its own explanation and the way to a JobXML: another version, an unknown kind of record, total station readings,
  another system than Lambert 72 with NGI's grid and hBG18, a base without a position, a name that was measured twice, and an antenna
  height measured in an unknown way. A job in Lambert 2008 is refused too: we have no real one.
- **What was changed in the field counts:** a deleted point is left out, and a corrected antenna height is followed. Without the latter, two
  points were half a metre off in height.
- **A code that was changed in the field can't be read.** Mercator shows the first one that was typed, and names those points so that the
  surveyor checks them. It was 57 points, and 54 of them had another code in the JobXML. All other codes were right.
- Points outside NGI's grid are named and left out.
- **hBG18** is NGI's own grid, 200 kB, loaded when the first job is opened. It is under CC BY 4.0 and credited on the licences page. Our
  heights equal NGI's published values at seven nodes.
- The connection settings in a job are not read, not even for the checksum.

**What building the total station half of M10 decided (2026-12-13).** The same window opens these jobs. F15 has the proof.

- **Read:** stations on a known point, with typed coordinates, points measured before, or GPS points of the same job. On Lambert 72 and in
  coordinates of the job's own. A job without a projection gets its place from the surveyor, as a list does.
- **The instrument has to be a Trimble SX10.** We know no other one's corrections.
- **Every station is checked,** and one that fails refuses the job. Its shot back has to land on the known point, within 2 mm across the
  line, and 15 mm along it (60 mm on Lambert, where the known points come from GPS). The instrument's own difference has to be ours,
  within 2 mm.
- **A station without a shot back is named in a warning.** The first station of a job in coordinates of its own isn't: it sets the
  direction those coordinates have.
- **Refused,** each with its own explanation and the way to a JobXML: a free station, a scan station, a renamed point, a station name with
  more than one place, a point measured as a remote object, and a check of a name that has no point.
- **A reading of only angles makes no point.** It is named with the points that have no position.

## 4. Questions for the owner

| # | Question | Recommendation |
|---|---|---|
| Q1 | **Which files can you give me?** What the surveys lack:<ul><li>a list with other codes than F2's, or with two codes on one point;</li><li>anything from Leica, Topcon or Sokkia.</li></ul> | Anything you have. Not needed to start. |
| Q2 | *Answered on 2026-12-13: one, for the whole stage (§7).* | |
| Q3 | *Answered on 2026-12-13: on request (D17).* | |
| Q4 | **Does the office agree that Mercator ships its Trimble code list?** Which starters there are was answered on 2026-12-13 (D32). | **Yes** (owner, 2026-12-13). Until then the Trimble starter held the neutral list. It now holds the office's codes (D32). |
| Q5 | *Answered on 2026-12-13: only coordinates (D33). Taken back on 2026-12-22: the job is kept, and corrections compute with its measurements ([mercator_field_scans_PRD.md](mercator_field_scans_PRD.md) D32).* | |
| Q6 | *Answered on 2026-12-13: #759 is Pythagoras' "Plakken speciaal" (D31).* | |
| Q7 | *Answered on 2026-12-13 by the office's own code file (F7): what the older codes and the numbers behind them mean.* | |
| Q8 | *Answered on 2026-12-13: yes, GPS and total station (D34).* | |
| Q9 | *Answered on 2026-12-13: yes, in a pull request of its own after this stage (#831).* | |

## 5. Spikes

| # | Question | Done when |
|---|---|---|
| S1 | **The code grammar.** Does F2's reading give what Trimble draws? | **Done 2026-12-13:** 10,453 of 10,459 segments, 29 of 33 drawings exactly. |
| S2 | **Survey points as INSERTs** (D1). What do 5,000 and 100,000 points with three attributes cost: records, first frame, panning, import, save? | 5,000 points with their lines import in under 3 s, and 100,000 open within the bounds of the main PRD's S15. Otherwise labels are drawn from the index. **Done 2026-12-13** (F11): both, so D1 stands. |
| S3 | **The point index** (D3). How long does the first read of a large drawing take, and how large is the index? | Finding a number in a drawing of 1,000,000 shapes is instant after the first read, and that read shows its progress. **Done 2026-12-13** (F12): 2 ms, after a first read of 6.8 s. |
| S4 | **The last six segments, F2's open rule, and the symbols.** What does Trimble do in the four drawings that differ, when does it go on after an end, and how does it place, turn and scale a symbol? | Every difference has a rule, or is a fault in the list. **Done 2026-12-13** (F2): a point without an open line starts one. Of the 7 segments left, 4 were changed by hand, 2 lie beside points measured twice, and 1 has no explanation. |
| S5 | **A `.fxl`'s symbols and line styles as a style drawing.** | All 40 symbols and 29 line styles come in, and look like those in Trimble's DXF. **Done 2026-12-13** (F13): everything can be read, and what Trimble's DXF shows is the same. |
| S6 | **Converting a whole drawing** (D26). How far is an arc off after the conversion, and how does a large drawing save within 10,000 operations per save? | NGI's published points within 1 cm, there and back within 1 mm, and a plan for large drawings. **Done 2026-12-13** (F14): 0.07 mm against PROJ's results, 0.003 mm there and back, and a new generation as an import writes. |
| S7 | **The least-squares core** (D21). | It reproduces published examples to their last digit, and Pythagoras' Helmert on the same points. **Done 2026-12-13 for the examples** (under Computing); Pythagoras' is still open. |
| S8 | **Pythagoras' coordinate import**, watched: the header line, a number used twice, a height of 0. Needs the owner's key. | Its behaviour is recorded, and D2, D8 and D12 are confirmed or revised. **Done 2026-12-13** (F4): D2, D8 and D12 stand, with more detail. |
| S9 | **Trimble's `.job`.** Can it be read directly? The JobXML of F6 gives every value of one such file. | **Done 2026-12-13:** yes for names, codes and GPS points. Total station points wait for Q8; their key is there (F9). |
| S10 | **The lists before 2020.** Do the finished drawings show the lines that F7's reading gives, over all the years? And what are the lists whose codes follow neither form? | Every form found has a rule in D15's table, checked against drawings. **Done 2026-12-13 for the lines** (F7): 82 % of 25,996 segments, over 139 lists of 2004–2019, and the numbers behind start codes as parallel lines. |
| S11 | **A total station's `.job`** (D34). Which records set up a station, and does our computation give the instrument's results? The key: 104 jobs with their JobXML, 88 of them with total station work. | **Done 2026-12-13** (F15): 49 of the 104 are read whole, within 3.3 mm, and the others are refused. Free stations are among those. *Asked for:* every point of every pair lies within 2 mm of its JobXML, the 50 free stations included, and no file outside the known layout is accepted. A kind of job that doesn't reach that is refused, with the explanation. |

## 6. Scenarios

1. **A coded list becomes a drawing.** Drop the file, pick the library, see the preview, import. Points, lines, layers and
   symbols are there, and one undo takes all of it back.
2. **A wrong code.** The report names a point with an unknown code. Correct it in the points window, choose "Redraw lines
   from codes", and accept the line it shows.
3. **The wrong system.** The list is in Lambert 2008 and the drawing in Lambert 72. The dialog says so and converts.
4. **An old plan.** Pick four corners on the plan and their measured points. One residual is 12 cm: leave that corner out,
   compute again, apply, and save the report.
5. **Splitting a parcel.** Give 500 m², pick the side, see it move until the area is right, and accept.
6. **Filing the plan.** Select the new parcels and export the coordinate file.

## 7. Plan

**One pull request for the whole stage** (owner, grill 9, 2026-12-13; my advice was three). So nothing is live until all of it
is done, and two things make up for that:
- The parts are built in this order, and each is shown to the owner in the local app when it works. What they find changes the
  next part, not a finished one.
- The branch is rebased on master regularly, since the stage takes long. The spikes that decide how things are stored (S2, S3)
  come before anything is built on them.

**Part 1: points, import and codes.**

- [x] S2, S3, S4, S5, S8, S9, S10 (2026-12-13).
- [x] **M1** Survey points: D1, D2, D5, D7; the Point tool, the properties and Explode follow. An import zooms to what came in
  when none of it is in view (F11).
- [x] **M2** The index, the points window, Renumber and `#123`: D3, D4, D5, D6.
- [x] **M3** The import dialog for coordinate lists and JobXML: D8–D12, D29, D30.
- [x] **M4** Code libraries, the starters, and the import of a `.fxl` or `.CDF`: D13, D14, D32.
- [x] **M5** Lines from codes, redrawing and the report: D15, D16, D17, D18.

**Part 2: computing.**

- [x] S7 (2026-12-13).
- [x] **M6** The constructions: D19, D20.
- [x] **M7** Helmert and affine with reports, and paste special: D21, D22, D31.
- [x] **M8** Parcel division, the area report and the cadastral coordinate file: D23, D24.

**Part 3: coordinate systems and instrument formats.** The `.job` comes last: it is the least certain, and needs the rest. If
S11 fails for a kind of job, that kind is refused, and the stage doesn't wait for it.

- [x] S6 (2026-12-13).
- [x] **M9** Set and Convert, heights, grid and ground distances: D25–D28.
- [x] S11: five rounds (F15). Total station jobs can be read when every check passes.
- [x] **M10** Trimble's `.job`, GPS and total station: D29, D34. There is no real file of another instrument format.

**Tests:** S1's comparison becomes a test over invented lists with the same patterns, since the real ones can't enter the
repository. The check against the real surveys stays a local script that prints counts only.

## 8. Out of scope

- The plan sheet itself, with its scale, north arrow and tables (Stage 4), and the GRB, PICC and UrbIS exports (Stage 5).
- Terrain (Stage 6) and point clouds (Stage 7).
- Setting-out files for instruments (Stage 8).
- Parametric constraints: they wait for #699.
- The free station and the traverse (D33). The raw measurements are kept since the owner took D33 back, and the stations of a job are
  adjusted to its scans and nails ([mercator_field_scans_PRD.md](mercator_field_scans_PRD.md) D32, D37, #931). D21's core leaves room for
  the rest.

## 9. Risks

- **A wrong number has legal weight.** Coordinates and areas end up in deeds. So every computation is tested against a
  published example, residuals are always shown, and nothing is adjusted silently.
- **One surveying office is our evidence.** F1, F2, F6 and F7 describe one office's files, all from Trimble. Other offices will
  differ, so the dialog detects and shows everything, and the grammar is data (D15).
- **Redrawing lines could undo someone's work** (D17). That is why it shows its changes first, and never touches a line changed
  by hand.
- **A corrected code whose lines were not redrawn** (D17) leaves the old line on the plan. The points window keeps counting
  them.
- **A `.job` that is misread gives wrong coordinates that look right** (D34). S11 compared every point with the instrument's own
  result, and then with the office's drawings. What isn't fully understood is refused.
- **Four records per imported point** (D1). S2 measured it: cheap enough up to 100,000 points (F11). A point Mercator makes is
  one record.

## 10. Log

- **2026-12-13:** the owner asked for the next item on the roadmap, with a team to investigate and a PRD with spikes. Four
  investigators looked into the deliverables, the formats, Pythagoras and the code, while the surveys were probed. S1 was
  settled on the way.
- **2026-12-13, later:** the owner handed over a GPS survey, a point cloud and two lists of 2008, and opened both survey
  folders for reading. Four more investigators: F6, F7, F8 and F9. D15, D27 and D29 revised, D30 new.
- **2026-12-13, S8 and S10:** Pythagoras' import was watched with a test list, and the older lists were laid on the finished
  drawings. D2, D8 and D12 got more detail. The numbers behind the codes turned out to be parallel lines (F7, D15), and 88
  total station jobs with their JobXML were found (F6, D29). Then the office's own Pythagoras code file turned up. It confirmed
  the parallel lines, explained the arc points and the last unknown codes, and answered Q7 (D14, D15).
- **2026-12-13, grill with the owner:** Q3 (D17 turned round: redrawing is a command, not automatic) and Q6 (D31).
  D18: mistakes in the codes are corrected from one list, in the dialog and in the drawing.
  D13: several libraries, one per way of coding. D32: three starters, kept apart. D31: paste special is Pythagoras' window, in the current
  coordinate system. D33: no free station, traverse or raw measurements. Q9: the
  older Pythagoras drawings are #831. D34: a `.job` is read directly, also a total station's.
  Q2: one pull request. What is still open: whether the office lets Mercator ship its code list (Q4), and more files (Q1). The owner also confirmed the
  grammar, with `gbc` drawing a line from the previous point and one to the start.
- **2026-12-13, S2:** done, D1 stands (F11). It met seven faults in pasting, importing, saving and the overviews, all fixed on
  this branch with tests in `mercator-cad` and `mercator-render`.
- **2026-12-13, S3, S4 and S5:** done. The point index costs one read (F12), the rule after an end is known (F2), and a `.fxl`'s
  symbols and styles can be read exactly (F13). Part 1's spikes are all done; M1 is next.
- **2026-12-13, M1:** done (under D7's table). Labels on layers of their own turned out to need no setting and no change to the
  drawing code. F10 was wrong on one point: nodes did not accept the points of a `.pyt` import. M2 is next.
- **2026-12-13, M2:** done (after M1's notes). It also made large edits and their undo faster, and fixed a cached cell that could
  stay empty for good. M3 is next.
- **2026-12-13, M3:** done (under the Import table). The reader was run over the owner's 2,045 different lists with points. It also
  fixed a DWG that lost comments and plane styles. M4 is next.
- **2026-12-13, M4:** done (under the Codes table). D16 moved to M5, where the first code is drawn. Three things in ng-spark were
  changed for it. M5 is next.
- **2026-12-13, M5:** done (under the Codes table), and checked in the app with an invented survey of 19 points: the problems in the
  dialog and after the import, the lines with their styles, and a corrected code with its redraw, also after a reload. With that
  part 1 is done.
- **2026-12-13, S6 and S7:** done (F14, and under Computing). The owner allowed sub-agents for this stage; both spikes, the
  constructions and M8's computations were built by them, and reviewed before they were connected.
- **2026-12-13, S11, first round:** F15. The readings and the computation are known. A second round looks for the records that name a
  point, the orientation and the kind of station.
- **2026-12-13, M6:** done (under Computing). All seven commands were run in the app; their points lie where a computation by hand
  puts them. The code grammar moved from `core` to `libs/mercator/survey`, where D19 wants it. M7 and M8 are next.
- **2026-12-13, S11, second round:** F15. Of 14,126 points in jobs with a scale of 1, 11,706 are computed right, 2 are wrong and the rest are
  refused. The Lambert jobs wait for their GPS points. A third round looks at those.
- **2026-12-13, M7, M8 and M9:** done (under Computing and Coordinate systems), and checked in the app: a copy enlarged by 1 % and turned by
  25 gon fits back onto its points exactly, a mirrored paste keeps its labels readable, a divided building gives its two areas and both
  files, and a drawing went to Lambert 2008 and back through its snapshot. Copying a survey point was broken after a reload, also in
  production; that is fixed here.
- **2026-12-13, M10, the GPS half:** built (under Coordinate systems): 1,360 real points within 3.3 mm. S11's third round: 116 wrong points in
  two files still pass the check, so total station jobs stay refused for now.
- **2026-12-13, S11, fourth round:** two more checks, and no wrong point is left in 104 jobs. 32 of 82 jobs come out whole. The total station
  half of M10 is being built on that, with an independent test as its condition.
- **2026-12-13, M10, the total station half:** done (under Coordinate systems). The independent test is S11's fifth round: of 1,312 points on
  Lambert from jobs without a JobXML, 1,302 are in the office's drawings on the spot, and the other 10 are explained. D34 is amended: a
  station without a shot back is read with a warning, which takes the jobs read from 35 to 49 of the 104.
- **2026-12-13, the end-to-end test:** it found that a conversion failed in the production build (under Coordinate systems, M9). Fixed, and
  the production build's own test now covers that kind of fault.
- **2026-12-13, what the whole suite found:** three faults in the app, all fixed.
  - **A conversion and a restored snapshot failed on PostgreSQL.** Their own session wrote the drawing's system, and the request's
    session then wrote the same row as it had read it before, which a relational store refuses. It reads the drawing again first now
    (`DrawingService.ReloadAsync`). RavenDB, the store in production, let it pass.
  - **On a phone, Point's options lay over the drawing.** D4 gave Point a number, a code and a height to set, and as a list those
    three covered the middle of the drawing: a tap there chose an option. On a narrow screen a command's options now stand beside
    each other, in one row for three.
  - **The toolbar took a third row on a phone** for the button of the keyboard shortcuts. It is hidden now where a
    finger is the main pointer.
- **2026-12-13, Q4 answered:** the office agrees that its code list ships. The Trimble starter now holds its 47 codes (under D13, D14
  and D32).
