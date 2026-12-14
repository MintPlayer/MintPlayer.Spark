# PRD and plan: Mercator's leftovers

**Status (2026-12-14):** planned, nothing built yet. Branch `feat/mercator-leftovers`, one pull request. Four questions wait for the owner (§4).

This file is both the PRD and the plan. Five investigators and the main session went over the open issues, the Mercator documents and the code of
today. The main claims were checked again in the code. F2's counts are an investigator's and were not repeated; M4 repeats them on all files.
"Measured" means a probe counted it, "read" means it was only seen in the code.

## 1. Goal

The owner, 2026-12-14:

> launch a team to investigate ALL remaining nits we still need to address, create a PRD/Plan file, which may include several spikes.

So:
- **Heights are kept.** No tool and no import changes a height without being asked.
- **Messages are right,** in all three languages, and name what the user has to look at.
- **What can't be changed looks that way.**
- **Small defects that Mercator's users or its deploys meet are gone,** also when they sit in Spark.
- **What stays open is written down with the reason,** in §7.

**When is it done?** Open an old `.pyt` with a slope. The lines have the heights of their points. Trim one, connect it to another, join two: the
heights still follow the slope. Upload a survey: the summary names only what is really missing. Delete the drawing in My drawings: the row is gone
at once.

## 2. Findings

### F1 — The modify tools flatten a sloped line (#842)

- **Measured 2026-12-14:** Connect, Remove slice, Split, Break, Join, Trim, Extend, Offset, Fillet and Lengthen give both ends of a line the height of
  its start. 29 % of the lines in 100 real DWG and DXF drawings slope by more than 1 mm (6,737 of 23,439).
- **It is one defect in one place.** Every tool goes through `polylineEntities` (`libs/mercator/snap/src/kernel-edits.ts:236`), and the LINE, the arc and
  the polyline it makes take `elevationOf(original)`, which is `startPoint.z` for a line.
- **More of the same, not in the issue (read):**
  - Chamfer builds its line from the first line alone, so the end on the second line gets the first one's height (`more-modify.ts:261`).
  - DIVIDE and MEASURE put every point at the start's height (`more-modify.ts:565`).
  - Overkill moves the ends of the line it keeps, and leaves the old heights on them (`more-modify.ts:711`).
  - Join takes two lines that run on in the plan for one line, also when their slopes differ (`kernel-edits.ts:421`).
- **Not affected (read):** grips, Stretch, Move, Copy, Rotate, Mirror, Paste special and Exchange axes.
- No test pins the flat result: every fixture is at height 0.

### F2 — A line from a `.pyt` is flat, although the file has its heights

- `pyt-document.ts:641` gives both ends height 0. **No document decides that.** F10 of `docs/mercator_pythagoras_PRD.md` and #842 named it as a fact,
  which was wrong to leave at that: it is a defect.
- A line in the file has no heights of its own. It names its **two points**, and those have them. Both readers pass over the two numbers (new format: v5 and
  v6; old format: the 8 bytes skipped at `pyt-old-format.ts:239`).
- **Measured on a sample:**

  | | Lines | Sloped | Level, not at 0 | No height at all | One end only |
  |---|---|---|---|---|---|
  | New format, 44 files | 27,403 | 34 % | 39 % | 6,437 | 887 |
  | Old format, 41 files | 33,044 | 44 % | 21 % | 11,336 | 220 |

  So 73 % and 65 % of the lines lose a height. In the old format all 33,044 lines name two points, and the points lie exactly on the line's ends. In
  the new format 30 lines name a point that isn't there.
- In the new format, 6,464 lines come before their points, so the heights can only be filled in when the whole file is read.
- **A polyline loses its heights too** (`pyt-document.ts:840`). The readers do read them. Sloped: 243 of 2,227 in the new format, 2,482 of 9,053 in the old.
- 40 drawings lie beside a DWG or DXF of the same name. Those have 14,146 sloped lines where the `.pyt` files have 16,281, and they hold 3D polylines. So Pythagoras'
  export most likely writes these heights. S1 checks it.

