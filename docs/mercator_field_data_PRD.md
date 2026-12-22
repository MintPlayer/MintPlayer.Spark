# Mercator: from the field controller to a drawing, without Trimble Business Center

PRD and plan in one. Issue [#928](https://github.com/MintPlayer/MintPlayer.Spark/issues/928) is its first phase.

It goes on from two finished pieces of work, whose findings (F) and decisions (D) it uses: [mercator_surveying_PRD.md](mercator_surveying_PRD.md)
(points, codes, coordinate systems) and [mercator_survey_upload_PRD.md](mercator_survey_upload_PRD.md) (a job becomes a drawing). How a `.job` is
built up is in [libs/mercator/formats/README.md](../libs/mercator/formats/README.md), and **every other file of the controller, per type of survey, in
[mercator_trimble_files.md](mercator_trimble_files.md)**. How a point cloud is opened and shown is the point clouds PRD's (`mercator_point_clouds_PRD.md`, #762).

## 0. Where it stands

2026-12-21: investigated and planned, by four investigators and checks of my own. Then the owner copied everything off the controller, and four more investigators worked out its
files. **That changed one thing: the SX10's scans can be read** (F7).

**Phase 1 is built** (#928): a survey and its code file in one step, on *Upload*, in the import window and as a new project (§5). All 59 jobs of the
controller are read now. What was decided while building it is D14 to D19, and what was measured is in the log (§8).

**Phase 2 is built** (#928, pull request #931), planned and logged in its own file, [mercator_field_scans_PRD.md](mercator_field_scans_PRD.md): the scans of a job as one cloud of its
project, each in its place and coloured from its photographs; the job kept with its drawing; corrections computed again from the measurements and
switched on and off in the drawing; and the scans matched where they overlap, with the stations adjusted to them. It took in phase 3, which Q1 made
possible, and the adjustment of phase 6.

**Most of it is there already.** A `.job` can be copied off the controller, and *Upload* makes a drawing of it. Five things were missing,
in the order proposed (§5). The first three are built:

1. ~~The lines, areas and symbols, in the same step as the points.~~ Phase 1.
2. ~~The scans of the survey, in their place, straight from the controller.~~ Phase 2.
3. ~~Correcting a measurement afterwards, such as a prism height that was typed in wrong.~~ Phase 2 ([mercator_field_scans_PRD.md](mercator_field_scans_PRD.md) D32 to D37).
4. Points and lines back to the controller, for setting out.
5. ~~What the surveyor noted in the field: attributes, notes, photographs. And a report of how good the measurements are.~~ Phase 5, in its own
   file: [mercator_field_notes_PRD.md](mercator_field_notes_PRD.md).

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

- **This surveyor's controller is a TSC7 with Windows 10** and Trimble Access 2019.10. It is a Windows computer of its own: its files are copied in its own File Explorer, to a USB stick or a network folder
  (Trimble, [file-transfer](https://help.fieldsystems.trimble.com/trimble-access/latest/en/file-transfer.htm)). A cable that shows the controller's files on another computer is for Android controllers only.
- **So it has a browser too.** Mercator can perhaps be opened on the controller itself, and the survey uploaded from there, without a stick or a second computer (S2).
- **The controller writes a JobXML itself** (Trimble, [job-export-data](https://help.fieldsystems.trimble.com/trimble-access/latest/en/job-export-data.htm)).
  The page names no licence or option for it. It is put beside the job.
- **An export format of our own is possible** (Trimble, [job-custom-export](https://help.fieldsystems.trimble.com/trimble-access/latest/en/job-custom-export.htm)):
  a stylesheet that is made on a computer and copied to the controller's *System Files* folder. It gets the job's contents as JobXML, so it knows no more
  than the JobXML does.

### F2 — The points are right

- **Measured:** 265 different `.job` files, of which 246 are read, with 54,437 points. The other 19 are of the older Trimble Survey Controller.
- 33,122 points could be compared with the JobXML of the same job. One is more than 5 mm off (6.8 mm).
- Jobs without a JobXML were compared with the office's own drawings: 97.5 to 100 % on the spot, none at another place
  (survey upload PRD F12, which also has the exception: jobs of 2019 with a nail's name used twice, which are marked).
- **Against Business Center itself** (S1, passed): of a survey that the reader had never seen, with GPS and a total station, all 76 points are in Business Center's list too, with the same names, within 2.1 mm in plan and 0.5 mm in
  height. 74 have the same code, and 3 are marked. Mercator refused that job until phase 1, for a record (`0x34`) that turns out to change nothing.

### F3 — A job names its code file

- **Measured:** 202 of the 246 jobs name a `.fxl`, always in the record of type `0x36`. JobXML names one in 93 of the 104 jobs that have one beside them, and
  the `.job` gives the same name in all 93.
- The `.fxl` itself isn't in the job. It is in the controller's *System Files* folder, so it can be copied along.
- The archive has 95 `.fxl` files, and only 2 different ones (#928).
- **So the surveyor needs to give the `.fxl` once.** From then on, a job finds it by its name.
- **Neither the bytes nor the name say which code file it is.** The controller's own `.fxl` has the name of the archive's, and other bytes than both. Mercator reads exactly the same out of it as out of one of the two (47 codes,
  68 symbols and line styles). The other one differs in 2 codes and 5 symbols or styles.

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
- **Setting out is in the job too** (S9): how far each point was off, and on which line. 4 of the controller's 59 jobs have it, 6 points in all. None of the archive's JobXML files does.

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

### F7 — The SX10's scans can be read, and put in their place

*This was the other way round until the real files came: "closed, no description, no example".*

- **Measured on all 238 scans of the controller** (1,018,519,654 points, 19 GB): the `.rwcx` is neither packed nor encrypted, and two readers that were written apart agree on every file.
- **A scan needs only the place of its station,** which Mercator computes already. 50 pairs of scans from different stations coincide within 2 mm for half of them, and 9 mm for the worst.
- **The photographs** (4,817) hang on the stations too, with where the camera looked. So a scan can probably be coloured with them (S8).
- So neither Business Center nor Trimble's paid *LAS Export* is needed. The formats and the proof are in [mercator_trimble_files.md](mercator_trimble_files.md) §4 to §6.
- A survey has 8 scans and 0.4 GB in the middle, and 31 scans and 3.7 GB at most.

### F8 — Raw GPS files are closed too, and this office doesn't seem to need them

- `.t02` and `.t04` have no public description. Trimble's free *Convert to RINEX* turns them into an open format.
- The archive has no such file. The GPS points come from a correction service, already computed in the field: the job has the solution.

### F9 — What Business Center does that Mercator doesn't

| Business Center | Mercator | Here |
|---|---|---|
| Points and lines from a job in one step | One step too, since phase 1. Before, two steps, and the code file on another page | Phase 1, built |
| Correct a height, a station or a base, and compute again | Raises or lowers the heights of chosen points | Phase 2, built (field scans PRD D35) |
| Send points and lines to the controller | CSV and DXF, never tried on a controller | Phase 4 |
| Photographs, notes, attributes | Left out | Phase 5 |
| Reports of stations and precision | A summary at Upload, marks on points | Phase 5 |
| Merge points at the same place under two names | Only the same name twice | Phase 6 |
| Adjust a network or a traverse | None. The nails are checked, not moved (survey upload PRD F11) | The stations from the scans and readings: phase 2, built (field scans PRD D37). A traverse: phase 6 |
| LandXML | None | Phase 6, or with the terrain |
| Surfaces, contours, volumes | None | Stage 6 of `mercator_plan.md` |
| Scans from the SX10's own files | LAS, LAZ, E57 | Phase 2, built (F7) |
| Compute raw GPS | None | Not planned (F8) |

**Mercator has what Business Center isn't made for:** dividing parcels, the cadastre's coordinate file, and the drawing itself.

**How often this office needs each of these isn't known.** The order in §5 is a guess until the surveyor says (Q2).

## 3. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **The `.job` is the way in, and JobXML the way out when a job is refused.** No stylesheet of our own on the controller | F1, F2. The `.job` is there without exporting anything, and has the measurements, which F5 needs. A stylesheet has to be installed on every controller and knows no more than the JobXML |
| D2 | **The survey and its code file are taken together:** chosen or dropped at once, on *Upload* and in the import window. A survey is a `.job`, a JobXML or a list of points; a code file is a `.fxl` or a `.CDF` | #928, widened from the list alone. The list from Business Center then isn't needed any more, and keeps working |
| D3 | **A code file that the user has already is that library,** by what Mercator reads out of it: the codes, symbols and line styles. It never becomes a second one | F3: 95 files, 2 different ones. Rejected: comparing the bytes, which differ by the indents alone |
| D4 | **Without a code file, the library is found by the name in the job,** and otherwise by the codes, as today (surveying PRD D13). The summary says which one was used | F3. The name says what the surveyor worked with. The codes only say what fits. When two libraries have that name, the one that knows most of the codes is taken |
| D5 | **Upload draws the lines, areas and symbols at once.** What the codes leave open is in the same list of problems as now (D18) | The surveyor's own words: "the points, lines and shapes" |
| D6 | **The measurements are kept with the drawing: the `.job` without the login and the job's properties** (`0x97`, `0x80`). The user can delete them, and they go with the drawing. *Q1 answered: yes. Built in phase 2* (field scans PRD D32 to D34) | F5. Without them nothing can be corrected later. Rejected: the whole file, because of the login; asking for the file again at every correction, because it is on another computer by then |
| D7 | **A correction is stored beside the measurements and never changes them.** The points are computed again from both, and it can be undone. *Q1 answered: yes. Built in phase 2* (field scans PRD D32 to D34) | A surveyor must be able to show what was measured and what was changed |
| D8 | **A corrected point moves in the drawing, and its lines with it.** A point that was moved by hand since is named, and the user chooses. *Q1 answered: yes. Built in phase 2* (field scans PRD D32 to D34) | Otherwise a correction silently undoes work, or work silently hides a correction |
| D9 | **Setting out has its own export** for the controller: chosen points as CSV in the controller's order, chosen lines as DXF, both in the job's coordinate system | F6. *Coordinates to CSV* is for a plan's appendix, with column names and a chosen number of decimals. A line without a height must go out without one, not with 0: the controller then says that the surveyor is as far off as the ground is high, 98 m in the job of S9 |
| D10 | **`.t02` and `.t04` are not taken apart** | F8: there is none among the controller's 5,414 files. Until the real files came, this said the same of `.rwcx` |
| D11 | **A new version of the format is refused, as now,** and the text says to export a JobXML | A misread file gives numbers that look right (`libs/mercator/formats/README.md`) |
| D12 | **Scans come with their survey:** the `.job` is chosen together with its folder `<job> Files`. ~~Every scan becomes a cloud~~ The scans become one cloud with a part for each, each in its place (field scans PRD D20, Q4), and the points stay on the user's computer, as with every cloud | F7. The point clouds PRD's D2. A `.rwcx` alone has no place: it is opened like a LAS without coordinates |
| D13 | **A scan that was deleted on the controller, or whose station has no place, is left out and named** | F7: 4 and 2 of the 238; 4 and 1, once the stations that only scan are read (field scans PRD F13). Nothing is dropped silently |
| D14 | **Upload draws a survey with the import window's own code,** on a drawing that is in memory alone (`drawing-in-memory.ts`), **in a worker of its own** (`survey-drawing.worker.ts`). The page reads the file and looks up the style drawings; the worker fills the new-drawing template and writes the DXF, which is imported as any upload | The same points, marks and lines as an import into an open drawing, from one piece of code: the older `addSurveyPoints` drew points only, and was removed. On the page, 50,000 points stood the page still for 19 s; in the worker its longest pause is 0.46 s (§8). The owner asked for the worker (2026-12-21) |
| D15 | **A code file is known again by a fingerprint of what Mercator read out of it:** SHA-256 over the codes, words, symbols and line styles, kept on the library with the file's name (`SourceFingerprint`, `SourceName`). A system library and a copy have none, so a file given again is never a library of the system's | D3, F3: the bytes differ by their indents alone, and one name stands for two contents. The server checks that the fingerprint is 64 hexadecimal characters and the name at most 200, and refuses other values (`codeLibrary.source`) |
| D16 | **Which library draws a survey:** the code file given with it; of several given, the one the job names, else the one that knows most codes; without one, the user's library that has the job's code file's name (as file or as name), else the one that knows most codes. **A library that knows none of the codes is never taken**, also when it was given | D4. A code file of another survey, dropped by mistake, would otherwise leave every point without its line |
| D17 | **Upload stays on *My drawings* when there is something to tell,** as it did (survey upload PRD D7). New: no library knows the codes (the text names the code file when the job does), a code file was given in vain, and how many questions the codes leave open | The surveyor has to know why there are no lines. A survey whose codes are all known and whose points are all certain opens at once |
| D18 | **A list of points on Upload is read when it says itself what its columns are,** with at most 50,000 points. A height of 0 is none (surveying PRD D2), X and Y are exchanged when only the other way lies in Belgium, and a line that isn't a point is named. **A text whose columns can't be told goes to the import window,** as before | The import window lets the user choose the columns; Upload can't ask. 50,000 points take 19 s in the worker in a development build, and the drawing still opens (§8) |
| D19 | **New project from a survey** makes the drawing first and the project after it, and adds the code library that drew it as a member, unless it is the system's. A step that fails takes back what was made | A project of a survey whose file can't be read is never made. The system's libraries belong to everyone, not to one project |

## 4. Spikes

Each says what "passed" means. S2 and S4 need the surveyor's controller.

| # | Question | How | Passed when | Before |
|---|---|---|---|---|
| S1 | Does a new survey come out the same as with Business Center? | One survey both ways: the controller's `.job` and Business Center's list | **Passed, 2026-12-21** (F2): 76 of 76 points, 2.1 mm at most. 74 have the same code; Mercator marks 3 points itself | Done |
| S2 | Can Mercator be used on the controller itself? | Open it in the TSC7's own browser, sign in, and upload a `.job` from `Trimble Data\Projects` | The drawing is there with its points, and opens on another computer. If not, the page says how to copy the file | Phase 1 is released |
| S3 | Do corrections give the instrument's own result? | Real jobs in which something was changed on the controller afterwards (target `0xce`, name `0xd0`) and that have a JobXML: leave that record out, and make the same change as a correction | Every point within 5 mm of the JobXML | **Passed 2026-12-22** for all five kinds of correction (field scans PRD §8) |
| S4 | Does the controller take our files? | A CSV with and without column names, and a DXF with lines and arcs, loaded for setting out | The points have the right name, place, height and code, and a line can be set out | Phase 4 |
| ~~S5~~ | ~~Does the controller have *LAS Export*?~~ | Not needed any more: the scans themselves can be read (F7) | | |
| S6 | Which attribute does a value belong to? | Decode `0xd1` and compare with the 104 JobXML files; find where the 114 come from | Every value is under the right name, on the right point | **Passed, 2026-12-22** ([field notes PRD](mercator_field_notes_PRD.md) F22): a point's attributes name themselves; 5,775 of 5,944 values read right and none wrong, 101 more through a point with the same name. The other 68 are S23 there |
| S7 | Can an adjustment of our own be trusted? | Known examples from a textbook, against GNU Gama | Coordinates within 0.1 mm and standard deviations within 1 % | **Done 2026-12-22,** against an independent solution instead of GNU Gama (field scans PRD §8) |
| S8 | Can a scan be coloured with its photographs? | One full dome: colour its points through the camera's records, and compare the edges in brightness with those in the colour | They coincide within 1 pixel (0.02°), and a browser opens the photographs, whose Exif part is slightly out of the standard | Split in three in the field scans PRD, 2026-12-22: the browsers open them (S8b), and colouring takes under 10 s (S8c). Within 1 pixel only 26 of 44, with the shift they share taken out (S8a, not passed). The owner kept the colours (field scans PRD D31) |
| S9 | What are the records `0x5f` and `0x62`, for which the job for setting out is refused? | Export that job as JobXML on the controller, and compare | **Passed, 2026-12-21:** the line that was set out, and how far off the point was. With them allowed, Mercator reads the job within 1.1 mm of its JobXML | Done |

## 5. Phases

One pull request each. Every phase is useful without the next.

### Phase 1 — A survey and its code file, in one step (#928)

1. ✓ `libs/mercator/formats`: the name of the code file out of the `.job` (`0x36`) and the JobXML (D4): `codeFile`, the last one the job was given.
2. ✓ A code file recognised by its contents (D3, D15).
3. ✓ *Upload* and the import window take both files at once, and draw the lines, areas and symbols (D2, D5, D14, D16, D17). The import window
   takes the code file also after the survey, and names the code file the job was made with when no library knows its codes.
4. ✓ A list of points on *Upload* too, which refused it before (D18).
5. ✓ *New project from a survey*: the drawing and the code library as its members (D19).
6. ✓ The records `0x34`, `0x5f` and `0x62` allowed. A job with the first agrees with Business Center (F2), and one with the others with its JobXML (S9). All 59 jobs of the controller are read.
7. S2, once phase 1 is released: it needs the surveyor and their controller.

### Phase 2 — The scans of the survey

Planned, built and logged in its own file: [mercator_field_scans_PRD.md](mercator_field_scans_PRD.md) (findings F10 to F21, decisions D20 to D41, spikes S3 to S22, milestones M1 to
M12). In short:

1. ✓ `libs/mercator/cloud`: a reader for `.rwcx`, beside those for LAS and E57. ~~The first slab gives a rough picture of the whole at once.~~ Too thin, and not needed (D29).
2. ✓ `libs/mercator/formats`: the scans, stations, panoramas and photographs out of the `.job` (`0x8b`, `0x8e`, `0x8c`), and the stations' places (`stationPlaces`).
3. ✓ The folder `<job> Files` chosen or dropped with the `.job` (D12). The scans become one cloud of the project, each scan a part in its place (D20).
4. ✓ S8, split in three there (S8a to S8c), and the colours from the photographs (D31).
5. ✓ Phase 3 and the adjustment of phase 6, taken in (D32 to D37).

### Phase 3 — Corrections (needs Q1)

**Moved into phase 2** on 2026-12-22, when the owner answered Q1 and chose station corrections from the scans: [mercator_field_scans_PRD.md](mercator_field_scans_PRD.md) D32 to D37, M7 to M10, and built there. What follows is kept as it was planned.

1. S3 first. When it fails, this phase stops there.
2. The measurements kept with the drawing (D6), in its download of personal data, and gone with the account.
3. A window with the survey's stations, prisms, antennas and bases, in which a value can be corrected. It shows beforehand which points move, and how far.
4. Computing again, and moving the points and lines (D7, D8).

### Phase 4 — To the controller, for setting out

1. S4 first: it decides what the files look like.
2. *Export for setting out* (D9).

### Phase 5 — What was noted in the field, and a report

Investigated and planned 2026-12-22 in [mercator_field_notes_PRD.md](mercator_field_notes_PRD.md) (F22 to F33, D42 to D55, S23 to S31, M1 to M11), grilled with the owner the same day. The grill widened it: every link to a source by identity,
a JobXML as a source, every photograph and the point clouds on the server. Built in one pull request, M1 to M11: the field data in Properties and
the points window, the photographs kept with the drawing, a JobXML as a source, the point clouds on the server, and the report as a PDF.

1. S6 first.
2. Attributes, notes and the time on the point, in Properties and the points window.
3. Photographs, when the folder `<job name> Files` is given along. Where they are kept is to be decided: one job can have hundreds.
4. How far a point was off when it was set out (S9), beside the point and in the report.
5. A report as a file: the stations and how far their nails are off, the precision of GPS, what is marked and what was corrected.

### Phase 6 — Only when the surveyor asks for it

Merging points at the same place, adjusting a traverse, and LandXML. The adjustment of the stations from scans and readings, with S7, went into phase 2 ([mercator_field_scans_PRD.md](mercator_field_scans_PRD.md) D37).

## 6. Questions

| # | For | Question | Proposed |
|---|---|---|---|
| ~~Q1~~ | The owner | **Answered 2026-12-22: yes, the `.job` is kept with the drawing** (field scans PRD D32). May Mercator compute with measurements again, and keep them on the server? That takes back D33 of the surveying PRD ("Mercator computes with coordinates, not with measurements") | Yes. The reason for D33 was the work, and most of it is done (F5) |
| Q2 | The surveyor | How often do you correct a height, a station or a base in Business Center? Do you set out, and what do you send to the controller? Which reports do you hand over? | The answers can change the order of phases 3, 4 and 5 |
| ~~Q3~~ | The surveyor | ~~Can you export the job for setting out as JobXML, on the controller (S9)?~~ | Done, 2026-12-21 |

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
- **2026-12-21, later:** the owner copied everything off the controller. Four investigators took the scans, their place, the photographs and the rest apart. Checked by hand afterwards:
  - the scans, with a reader of my own that was written from the notes alone, on all 238 files;
  - their place, on 50 pairs of scans, because the investigators had one pair. The rule held;
  - the 108 points whose code differs from the JobXML: all of them are marked already;
  - the two refused jobs, of which one turned out to have Business Center's own list (F2, S1);
  - the controller's `.fxl` against the archive's (F3).
- **2026-12-21, evening:** the surveyor exported the job for setting out as JobXML on the TSC7. That named the last unknown records but `0x34` (S9). The documentation said that one job has setting out: it is four, because `0x5e` was
  known to the reader and nobody had looked at what it means.
- **2026-12-21, night: phase 1 built.** Measured:
  - **All 59 jobs of the controller are read,** with 10,176 points, 50 references and 8 points without a position. Before, 57 were, with 10,099 points: the
    two that were refused add the 76 points of S1 and the one that was set out. 48 of the 59 name their code file. A script of my own with the branch's reader
    and NGI's grids; it printed counts only.
  - **Upload of a list with its code file, in a development build on the owner's computer:** 2,000 points open in about 2 s. Drawn on the page, 10,000 points
    stood the page still for 3.7 s and 50,000 for 19 s, which grows with the number of points. In the worker (D14), 50,000 points leave pauses of 0.24 and 0.46 s
    while the file is read, and the drawing opens after 29 s. A code file given again was the library it became (D15), and a project of a survey has the
    drawing and the library (D19).
  - The made-up survey of 19 points with its made-up code file: walls, kerbs and wells drawn at once, on their layers, in the import window's colours.
