# Mercator: from the field controller to a drawing, without Trimble Business Center

PRD and plan in one. Issue [#928](https://github.com/MintPlayer/MintPlayer.Spark/issues/928) is its first phase.

It goes on from two finished pieces of work, whose findings (F) and decisions (D) it uses: [mercator_surveying_PRD.md](mercator_surveying_PRD.md)
(points, codes, coordinate systems) and [mercator_survey_upload_PRD.md](mercator_survey_upload_PRD.md) (a job becomes a drawing). How a `.job` is
built up is in [libs/mercator/formats/README.md](../libs/mercator/formats/README.md). Scans are the point clouds PRD's (`mercator_point_clouds_PRD.md`,
#762).

## 0. Where it stands

2026-12-21: investigated and planned, by four investigators and checks of my own. Nothing of it is built yet.

**Most of it is there already.** A `.job` can be copied off the controller with a cable, and *Upload* makes a drawing of it. Four things are missing,
in the order proposed (§5):

1. The lines, areas and symbols, in the same step as the points.
2. Correcting a measurement afterwards, such as a prism height that was typed in wrong.
3. Points and lines back to the controller, for setting out.
4. What the surveyor noted in the field: attributes, notes, photographs. And a report of how good the measurements are.

**Before phase 2 the owner's word is needed:** it takes back a decision of theirs (Q1).

## 1. What was asked

The owner, 2026-12-21:

> After a survey, he needs to use Trimble Business center to connect to the field controller, the result of that is [a list of points] … along with
> [the code file] we can get the points, lines and shapes. So both are necessary for an import or new-project

> Do you think you can write an alternative to "Trimble Business Center" to extract data from a field controller?

> Append the important information/documentation to the PRD/Plan files or also to a readme.md file somewhere. Then launch a team to investigate what's
> missing, and add that to the PRD/Plan file too (perhaps including several spikes)

**"He" is a surveyor with a small office**, with Trimble GPS and an SX10 total station that also scans. The goal is that office's daily work, not all
that Business Center can do.

## 2. Findings

"Measured" is counted on the surveyor's archive with Mercator's own reader. "Trimble" is from their help pages, with the page. "Not checked" is what
it says.

### F1 — The controller's files come off without Business Center

- **By cable** (Trimble, [file-transfer](https://help.fieldsystems.trimble.com/trimble-access/latest/en/file-transfer.htm)): choose *Transfer files* on
  the controller, and File Explorer shows its *Trimble Data* folder. A USB stick and a network folder work too.
- **The controller writes a JobXML itself** (Trimble, [job-export-data](https://help.fieldsystems.trimble.com/trimble-access/latest/en/job-export-data.htm)).
  The page names no licence or option for it. It is put beside the job.
- **An export format of our own is possible** (Trimble, [job-custom-export](https://help.fieldsystems.trimble.com/trimble-access/latest/en/job-custom-export.htm)):
  a stylesheet that is made on a computer and copied to the controller's *System Files* folder. It gets the job's contents as JobXML, so it knows no more
  than the JobXML does.
- **Not checked:** whether a browser can open a file straight from a connected controller, or whether it has to be copied to the computer first (S2).

### F2 — The points are right

- **Measured:** 265 different `.job` files, of which 246 are read, with 54,437 points. The other 19 are of the older Trimble Survey Controller.
- 33,122 points could be compared with the JobXML of the same job. One is more than 5 mm off (6.8 mm).
- Jobs without a JobXML were compared with the office's own drawings: 97.5 to 100 % on the spot, none at another place
  (survey upload PRD F12, which also has the exception: jobs of 2019 with a nail's name used twice, which are marked).
- **A new survey hasn't been compared yet:** one that was made after the reader was finished, against Business Center's own list of it (S1).

### F3 — A job names its code file

- **Measured:** 202 of the 246 jobs name a `.fxl`, always in the record of type `0x36`. JobXML names one in 93 of the 104 jobs that have one beside them, and
  the `.job` gives the same name in all 93.
- The `.fxl` itself isn't in the job. It is in the controller's *System Files* folder, so it can be copied along.
- The archive has 95 `.fxl` files, and only 2 different ones (#928).
- **So the surveyor needs to give the `.fxl` once.** From then on, a job finds it by its name.

### F4 — What a job holds that Mercator leaves out

Checked on the 104 jobs with a JobXML:

| What | In the JobXML | Found in the `.job` | Record |
|---|---|---|---|
| Values of the codes' attributes | 5,872 | 5,758: 4,539 as text and 1,219 as a number | `0xd1` |
| Notes, different ones per job | 1,920 | 1,920 | `0x01`, and the job's state (`0x33`, `0x55`) |
| Names of photographs | 20,043 | 20,043 | `0x8c`, 3 in `0xab` |
| Names of scan files | 940 | 940 | `0x8b` |

- The other 114 attributes belong to points without a record of attributes. Where they come from is open (S6).
- **"Found" means that the value is there,** in the point's own record for the attributes. Which attribute it belongs to isn't read yet.
- Also left out: when a point was measured, the number of satellites and the quality figures of GPS, and the serial numbers of the instruments.
- **The photographs and scans themselves aren't in the job.** They are files in the folder `<job name> Files` beside it. The archive has none of them.
- No JobXML in the archive has anything about setting out.

### F5 — Corrections are possible now, and weren't when they were left out

D33 of the surveying PRD says: "A wrong station is corrected in Trimble's program and exported again." It rejected computing jobs again as "the largest
piece of work of all". **That work has been done since,** because the binary `.job` has no coordinates: Mercator repeats the instrument's whole
computation, from the station network to every point (D34; survey upload PRD D16).

- So a correction is another number at the start of the same computation: the height of a prism or an antenna, the name of a station's nail, the place of
  a base or a known point.
- **What is in the way:** Upload reads the job on the page and keeps only the points. The measurements are gone after that.
- **A `.job` can't simply be kept:** it can hold the login of a GPS correction service (107 of the 183 jobs of one folder do). Every record has its own
  checksum, so a copy without those records is a good job.
- **JobXML can't be corrected this way.** Mercator takes its finished coordinates and doesn't read its measurements.

### F6 — The controller takes points and lines, and Mercator writes both

- **Points** (Trimble, [data-files-points-lines](https://help.fieldsystems.trimble.com/trimble-access/latest/en/data-files-points-lines.htm)): a CSV or TXT with
  the name, two coordinates, the height and the code. Their order must be that of the controller's *Units* screen, and the coordinate system that of the job.
- **Lines:** DXF, Shapefile, 12da, LandXML and KML.
- **Mercator has** *Coordinates to CSV* (`COORDCSV`: number, x, y, z, code) and writes DXF.
- **Not checked:** whether the controller takes these two files as they are. The CSV begins with a line of column names, which the controller may read as a
  point (S4).

### F7 — Scans need Trimble once more

- **The SX10's own files (`.rwcx`) are closed.** No description, library or free program that reads them was found, and there is no example in the archive.
- **LAS from the controller itself is possible,** but only with Trimble's paid *LAS Export* option, and only for the scans that are shown on the map
  (Trimble, job-export-data).
- Without that option, Business Center is needed to get a scan out as LAS or E57. Mercator opens both (#762).

### F8 — Raw GPS files are closed too, and this office doesn't seem to need them

- `.t02` and `.t04` have no public description. Trimble's free *Convert to RINEX* turns them into an open format.
- The archive has no such file. The GPS points come from a correction service, already computed in the field: the job has the solution.

### F9 — What Business Center does that Mercator doesn't

| Business Center | Mercator | Here |
|---|---|---|
| Points and lines from a job in one step | Two steps, and the code file on another page | Phase 1 |
| Correct a height, a station or a base, and compute again | Raises or lowers the heights of chosen points | Phase 2 |
| Send points and lines to the controller | CSV and DXF, never tried on a controller | Phase 3 |
| Photographs, notes, attributes | Left out | Phase 4 |
| Reports of stations and precision | A summary at Upload, marks on points | Phase 4 |
| Merge points at the same place under two names | Only the same name twice | Phase 5 |
| Adjust a network or a traverse | None. The nails are checked, not moved (survey upload PRD F11) | Phase 5 |
| LandXML | None | Phase 5, or with the terrain |
| Surfaces, contours, volumes | None | Stage 6 of `mercator_plan.md` |
| Scans from the SX10's own files | LAS, LAZ, E57 | Not possible (F7) |
| Compute raw GPS | None | Not planned (F8) |

**Mercator has what Business Center isn't made for:** dividing parcels, the cadastre's coordinate file, and the drawing itself.

**How often this office needs each of these isn't known.** The order in §5 is a guess until the surveyor says (Q2).

## 3. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **The `.job` is the way in, and JobXML the way out when a job is refused.** No stylesheet of our own on the controller | F1, F2. The `.job` is there without exporting anything, and has the measurements, which F5 needs. A stylesheet has to be installed on every controller and knows no more than the JobXML |
| D2 | **The survey and its code file are taken together:** chosen or dropped at once, on *Upload* and in the import window. A survey is a `.job`, a JobXML or a list of points; a code file is a `.fxl` or a `.CDF` | #928, widened from the list alone. The list from Business Center then isn't needed any more, and keeps working |
| D3 | **A code file that the user has already is that library,** by its contents. It never becomes a second one | F3: 95 files, 2 different ones |
| D4 | **Without a code file, the library is found by the name in the job,** and otherwise by the codes, as today (surveying PRD D13). The summary says which one was used | F3. The name says what the surveyor worked with. The codes only say what fits |
| D5 | **Upload draws the lines, areas and symbols at once.** What the codes leave open is in the same list of problems as now (D18) | The surveyor's own words: "the points, lines and shapes" |
| D6 | **The measurements are kept with the drawing: the `.job` without the login and the job's properties** (`0x97`, `0x80`). The user can delete them, and they go with the drawing. *Needs Q1* | F5. Without them nothing can be corrected later. Rejected: the whole file, because of the login; asking for the file again at every correction, because it is on another computer by then |
| D7 | **A correction is stored beside the measurements and never changes them.** The points are computed again from both, and it can be undone. *Needs Q1* | A surveyor must be able to show what was measured and what was changed |
| D8 | **A corrected point moves in the drawing, and its lines with it.** A point that was moved by hand since is named, and the user chooses. *Needs Q1* | Otherwise a correction silently undoes work, or work silently hides a correction |
| D9 | **Setting out has its own export** for the controller: chosen points as CSV in the controller's order, chosen lines as DXF, both in the job's coordinate system | F6. *Coordinates to CSV* is for a plan's appendix, with column names and a chosen number of decimals |
| D10 | **`.rwcx` and `.t02`/`.t04` are not taken apart** | F7, F8: no example, no description, and for scans and raw GPS there is another way |
| D11 | **A new version of the format is refused, as now,** and the text says to export a JobXML | A misread file gives numbers that look right (`libs/mercator/formats/README.md`) |

## 4. Spikes

Each says what "passed" means. S1, S2, S4 and S5 need the surveyor's controller.

| # | Question | How | Passed when | Before |
|---|---|---|---|---|
| S1 | Does a new survey come out the same as with Business Center? | One survey both ways: the `.job` copied by cable and uploaded, and Business Center's list | Every point of the list is there, within 5 mm in plan and height, with the same code | Phase 1 is released |
| S2 | Can the browser open a file straight from the controller? | Chrome and Edge, with the controller on a cable: the file window, and dragging from File Explorer | A `.job` uploads without copying it first. If not, the page says how to copy it | Phase 1 is released |
| S3 | Do corrections give the instrument's own result? | Real jobs in which something was changed on the controller afterwards (target `0xce`, name `0xd0`) and that have a JobXML: leave that record out, and make the same change as a correction | Every point within 5 mm of the JobXML | Phase 2 |
| S4 | Does the controller take our files? | A CSV with and without column names, and a DXF with lines and arcs, loaded for setting out | The points have the right name, place, height and code, and a line can be set out | Phase 3 |
| S5 | Does the controller have *LAS Export*? | Look in the list of exports. If it is there: one scan as LAS, opened in Mercator | It opens at the right place, with as many points as the file says | Nothing waits for it |
| S6 | Which attribute does a value belong to? | Decode `0xd1` and compare with the 104 JobXML files; find where the 114 come from | Every value is under the right name, on the right point | Phase 4 |
| S7 | Can an adjustment of our own be trusted? | Known examples from a textbook, against GNU Gama | Coordinates within 0.1 mm and standard deviations within 1 % | Phase 5, if it comes |

## 5. Phases

One pull request each. Every phase is useful without the next.

### Phase 1 — A survey and its code file, in one step (#928)

1. `libs/mercator/formats`: the name of the code file out of the `.job` (`0x36`) and the JobXML (D4).
2. A code file recognised by its contents (D3).
3. *Upload* and the import window take both files at once, and draw the lines, areas and symbols (D2, D5).
4. A list of points on *Upload* too, which refuses it today.
5. *New project from a survey*: the drawing and the code library as its members.
6. S1 and S2.

### Phase 2 — Corrections (needs Q1)

1. S3 first. When it fails, this phase stops there.
2. The measurements kept with the drawing (D6), in its download of personal data, and gone with the account.
3. A window with the survey's stations, prisms, antennas and bases, in which a value can be corrected. It shows beforehand which points move, and how far.
4. Computing again, and moving the points and lines (D7, D8).

### Phase 3 — To the controller, for setting out

1. S4 first: it decides what the files look like.
2. *Export for setting out* (D9).

### Phase 4 — What was noted in the field, and a report

1. S6 first.
2. Attributes, notes and the time on the point, in Properties and the points window.
3. Photographs, when the folder `<job name> Files` is given along. Where they are kept is to be decided: one job can have hundreds.
4. A report as a file: the stations and how far their nails are off, the precision of GPS, what is marked and what was corrected.

### Phase 5 — Only when the surveyor asks for it

Merging points at the same place, adjusting a network or a traverse (S7 first), and LandXML.

## 6. Questions

| # | For | Question | Proposed |
|---|---|---|---|
| Q1 | The owner | May Mercator compute with measurements again, and keep them on the server? That takes back D33 of the surveying PRD ("Mercator computes with coordinates, not with measurements") | Yes. The reason for D33 was the work, and most of it is done (F5) |
| Q2 | The surveyor | How often do you correct a height, a station or a base in Business Center? Do you set out, and what do you send to the controller? Which reports do you hand over? | The answers can change the order of phases 2, 3 and 4 |
| Q3 | The surveyor | Can we have one new survey both ways (S1), with its folder `<job name> Files`? | Nothing of it goes into the repository |
| Q4 | The surveyor | Is *LAS Export* in the controller's list of exports (S5)? | If not, scans keep needing Business Center |

## 7. Risks

- **Trimble can change the closed format with any version.** A new one is refused, never guessed (D11), and JobXML is the way around it.
- **Only the SX10's corrections are known.** A job of another total station is refused. For another instrument, a few of its jobs with their JobXML are needed.
- **Belgium only:** a `.job` is read in Lambert 72 or in coordinates of its own. JobXML has its finished coordinates.
- **The format was found by comparing the surveyor's own files.** No Trimble program was taken apart. Whether Trimble's licence has anything to say about that
  wasn't looked into by a lawyer.

## 8. Log

- **2026-12-21:** four investigators read Trimble's help, looked at the closed formats, compared Business Center with Mercator, and counted what the archive's
  jobs hold. Checked by hand afterwards:
  - the three help pages that decisions rest on (F1, F6, F7);
  - the name of the code file, and what is left out (F3, F4), with a script of my own over all jobs;
  - "Mercator has no CSV of points" was wrong: it is `COORDCSV` (F6).