### F3 — A 3D polyline is refused by every modify tool

- **Measured:** 49 of 100 real drawings hold 3D polylines: 550 of 4,922 polylines, 526 of them sloped and 69 closed.
- `entityPolyline` (`kernel-edits.ts:109`) has no case for one, so Trim, Extend, Connect, Join, Offset and the others say they can't take it.
- The Properties window has no geometry rows for one, it can't be a parcel, and its vertices take no linked node (read).
- Drawing, snapping, grips, Move and the change of coordinate system do take them.
- F2 makes it more pressing: a sloped polyline from a `.pyt` can only be right as a 3D polyline.

### F4 — The Properties window lets one type what can't be changed (owner, 2026-12-14)

The owner: "the Area attribute is NOT readonly, while the circumference attribute is", and then asked for others. All 14 kinds of shape and the 9 object types were
gone through (read):
- **A circle's Area** can be typed, and then sets the radius. It was on purpose (`docs/mercator_PRD.md`, §5.38), but it is the only shape that does so.
- **A drawing's Kind** is "never changed" by its own description (`Drawing.cs:40`), but neither the model nor the server holds it to that. The edit page can turn a
  drawing into a style drawing.
- **Every field, while the drawing can't be edited** (another tab is editing it). The edit is dropped, with a line in the command line. The scale field beside
  them does it right.
- The rest is right: what is calculated is read-only, and what is stored can be typed. Diameter stays, because it is the radius written twice.

### F5 — The messages after a survey upload (#840)

- **Placed points are listed as left out.** A free station is stored twice, first without coordinates. The first record is named as left out, the second one is placed
  (`job-total-station.ts`, the last loop). The issue measured 80 wrong names in 47 jobs.
- **"More than 5 mm off" names the station,** not the known point that is off. `worst()` (`job-network.ts:110`) keeps the distance alone.
- **The base station of a correction network is offered as a point.** Measured on all 246 different jobs, without reading the login itself:

  | Jobs | Login to a correction service | Base stations |
  |---|---|---|
  | 139 | no | none |
  | 104 | yes | only the network's, named `PRS…` |
  | 3 | yes | the network's and another one |

  So "has a login" alone would hide a real base in three jobs, and the name decides which one is the network's. What `PRS` stands for was not found in a public source.
