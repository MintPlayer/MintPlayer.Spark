# PRD and plan: Survey files in Upload, and the `.job` files Mercator refuses

**Status (2026-12-14):** built, M2 to M8. Issue #836, branch `feat/mercator-survey-upload`, one pull request.
- **Mercator's own reader reads all 246 jobs:** 54,437 points. Of 33,122 compared with a JobXML, one is more than 5 mm off (6.8 mm), and no name
  differs. Of 24,015 points without a mark compared with the office's drawings, none is at another place.
- §2 holds the findings of four investigators. What a decision rests on was checked again by hand, with the result beside it.
- §3 holds the decisions (D1–D17). They are Claude's, from the evidence, unless one says otherwise.
- §4 holds the owner's answers (Q1–Q4), and no question is open. **Every file is imported, no exclusions.**
- §5 holds the spikes, §6 the plan.
- **Reading a job starts from its network of nails** (D16, the owner's idea): F11 has the numbers, and they replace the checks of today.

This file is both the PRD and the plan. It amends `docs/mercator_surveying_PRD.md` D34 (which `.job` files are read), and adds to its D8,
D11 and D30.

## 1. Goal

The owner asked on 2026-12-14 why Upload takes only `.dwg`, `.dxf`, `.pyt` and `.lib`, with a Trimble `.job` at hand. That job turned out to
be refused in the Import points window too, because it has a free station. On leaving such jobs for later:

> Ah yes, we can't leave these .job files out though

So:
- **Upload on My drawings takes a `.job` or a JobXML,** and makes a new drawing with the survey points in it.
- **Every `.job` is read.** The owner, 2026-12-14: "Ideally we should be able to import all 246 files. No exclusions."
- **A point Mercator can't confirm says so in the drawing,** for as long as nobody has checked it. A wrong coordinate must never look right.
- **What can't be known is said:** a point without a position is named, and a file that is no survey says so, wherever it was offered.

**When is it done?** Upload a `.job` with a free station. The drawing opens with its points, in the right coordinate system. The points of a
station that nothing confirms are marked, also after a reload, and the points window can show only those. Upload a file that can't be read:
its row says why, and no drawing was made. Do the same with a JobXML that has no extension.

## 2. Findings

### F1 — Upload refuses survey files by their name, also when they are dropped

- `UPLOAD_ACCEPT` is `.dwg,.dxf,.pyt,.lib` (`import/drawing-upload.service.ts:13`).
- **The file manager checks a dropped file against that list too** (`@mintplayer/ui-core/file-manager`, `acceptsFile`). A file without an
  extension has no type either, so it matches nothing that can be written in `accept`. Only an empty `accept` lets it through.
  - One investigator said a dropped file isn't checked. The library's code says it is.
- The import windows take such a file when it is dropped, because they look at the content (`isJobFile`, `isJobXml`). Their file pickers hide
  it, and "Import into this drawing" hides every `.job` (`import-dialog.component.html:9`).
- Bytes that Upload doesn't know are read as DXF (`import/import.protocol.ts:128`), so a wrong file fails late and with a wrong reason.

### F2 — Upload already has the way to make a drawing from something else

- A code library's style drawing is made on the page: the new-drawing template is filled, written as DXF and imported like any other file
  (`makeStyleDrawing`, `drawing-upload.service.ts:282`). A failure deletes the drawing again (`:309`).
- The server takes a coordinate system and a height system when a drawing is made (`DrawingService.cs:192`). Upload sends neither, so every
  upload is Lambert 72.
- The points import itself runs in the viewer's worker on an opened drawing (`import-points.ts:48`), so it can't be called from My drawings.
  What it is made of can: `surveyPointInsert`, `surveyPointShapes`, `planPointImport` and the label layers in `libs/mercator/cad`.
- **One uploaded file opens its drawing** (`library-view.component.ts:449`), so a summary on My drawings would not be seen.
- Reading a job and its refusal texts are private to the window's component (`import-points-dialog.component.ts:456–515`).

### F3 — A new drawing has an answer for almost every choice of the window

| What the window asks or says | In a new, empty drawing |
|---|---|
| Placement, numbers that are in the drawing already, far from the drawing | Can't occur, once the drawing takes the job's own system |
| The same number twice in the file | Renumber, the window's default |
| Height exactly 0 is no height | Not for a job: it says itself when a point has no height |
| Base points | Left out, the window's default |
| Code library, lines from codes | A choice (Q3) |
| Codes changed in the field, stations nothing confirms, points without a position, outside NGI's grid | **Has to be told, and has to last** |

**Today these warnings exist only in the window.** Nothing of them is kept in the drawing, also not for an import done by hand. A survey point
can keep such a mark: it already stores its precision, its survey and "this code was checked" (`survey-points.ts:63,239`, D30).

### F4 — More than half of the real `.job` files are refused, and the advice often leads nowhere

Counted on 2026-12-14 with Mercator's own reader, over every different `.job` in the office's surveys: 265 files, of which 246 are jobs of
Trimble Access and 19 are something else.

| Today | Jobs |
|---|---|
| **Read** | **120** |
| Another version of the format | 35 |
| A renamed point | 26 |
| A free station | 26 |
| A station name with more than one place | 13 |
| The shot back to a known point misses | 12 |
| Another coordinate system 5, broken 3, a record with a missing part 3, a remote object 2, an unknown record 1 | 14 |

- **The advice is "export the job as JobXML".** 55 of the 126 refused jobs have their JobXML beside them, in the `InternalData` folder of the
  Trimble Business Center project. Mercator reads all 55, and all 104 such copies there are.
- **The other 71 have none.** Whoever no longer has Trimble's program, or the project, is stuck.
- No text mentions `InternalData`, where the copy usually is.

### F5 — A free station needs no computing: the instrument already did it

This was the open end of the surveying PRD's F15, where the orientation was computed from the readings to known points, and came out wrong for
some stations.

- **The instrument turns its circle to the grid once the free station is solved.** Every reading after that is a grid direction already. In the
  JobXML, 36 of the 37 free stations that can be measured have an orientation correction of 0. The 37th has one reading and no points.
- **The readings used to solve it were taken before that,** with the circle in any direction. Computing from those is what went wrong.
- **The station's own place is in the file,** as a result with its errors. It is written after the readings, so it has to be looked up first.

Read that way, and compared with the JobXML by the record's number:

| Free stations | Stations | Points | Largest error in plan | Over 3 mm |
|---|---|---|---|---|
| The distances to the known points confirm the place | 25 | 1,363 | 0.99 mm | 0 |
| The distances don't | 8 | 279 | 0.02 mm | 0 |
| No known point to compare with | 1 | 0 | – | – |

The owner's file is read whole: 474 points on 7 stations, all within 1.1 mm. Its free station is confirmed.

### F6 — The station checks refuse 25 jobs, and nearly all they refuse is right

Reading free stations alone changes little: in 12 of the 16 free-station jobs that have a JobXML, another station fails one of D34's two
checks, and the job would still be refused.

So the checks themselves were measured: every job with a JobXML, read without refusing for a station, and compared by the record's number.

| What the check says of the station | Stations | Points | Wrong by more than 3 mm |
|---|---|---|---|
| Right | 450 | 19,349 | 1 (6.8 mm) |
| Nothing to check with: read today, with a warning | 59 | 5,387 | 13 (up to 11.9 mm) |
| **More than one place for its name: refused today** | 46 | 1,084 | **0** |
| **The shot back misses: refused today** | 56 | 1,608 | **7, all on one station** |

- **Those 7 are no small error.** Their coordinates are impossible numbers (10³⁰²), so they can't pass for real ones.
- **The other 14 are in jobs with a renamed point** (F7), which are refused and stay so. Without those jobs, no point of a total station is
  wrong but the 7. *With* them, one station with two places for its name is 58 m off, so "more than one place" is no harmless reason there.
  Two GPS points are 3.3 mm off, which is the known limit of our GPS computation (the surveying PRD's S11).
- **The checks did refuse real errors once:** 103 wrong points in the surveying PRD's fourth round. The finished reader finds the right record
  in those cases. That is the likely explanation, and isn't proven (S1).
- **Over all 246 jobs, 171 instead of 120 would be read.** Of the 51 that come in, 34 were compared above. 17 have no JobXML, so nothing is
  known of them yet (S1).

### F7 — A renaming record says which point it renames

A job can rename a point after it was measured. 26 jobs do, 104 times in all. This document first said that the record doesn't say which point. **That was
wrong:** the record belongs to the point it renames, by the number in its header, as every other record about a point does.

- In all 26 jobs, each of the 104 records belongs to a point. Counted twice, by two scripts written apart from each other.
- **With the new names applied, every name is the one in the JobXML:** 7,839 of 7,839 points in the 15 jobs that have one.
- When a point is renamed twice, the last record counts.
- **A station keeps the name as it was typed at the time,** the old or the new one. So a point is found under both its names, and shown under the new one.
- **The wrong points are gone with it.** A station 58 m off, with 201 points, and 13 points up to 11.9 mm off had this one cause: Mercator looked up a
  name that had moved to another point.

### F8 — The version of 2019 is the known one, with other numbers for five records

35 jobs are `4.5138.10`, all of 2019, and none has a JobXML. The reader knows `4.19.7`.

- **From `0xcb` up, the records' numbers are 2 lower:** `0xcf` is the known `0xd1`, `0xcb` the known `0xcd` (a deleted point), `0xce` the known `0xd0`
  (a renaming). Their owners, lengths and first bytes are the same. The one that is really new, `0xc8`, belongs to the job and never to a point.
- **Passing over the "unknown" ones would have been wrong.** 177 deleted points would have come in, and 14 renamings would have been missed.
- What else differs is how the surveyors worked then, not the file: more prism heights that weren't filled in, and more names used twice.
- The office's drawings agree (F12).

### F9 — Half of the jobs have coordinates of their own

50 of the 104 jobs with a JobXML are on a system that was started on the spot, such as a first station at 100, 100. A drawing always has a
coordinate system (`DrawingService.cs:116`), and an uploaded DWG with such coordinates is labelled Lambert 72 today too.

### F10 — What stands between Mercator and all 246 jobs

A `.job` holds what the instrument measured: directions and distances, not coordinates. Every point of a total station hangs on the place and
the direction of the station it was measured from.

| Jobs | What was in the way | What it took |
|---|---|---|
| 120 | Nothing: read today | – |
| 51 | **The station isn't confirmed:** a free station 26, two places for its name 13, a shot back that misses 12 | The network (F11). The places are known; it was Mercator's check that didn't recognise them (F5, F6) |
| 26 | **A renamed point** | The record says which one (F7) |
| 35 | **The version of 2019** | Other numbers for five records (F8) |
| 7 | **A few points with a missing or unknown part:** a remote object, a record with a missing part | Import the rest and name those points |
| 4 | **A job without a coordinate system that holds a GPS position** | Read it. Such a point has no place in the job's own coordinates, and Trimble's JobXML gives it none either |
| 1 | **An older Belgian height model** (HBG03) | Ours (hBG18) gives heights 21.6 mm lower than the instrument in that job, the same for all 62 points, to within 0.3 mm. Read it and say so |
| 1 | **Three GPS points of a kind that occurs nowhere else** | Read and name them. They lie 17 to 18 m from their neighbours, inside the survey. *Not proven:* there is no JobXML |
| 1 | **An old name that was used again after a renaming** | Solved by F7 |

**All 246 open, with the reader as it was built** (M2):

| | |
|---|---|
| Jobs with points | 225. The other 21 hold none at all: Upload says so and makes no drawing |
| Points with a place | 54,437, and 115 base stations |
| Points without a position, each named | 343 |
| Compared with a JobXML, by the record's number | 33,122 points: the worst is 6.8 mm off in plan, 1 is over 5 mm. 33,121 heights: the worst is 3.5 mm off, outside the job with the older height model. No name differs |
| Slowest job | 46 ms |

Where the two disagree about a point: Trimble's JobXML gives a place to 35 points on objects (remote object, 2 jobs), which Mercator names as "without a
position". Mercator counts 4 points that the JobXML leaves out.

### F11 — The nails are a network that checks itself

The owner explained on 2026-12-14 how these surveys are made. The surveyor first drives the nails into the ground and measures each of them with
the total station, so that the whole network is known, and then scans from each nail. The distances between the nails are good to a few
millimetres, 5 mm at most.

**All of that is in the file, as measurements:** a station's record holds only the name of its nail and the height of the instrument. The nail's
place follows from the shots to it. Today's reader looks up one place by name, and checks one shot.

Tried on all 246 jobs: the network first, station by station in the order they were set up, then every point on it.

| What the network says of a station | Stations | Points compared with a JobXML | Wrong by more than 5 mm |
|---|---|---|---|
| **The nails it shot lie within 5 mm** | 1,083 | 21,533 | 1 (6.8 mm) |
| The nails lie 5 mm to 10 cm off | 77 | 3,956 | 0 |
| Its name is wrong or double, and **the network shows where it stands** | 3 | 201 | 0 |
| It shot no nail with a known place | 207 | 5,497 | 0 |
| The nails lie more than 10 cm off: 20 of the 23 in the version of 2019 | 23 | 0 (24 points) | – |
| Nowhere: its name has no point, and its shots say nothing | 52 | 0 (no points) | – |

*These are the numbers with F7 and F8 in it. Before that, 13 of the points without a shot were wrong, and seven stations had to be placed by the network.*

- **As built, 163 stations with points are named in a summary:** 63 whose nails lie 5 mm to 10 cm off (5,442 points), 80 that nothing confirms (3,787),
  14 on one of two nails (52), 4 whose nails lie more than 10 cm off (24) and 2 that stood nowhere (145).
- **A station's turn is the first time it was stored.** Trimble stores it again when its height is typed in later. Taking the last time left 21 points of
  one job, and 24 stations in all, without a place.
- **The network must not move what fits.** When every station was moved to the place that fitted best, 761 points were wrong instead of 222: the same
  nail measured twice gives two places some millimetres apart, and the instrument used the latest one.
- **Why 5 mm to 10 cm isn't wrong:** probably nails measured with GPS, which is good to a centimetre or two. Not proven (S1).

### F12 — The office's drawings agree, and most marks would be for nothing

**Jobs without a JobXML, against the drawings and lists of the same project** (S1). "On the spot" is within 2.5 mm in plan. Points moved half a metre
on purpose land on a spot 3 times in 10,000, so a hit is no accident.

| Known version, no JobXML | Points that could be compared | On the spot | Same number at another place |
|---|---|---|---|
| Confirmed by the network | 2,959 | 97.5 % | 0 |
| Nails 5 mm to 10 cm off | 110 | 100 % | 0 |
| No shot to a known nail | 1,355 | 100 % | 0 |

- **These jobs played no part in making the rules.** They are 23 of the 55; the other 32 have no drawing in the same coordinates and say nothing.
- **Of the nails that are 5 mm to 10 cm off, 56 % were measured with GPS,** against 14 % of all nails. That fits the guess of F11. It isn't proof.

**A mark for every station that isn't confirmed would be useless:** 139 of the 168 jobs with a total station would have marks, on a third of all
points, and not one of those compared was wrong.

**One thing does lead to wrong points: a name that was given to two nails.** When a station stands on such a name and shoots no known nail, nothing in
the file says on which of the two it stood. Mercator takes the one measured last. In a survey of 2019, two nails 33.755 m apart have one name, and a
list of the office has everything from that station 33.752 m further.

So the mark stands on exactly that: a station on a name with two places more than 10 cm apart, without a shot that decides, and every station that
stands on a point measured from it. The finished reader, against the office's drawings and lists:

| | Points that could be compared | On the spot | Same number at another place |
|---|---|---|---|
| Known version, not marked | 18,472 | 13,939 | **0** |
| Version of 2019, not marked | 5,543 | 5,018 | **0** |
| Known version, marked | 116 | 116 | 0 |
| Version of 2019, marked | 897 | 516 | **327** |

- **Every point that lies elsewhere has the mark.** It stands on 1,024 points, in 10 of the 246 jobs.
- **A guess is never its own proof.** The first version of the reader missed 174 points (58 in each of the three files of one survey): they lay 34 m off
  without a mark. A station guessed on the wrong nail had shot a second nail, and a later station on that nail shot back and "confirmed" the guess. Found
  while a test was written, on the day itself. Now nothing that hangs on a guess can confirm it.
- **The 327 points are one survey, which the files hold three times** (109 points each). So this cause is seen once, not often. What the mark rests on is
  that the file can't say which nail it was, and that the points without it show no such difference at all.
- "Not on the spot" only means that the drawing doesn't show that point: nobody draws every point. "At another place" is what would be an error.
- **It also proves the version of 2019,** as far as it can be: 19 of the 35 jobs have a drawing in the same coordinates.
- Where a shot does decide between the two places (44 stations), none of the 504 points compared is wrong.

### F13 — A code is only in doubt when the file says so twice, or not whole

A code that was changed in the field stands in the `.job` as it was first typed. Counted on all points with a JobXML, by how the file holds them:

| What the file has | Marked | Code differs from the JobXML |
|---|---|---|
| A reading or GPS point as every other: one feature record for a reading, at most two for GPS | no | 0 of 31,840 |
| A feature record too many | 1,427 | 775 of 799 |
| A name and code that aren't stored in the usual way, so only the first word of the code is known | 793 | 128 of 428 |
| A point without a reading (typed in, or where a free station stood), without a feature record | no | 0 of 48 |

- **The last row had a mark until the end-to-end test's survey showed it on a free station.** 103 marks for nothing were dropped: such a point never has
  a feature record of its own.
- The mark stands on 2,221 points for this reason (one of them is a reading without any feature record), and on 3 for a kind of GPS point that no other file has (F10).

## 3. Decisions

### Upload

| # | Decision | Why, and what was rejected |
|---|---|---|
| D1 | **Upload reads the survey file on the page, then makes the drawing, then imports the points as a DXF,** the way a code library's style drawing is made. A file that is refused leaves no drawing | F2. It fits several files at once, progress and Cancel. *Rejected:* running the viewer's import without a viewer, which needs its worker, the editing lease and a save. *Rejected:* opening the new drawing with the window in front, which doesn't work for several files, and leaves an empty drawing after Cancel |
| D2 | **One function reads a survey file,** for Upload and for the window: what it is, its points, its doubts, or the refusal with its text. It comes out of the window's component | F2. Two copies of this would drift apart |
| D3 | **A file is recognised by its content, on Upload too,** before anything is made: a drawing, a library, a job, a JobXML, or "not a file Mercator reads" | F1 |
| D4 | **The pickers that take survey files show every file.** Upload, "Import into this drawing" and Import points lose their `accept`, and the text beside the button names the kinds | F1: no `accept` lets a file without an extension through. The cost: the picker shows files Mercator can't read. D3 refuses those at once |
| D5 | **The drawing takes the job's system:** Lambert 72 with Ostend heights for a job with Trimble's Belgian system, Lambert 2008 when the JobXML says so | F2, F3. Nothing is converted. A job with coordinates of its own gets Lambert 72, and the summary says so (owner, Q2) |
| D6 | **The window's defaults,** but a height of 0 is kept: a job says itself when a point has no height | F3 |
| D7 | **When there is something to tell, Upload stays on My drawings with a summary and an "Open" button.** When there is nothing, the drawing opens as today | F2: the summary would not be seen. It holds the number of points, the doubts by kind, and the names of points without a position. The surveying PRD's D11: nothing is dropped silently |

### Reading a `.job`

| # | Decision | Why, and what was rejected |
|---|---|---|
| D16 | **The network of nails comes first, and every measurement is hung on it after** (owner, 2026-12-14: "that's the starting point of the entire import process. If there IS a maze present in the file, start from there, and mash all scans on those points afterward"). Stations are placed in the order they were set up. A station stands on the point of its name that the instrument used. When its nails don't fit there, or the name has no point, the network says which nail it is. A job without a network, such as one station or GPS alone, is read as today | F11. *Rejected:* spreading the differences over the network, as an adjustment does. It gives other coordinates than Trimble's own, and it made right points wrong. Mercator doesn't compute with measurements (the surveying PRD's D33). The scans themselves aren't in a `.job`; Stage 7 (#762) can hang a point cloud on the same network |
| D8 | **A free station is read:** its place from the stored result, its directions as they are (owner: these jobs can't be left out) | F5. This brings back what D34 first said, "free stations included", and drops its amendment |
| D9 | **A station is confirmed when the nails it shot lie where the network has them, within 5 mm** (the owner's number). For a free station: the distances to its nails and the angles between them, since its circle had no direction yet, and at least two shots (S3) | F11: of 21,098 points that could be compared, one is wrong, by 6.8 mm. This replaces today's two checks. *Dropped:* comparing with the instrument's stored differences, which the probe couldn't read properly |
| D10 | **Nothing that concerns one point or one station refuses the job** (owner, Q1). A point that can't be computed, or whose place isn't a possible coordinate, is named as "without a position". **Points get a mark only for the one reason that has led to wrong places:** their station stands on a name that was given to two nails, more than 10 cm apart, and no shot says which, or it stands on a point measured from such a station. Other stations that aren't confirmed are named in the summary, with the reason and the size, and their points carry no mark | F6, F10, F11, F12. This replaces D34's "a file Mercator doesn't fully understand is refused … never a part of the points". What it protected against stays: nothing is left out or doubtful without being said. *Rejected on 2026-12-14:* a mark for every station that isn't confirmed (139 jobs, and none of those points was wrong); and a mark for a station without a shot in a job with a renamed point, whose cause F7 took away |
| D11 | **The mark stands on the point itself** (extended data, beside its precision), with the reason: which nail its station stood on isn't certain, the code was changed in the field, or the point was measured in a way no checked file has. The points window shows it, can list only the marked ones, and has "Checked" to remove it. A drawing that holds marked points says so when it is opened | F3. It survives a reload, a copy, and an export to DWG or DXF. The import window sets the same marks, so a `.job` imported by hand no longer loses them. *Rejected:* a message only, which is gone after one click |
| D12 | **A station whose nails lie more than 10 cm off, and that the network can't place, gets no position,** and neither do its points. They are named | A point that can be metres off has no business in a drawing, marked or not. It concerns 24 points, all in the version of 2019 (F11) |
| D17 | **The new names of a renaming count** (F7), and a point is looked up under its old and its new names. **The version of 2019 is read with its own table of record numbers** (F8); any other version is still refused. A prism height that wasn't filled in gives a point without a height, not a refusal | F7, F8. *Rejected:* passing over unknown kinds of record in general. F8 shows what that does: deleted points come back |

### Around it

| # | Decision | Why |
|---|---|---|
| D13 | **The refusal texts name the copy in `InternalData`,** and Upload shows them on the file's row | F4: the copy is there for 55 of 126 |
| D14 | **"Redraw lines from codes" starts with the library that fits best,** as the import window does, and an uploaded survey counts as one survey | It started with none. It is the next step after an upload (Q3). *As built:* only once the codes are shown. Before that nobody asked for lines, and a drawing whose points were never read with codes must not report problems |
| D15 | **The tooltips and the privacy page name survey files** | The tooltip of Import points leaves `.job` out, and the privacy page says "the DWG or DXF files you upload" |

### Decided during the build (Claude, 2026-12-14)

| # | Decision | Why |
|---|---|---|
| D18 | **What a file says wins over its name, with one exception: `.lib`.** A DWG, DXF or PYT by its first bytes, then a job or JobXML by its first bytes, then a drawing by its name as before. Anything else is refused before a drawing is made: text with the advice to open a drawing and choose Import points, the rest with what Upload takes | D3. A library has nothing at its start to tell it by. A DXF that begins with comments, and a binary one, are known now too |
| D19 | **The summary is an alert above the list, one per file, until it is closed.** It names stations and points by the reason, at most twelve of each, with how far a station's nails are off. The base stations are mentioned only when there is something else to tell | D7. It stood under the list, where it was out of sight with many drawings, and a second file replaced the first one's. Every survey with GPS has a base station, so that alone would keep every one of them on My drawings |
| D20 | **The window and Upload say the same sentences** (`surveyNotes`) | D2. The window showed "check the code" and "stations not confirmed" in words of its own |
| D21 | **Opening a drawing with marked points says so once,** in the tab that may edit it. "Later" closes the message until the next time. Marks on points of locked layers stay until the layer is unlocked. "Checked" is undone like any other change | D11. A tab that only looks can't remove a mark. The count reads every cell once when the drawing opens |
| D22 | **Correcting a code removes that mark,** in the points window and in the Properties window (`setComment`) | The points window is where the marks are shown. The Properties window took it over in `docs/mercator_leftovers_PRD.md` D17 (2026-12-14): a text that differs from the point's code takes the doubt `code` away, and the other doubts stay |

## 4. The owner's answers

| # | Question | My advice | What comes with it |
|---|---|---|---|
| Q1 | **May a station that fails a check be read and marked, instead of refusing the whole job?** | **Yes** (D10, D11) | **Answered 2026-12-14: yes, for all of them. "Ideally we should be able to import all 246 files. No exclusions."** The weak spot: someone can ignore the marks |
| Q2 | **A job with coordinates of its own: which system does its drawing get?** | **Lambert 72, as every upload gets today, and the summary says that the coordinates are the job's own** | **Answered 2026-12-14: as advised.** The drawing lies in the wrong place on a background map until it is fitted. A drawing "without a system" would be better, and is a change throughout Mercator: an issue of its own |
| Q3 | **Does Upload draw the lines from the codes too?** | **No: points only, then "Redraw lines from codes" in the drawing** (D14) | **Answered 2026-12-14: as advised.** One step more. Drawing them at once means choosing a code library without seeing the result |
| Q4 | **The renamed points (26 jobs) and the other version (35 jobs): in this pull request?** | A spike for each now (S6, S7), and build what is proven | **Answered 2026-12-14 with Q1: yes, no exclusions.** What a spike can't prove is imported marked, or without a position, and not refused |

## 5. Spikes

| # | Question | How, and what counts as a yes | Result |
|---|---|---|---|
| S0 | Can a free station be read, and what do the checks refuse? | All 104 jobs with a JobXML, compared by the record's number | **Done 2026-12-14** (F5, F6) |
| S1 | **Is what the network confirms also right in jobs that have no JobXML?** And which nails are 5 mm to 10 cm off? | The jobs that come in without a JobXML, against the office's drawings. *Yes:* no confirmed point is found at a wrong place. Count too how many jobs end up with marks | **Yes, 2026-12-14** (F12): of the points without a mark, none is at another place, in both versions |
| S2 | **Do the points survive the DXF?** Their marks, the order they were measured in, heights, label layers | A template filled with points, written, read back as the import does, compared one by one | **Yes, 2026-12-14:** 54,141 points of 218 real jobs, and not one difference in number, code, place, height, marks, order or label layer. For 25 of the jobs also through the stored records and through DWG. The Pythagoras import already fills the template with survey points (`pyt-document.ts:281`), so its helpers can be shared |
| S3 | **Does the network place the stations, and does it notice a wrong one?** | All 246 jobs. Then every confirmed station moved on purpose in 8 directions: how often is it noticed? | **Yes, 2026-12-14** (F11). On 1,067 stations a move of 20 mm or more is always noticed, and one of 10 mm in over 98 % of the cases. **The exception is a free station with a single shot** (2 stations): 20 mm is missed one time in eight, so D9 never calls it confirmed |
| S4 | **Is it fast enough on the page,** and does My drawings stay light? | Real jobs, timed. *Yes:* under 2 s, with the readers and NGI's grids loaded only when a survey file is chosen | **Yes, 2026-12-14.** The slowest job (2,216 points) is read in 0.04 s, its drawing made in 0.4 s and read back in 0.25 s; the grids take 0.25 s once. The largest file (807 kB) holds 30 points. A JobXML of 5.4 MB took 0.4 s in the surveying stage. The upload service already loads its readers on first use; the size of the page is checked at M5's build |
| S5 | **What do the pickers show without `accept`?** | – | **No spike needed:** without `accept` there is no filter, and the file manager lets every file through (F1). Looked at by hand in M6, in Chrome and Firefox |
| S6 | **Which point does a renaming record mean?** | The record's fields against the new names in the JobXML | **Solved, 2026-12-14** (F7): its owner is the point. All 7,839 names are right |
| S7 | **What is different in version 4.5138.10?** | What the records `0xcf`, `0xcb` and `0xc8` hold, and why 196 points come out impossible. Then the points against the office's drawings. *Yes:* they lie on the spot, or are marked | **Solved, 2026-12-14** (F8, F12): five records have other numbers. The impossible points come from a few readings without an angle, and get no position |
| S8 | **The seven jobs that stay refused, one by one** | Three have a JobXML to compare with. *Yes:* each opens, or we can say exactly what is missing from it | **Solved, 2026-12-14** (F10): all seven open |

**All done.** The probe that holds every finding is `final\make.mjs` with `final\graph.ts`; its `solve()` is what M2 builds.

The probe scripts are in `tmp\sourcefiles\_probes\survey-upload`, which git ignores. The surveys are the office's own: nothing of them enters the
repository, and only counts and sizes of errors are written down.

## 6. Plan

One pull request. M3 was built by an investigator beside M2, and the rest after it. All code and tests are written first; then the tests of what changed run once, and CI runs the rest.

| # | Milestone | Needs | Tests | State |
|---|---|---|---|---|
| M1 | Spikes S1 to S8, with their results in §5 | – | – | Done 2026-12-14 |
| M2 | The reader: the network first, then the points (D16), free stations, the confirmation, doubt (D8, D9, D10, D12), renamed points, the version of 2019 and the last seven (D17) | S1, S3, S6–S8 | `job-total-station.test.ts`, `job-gps.test.ts` and `job-points.test.ts` with made-up jobs (`job-builder.testing.ts`): a network of nails, a nail measured twice, two nails with one name with and without a shot that decides, a station that hangs on such a one, a renamed nail, a free station confirmed and not, a station without a known nail, an impossible place, the numbers of 2019. Then all 246 real jobs, by hand | Built 2026-12-14. The real jobs: F10, F12 and F13 |
| M3 | The mark on a point (D11): stored, in the points window, "Checked", the message on opening, set by the import window too | Q1 | `survey-points.test.ts`, `point-table.spec.ts`, `import-points.spec.ts`; undo and redo; through DWG and DXF | Built 2026-12-14 (D21, D22) |
| M4 | One function for a survey file (D2, D3), and the window on top of it | – | The window's own specs stay green; a new spec for recognising each kind, by content and without an extension: `survey-file.spec.ts` | Built 2026-12-14 (D18, D20). One spec changed on purpose: a shot back that misses is a note now, not a refusal |
| M5 | Upload (D1, D4, D5, D6, D7) | S2, S4, M2–M4, Q2 | `drawing-upload.service.spec.ts`: a job, a JobXML, a refusal that makes no drawing, Cancel, several files, the system sent. `library-view.component.spec.ts`: the summary, opening when there is nothing to tell. `survey-drawing.test.ts`: the drawing, through DXF and DWG | Built 2026-12-14 (D19) |
| M6 | Texts in three languages, pickers, "Redraw lines from codes", the privacy page (D4, D13, D14, D15) | S5, Q3 | `import-points-dialog.component.spec.ts`, `survey-codes-host.spec.ts`; the translation goldens | Built 2026-12-14 |
| M7 | *Joined with M2 on 2026-12-14:* S6 to S8 turned out to be small changes in the same files | – | – | – |
| M8 | E2E of §1's "When is it done?", and the documents | M2–M6 | `MercatorSurveyingTests.cs`: a made-up `.job` with a free station through Upload, the marks after a reload, a refused file, a JobXML without an extension. The job is made by `sampleSurvey()` and kept as `Fixtures/survey.job.txt`; `job-sample.test.ts` fails when the two differ | Written 2026-12-14; CI runs it |

M2, M3 and M4 touch different files and can be built side by side.

## 7. Out of scope

- **`.jnl`.** There is no such file among the surveys; a real one is needed first (the surveying PRD's D29).
- **Point clouds** (#762, Stage 7).
- ~~**Coordinate lists (CSV, TXT) in Upload.**~~ Taken up by `docs/mercator_field_data_PRD.md` (D18): a list that says itself what its columns are is read; one
  whose columns have to be chosen still goes to the import window (its D8).
- **A drawing without a coordinate system** (Q2).
- **Showing or correcting measurements** (the surveying PRD's D33).
- **The 19 `.job` files that aren't of Trimble Access.** They start with "Trimble Survey Controller", its predecessor. 17 look like a relative of the known
  format, and none is read with it. They don't count among the 246. An issue of their own: #837.

## 8. Risks

- **A wrong place that looks right.** The network's rules were made on the same files they were tested on. Mitigation: S1 uses jobs that
  played no part, and a station in doubt is marked.
- **A free station whose circle was not turned to the grid.** One of 37 was not; it has no points. Nothing in the file would show it, except a later
  shot to a known point. Such a shot is checked when there is one.
- **Marks nobody looks at.** If most drawings have them, they mean nothing. They stand in 10 of the 246 jobs (F12). The cost: a wrong point with another
  cause is only named with its station. None was found among 24,015 points compared with the office's drawings.
- **A picker that shows everything** (D4) lets someone choose a wrong file. The refusal then has to be quick and clear.
- **A larger page.** The readers and NGI's grids (1 MB) must not load with My drawings (S4).

## 9. Log

- 2026-12-14: the owner asked about `.job` in Upload. #836 filed, #746 closed as a duplicate of #762. The owner: start now, with a team, this
  document and spikes; and jobs with a free station can't be left out.
- 2026-12-14: four investigators: Upload, the points import, recognising files with the counts of F4, and free stations.
- 2026-12-14: checked again by hand. The comparison with the JobXML was redone by the record's number, because the first one took the nearest point
  of the same name, which can hide an error; the free stations came out the same. It showed F6 as well, which nobody had asked for and which
  decides how many jobs are read. The owner's file was run through the reader as it would become.
- 2026-12-14: the owner: all 246 files, no exclusions (Q1, Q4). What blocks each of them was counted (F10). Two findings changed: the version of
  2019 opens with three kinds of record passed over (F8), and a renamed point can put a whole station 58 m off (F7, corrected).
- 2026-12-14: the owner explained how the nails are measured, and decided that the import starts from them (D16). Tried at once on all 246 jobs
  (F11): it confirms most stations, places seven that had a wrong or double name, and takes the 58 m away. D9, D10 and D12 rewritten.
- 2026-12-14: three more investigators, for S1, S7 with the version of 2019, and S6 with S8. Their main claims were checked again with scripts written
  apart from theirs. F7 and F8 were wrong before: a renaming record does say which point it means, and the version of 2019 only numbers its records
  otherwise. Everything together was run on all 246 jobs: all are read. The marks changed twice on the same day, the second time because F12 showed
  the one cause of points at another place (D10).
- 2026-12-14: built. The reader in the repository was run on all 246 jobs again, against the JobXMLs and the office's drawings. That and the tests showed
  four mistakes, all corrected: a guess that confirmed itself (F12), a station's turn taken from the last time it was stored (F11), a target record read at
  the wrong place when it has a text before its name, and marks on codes that were never wrong (F13).