- **A tie between code libraries** goes to the first in the list, and the server lists Pythagoras before Trimble (`CodeLibraryStarters.cs:42`).
- **A `.job` of the older Trimble Survey Controller** is told that it is not a Trimble job, and to export it from Trimble Access. 20 real files get that. So does a `.job` of another
  maker (#837).
- **A code corrected in the Properties window** keeps the point's mark, where the points window takes it away (survey upload PRD D22).

### F6 — The editor and its pages

- **A library upload stops halfway at the drawing quota.** A `.lib` makes one style drawing per group: 19 of the 100 allowed, for a real one. Nothing is counted first
  (`drawing-upload.service.ts:161`).
- **Three quota messages are in English only,** whatever the language: drawings, folders and code libraries.
- **A placed symbol is picked at its insertion point only** (`selection.ts:265`). A click on what one sees selects nothing.
- **14 descriptions have no French or Dutch** (measured), and some of them show our decision numbers: "(D6)".
- **The legal texts:**
  - The terms say Mercator opens "DWG and DXF" only.
  - The privacy policy doesn't name the settings, folders, snapshots, code libraries and error reports that the server keeps.
  - The version is still 1 of 2026-12-03, though the text changed on 12-13 and 12-14.
  - Both texts promise that a new version is "announced in the app". Nothing does that, in Mercator or in Spark.

### F7 — Defects in Spark that Mercator meets

- **#803:** delete-many answers 204 with a body (`DeleteMany.cs:163`, `:168`). The browser reports a protocol error, and the deleted row stays in My drawings.
- **#755:** a page that was left while it was still loading writes its own address back (`spark-object-page.ts:125`: `stale()` doesn't know the page is gone).
- **#825:** four of the five app images still build with Nx's daemon, which can stop halfway. Only Mercator's is fixed. Three of the four are production.
- **#839 and #808:** tests that failed on Mercator's own pull requests, both in run 49251679895 on SQL Server. That points to one cause in the messaging, but nothing says which: the
  tests report neither the stored error nor the messages.
- **#723:** the coverage site's small graphs answer 500 for an account whose commits spell the repository in two ways (`BrowseController.cs:315`).
- **#748** is done: the packages go to npmjs without a token. Only the issue is open.

### F8 — What runs in the browser counts as not covered

- `drawing-viewer.component.ts` has 0 of 2,436 lines covered, `view.worker.ts` 0 of 1,505. The browser tests drive both on every run, but only the server process is measured.
- **Tried 2026-12-14:** one Playwright session can read the coverage of a page **and** of its worker, block by block, with the driver the tests use.
- A trap showed at once: a function of the worker that nothing uses was missing from the answer, so it would count as covered.
- All Mercator browser tests open their pages in one method (`MercatorBrowserTest.NewPageAsync`).
- The test pages under `lab/` are in development builds only, so they should not count.

## 3. Decisions

They are Claude's, from the evidence, unless one says otherwise.

### Heights

- **D1 — The rule** (owner, 2026-12-14, for #842): an end that doesn't move keeps its height, and a new end lies on the line's own slope.
- **D2 — Connect and Extend onto another line keep the slope, and Shift takes the other line's height there** (owner, 2026-12-14).
  - Pythagoras does it the other way round (F10 of its PRD). In Mercator 0 also means "no height", and Pythagoras' default would pull many ends down to 0.
  - When the other line has height 0 at that place, Shift keeps the slope too.
  - Past the other line's end, its slope is carried on, as the plan does with its direction. S1 looks at what Pythagoras does.
  - A touch screen has no Shift, so both commands get an option for it, as "Both" is one.
- **D3 — One height function, not ten repairs.** `heightsOf(...entities)` answers the height at a place in the plan: along a line its slope, along a 3D polyline that of the segment, for
  an arc or a flat polyline its one height. With more than one entity, the nearest answers. `polylineEntities` asks it for every corner it makes. Rejected: carrying a third coordinate
  through the kernel, because every crossing and offset is a thing of the plan.
- **D4 — A fillet's arc lies at the first line's height where it starts.** An arc has one height, so it can't meet two lines at different ones.
- **D5 — The tools take 3D polylines** (Q1):
  - What comes out of one is a 3D polyline again.
  - Join makes one when the lines are at different heights. With an arc among them it refuses, and says why.
  - The Properties window gets Closed and Length for them. Linked nodes and parcels stay as they are (§7).
- **D6 — Lines from a `.pyt` take the heights of their points,** in both formats. One end without a height gets 0, unless S1 shows that Pythagoras does otherwise.
- **D7 — A polyline from a `.pyt` stays flat, at its height, when its corners are level.** When they are not, it becomes a 3D polyline, as in Pythagoras' export.
- **D8 — "Blocks as points" keeps the block's height** (`import-into.ts:198`), and a Pythagoras group that is not carried over is named in the import's notes.

### What can't be typed

- **D9 — A circle's Area is read-only** (owner, 2026-12-14). This takes back the exception in `docs/mercator_PRD.md` §5.38. Rejected: making Circumference editable too, as AutoCAD does.
- **D10 — A drawing's Kind is read-only in the model,** which the server also holds saves to. New makes a drawing, and New style drawing a style drawing, as today.
- **D11 — While the drawing can't be edited, every field of the Properties window is read-only.**

### Surveys

- **D12 — A record typed in without coordinates is not named as left out when a point of that name was placed.** A measurement without a position stays named.
- **D13 — "Off" names the station, the known point and the distance:** "station → point (61 mm)". For more than 10 cm as well.
- **D14 — The network's base station is not mentioned:** named `PRS…` in a job with a login. Any other base is. The choice in the Import points window stays. Rejected: the login alone (F5's
  table), and the name alone, which a surveyor could use too.
- **D15 — Trimble comes first among the starter libraries.** An own library that fits as well still wins, because the user made it.
- **D16 — A Survey Controller job is named for what it is,** with the way out that works. A `.job` that is no Trimble file gets a text without Trimble's advice.
- **D17 — A code corrected in the Properties window takes the mark away,** as the points window does.

### The editor and its pages

- **D18 — A library that doesn't fit the quota is refused before anything is made,** and the message says how many drawings it needs and how many are free.
- **D19 — Every refusal the user can see comes in their language:** the server sends a code, and the page has the text.
- **D20 — A symbol is picked inside its box,** as a text is (Q2). A line through it still wins.
- **D21 — The legal texts name what is there today,** as version 2. The owner approves the words. How it is announced is Q3.

### Spark

- **D22 — Delete-many answers 200 with its envelope,** the one shape every other action has. Rejected: 204 without a body, which would need a second way for the operations.
- **D23 — A page that is gone writes no address** (#755). The browser tests get one helper that reports the address and the router's events when a click doesn't navigate (#755, #769).
- **D24 — #839, #808 and #745 get evidence, not a fix.** The waits report the stored error and the messages, and the one wait without an end gets one. No wait becomes longer.
- **D25 — #825 and #723 are fixed, and #748 is closed.**

### Coverage

- **D26 — The browser tests measure what runs in the browser** (S3), and report it like the server's coverage. The lab pages, `bench.ts` and `synthetic.ts` don't count. Rejected: unit
  tests for lines that a browser test already runs.

## 4. Questions for the owner

| # | Question | Recommended |
|---|---|---|
| Q1 | **3D polylines.** Sloped polylines from a `.pyt` can only keep their heights as 3D polylines. Do the tools learn to take those, or do such polylines stay flat with a note? | **The tools learn them** (D5). Half of the real drawings hold them already. It is the largest piece of this plan, about a day. |
| Q2 | **Picking a symbol:** anywhere inside its box, or only on its drawn lines? | **The box** (D20), the rule that texts have. |
| Q3 | **A new version of the legal texts:** does Mercator show a message once after signing in, or do we take the promise out of the texts? | **Show it once.** The texts promise it, and version 2 is the first time it matters. |
| Q4 | **Spark's small defects** (D22–D25) in this pull request. Six others are bigger than a nit: #726, #742, #734, #774, #772 and #297. Do those stay separate? | **Yes, separate.** Each needs its own design, and they would hold this one up. |

## 5. Spikes

- [ ] **S1 — Pythagoras, about a quarter of an hour** (needs the owner's PC and key). With drawings of known coordinates:
  - the DXF export of a sloped line, a level line at 5 m and a line with a height at one end, with "Objecten in 2D" on and off (D6);
  - the export of a sloped polyline (D7);
  - Verbind to a place past the end of a sloped line (D2);
  - joining two lines of different slopes (D5).
- [ ] **S2 — 3D polylines in the kernel** (code): do Trim, Connect, Offset and Join give the right corners through D3's function? What does a spline-fitted one do? **Gate:** if one tool needs more than
  that function, it keeps refusing 3D polylines, and the message says so.
- [ ] **S3 — Coverage from the browser:**
  - the production bundle with source maps beside it, not served;
  - a function that is never called must count as not covered (F8's trap);
  - the extra time of one test class. **Gate:** at most 10 % longer, else it runs in one E2E job only.
- [x] **S4 — Which base station is the network's** (2026-12-14): F5's table. It changed the plan: one investigator advised the login alone.
- [x] **S5 — Can a test read a worker's coverage** (2026-12-14): yes (F8).
- [x] **S6 — What announces a new version of the legal texts** (2026-12-14): nothing.

## 6. Plan

All code and tests first, then build and test once. The pull request's checks are the sweep.

- [ ] **M1 — Heights in the tools** (D1, D3, D4). `heightsOf` in `kernel-edits.ts`, used by `polylineEntities`, Chamfer, Fillet, DIVIDE, MEASURE and Overkill.
  - Tests: every tool on the line (0, 0, 100) to (10, 0, 105), with the numbers of #842's table.
- [ ] **M2 — 3D polylines in the tools** (D5; after S2 and Q1). `entityPolyline`, `polylineEntity`, Join's message, the rows in the Properties window.
- [ ] **M3 — Shift in Connect and Extend** (D2). The second click's Shift, the option for touch, the prompts in three languages. Extend's operation gets the boundary's heights as data, because it goes
  to the worker.
- [ ] **M4 — Heights from a `.pyt`** (D6, D7, D8). Both readers keep the numbers of a line's points, and the document fills in the heights once everything is read.
  - Tests with synthetic files: a line before its points, a point without a height, a level and a sloped polyline.
  - On all real files: counts only, before and after. No other difference may appear.
- [ ] **M5 — What can't be typed** (D9, D10, D11). `properties.ts`, the two models through the synchronizer, the panel's input. `docs/mercator_PRD.md` §5.38 changes with it.
- [ ] **M6 — Surveys** (D12–D17).
  - The builder's sample job gets a free station that is stored twice.
  - On the 246 real jobs: 80 names fewer, and the same points.
- [ ] **M7 — The editor and its pages** (D18–D21). The count before a library upload, the quota texts, picking by box, the 14 descriptions without our numbers in them, the legal texts and their notice.
- [ ] **M8 — Spark** (D22–D25). A delete-many test that reads the answer through a compressed response. A page that is destroyed while it loads. The messages in the failing tests' reports. `NX_DAEMON=false` in
  four images, with one test over all of them.
- [ ] **M9 — Coverage from the browser** (D26; after S3).
- [ ] **M10 — Documents and the last check.**
  - The goldens and route snapshots that these changes move.
  - By hand in the browser: an old `.pyt` with a slope, Trim and Connect with Shift, a survey upload, a delete in My drawings, the Properties window in a second tab.

**Order:** M1, M2 and M4 before anything that shows heights. M4 must not go out without M1: it would give two thirds of the imported lines a height that the tools then destroy. M5 to M9 stand on
their own, so agents can build them side by side.

## 7. Not in this pull request

**To file as its own issue:**
- **A line drawn from a survey point starts at height 0.** The drawing tools and the snaps know only the plan. It is a piece of work for every drawing tool.
- **A line end that is linked to a survey point doesn't follow its height,** and a 3D polyline's corners can't be linked or be a parcel.
- **The text files of older Trimble controllers** (`.dc`, SDR33). D29 of the surveying PRD waited for a real file, and 15 have turned up. For most Survey Controller jobs this is the easier way in than #837.
- **The pattern of a Pythagoras plane** is filled evenly, and its groups are not carried over.

**Open issues that stay open:**
- #837: the Survey Controller's own `.job` is built differently, and 19 files are little to learn it from.
- #834 (AutoCAD blocks as symbols): its own project. The conversion and the window to choose in don't exist, and it needs a few real block libraries.
- #733 (DXF tables): none of 99 sampled drawings has a table.
- #815, #762, and Q4's six.

**Dropped, with the reason:**
- A hatch whose boundary is edited in a part of the drawing that isn't loaded: one in four hatches could meet it, and it needs a change of the stored format.
- Import of a file several times larger than the worker's memory: no such file is known.
- Writing `.shx` files; labels that follow their object (Pythagoras' own export doesn't keep that either); the parts of a `.lib` that change nothing one sees.

**For the owner, outside the code:** anyone can sign up, and each account may store 500 MB, without a limit on the total. `docs/mercator_PRD.md` still has that open.

## 8. Risks

- **A drawing that was imported before keeps its flat lines.** The file has the heights, so importing it again gives them. There is no migration: the drawing doesn't say which lines came from where.
- **A 3D polyline has no arcs.** Join and Fillet with one must refuse rather than flatten (D5).
- **Coverage from the browser can look better than it is** (F8's trap). S3 decides that before anything is reported.
- **D22 changes what every Spark app's delete-many answers.** The client package reads the status, so it is checked too.

## 9. Log

- 2026-12-14: #841 merged, branch made from master. Five investigators and the main session; S4, S5 and S6 done. This file written.
