# Mercator: the scans of a survey, straight from the controller

Phase 2 of [mercator_field_data_PRD.md](mercator_field_data_PRD.md) (#928): the SX10's scans (`.rwcx`) come off the controller with their survey,
and stand in a project's 3D in their place, without Trimble Business Center. Since the grill of 2026-12-22 it also takes in the corrections (that
PRD's phase 3) and the adjustment of the stations (part of its phase 6): the scans show where a station is off. PRD and plan in one.

The numbers go on from the field data PRD's, so that a D, an F or an S says the same thing in both files. The formats are in
[mercator_trimble_files.md](mercator_trimble_files.md) §4 to §6. The clouds themselves (reading, tiles, storage, drawing) are
[mercator_point_clouds_PRD.md](mercator_point_clouds_PRD.md), built in #929.

## 0. Where it stands

- **2026-12-21: investigated and planned,** by four investigators and checks of my own (§8). **2026-12-22: grilled with the owner** (D20 to D37).
  **2026-12-22: M1 and M2 built**, the scans and the stations out of the job, and the reader of `.rwcx`; S11 and S10 passed on the real files (§8).
  **2026-12-22: M3 built**, a scan placed as a reading is and moved as a whole by a correction; S12 done, S19 passed (§8).
  **2026-12-22: M4 built**, the job and its scans found among the files of a folder; `<bs-file-upload>` takes folders since
  `@mintplayer/ng-bootstrap` 22.44.0 (MintPlayer/mintplayer-ng-bootstrap#517, #519).
  **2026-12-22: M5 built,** both windows as Spark forms with ng-spark's `spark-local-files` (D40), and the survey's cloud of its scans in its
  project; checked in the browser, which moved D22 (§8). **The owner: the app converts between coordinate systems** (D41, S22).
  **2026-12-22: M5b built,** every point of a member in another system converted through the map of its piece of 50 m where it is read; checked
  in the browser with a made-up survey in Lambert 2008 beside one in Lambert 72 (§8).
  **2026-12-22: M6 built,** S13 passed: the largest survey is a project in about 2 minutes; the room asked before the tiles is what they take
  while they are made, which was more than asked (D30, F17 corrected).
  **2026-12-22: M7 built,** S15 passed: a job holds nothing personal but its login and its properties. A job read into a drawing is kept
  with it, those two records emptied by the server; only whoever may edit the drawing sees it (D32).
  **2026-12-22: M8 built,** S20 and S3 passed: computing again gives the Upload's points to the bit, and each of the five kinds a user types
  in gives the instrument's own result. A station turns with the nails a correction moves, as the controller turned it (§8, "M8: the
  turn"). *Job corrections* (in the points' window) lists the kept job's stations and targets, and shows which points the corrections move
  and how far; the drawing doesn't change yet (M9).
  **2026-12-22: M9 built,** S18 passed in the browser for the points and their coded lines: switched off, every record is the one before the
  switch, and each switch is one undo step. The corrections are a list with checkboxes, kept in the drawing; *Apply* moves the points where
  the corrections put them, with what is tied to them; the project's 3D moves each scan with its station (§8, "M9: the switch").
  **2026-12-22: M10 built,** S16, S7 and S17 done: the scans are matched where they overlap, and the stations adjusted to them and to their
  nails in one solution; a correction is proposed with its uncertainty, only when it is beyond chance. *Compare the scans*, in *Job
  corrections*, matches the scans of the job's cloud in a worker, from its tiles in the browser (§8, "M10: the comparison").
  **2026-12-22: M11 built,** a scan coloured from its photographs, in workers before its tiles. S8b and S8c passed: the browsers open the
  photographs, and 22 million points are coloured in at most 9.3 s with 288 MB more. S8a didn't pass after every guess, and the owner kept
  the colours (D31). **M12:** the field data PRD, the clouds PRD, the surveying PRD, `mercator_plan.md` and the files document follow.
- **Branch** `feat/mercator-field-scans`, on top of phase 1 (#930).
- **What is there already:**
  - the clouds: LAS, LAZ, E57 and lists, one file or many as one cloud with parts, in the browser's own storage (clouds PRD D2, D8);
  - the survey: the stations' places, computed among the nails (`job-network.ts`), with NGI's grids for GPS;
  - phase 1: *New project from a survey…*, which takes the `.job` and its code file together.
- **What is left:** the surveyor's questions (Q5, Q6), S14 in Edge and Firefox, in S8a where the shift per station comes from and
  whether face 2 is right, in S18 a dimension that was never rebuilt, which the first switch changes (§8, "The app's tests"), and what a
  point should do that a correction leaves without a place: now it stays where it was (§8, "the check before the queue").

## 1. What was asked

- 2026-12-21, "Do you think you can write an alternative to "Trimble Business Center" to extract data from a field controller?" (#928)
- 2026-12-21, after phase 1: "start phase 2, launch a new team to further investigate, then create a new PRD/Plan file, which may include several spikes".
- Phase 2 as the field data PRD has it (§5): a reader for `.rwcx`; the scans, stations and panoramas out of the `.job`; the folder `<job> Files` chosen
  or dropped with the `.job` (D12), and the scans clouds of the project, each in its place; colours from the photographs when S8 passes.
- 2026-12-22, in the grill (§3 has each answer): "The correct solution - not the cheap or easy one"; and on a scan that doesn't fit, "Maybe we could
  add a checkbox somewhere to toggle to corrections on/off and let the 2D and 3D viewers update accordingly?"

## 2. Findings

"Measured" is counted on the surveyor's archive (59 jobs, 238 scans), anonymously. Nothing of it is in the repository.

### F10 — A `.rwcx` fits the cloud reader as a fourth kind of file

- A reader gives a `CloudPart` (`libs/mercator/cloud/src/file.ts:127`) and reads it in pieces (`readCloudPiece`, `open.ts:19`). `openCloudFile`
  knows a file by its first bytes (`open.ts:13-14`); a `.rwcx` starts with `52 57 5a f4`.
- **It splits without a table:** a point is 20 bytes of its own, and their order means nothing. A piece is any run of points inside a slab, and
  where the slabs are stands in the first 65,536 bytes. LAZ needed a chunk table (clouds PRD C3); this doesn't.
- **Measured** (a prototype in Node, one thread, four scans of 0.2 to 373 MB, the files in the disk's cache):

  | Step | Points a second |
  |---|---|
  | read into columns | 26 to 27 million |
  | sorted by cell | 14 to 16 million |
  | deflated, level 3 | 5 to 10 million |

  - The slabs' points add up to the file's number of points in all four. They follow each other and end with the file, with less than 4,096
    bytes between them. All four have 36 slabs; other scans have 35, so the reader takes the number from the head.
  - So nothing has to be decoded, as LAZ has to (0.87 million a second, clouds PRD F3). With C2's four workers, the middle survey (8 scans,
    22 million points) takes about 5 to 8 s, and the largest (31 scans, 185 million) 40 to 60 s. *An estimate:* S13 measures it.
    **S13 measured about 2 minutes** for the largest, from *Make* to the project (§8).

### F11 — A scan has its place and its brightness, and nothing else

- The brightness is 0 to 255 (stored as a u32); most scans use all 256 values. There is no colour and no class.
- So of the colours a cloud can be shown in (`view.ts:153-165`), *its own* and *brightness* both give the grey of the brightness, and *per part*
  gives each scan a colour of its own. That one suits scans.

### F12 — The first slab is too thin to show the scan at once

- The field data PRD's phase 2 said: "The first slab gives a rough picture of the whole at once."
- It holds 0.27 to 0.55 % of the points; the first two 0.8 to 1.6 %. They are spread like the whole by distance, but cover only 17.5 to 95 % of
  the 1 m cells that the scan has: every cell gets as many points, so the sparse ones get too many.
- And the whole middle survey is tiles in seconds (F10).

### F13 — Nothing reads a scan's record yet, and a station that only scans isn't read either

- `0x8b` is only allowed (`job-frames.ts:75`); nothing takes it apart. Each scan has two records with the same id, and `JobRecords.at` already
  gives the last, which counts (`mercator_trimble_files.md` §5).
- **The stations' places are computed, but not given out.** They are in `placed` (`job-network.ts:77`); only the doubts leave the reader. The
  instrument height is read by `stationDetails` (`job-total-station.ts:289`) and used for the readings (`:250`).
- **A station is only made when a reading names it** (`job-total-station.ts:127-132`). A station where the surveyor only scanned is therefore
  not in the network.
- **Measured,** with a copy of the reader that also gives out the stations (12 lines more):
  - 28 of the 59 jobs have scans: 238 scans, every file named is there, and each file has the number of points its record says;
  - 4 are deleted on the controller;
  - **237 have a place.** Two stations only scan: one stands on a nail and gets its place from it; the other is a free station without
    readings, so it has none. The files document said 236 (§5): that was with the reader as it is;
  - the stations' state: 192 confirmed, 30 near, 15 unchecked, 1 nowhere. 8 scans stand on a doubtful station;
  - the instrument heights are 1.15 to 1.90 m; 55 stations have more than one scan;
  - kinds: 89 parts, 92 full circles, 57 domes. Spacing: 163 at 0.05 m, 56 at 0.025 m, 19 at 0.0125 m.

### F14 — A scan has to be scaled as a reading is

- A scan is in true distances; Mercator's points are on the grid of Lambert 72, whose scale differs from 1 (`lambertScale`, `job-station.ts:94`;
  `placeOf` uses it for every reading, `:79-84`).
- **Measured at the 237 stations:** the scale minus 1 is −48 ppm in the middle and −14 ppm for nine in ten, so −2.4 mm on 50 m. That is as much
  as two scans differ from each other (2.1 mm, files document §5). One station has +152 ppm, which Lambert 72 shouldn't give in Belgium.
  **Explained by S12:** the job does it, not the reader. The station is unchecked and the only one of its job with a scan, and it stands at made-up
  coordinates (whole hundreds, under 10 km) in a job set to Lambert 72. That far from Belgium the projection's scale is +152 ppm, and sea level
  takes 2 off. Its readings get the same scale, as Trimble's do, so a scan placed by D21 agrees with them.
- Sea level adds −0.8 to −12 ppm (−0.1 to −1.2 mm on 100 m).
- The bend of the earth is not a scale: d²/2R is 0.8 mm at 100 m and 78 mm at 1 km. A scan reaches 995 m at the farthest.

### F15 — An E57 scan already has a place and a turn of its own

- An E57 part keeps a pose, a 3 × 4 matrix, and every point goes through it while it is read (`e57/e57.ts:197`, `:224`). The part's offset is the
  middle of its box after the pose (`:125-126`). So tiles, storage and the renderer don't know where a part came from.
- A scan is the same: x and y times the scale, the station added. Nothing has to be turned (files document §5).
- A cloud's fingerprint is made of a digest of each file (`look.ts:64-78`), from stretches of it, so 3.7 GB is known again quickly. A pose isn't in it (D23).

### F16 — The app can't take a folder yet, and every browser can

- Every place where files are dropped reads only `dataTransfer.files` (`open-cloud-dialog.component.ts:144`,
  `new-survey-project-dialog.component.ts:70`, `import-points-dialog.component.ts:324`): a dropped folder arrives as an empty file.
- **The browsers** ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/webkitdirectory)):
  - `<input type="file" webkitdirectory>` is in Chrome, Edge, Firefox and Safari. It gives the files of one folder with their paths
    (`webkitRelativePath`), and doesn't read them yet. It takes one folder, and nothing beside it.
  - A dropped folder is read through `DataTransferItem.webkitGetAsEntry()`, in all four. The `.job` and its folder can be dropped at once.
  - `showDirectoryPicker` and `getAsFileSystemHandle` are Chrome and Edge only.
- **Where the scans are:** all 238 in `<job> Files/SdeDatabase.rwi/`, beside the photographs (179 in one job) and the scan program's own files.

### F17 — The tiles fit, but the check before them asks too much

- The largest survey makes 1.0 to 1.5 GB of tiles (5.4 to 8.2 bytes a point, clouds PRD C2).
- Before it starts, the app asks for 28 bytes a point (`BYTES_A_POINT`, `clouds/point-clouds.service.ts:9`, `makeRoom` at `:198-203`): 5.2 GB.
  That number was set for LAZ, whose points are on the disk twice while tiles are made.
- **Corrected by S13: it asks too little, not too much.** The largest survey took 6,269 MiB on the disk at most while its tiles were made,
  35.5 bytes a point, and kept 902 MiB, 5.1. The 28 bytes were never LAZ's: every point of any file is a record of 20 bytes after step 1, and
  those files stay until the tiles are built; a cell with too many points is written again; then come the tiles. With 5 to 6 GB free, the
  check let the largest survey begin, and it would have run out of room near the end.
- Room per site ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)): Chrome and Edge give up
  to 60 % of the disk; Firefox the least of 10 % and 10 GiB, and up to 50 % once the user allows it.

### F18 — The photographs belong to a scan, but colouring isn't proven to the pixel

- **Which ones:** a scan (`0x8b`) has a panorama (`0x8e`, the scan's id at 1), and a photograph (`0x8c`) names its panorama at 17.
  229 of the 235 panoramas belong to a scan; **9 of the 238 scans have no photographs.** Each panorama's own count equals its photographs.

  | Panorama | Photographs (panoramas) |
  |---|---|
  | full dome | 40 (51), 14 (1), 8 (1) |
  | full circle | 24 (65), 32 (22), 8 (5), 16 (1) |
  | part | 1 to 33 |

  The files document said 24 for a circle and 1 to 12 for a part (§6): fixed there.
- **Tried on one full dome** (2.34 million points at 0.05 m, 40 photographs, one camera record for all of them):
  - 99.64 % of the points fall in a photograph; 41 % in two, 32 % in three or more.
  - **Only one order of turns fits:** the camera's rotation vector first, then the telescope's, both as they are stored. Brightness of the
    points against that of the pictures: 0.35 alike, against 0.10 or less for the seven other orders and signs.
  - **Not to the pixel:** at 0.05 m, a point falls every 80 pixels, and a laser's brightness isn't a photograph's. A shift of ±10 pixels
    changes nothing. A scan at 0.0125 m (19 of the 238) is about a point a pixel (S8a).
- **Cost:** 2592 × 1944 pixels; one is decoded in 0.05 s outside a browser, and is 20 MB as a bitmap: so one at a time. A colour is 3 bytes a
  point more (`colors` in the tiles already): 555 MB for the largest survey.
- *Not tried:* whether a browser decodes these JPEGs, whose Exif part is 2 bytes too short and which have no end mark.

### F19 — A moved point already takes everything tied to it along, on two paths

- **Lines linked to a point** (LINK mode, `docs/mercator_PRD.md` §5.42: the links are xdata of the application `MERCATOR`, `link-mode.ts:11`)
  follow through the shared nodes when points are moved: `moveSharedNodes` → `followNodes` (`viewer/view.worker.ts:2834-2841`). Phase 1's
  lines from the codes are linked that way (`setLineMark`, `coded-lines.ts:35`; at most 400 linked vertices a line, `:70`).
- **The rest follows in `withAssociates`** (`view.worker.ts:1361-1373`), which every edit passes through: wires and junctions (PCB PRD §5.5 C4),
  dimensions (annotation PRD D6, D28), a view's north arrow and scale bar, and associative hatches (styles PRD D35). All in the same command,
  so one undo step.
- What is not linked (a line drawn with LINK mode off, a text beside a point) stays where it is when a point is dragged.

### F20 — Keeping the jobs costs next to nothing

- The 59 jobs are 3 kB to 670 kB, 44 kB in the middle, 4.8 MB together. A user has 500 MB.
- Mercator already reads every reading again from them: the stations among the nails, the scale, sea level and the bend of the earth with the
  job's own refraction (`placeOf`, `job-station.ts:79-91`; the refraction is read at `job-total-station.ts:307`).

### F21 — The overview of a cloud of many scans is mostly its first scans

- **Measured in S19** (§8): 31 made-up scans of the same hall, all alike, as one cloud. In the 9 tiles of the overview, the first scan has 99,831
  points, the second 57,966, and scans 20 to 31 between 251 and 4,360 each. With 70 scans, the third has 8,909 points in the overview and the 67th 233.
- **The cause:** a tile keeps one point of each of its cells, and the first point that comes wins the cell (`tiles/worker.ts:170-174` and
  `:221-225`, "a tile holds one point of each cell"). The points come file by file, so the first files take the coarse tiles.
- **What it does to phase 2:** coloured by file, the overview of a survey is the colours of its first scans. A correction that moves a later scan
  hardly shows until one zooms in, and the scans are compared by eye just there (D36, D37).

## 3. Decisions

All of them were taken with the owner in a grill on 2026-12-22, unless marked as Claude's.

| # | Decision | Why |
|---|---|---|
| D20 | **A survey's scans are one cloud, and each scan is a part of it.** A part can be hidden and keeps its name. All clouds stand in the project's one 3D window. *Takes back D12's "every scan becomes a cloud"* | Owner (Q4): "A - all point clouds should show up on the single 3D viewer". F15, clouds PRD D8. On another computer it is one folder to give again. Rejected: a cloud per scan (31 members and 31 files to ask for), a cloud per station |
| D21 | **Every point of a scan is placed exactly as a reading is,** through the same `placeOf`: its horizontal distance and azimuth from the station, the projection's scale half way along the line, sea level, the bend of the earth with the job's refraction, and a target height of 0. **Which of those the instrument already made is measured, not assumed** (S12): the bend of the earth, and the weather correction the scan's record carries (`0x8b` at 21). **S12 couldn't measure them** (§8, 2026-12-22): together they move a scan less than two scans differ. Kept as built: the scale, sea level and the bend, and the record's weather correction not applied. One scan as Business Center places it settles all three (Q6) | Owner: "The correct solution - not the cheap or easy one". F14, F20. A scan and a reading of the same wall then agree. Rejected: one scale per station in a matrix (D21 as first written), which leaves 6 mm at 300 m out in height; no correction at all (−2.4 mm on 50 m) |
| D22 | **A scan has the job's coordinate system:** Lambert 72 and Ostend heights for a job in Lambert 72. For a job in coordinates of its own, none, and no scale, as its drawing. *Claude's.* **As built in M5:** the cloud has exactly its drawing's system, through one function (`surveySystem`, `viewer/points/points-file.ts`): the one the job's projection names, else the one its points lie in, else Lambert 72, as Upload has always given a survey's drawing (D5, Q2). "None, as its drawing" was wrong: a drawing always has a system. The scale stays the job's own (none without a projection), as its readings had. Found in the browser (§8): a job without a projection gave its cloud no system and its drawing Lambert 72, and the cloud stood 64 m from its station. *Open a point cloud…* suggests the job's system too, and says where it comes from | The project places it as every cloud (`originFrom`, `placeByCoordinates` in `projects/project-coordinates.ts:68`, `:85`) |
| D23 | **The tiles hold each scan as measured** (D21). **A correction moves a scan rigidly** (a shift, a height, a turn about its station), as a matrix per part that the renderer and the picking of points apply. The fingerprint has the measured places in it, to 0.1 mm, and not the corrections. *Claude's* | A correction moves a station by centimetres: the scale changes by less than 0.001 mm over that. So switching a correction is at once in 3D, instead of 40 to 60 s of new tiles. The same scans placed by another job are another cloud |
| D24 | **`libs/mercator/formats` gives out the scans** (`0x8b`: file, station, kind, points, spacing, deleted, the weather correction) **and the stations,** also those that only scan: place, state, doubt, instrument height. *Claude's* | F13 |
| D25 | **A scan stands where its station puts it, and is measured against the scans it overlaps.** Its misfit and how certain that is are named. A scan is never moved on its own: what is off is its station, and that is corrected (D35, D37). Left out and named: a deleted scan (4) and one whose station has no place (1). **As built (M10):** *Compare the scans* names each overlap with what is left of it in plan and in height after the adjustment, its test, and whether it was kept, left out, or left out as a conflict; and the ties to the nails that were left out. A scan whose station the job puts nowhere is named and not compared | Owner (grill question 5): C, the station corrected, "Maybe we could add a checkbox somewhere to toggle the corrections on/off". Moving the scan alone would hide the fault: the station's points stay off |
| D26 | **The scans are the files the job names,** found by their path below `<job> Files`. Nothing else in the folder is read, except a scan's photographs for its colours. *Claude's* | F13: every file named is there. The folder also holds hundreds of photographs and the scan program's own files (F16) |
| D27 | **The folder comes in through `<bs-file-upload>`,** which gets folders: a dropped folder read through `webkitGetAsEntry`, a `directory` choice (`webkitdirectory`), every file with its path, and a filter for what it lists. Three ways: the `.job` dropped with its folder, the project's folder dropped, or chosen. A folder with several jobs asks which one. Only what Blink, WebKit and Gecko all have | Owner: "Can we use the <bs-file-upload> component for this?", then A. The component reads `dataTransfer.files` only (`@mintplayer/ui-core/file-upload` 1.23.0, `index.mjs:105`, `:113`), so the feature is asked for in its own repository: MintPlayer/mintplayer-ng-bootstrap#517. Rejected: `showDirectoryPicker`, Blink only (caniuse) |
| D28 | **Where:** *New project from a survey…* makes the drawing, the code library and the survey's cloud. A project's *Open a point cloud…* takes a `.job` with its folder too. *Upload* on *My drawings* makes the drawing, and says that the scans go into a project. **A cloud that fails doesn't undo the project:** it is named, and can be made again from *Open a point cloud…* | Owner: A. A cloud is a member of a project (clouds PRD D1). Unlike phase 1's D19, the project and its drawing are worth keeping without their scans |
| D29 | **No picture from the first slab.** *Claude's* | F12: too thin, and the tiles are there in seconds |
| D30 | **The room asked before the tiles is measured for scans** (S13), not LAZ's 28 bytes a point. *Claude's.* **As built (M6):** the worker says how much room the tiles take while they are made (`roomToMake` beside the tile maker, `room` in what it saw of the files): 40 bytes a point when every file says its box, and a record of 20 more when one doesn't, because then every point is written again before anything else (`make.ts`, step 2). The window asks for that | S13: 35.5 bytes a point at most for the largest survey, half its points written twice; 40 leaves 12 %. F17's "asks too much" was wrong: 28 was too little. The case without a box is the code's arithmetic, not measured |
| D31 | **Colours from the photographs are part of phase 2. The model is made right until S8a passes:** the decentering distortion, the camera's offset, face 2 and the parallax are each measured. If S8a still fails after all of them, the owner is asked before the colours are dropped. **As built (M11):** S8a didn't pass after every guess (§8): the camera's offset is in, the decentering is left out, and face 2 is mirrored as documented, which nothing could check. **The owner kept the colours** (2026-12-22), with 26 of 44 photographs within 1 pixel once the shift they share is taken out. A larger shift does worse (§8). A photograph that can't be opened leaves its points grey | Owner: B. F18. Rejected: dropping them at the first failure; colours that are off at every edge |
| D32 | **The `.job` is kept with the drawing on the server, without its login and the job's properties** (`0x97`, `0x80`): in the account's download of personal data, gone with the drawing and with the account, and shared with whoever may edit the drawing. **Before any job is kept, S15 lists every text field of the 59 jobs.** **As built (M7):** the two records are *emptied* in place, not left out: every byte of their bodies 0 and their checksums made again (`Services/SurveyJobFile.cs`), so the job keeps its length and every other byte. The server does it, never the browser; a job whose records it can't find (another version, a record that fails its checksum) is refused (`file.job`). The job is a file of the drawing of kind `job` (`DrawingFile.KindJob`): counted in the storage, listed in "Download my data" as the drawing's other files are, deleted with the drawing and the account, and listed, read and copied only by whoever may edit the drawing (`DrawingFileService.IsEditorsOnly`). Upload on My drawings, New project from a survey and the import window keep it (`viewer/files/keep-job.ts`); the drawing stands when that fails, and its notes or the command strip say so. **Nothing more is stripped** (owner, 2026-12-22, after S15: "Nothing more"): notes and attribute values are the survey's own content, like its codes | Owner (field data Q1): A. *Takes back D33 of the surveying PRD* ("Mercator computes with coordinates, not with measurements"). F20. Field data D6. Emptying, not leaving out: what the 4 bytes between records belong to is not known, and on the 59 jobs and 436 more the reader sees the emptied job record for record as the job (§8). Nothing more: S15 |
| D33 | **A correction is stored beside the job, and never changes it.** *(2026-12-22: the job is named by its kept file's id, not its name, from the field notes PRD's D42 on.)* The points, and the stations of the network with them, are computed again from the measurements and the corrections that are on | Field data D7, now in phase 2. A surveyor must be able to show what was measured and what was changed. **As built (M8):** `OpenedJob.read(place, corrections)` in `job-points.ts`; `JobCorrections` (`job-corrections.ts`) gives each reading its corrected value where the reader takes it (the target and instrument heights, the nail's name and coordinates, the direction), so the network and every point are computed again from the same code. Without a correction the numbers are the job's own to the bit (S20). **A station turns with its nails:** the controller turned each circle to the bearing between the coordinates it had of the station's nail and of the nail of its first shot back, so a correction that moves either turns the station, and every station after it on a nail it measured, by as much as that bearing changes. The read without corrections gives each station its aim (`StationPlace.aim`: that nail's record and the bearing), and the read with them the turn (`StationPlace.turn`), to the same nail. A typed bearing back replaces the turn; a free station keeps its place and its directions (§8, "M8: the turn") |
| D34 | **Switching a correction on or off is an edit of the drawing,** built as the move that dragging those points makes: through the shared nodes, then through `withAssociates`, in one command and one undo step. The state is stored in the drawing, as LINK mode is. The 2D view, the project's 3D view with the survey's cloud, the export and everyone who opens the drawing see it. A point that was moved by hand since is named first, and the user chooses (field data D8) | Owner: "If this will properly work together with the other link mechanisms, A". F19. Rejected: a switch of the view only, which shows one state and exports the other; both states over each other, which is a comparison and not a switch. **As built (M9):** the drawing keeps its jobs' corrections in the record `MERCATOR_JOBS` of its root dictionary, as it keeps its codes (`survey-jobs.ts`, cad): for each job its file name, each correction with whether it is on, and how far each station moved from the job's own read to the corrected one, which the scans need (they were made from the stations as measured). A switch is one command (`job-switch.ts`): each point is found where the job put it (within 1 µm, its own number first, else any, since Upload renumbers), set exactly to its new place and height rather than moved by the difference, what shares its nodes follows (`moveSharedNodes`), a coded line whose corners are level again is flat again (`levelledLine`, as the drawer draws it), then `associated` and the record. A point of the job's number that isn't where the job put it was moved by hand since: it is named, and moves only when the user ticks *Move them as well* (off at first). A point on a layer that can't be edited stays and is named; one that isn't there is counted. The project's 3D: a cloud made from a job keeps the job and each part's station (`KeptCloud.scans`), and the drawings' kept shifts turn each scan about its station and shift it (`scanMoves`, D23) |
| D35 | **Two kinds of correction:** a station's shift, height or turn proposed from the scans (D37), and the ones the user types in: a prism or target height, an instrument height, a station's nail or that nail's coordinates, a bearing back. **Each kind ships only when S3 passes for it;** one that fails is left out with the reason | Owner: B. Business Center's corrections (field data F9). The machinery (D32 to D34) is the same for all of them. **As built (M8):** all five typed-in kinds passed S3 and are in. A target height is corrected for every reading of the target at once; the window offers a nail's coordinates only for a nail the job was given (typed in, or GPS), and takes a bearing back as the bearing it should have, in the drawing's angle unit, which it turns into the turn |
| D36 | **The corrections are a list, each with its own checkbox, under one checkbox that selects or deselects all,** and shows a dash when only some are on. A proposed correction keeps what it was computed with, and is marked when a correction it rested on is switched off | Owner: "B + a select/deselect all checkbox/toggle". What is shown is computed again for any choice (D33). **As built (M9):** the window's list starts from what the drawing keeps and is changed there first: what moves is shown against the drawing as it is, *Apply* makes the list the drawing's in one undo step, and *Discard the changes* goes back to what the drawing keeps. A value typed in joins the list, on; one taken off the list shows the job's own value again; an undo of a switch puts the list back with it. The mark on a proposed correction comes with the proposals (M10). **As built (M10):** a proposal added to the list keeps the corrections that were on (`KeptCorrection.basis`), and is marked while one of them is off, changed or gone; it adds to the correction its station has in the list, which it replaces |
| D37 | **The stations' corrections come from one adjustment:** every overlap between two scans and every reading to a nail in one least-squares solution, for every station's shift, height and turn, with how certain each is. Only a correction clearly larger than its uncertainty is proposed. The weights come from the instrument's own precision | Owner: "The most resilient, I guess that's B". Rejected: one scan at a time against confirmed stations, which passes a confirmed station's error on; the user choosing the reference. It brings the field data PRD's phase 6 adjustment, and S7, into this plan. **As built (M10):** a station's unknowns are its shift east, north and up and its turn about itself; a nail measured from a station moves with its correction, and a nail the job was given stays. The reader ties each station to its nails (`JobPoints.ties`): set up over one, a shot (along, across and in height), a free station's shot (`resection`, whose directions have an orientation of their own, as a direction set), and an aim (across only). The weights are the job's own (S21; the angle 1" from the sheet), the centring at least 1 mm, a taped height 2 mm, and an overlap its match's own covariance with a floor of 1 mm and 2". Baarda's data snooping leaves out the least likely observation while one lies beyond 3.29; two that only check each other are both left out, as a conflict. What is proposed is the station's own correction, less what it takes from the nail it stands on and its aim, and only when the scans and the nails fix it (under a tenth of the guess) and it is beyond chance (the plan's two parts together beyond 13.82, the height and the turn beyond 3.29 σ). It is the new correction `station`, which moves and turns everything the station measured. The overlaps, matched where the job's own stations put the scans, are moved to the corrections that are on (`movedOverlaps`) |
| D38 | **A scan's points go through the readings' own computation, made fit for a billion points.** `placeOf`'s body is `placeAlong`, which takes the direction as its sine and cosine: a scan point has its east and north, and an azimuth would cost four angles a point. `placeOf` calls it with the same operations in the same order. **The projection's scale is made linear round the station** (`linearScale`). *Claude's* | Measured 2026-12-22: the points of the 59 jobs are the same to the bit before and after (the digest of §8). The linear scale is off by less than 1.2e-9 within 300 m and 1.3e-8 within a kilometre, at four places across Belgium: 0.0004 mm and 0.013 mm on the line, where the points are kept to 0.1 mm. The projection's own scale takes twelve steps a point: minutes for the largest survey |
| D39 | **Every scan has its fair share of the coarse tiles** (F21): a cell keeps the point with the lowest of fixed pseudo-random numbers, one for each point and made from the point itself (its place and the part it is of: `rankOf`, `tiles/records.ts`), instead of the first point that comes. The same files still give the same tiles. With M5, and S13 measures what it costs. *Claude's; as built in M5, the number is made from the point and not from its place in its file:* a tile's record has no word for that, and one more would make every record, in memory and on the disk, a quarter larger | Rejected: shuffling the points before the tiles, which costs a pass over the cloud and no longer gives the same tiles twice; leaving it, which hides the later scans and their corrections in the overview |
| D40 | **The two windows are Spark forms of types that live in the browser:** *New project from a survey…* (`MercatorSurvey`: the files, the job when there are several, the name) and *Open a point cloud…* (`MercatorCloud`: the files, the name, the system, the unit), each in `<spark-client-object-form saveOn="manual">` and saved by its client actions. **Their files are drawn by a new generic renderer of ng-spark,** `spark-local-files` in `@mintplayer/ng-spark/files`: `<bs-file-upload>`, folders included, whose files stay in the browser as `{ file, path }` (`rendererOptions`: `folders`, `accept`, `listed`). What the windows say around the form (what was found, what was refused, the progress) stays theirs. **As built in M5:** the choice of a job (`Survey`, `Job`), the system and the unit are lookups whose choices the client actions give (`options`), so the server is never asked for them and has none; the unit's labels are the app's texts in each language (`SparkLanguageService.texts`). A field is shown or hidden by the actions (`showedOn`), and a hidden one is not checked. A name the files suggest yields to one the user typed (`suggest`, `local-form.ts`). A save that fails answers `{ validationErrors: [] }`: the fields stay changed, and the window says why. Only signed-in users are granted the two types: only they have projects | Owner 2026-12-22: "Check if we could use a custom-attribute-renderer that renders the file-upload component", then "yes, … you can indeed add it to the ng-spark library". The form keeps a value as it is given (`spark-client-object-form.component.ts:279-284`, `models/src/client-actions.ts:120`), so the `File`s reach `onSave`; a field is hidden by the client actions (`showedOn`, as `shape-object.ts:175` does); the labels and the texts in French and Dutch come from the model file. Spark's own file renderer uploads to the server (#700), so it doesn't fit. Rejected: the windows as they are, with `<bs-file-upload>` put in them by hand |

| D41 | **The app converts between coordinate systems** (the owner, 2026-12-22: "The web-app has to do the proper conversion inbetween coord systems"). In a project, a drawing or a cloud in another known system than the project's stands at its place, converted, and says from which system; it no longer stands beside the rest with a button that shows the project in its system. This replaces that part of the 3D views PRD's D27 ("One with another system isn't moved silently: it says so"). What is in no system at all is still placed by hand. **How (Claude's, from S22 and M5b):** the exact conversion through NGI's grid (`transformPoint` in `libs/mercator/core`, once `loadLambertGrid` has read it), fitted by least squares to one affine map per piece of 50 m (`pieceMap`, `PieceLattice`), each made when a point first falls in its piece: within 0.1 mm of the exact conversion (0.016 mm at worst over a million made-up points). Every point of a cloud's tile and every corner of a drawing's cell goes through the map of its piece where it is read, once, on the processor (`Bend` in `libs/mercator/view3d`, which `TiledCloud.put` and `DrawingSource.put` take): 71 ns a point, 4.6 ms for a tile of 65,536 points, against 4.2 µs a point for the exact conversion. A correction of a scan (D23) stays a move in the cloud's own numbers, carried through the map at its tile (near · move · near⁻¹): the map's error is the same at a point and centimetres from it, and cancels. A point that is picked or measured is on what is drawn, so within 0.1 mm too. Heights stay: both Belgian systems have Ostend heights. Until NGI's grid is read the conversion is approximate, 10 to 30 cm off, and the window says so; once it is read, what is drawn is converted again. **As first written** this was one matrix per tile and per cell, where it is drawn. M5b found that a tile is drawn together with all its parents, so a coarse tile's points stand among the fine ones close up, and that a drawing of up to 4,096 things is one cell however large it is | One map for a whole member: 1.7 mm off at 500 m, 14 mm at 2 km, 41 mm at 10 km (S22). One matrix per tile and per cell (D41 as first written): the root tile's points up to 14 mm off at 2 km among the fine ones, and a drawing's single cell as far off. A shift alone, as the "show in" button did: 6.6 mm at 100 m, 13 cm at 2 km. The exact conversion of every point: 4.2 µs a point, 60 times the map's |

## 4. Spikes

S3 and S7 come from the field data PRD, and S8 is split in three. S2 (Mercator on the controller) stays there, after the release.

| # | Question | How | Passed when |
|---|---|---|---|
| S3 | Does a correction give the instrument's own result? | Jobs that were changed on the controller afterwards (a target `0xce`, a name `0xd0`) and have a JobXML: leave that change out, and make it again as a correction. For each kind of D35 | Every point within 5 mm of the JobXML. **Passed** (§8) for all five kinds: the prism's and a reading's target height, the instrument height and the nail from real changes; the nail's coordinates and the bearing back, which no real job changed, from an error put into a copy as the controller would have recorded it (every station after it turned to the coordinates it had), and corrected. Every point the change moves comes back where the job with the change in it has it, within 10⁻⁹ m, and every one that was within 5 mm of the JobXML stays so. A renaming (`0xd0`) gives a point another name and moves nothing: no kind of D35 |
| S7 | Can our adjustment be trusted? | Known examples from a textbook, against GNU Gama | Coordinates within 0.1 mm, standard deviations within 1 %. **Done 2026-12-22** (§8), against an independent solution in numpy instead of GNU Gama, which isn't to be had here: 8 made-up networks, the corrections within 1e-13 mm and the standard deviations within 1e-12 %; 400 noisy runs bear the uncertainties out (0.85 to 1.15) |
| S8a | Does a colour land on the right point? | A scan at 0.0125 m and its photographs: a picture of the distances from the scan against the edges in the photograph, shifted ±3 pixels in steps of 0.25. Then each guess of D31 in turn | The best shift is within 1 pixel (0.022°) in at least 30 of 40 photographs. **Not passed 2026-12-22** (§8), after every guess: with the camera's offset, 18 of 44 within 1 pixel, and 26 of 44 with the shift they share taken out; 29 of 44 within 1.5. The decentering is left out, and face 2 couldn't be judged |
| S8b | Does a browser open the photographs? | The first five of a station, through `createImageBitmap` in a worker in Chrome, Edge and Firefox | Every one opens without a repair, in under 0.2 s. If not: the repair of the header, and the same again. **Passed 2026-12-22** (§8): all 15 in Chrome 159, Edge 159 and Firefox 150, in 24 to 41 ms, with the same pixels |
| S8c | How long does colouring take? | 22 million points in four workers | Under 10 s, with less than 300 MB more. **Passed 2026-12-22** (§8): 9.3 s at most, and 288 MB more |
| S10 | Does our reader read every scan? | `rwcx.ts` over all 238 | Each gives its number of points, its box, and the same sum of its values as the prototype. A made-up `.rwcx` in the tests. **Passed 2026-12-22**, point by point (§8) |
| S11 | Does the job give every scan's station? | The scans and stations out of all 59 jobs (D24) | 238 scans, 237 placed, 4 deleted, 1 without a place; the same shape from a made-up job (`job-builder.testing.ts`). **Passed 2026-12-22** (§8) |
| S12 | Do the scans stand where they should, and what did the instrument correct already? | The 50 pairs of the files document's proof, placed by D21, counted apart for near and unchecked stations. Pairs where one station sees a surface from far and the other from near. A scan's distances against readings to the same points | Half within 2.1 mm and all within 9.3 mm; a height difference that grows with the distance shows a correction made twice, and is gone. And where the +152 ppm comes from (F14). **Done 2026-12-22** (§8): half within 2.15 mm, but one pair 11.3 mm apart; the +152 ppm explained. The corrections are smaller than the scans differ, so D21 stays and Q6 settles them |
| S13 | Can the largest survey be opened? | 31 scans, 185 million points, 3.7 GB, from its folder, in Chrome | It finishes; a worker stays under 512 MB; the time and the most room used on the disk are known, and D30 asks for that |
| S14 | Does the folder arrive in every browser? | The three ways of D27, through `<bs-file-upload>`, in Chrome, Edge and Firefox | The scans are found by the job's paths, nothing else is read, and the page's memory doesn't grow with the folder |
| S15 | Is there anything personal in a job besides `0x97` and `0x80`? | Every text field of the 59 jobs, by kind of record: how many, how long, and whether it looks like a name, never the value | Every text field is accounted for. One that can hold a person's name or a login is stripped too, before D32 keeps anything. **Passed** (§8): every text is matched to a JobXML value or is a constant or bytes of numbers. Besides the login and the properties, the only texts shaped like a person's name in the 59 jobs are one job's name, the antenna's measuring method and the time zone. Notes and attribute values are free text and *could* hold one; the owner decided to keep them (D32) |
| S16 | Can two scans be matched where they overlap? | The 50 pairs of the proof, and pairs with an error put in on purpose (30 mm, 20 mm in height, 0.1°) | The misfit is the proof's (2.1 mm in the middle); the errors are found back in at least 14 of 15; the time a pair takes is known. **Done 2026-12-22** (§8): 2.10 mm as placed, 1.51 mm after the fit; the errors found back in 25 of 25 pairs within 1 mm and 0.002°; 0.3 s a pair in the middle, 0.6 s at most |
| S17 | Does the adjustment find a station that is off, and only that one? | The 28 jobs with scans, as they are and with an error put in on one station at a time | The station with the error is proposed, within its uncertainty, and no other. On the jobs as they are, the proposals are counted and each is explained. **Done 2026-12-22** (§8): of the stations the scans and the nails fix, a turn of 0.1° is proposed in 65 of 71 and found within 0.3σ in all; a shift of 30 mm is proposed in 71 of 77 and found within 3σ in 67. Another station is proposed with it in 13 of 173, each explained; 15 stations of 164 are proposed as the jobs are, each a few millimetres. Four faults were found on the way and fixed |
| S18 | Does switching a correction off give the drawing back exactly? | A made-up drawing with linked coded lines, a dimension on a point, an associative hatch bounded by a coded line, a wire, and a point moved by hand: switch a correction on, off, on, off | Off is the drawing before, record for record and byte for byte, because the places are computed from the measurements and not moved back by the difference. Each switch is one undo step. **Passed** for the points and the coded lines, in the browser on a drawing with a kept job (§8, "M9: the switch"), after two fixes: links kept their place among a line's xdata, and a dimension's block keeps its shapes' handles. The point moved by hand is proven in the specs, and the dimension once its block was built again: the block made with a dimension is not the one a rebuild makes of it, so the first switch changes it (§8, "The app's tests"). The hatch is rewritten in place, read in the code; a wire follows only in a board |
| S19 | Can the renderer move one scan of a cloud? | A cloud of 31 parts, each with its own matrix in the shader, in the project's 3D; a point picked on a moved part | The frame time doesn't change; a picked point is where it is drawn; the box of the cloud follows the moved parts. **Passed 2026-12-22** (§8), also for 70 parts |
| S20 | Does computing again without corrections give phase 1's points? | All 59 jobs: the points as Upload made them, against the points computed again from the kept job with no correction on | The same to the last bit. Otherwise switching every correction off would move points that were never corrected. **Passed** (§8): 451 jobs, 115,789 places, every one the same to the bit |
| S22 | How far is a member converted by one affine map from its exact conversion? | Lambert 72 to Lambert 2008 through NGI's grid, the only two systems Mercator knows: a lattice of 21 by 21 points over a square of 100 m, 500 m, 2 km and 10 km, at four places in Belgium; the least-squares affine map against the exact points | Known, to choose the pieces of D41. **Done 2026-12-22:** one map is at most 0.28 mm off at 100 m, 1.7 mm at 500 m, 13.7 mm at 2 km, 41 mm at 10 km. The grid is interpolated cell by cell, so it isn't smooth over large spans. A shift alone is off by a turn of 25" and a scale of 12 ppm: 6.6 mm at the edge of 100 m, 13 cm at 2 km (§8) |
| S21 | Where does a job keep the instrument's precision? | The records of the 59 jobs against their JobXML (the instrument's angle and distance precision) | Found, for each instrument in the archive. Otherwise the weights of D37 come from the instrument's sheet, named per model. **Done 2026-12-22** (§8): the distance's precision is in the job's instrument record (`0x1c`: 1 mm at byte 64, 1.5 ppm at 72, the back sight's centring error of 3 mm at 88); the angle's isn't, so it comes from the sheet of the one model in the archive, the SX10: 1" |

## 5. Plan

One pull request. Each step has its tests; the checks with real files are run here and their numbers go in the log (§8).

- [x] **M1 — The scans and stations out of the job** (`libs/mercator/formats`, D24). `0x8b` taken apart (`job-scans.ts`); the stations that only scan added to
  the network; every station given out with its place (`stationPlaces`). S11 passed. The README's row for `0x8b`; `0x8e` and `0x8c` follow with M11, which reads them.
- [x] **M2 — The reader** (`libs/mercator/cloud`): `rwcx.ts` with `openRwcx` and `readRwcx`, `CloudPart.kind` `'rwcx'`, `.rwcx` in
  `CLOUD_EXTENSIONS`. It gives a scan where the instrument saw it, in metres from its axis, as a lone file opens; M3 places it from the job (D21).
  S10 passed. A made-up `.rwcx` writer for the tests (`rwcxFile`). The open dialog's hint, which names the kinds, changes with M5.
- [x] **M3 — The places** (D21 to D23, D38): every scan point through `placeOf`; the parts' coordinate system; the measured places in the
  fingerprint; a matrix per part in the renderer and in the picking of points (`TiledCloud.move`). S12 done, S19 passed.
- [x] **M4 — The folder** (D26, D27). In `mintplayer-ng-bootstrap`: folders in `<bs-file-upload>`, [MintPlayer/mintplayer-ng-bootstrap#517](https://github.com/MintPlayer/mintplayer-ng-bootstrap/issues/517),
  released with `@mintplayer/ng-bootstrap` 22.44.0 and `@mintplayer/ui-core` 1.24.0 after #519. Here (`survey-folder.ts` in `libs/mercator/formats`):
  `jobsIn` finds the jobs among files given with their paths, with the scans of each one's folder counted for the choice; `scanFilesOf`
  gives each scan its file and its station, and the ones left out by why (D25); `isSurveyFile` says what is listed. S14 goes with M5.
- [x] **M5 — In the app** (D20, D25, D28, D40): *New project from a survey…* and *Open a point cloud…* take the folder, as Spark forms with ng-spark's
  `spark-local-files`; S14; the cloud of the survey with its
  scans as parts, each with its fair share of the coarse tiles (D39); what was left out, named; a cloud that fails keeps the project; Upload says
  where scans go. Texts in English, French and Dutch.
- [x] **M5b — The systems converted** (D41, S22): the project's 3D draws a drawing's cells and a cloud's tiles of another known system each with the
  affine map of its piece, fitted to the exact conversion through NGI's grid; the grid loaded first; picked and measured points converted exactly; the
  row of a converted member says from which system; the button that shows the project in another system goes. A test of each piece's map against the
  exact conversion, and a made-up survey in Lambert 2008 beside one in Lambert 72 in the browser. **As built:** not a map per tile and per cell
  but every point and corner through the map of its piece of 50 m, where it is read (D41 corrected); a picked point is on what is drawn, so within
  0.1 mm of the exact conversion too.
- [x] **M6 — The largest survey** (D30): S13, and the room asked before the tiles set to what it measures. **As built:** S13 passed (§8); the
  room is the worker's `roomToMake`, 40 bytes a point, or 60 when a file doesn't say its box.
- [x] **M7 — The job kept** (D32): S15 first. The job without what S15 strips, with the drawing on the server; in the download of personal data;
  gone with the drawing and the account; shared with the drawing. **As built:** see D32; the login and the properties are emptied in place.
- [x] **M8 — Computing again** (D33, D35): the network and the points from the job and the corrections; the typed-in corrections in a window with
  the survey's stations and prisms, which shows beforehand which points move and how far. S20 first, then S3 for each kind.
  *As built:* `job-corrections.ts` and the reader's corrections (formats); `job-corrections-dialog.component` and
  `job-corrections-preview.ts` in the viewer's points, opened by the command *Job corrections* and a button in the points' window. A field
  typed as the job's own value shows is no correction, so a rounded value typed again moves nothing; text that is no number is marked, and
  the correction it had stays. The corrections live in the window until M9 stores them. A station turns with the nails the corrections
  move (`job-network.ts`: `aim`, `turn`), found in the browser and proven by S3 again (§8, "M8: the turn").
- [x] **M9 — The switch** (D34, D36): the list with its checkboxes; each change an edit through the shared nodes and `withAssociates`; the scans
  of the survey's cloud moved by their matrices. S18, on a drawing with linked lines, a dimension, an associative hatch, a wire and a point moved by hand.
  *As built:* `survey-jobs.ts` (cad) keeps the corrections; `stationShifts` and `isJobCorrection` (formats); `job-switch.ts` and its
  protocol in the worker, `job-corrections-host.ts` on the page, the list and *Apply* in `job-corrections-dialog.component`; the scans' job
  and stations in `KeptCloud.scans` (cloud), moved by `scanMoves` in `project-clouds.ts`. S18 found two places that gave a drawing back
  in another order or under other handles, both fixed for every move and not only for the switch (§8, "M9: the switch").
- [x] **M10 — Matching and the adjustment** (D25, D37): the overlaps (S16), the weights (S21), the adjustment (S7, S17), the proposals with their uncertainty, and
  each scan's misfit named.
  *As built:* `least-squares.ts` and `job-adjustment.ts` (formats): the adjustment, `adjustableStations` and `movedOverlaps`; the reader's
  ties to the nails (`JobPoints.ties`), the instrument's precision and the correction `station`. `match.ts` and `scan-overlaps.ts` (cloud):
  the planes and the match, each scan's points from the tiles (`scanPoints`) and the pairs (`scanOverlaps`). In the app, `scan-match.worker`
  with `matchCloud` and `PointCloudsService.jobOverlaps`, which finds the job's cloud among the user's clouds in the browser; the window
  adjusts again from what is on in the list, with `job-corrections-scans.ts` for the proposals, the basis and the misfits.

- [x] **M11 — Colours** (D31): S8b, S8a through every guess, then the photographs of each scan, one at a time in a worker. S8c.
  *As built:* `job-photographs.ts` (formats): `readPhotographs` gives each scan its overview photographs with their camera (`0x8e`,
  `0x8c`, `0xb0`, `0xb1`), and `photographProjector` the pixel where a point falls. `scan-colors.ts` (cloud): `colorScan`, two
  passes, and `colorScans`, the scans side by side within `COLOR_ROOM`; a coloured scan names its file of colours (`coloredScan`), which
  the tiles read. In the app, the cloud worker colours in workers of its own (`cloud-colorer`) for the first 30 % of the bar, and both
  windows give a scan the files of its photographs. S8b and S8c passed; S8a didn't, and the owner kept the colours (D31).
- [x] **M12 — The documents:** the field data PRD (§0, phases 2, 3 and 6), the clouds PRD (a fifth kind of file), the surveying PRD (D33 taken
  back), `mercator_plan.md`, the files document, and this file's §0.

## 6. Questions

| # | For | Question | Proposed |
|---|---|---|---|
| ~~Q4~~ | The owner | ~~A survey's scans as one cloud with a part for each scan (D20), and not a cloud per scan (D12)?~~ | Answered 2026-12-22: one cloud (D20) |
| Q5 | The surveyor | Which corrections do you make in Business Center most often? Do you move scans there beyond what the stations give, to make them fit? | Doesn't block: D35 and D37 cover both. The answers can order M8 and M10 |
| Q6 | The surveyor | Could you export one scan of a job we have from Business Center, as a point cloud (E57 or LAS) in Lambert 72, the farther it reaches the better? | Doesn't block: S12 couldn't measure which corrections the instrument made already (D21). Business Center's places against ours settle them in one comparison: the scale grows with the distance in the plan, the weather correction is a scale of its own per scan, and the bend grows with the distance squared in the height. A shift that is the same everywhere is the station's own and is left out |

## 7. Risks

- **This is the largest pull request of the work:** phase 3 (corrections) and part of phase 6 (the adjustment) came into it (D35, D37). Each
  spike that fails leaves its part out with the reason, rather than holding the rest back half done.
- **Few jobs were changed on the controller afterwards,** so S3 may have only a handful of cases for a kind of correction. A kind without a single
  case is left out (D35).
- **A wrong weighting pulls good stations toward a bad one** (D37). S17 puts errors in on purpose to see that it doesn't.
- **The server keeps raw measurements now** (D32). S15 comes before anything is kept.
- **A scan is as good as its station.** 30 scans stand on a near station (a nail up to 10 cm off) and 15 on an unchecked one. S12 counted them
  apart: of the 32 pairs whose overlap fixes the plan, 27 are between confirmed stations, which fit with a shift of 2.3 mm in the middle; the 4 with an
  unchecked station 3.6 mm. The one pair over 9.3 mm has a near station. D37 is what corrects them.
- **Room in Firefox** on a small disk: 10 % of it, unless the user allows more. Colours add 3 bytes a point.
- **`<bs-file-upload>` lives in another repository,** so M5 waits for its release. M4's helper takes plain `File`s with their paths so that it
  doesn't.
- **Trimble can change the format.** A `.rwcx` that doesn't start as these do is refused, never guessed (D11).

## 8. Log

- **2026-12-21, night:** four investigators, each on one question: the reader and the tiles, the place of a scan, the folder in the browsers, the
  photographs. Each tried what it could on the archive and reported counts only. Checked by hand afterwards:
  - the code each report rests on (`file.ts`, `open.ts`, `view.ts`, `e57.ts`, `look.ts`, `job-network.ts`, `job-total-station.ts`,
    `job-station.ts`, the drop handlers, `point-clouds.service.ts`). Two names in a report were wrong: the scale is `lambertScale`, and the stations'
    places are at `job-network.ts:77`;
  - the photographs per panorama, with a script of my own over all 59 jobs: the counts in F18. That corrected the files document;
  - where the scans are: all 238 in a folder ending in `.rwi`.
- *Not checked by hand:* the speeds in F10 and the test on the dome in F18. They are the investigators' measurements, and S10, S13 and S8a measure them again.
- **2026-12-22: grilled with the owner,** eleven questions; the decisions are D20 to D37. Looked up for it:
  - `<bs-file-upload>` takes no folder (`@mintplayer/ui-core/file-upload` 1.23.0 reads `dataTransfer.files` and `input.files` only);
  - which browsers have what: caniuse (`input-file-directory`: Chrome 30, Edge 14, Firefox 50, Safari 11.1, Safari on iOS 18.4;
    `native-filesystem-api`: Chrome and Edge only), and TypeScript 6.0.3's DOM types, which have `webkitGetAsEntry` and `FileSystemDirectoryReader`;
  - `placeOf` already has the bend of the earth with the job's refraction (F20), which turned D21 round;
  - the two paths along which a moved point takes its followers (F19);
  - the sizes of the jobs (F20).
- **2026-12-22, M1 built.** `readScans` (`job-scans.ts`) and `stationPlaces` on a read job; a station from which only scans were made joins the network
  without shooting a nail. Tests: 8 new in `job-scans.test.ts`, the formats library 140 of 140.
  - **S11, on the 59 jobs** with the branch's reader and NGI's grids: 28 jobs with scans, none refused; 238 scans, every file named is there, none
    unreadable; 4 deleted; 237 placed, all with a height; 1 without a place (a station of another kind that only scanned). Two stations only scanned,
    one on a nail. States: 192 confirmed, 30 near, 15 unchecked, 1 nowhere; 8 scans on a doubtful station.
  - **No point moved:** master's reader and the branch's give the same 10,176 points, 50 references, 8 without a place and 22 named stations on the
    59 jobs, with the same digest over all of them.
- **2026-12-22, M2 built.** `rwcx.ts` in `libs/mercator/cloud`, a fourth kind of file beside LAS, E57 and lists. A piece is at most 65,536 points,
  because a slab of a large scan holds millions. The places are whole numbers of 0.1 mm (D23), from the instrument's axis. Tests: 5 new in
  `rwcx.test.ts`, the cloud library 56 of 56.
  - **Settled on three real scans first:** the block ids are the bytes in the file's order; the box is in millimetres, as the points are, and
    holds them; every slab's length is filled up to 4,096 bytes; a scan can have 35 slabs (F10 saw 36). No point at 0, 0, 0 and none that is no number.
  - **S10, on all 238 scans** (20.4 GB): every one opened as one part of the kind `rwcx`; 1,018,519,654 points, none lost; each scan's number as the
    prototype's; every point within the box. Compared point by point with the raw bytes, by the prototype's own layout: every place within 0.05 mm
    (the rounding to 0.1 mm), every brightness the same.
  - Three processes side by side read it in 41 s each: 8 million points a second each, with the disk read in it. The parse alone was 26 million (F10).
    How long it takes in the browser is S13's.
- **2026-12-22, M3 begun: a scan placed as a reading is** (D21, D38). `placeAlong` and `linearScale` in `job-station.ts`; `scanStation` and
  `scanPlacer` in `job-scans.ts`; `placeScan` in the cloud library, with the station in the fingerprint. The readings' points are the same as
  before to the bit (the digest over the 59 jobs again). Tests: formats 144 of 144, cloud 60 of 60.
- **2026-12-22, S12: the scans against each other, placed five ways.** The proof's pairs and raw points, each placed by the plain rule (the
  station's place plus the scan's numbers), by D21, by D21 without the bend, and by D21 with the scan's weather correction. Then the proof's own
  filters (`mine-sum.py`): a pair counts when it lies on itself after the fit (under 10 mm, over 1,500 hits); its height when the overlap fixes the
  height, its plan and turn when it fixes the plan.
  - **Points up to 60 m, 49 pairs.** Apart as placed (half, nine in ten, all): plain 2.14, 4.18 and 9.27 mm, the proof's 2.1, 4.2 and 9.3 again;
    D21 2.15, 4.43 and 11.28. The shift that fits best: plain 2.37, 5.10 and 8.70 (the proof's 2.4, 5.0 and 8.7), D21 2.43, 5.20 and 9.93.
    Height and turn are the same in every way of placing (0.95 mm and 0.009° in the middle).
  - **The one pair over 9.3 mm** has a near station (a nail up to 10 cm off), 49 m from the other, at −68 ppm. The plain rule leaves it 9.3 mm
    apart, and D21 adds the 3.3 mm by which that scale moves it over 49 m.
  - **Which rule is right, the numbers can't tell.** The shift along the line between the two stations, against the shift the scale predicts
    (0.4 to 3.3 mm), has a slope of 0.08 ± 0.52 with points up to 60 m and 0.43 ± 0.46 with points up to 150 m (24 and 25 pairs). A slope of 1
    means the scan is in true distances, as D21 has it; 0 means the instrument scaled it already. Where the scale moves a pair 1 mm or more, D21
    brings 3 closer, and 3 (5 with points up to 150 m) farther apart. The bend made 17 of 39 heights smaller: it is under 0.7 mm at 100 m.
    Stations 20 to 50 m apart gave 25 pairs, of which only 15 fix the plan, with 32 mm at nine in ten: no answer.
  - **A scan's distances against shots without a prism** from the same setup, along each shot's own line of sight, which leaves the station's
    place out (a plane through the scan's points within 25 mm of the ray, and where the ray meets it). 88 of 3,661 shots meet a clean surface; the
    rest were aimed at corners. They are 3 to 40 m away and scatter 2 mm, so the scale comes out at −2.5 ± 1.8 times the projection's: no answer
    either.
  - **Trimble's documents.** The SX10's field guide lists "Atmospheric and scale factor corrections for both survey and scan data" (Rev B, p. 3),
    which doesn't say whether the file holds them. Business Center's help on importing a point cloud (`help.fieldsystems.trimble.com/tbc/23399.htm`)
    says most terrestrial scanners make a cloud in true distances, and computes a cloud's scale factor at its station. That is D21's rule, and it
    decides where the measurements can't: **D21 stays as built.** Q6 asks the surveyor for one scan as Business Center places it.
  - **F14's +152 ppm** is the job's (F14).
- **2026-12-22, M3 finished: a scan moved as a whole** (D23). A block of points says which part each point is of (`slots`, in order, and
  `parts`); a scene part carries a move for each slot, in the block's own numbers; the point shader moves a point before it is cut and
  coloured by height, 64 parts a draw and more in turns; the picking moves the points the same way; `TiledCloud.move` sets the moves, and the
  tiles' boxes grow with them. Tests: view3d 182 of 182, cloud 61 of 61.
- **2026-12-22, S19, in the project's 3D** (Chrome, the local app). 31 made-up scans of 250,000 points (7.75 million), made by the cloud
  library's own `.rwcx` writer, opened as one cloud; every tile holds 27 or 28 of them. Each draw timed 30 to 40 times, ended by reading a pixel back:
  - **The frame time doesn't change:** 9 tiles and 0.4 million points, 6.1 ms in the middle with no scan moved and 6.1 ms with all 31 turned and
    shifted. 54 tiles and 1.96 million points, three rounds: 10.4 to 10.7 ms without moves, 10.5 to 10.9 ms with them.
  - **The moved path draws exactly what it is given:** every scan given the move that changes nothing draws the same picture to the pixel (the
    same hash of all pixels) as no move at all.
  - **A picked point is where it is drawn:** all scans lifted 2 m, and the floor in the middle of the picture is picked at +400 mm instead of
    −1,600. One scan lifted alone, with finer tiles: its floor picked at +400 where the others' was −1,600, and its wall seen above the others.
  - **The box follows:** one scan lifted 2 m takes the top of the cloud's box from 6,000 to 8,000 mm.
  - **More than 64 parts:** 70 small made-up scans, 9 of the 15 tiles drawn holding 65 to 70, so drawn in two turns. The same picture to the pixel
    with moves that change nothing. The 67th scan lifted alone: all 233 of its points in the picture are in a second turn, and they light 291
    new pixels; only moved points can, and their colour is that scan's (coloured by file). The 4th scan lifted: 4,153 new pixels, all its colour.
  - **Found on the way:** the first scans take the overview (F21, D39).
- **2026-12-22, M4 built: the job and its scans among the files of a folder** (D26, D27). `survey-folder.ts` in `libs/mercator/formats`:
  `jobsIn` takes the jobs out of files given with their paths, each with the scans below its own folder counted; `scanFilesOf` matches a job's
  scans to their files by the path the job keeps, case aside, and leaves out the deleted ones first, then those whose station has no place, then
  those whose file wasn't given; `isSurveyFile` is true for a job and a scan. `<bs-file-upload>` reads a dropped or chosen folder since
  `@mintplayer/ng-bootstrap` 22.44.0 (MintPlayer/mintplayer-ng-bootstrap#517, with #518; the four packages were published after #519 gave
  each its inputs). Its tests ran with M5's: formats 149 of 149.
- **2026-12-22, M5 built: both windows take the job's folder** (D20, D25, D28, D39, D40).
  - **ng-spark** has the renderer `spark-local-files` (`@mintplayer/ng-spark/files`, `sparkLocalFileRenderers`): `<bs-file-upload>` with folders, whose
    files stay in the browser as `{ file, path }`; `listed` gives a row only to the kinds named, and counts the rest. Its texts are in the
    library's translations, in three languages.
  - **Mercator** has the types `MercatorSurvey` and `MercatorCloud` (`"runsOn": "client"`), granted to signed-in users. Their client actions are
    `survey-object.ts` and `cloud-object.ts`. A survey's project gets its drawing, its code library and the cloud of its scans, each placed by its
    station. What is left out is named. A cloud that fails keeps the project. Upload on *My drawings* says where a job's scans go.
  - **D39 as built:** a cell keeps the point with the lowest rank (`rankOf`).
  - **Tests:** ng-spark 5,152 of 5,152; formats 149 of 149; cloud 62 of 62; the app 2,207 of 2,207. The one that failed first was a test of
    `makeOfSurvey` that knew the outcome without its two new fields. A made-up job with scans for the tests (`totalStationJob(…, scans)`).
- **2026-12-22, M5 in the browser** (Chrome, the local app). A made-up folder: a job whose station made three scans, two of them with their file,
  and two other files. *New project from a survey…* given the folder through its folder chooser:
  - **The form:** the job and both scans listed, "And 2 more files, not listed.", and the name filled in from the job.
  - **The project:** its drawing and its cloud of 6,800 points, and "Scans whose files are not among those given, so left out (1): C."
  - **Found and changed on the way:**
    - The forms had the page's layout, with a tab strip around one tab, in a narrow window where the paths broke mid-word. They now have
      Spark's `compact` layout, which is the one for a dialog, in a large window.
    - "1 scans are left out": the counted texts are now worded as the app's others are, "…, so left out (1): C".
    - **The cloud stood 64 m from its station:** the job had no projection, so the cloud got no system, while its drawing had Lambert 72. Now it
      has its drawing's system (D22 as built), and stands round its station. Seen from the top: the round wall on S1, P1 50 m east, B1 north-east.
    - The development settings allow 5 drawings and the local account had 22; the host ran with `Mercator__Quotas__MaxDrawings=100` for the check.
  - **Open a point cloud…** in that project, given the same folder: 2 files, about 6.8K points, the scan left out named, the name from the job, and
    Lambert 72 with "The job's own system, which its drawing has too."
  - **S14, Chrome:** the folder dragged from Explorer onto the window by the owner arrives as the folder chooser's does (the job, both scans,
    "And 2 more files, not listed.", the name), and makes the same project, its cloud round S1. *Open a point cloud…* then opened the job's
    scans as a second cloud, which lands exactly on the first. Edge and Firefox are still to do.
- **2026-12-22, the owner: the app converts between systems** (D41). **S22** (`transformPoint` with NGI's grid, from Lambert 72 to Lambert 2008, a
  lattice of 21 by 21 over a square at four places, against its least-squares affine map):

  | Square | 100 m | 500 m | 2 km | 10 km |
  |---|---|---|---|---|
  | One affine map, worst point | 0.28 mm | 1.7 mm | 13.7 mm | 41 mm |
  | A shift alone, at the edge | 6.6 mm | 33 mm | 13 cm | 66 cm |

  The two systems differ by a turn of 25" and a scale of 12 ppm, so a shift is not a conversion. The grid is interpolated cell by cell, so even
  one affine map per member isn't one: hence a map per tile and per cell (D41).
- **2026-12-22, M5b built: the systems converted** (D41). What changed from the plan, and why:
  - **Not a matrix per tile or per cell.** `TiledCloud` draws a tile together with all its parents, so the coarse tiles' points stand among the
    fine ones close up: the root's matrix, fitted over 2 km, would put them up to 14 mm off (S22). A drawing of up to 4,096 things is one cell
    however large it is (`DrawingSource`'s loose quadtree). So every point is converted on the processor where a tile or cell is read, once:
    `pieceMap` and `PieceLattice` in `libs/mercator/core` (a least-squares map per piece of 50 m, made when a point first falls in it), `Bend` in
    `libs/mercator/view3d`, taken by `TiledCloud.put` and `DrawingSource.put` (`bentContent` in `libs/mercator/drawing3d`).
  - **A correction of a scan stays a move in the cloud's own numbers,** carried through the map at its tile (near · move · near⁻¹, `bentMove`).
  - **Heights and normals stay;** both Belgian systems have Ostend heights.
  - **The project:** a member of another known system stands converted, with the line "lane: its coordinates are in Lambert 2008, converted into
    Lambert 72, the project's system." and, while NGI's grid can't be read, "…10 to 30 cm off" as a warning. The button that showed the project
    in another system, the row beside the rest and the server's `replaces` are gone (3D views PRD D27).
- **2026-12-22, M5b's measurements.**
  - **The cost** (a million made-up points over 3 km, in this machine's Node): the exact conversion 4.22 µs a point; through the lattice
    70.8 ns once its maps are made (90.4 ns the first time), 74 ms a million, 4.64 ms for a tile of 65,536 points. Worst error 0.016 mm, the
    tile's 32-bit positions included.
  - **The tests:** `piece-map.test.ts` (a piece of 100 m within 0.35 mm at three places, a lattice within 0.1 mm of the exact conversion over
    3 km), a cloud and a drawing in a made-up other system in `tiled-cloud.test.ts` and `drawing-source.test.ts`, and the project's in the app.
    Core 266, view3d 183, drawing3d 35, the app 2,207: all pass.
  - **Two tests timed out on the way, and the cause was mine.** `grid.test.ts` and `hbg18.test.ts` took 5,842 and 5,731 ms against their 5 s
    bound, and 531 and 152 ms alone. The new `piece-map.test.ts` decoded NGI's grid four times in the same Vitest worker; it now reads it once
    when no test has (`bd72GridLoaded`), and the same three files take 2,128 and 896 ms.
- **2026-12-22, M5b in the browser** (Chrome, the local app). The made-up survey twice: "street" in Lambert 72, and "lane" in Lambert 2008 with
  S1 and B1 the exact conversion of street's. *New project from a survey…* with street's folder, then *Open a point cloud…* with lane's (Lambert
  2008, "The job's own system…"), and lane's drawing added.
  - **The lines:** "lane: its coordinates are in Lambert 2008, converted into Lambert 72, the project's system.", once for the cloud and once for
    the drawing, neither a warning: the grid was read. No button to show the project in another system.
  - **The clouds,** seen from the top on S1 at 2.3 mm a pixel (the ground's points, 175 mm apart, 76 pixels apart): each alone, the same 183 bright
    pixels with the same centre to 0.001 pixel; 8 pixels of 400,000 differ.
  - **The drawings,** each alone at that scale: the rays of S1's symbol that run east and west are the same to the pixel, and two other strokes and
    the label differ by at most 52 of 255, one sample of the four the canvas takes a pixel, so not as a shift of the whole. The picture resolves a
    quarter of a pixel, about 0.6 mm: the drawings agree to that, and the tests hold the numbers to 0.1 mm.
  - **Made-up data, not the conversion:** making the lane project said "S1 → B1 (17 mm)". The made-up job keeps a fixed bearing, so lane's
    readings are turned by the 25" between the systems' grid norths, 17 mm at B1's 141 m; a real station in Lambert 2008 is oriented on its
    backsight in Lambert 2008. Round S1, where the scans are, it is under 0.03 mm.
- **2026-12-22, S13: the largest survey** (Chrome, the local app). The job's folder (1,007 files, 4.4 GB: the job, its 31 scans and 967
  photographs) given to *New project from a survey…*: "And 975 more files, not listed.", the job and its 31 scans listed. Every second the page
  asked `navigator.storage.estimate()`, and every 2 s the browser's processes their private memory, as C2 measured it.
  - **It finishes:** a drawing of 51 points with its code library's lines, and a cloud of 185,059,921 points in Lambert 72, in about
    **2 minutes** from *Make* (the disk stopped changing 123 s after the press). F10 estimated 40 to 60 s.
  - **Memory:** the process with the page and all its workers grew from 281 MB to 741 MB at most, so every worker together stays under 512 MB.
  - **The disk:** 6,269 MiB at most, 11 s before the end, and 902 MiB once the records were thrown away: **35.5 bytes a point while making,
    5.1 kept.** The records of step 1 alone are 3,529 MiB; the rest is the half of the points that were written again, and the tiles.
  - **So the check before the tiles asked too little** (28 bytes a point, 4,941 MiB): F17 corrected, D30 as built. It now asks what the
    worker says, 40 bytes a point, or 60 when a file doesn't say its box.
  - **Found on the way:** the first Playwright browser stopped taking any folder after a first attempt with this one (`setInputFiles` waited
    150 s for an `input` event that never came, and then even the made-up folder did; a new tab took that in 36 ms). After the browser was
    started again, the same folder came in 309 ms. Not the app's: nothing grew in memory meanwhile.
- **2026-12-22, S15: every text of a job** (scripts outside the repository, on the branch's own reader; counts, names of JobXML elements and
  skeletons only, never a value). Every text that ends in a zero, by kind of record and its place among the record's texts: 79 kinds of
  record in the 59 jobs of a whole controller, and the 436 jobs of the source files that the reader reads (of 456). The reader gives the
  bodies of `0x97` and `0x80` empty, so neither is among them.
  - **What a text is, by Trimble's own name:** 106 jobs of the source files have their JobXML beside them (in the project's `InternalData`,
    without an extension). Each text was looked up among the JobXML's values, and the elements that hold it counted. The job's name
    (`0x00` #1, `0xd0` #1) and the controller's serial (`0x00` #2, #3); notes (`0x01`, `0x33`, `0x55`); codes, point and station names,
    attribute names and values (`0x02`, `0xd1`, and names in `0x16`, `0x1b`, `0x1d`, `0x46`, `0x89`, `0x9c`, `0xd0`); the instrument's
    model, serial, firmware and user-defined name (`0x1c`, `0x58`); the GPS receiver's and antenna's types, the receiver's serial and the
    antenna's measuring method (`0x2d`); the shift grid (`0x26`), coordinate system, zone and datum (`0x57`); the code library's name and
    file (`0x36`); the correction service's mount point (`0x3b` #2, 171 of 172); map files (`0x7f`, 2 of 40); the time zone (`0x92`); the
    camera's type (`0xb1`).
  - **What matches nothing, by skeleton** (each letter `a` or `A`, each digit `9`), over the 495 jobs: one value or a few in every job,
    the software's or the instrument's (the markers `AA` of `0x24`, `0x25`, `0x27`, `0x28`; the geoid, `AAA99 (Aaaaaaa)`; the software's
    note of an upgrade in `0x33` and `0x55`; the targets' names, `Aaaaaa 9`, in `0x87`; the correction service's settings in `0x3b` #1 and
    `0x52`, one skeleton each in all 701 and one value in the 106 jobs with a JobXML). The instrument's user-defined name is its model and serial in all 3,943 records. The rest are bytes
    of numbers that read as text: a new value in nearly every record, at no fixed place, most of them of no shape of a word.
  - **Paths:** 2,018 in the 495 jobs. None passes through a user's own folder (`Users`, `Documents and Settings`); 1,939 lie under
    Trimble Data; of the others, two name a file at a drive's root and the rest are bytes of numbers that hold a backslash.
  - **Notes** (`0x01`): 340 with a text (25 in the 59 jobs, 315 in the 436), of 8 skeletons, all the software's own. None typed by a surveyor.
  - **Shaped like a person's name** (two capitalized words or more): in the 59 jobs one job's name (`0x00`, `0xd0`), the antenna's measuring
    method (`0x2d` #3, 2 values) and the time zone (`0x92`, 2 values), never in a note, a code or an attribute value. In the 436 jobs' names
    and renamings (`0xd0`), 10 texts; never in a note.
  - **Asked:** notes and attribute values are free text and *could* hold a name. Owner: "Nothing more" (D32).
- **2026-12-22, M7: emptying in place, checked on every job.** A script did what the server does (the same record starts as the reader,
  each `0x97` and `0x80` body set to 0, its CRC made again) and read the result with the branch's reader. **The 59 jobs:** 196 records
  emptied, 6,698 bytes; every job keeps its length; the reader sees the same records, ids, owners and bodies in all 59. **The 436 readable
  jobs of the source files:** 751 records, 20,236 bytes, the same. None of the two records is ever the last of a job.
- **2026-12-22, S20: computing again gives Upload's points to the bit.** A local script ran Upload's own code on every job (the reader,
  `placePoints`, `drawSurvey`, the DXF read back, the numbers through JSON as the drawing stores them), and computed the points again from the job
  as the server keeps it (M7) with no correction on. Each place compared by the bits of its east, north and height. **The 59 jobs:** 51 drawn
  (8 have no point with a place), 10,176 places, all the same. **The 456 of the source files:** 400 drawn (20 refused, 36 without a point),
  105,613 places, all the same, also the 9 renumbered points. On the way there every step keeps a double: the DXF writes JavaScript's shortest
  text that reads back as the same number (no precision is set), and the drawing's records are JSON.
- **2026-12-22, S3: a correction gives the instrument's own result.** A local script (counts only) over the jobs with their JobXML, compared by
  the record's id with the JobXML's reductions. As read, 33,104 of their 33,189 points lie within 5 mm of the JobXML. For each kind a change is
  left out of the job and made again as a correction:
  - **Real changes, found by kind of record** (all 498 readable jobs): a prism's record stored again with another height (`0x87`, 150), a
    reading given another target of another height (`0xce`, 85), a station stored again with another height (`0x1d`, 94; 1,150 of their
    1,153 readings were measured before the change, and the JobXML takes the last version for them too), or another nail's name (23).
  - **Made, as no real job changed them:** a typed-in nail of a station moved 5 cm north in a copy, and corrected by its coordinates; a
    station's circle turned 0.3 mrad in a copy, and corrected by its bearing back. Small errors, so that the stations keep their places, as on
    site. Then every station on a nail after it is turned, in the order they were set up, as the controller would have turned it: by as much
    as the bearing from its nail to the nail it was turned to changed in the copy (the script reads the copy with only that station's aim).
    A first run, a copy without those turns, was no proof: §8, "M8: the turn".
  - **With their JobXML** (106 jobs): prism heights 13 corrections in 12 jobs, 454 points moved; instrument heights 3 in 3, 92; target
    heights 41 in 3, 43; nails 4 in 3, 33; made nail coordinates 43 jobs, 13,897; made bearings back 82 jobs, 27,637 (675 stations turned
    in the copies). Of the 41,303 moved points that lie within 5 mm of the JobXML, 4,045 still do with the change left out, as the made
    errors are small; corrected, all 42,156 lie where the job with the change has them (10⁻⁹ m), and all 41,303 within 5 mm again.
  - **Every job** (498): 150, 77, 85, 40, 228 and 350 corrections, 159,602 points moved in all, every one back where the job with
    the change has it, within 10⁻⁹ m.
- **2026-12-22, M8: the turn.** In the browser, on a real job kept with a drawing (two stations, the second on a nail measured from the
  first), a bearing back turned 0.01 gon at the first station moved the second station's 20 points, 31 to 61 m away, by the same 5.9 mm:
  the second station moved with its nail, and kept its directions. The controller doesn't do that.
  - **The controller orients from coordinates.** A JobXML's `BackBearingRecord` holds the circle at the shot back
    (`Face1HorizontalCircle`) and an `OrientationCorrection`: that correction is the bearing from the station's coordinates to the back
    sight's, less the circle. 670 stations with a correction of 0 agree with it to 0.004 mrad on average (at most 0.053), the 113 others to
    0.007 mrad at the 90th percentile (at most 1.289). So the instrument's circle was turned to the coordinates the controller had, and a
    correction of either nail would have turned it. No real job changed them afterwards: the correction is 0.000 mrad up to the 99th
    percentile.
  - **Built:** the read without corrections gives each station on a nail its aim, the nail it was turned to and the bearing to it; the read
    with them turns the station by as much as the bearing to that same nail changed, and every point measured from it with it. Exactly 0
    when nothing moved, so S20 still holds (the 59 and the 456 jobs, every place the same to the bit). A typed bearing back replaces the
    turn. A free station keeps the place and the directions the instrument computed: moving its nails would need a new resection (M10).
  - **Which nail.** A name can have several: a nail typed in, measured by GPS, measured again, and the shots back to it. "The one nearest
    to where the shot lands" left 101 of 348 made copies off (0.37 mm at the median, 11.6 mm at most): a correction moves the shot, and
    another nail of the name can lie nearer then. The JobXML tells which nail the controller used: of 747 stations on a nail, 89 have
    nails that the orientation correction tells apart (the best within 0.02 mrad, the next 0.05 mrad off or more). The last point of its own
    of the name was used at 87, and the first shot back where the name has no point of its own at the other 2; the nearest at 74, the first
    at 61. That rule is built, and the nail is kept by its record from the read without corrections to the read with them.
  - **A shot back of the angles alone.** It checks nothing, so the reader skipped it, and 36 of the 696 stations whose orientation a nail
    explains had no aim: all 36 had only such a shot back. Its name now gives the aim. Over the 436 readable source jobs, 2,116 of the
    2,805 stations on a nail have an aim; the 689 others shot back to a name with no nail before them, as when a bearing was typed in.
  - **What is left:** 8 stations have nails of the name, but none explains their orientation, and 6 more aim at a name that isn't the
    JobXML's back sight; they turn with their nails all the same. With every station turned as the controller would have, the made
    bearing back comes back in all 348 copies, with NGI's grid and without (no point off).
  - **Checked in the browser** again (the same job): the same 0.01 gon turn now moves the second station's points 5 to 10 mm, more the
    further they lie.
- **2026-12-22, S21: the instrument's precision.** The 106 jobs that have a JobXML beside them: 977 instrument records (`InstrumentRecord`),
  976 of them an SX10 and one without a model, every one with `InstrumentPrecisionsSource` `FromInstrument`. The JobXML's values, the same in
  all 976: the distance 1 mm + 1.5 ppm (`EDMPrecision`, `EDMppm`), the back sight's centring error 3 mm, the instrument's own 0, and the
  angles 1.34722e-9 (`HorizontalAnglePrecision`, `VerticalAnglePrecision`).
  - **In the job:** the record `0x1c` of the same id holds the distance's two as little-endian doubles, 0.001 at byte 64 and 1.5 at byte 72, and
    the centring error, 0.003 at byte 88: in 972 of the 973 records the JobXML names. Over all 760 jobs of the archive, 5,916 of the 5,920
    instrument records hold the same three, and 4 only the centring error.
  - **The angles are not in the job:** neither the JobXML's value nor 1" in radians, degrees or gon (as a double or a float, within 0.2 %) is
    anywhere in the record. The JobXML's number is 1" only by an odd chain of units (1" in degrees, taken for seconds again, in radians: 1.3467e-9),
    so it says nothing more. **D37 takes 1" from the SX10's sheet,** and the distances' precision from the job.
- **2026-12-22, M9: the switch (S18).** In the browser, on the drawing with the kept job of M8 (20 points measured from the first station,
  4 coded 3D lines through them), with every save the editor sent recorded in the page: an instrument height typed in and applied, undone,
  done again, switched off, on and off.
  - **Each switch is one save and one undo step:** one undo took back the 20 points, their 60 labels, the 4 lines with their 18 corners and
    the record of the corrections at once.
  - **Off is the drawing before:** the 126 records of the points, labels, lines, corners and ends that the switch off wrote are the ones the
    undo of the first switch wrote back, to the byte; on a second time writes the same records as the first time, and off a second time the
    same save as the first. Besides them a switch writes only the record of the corrections (and the first one the root dictionary's entry
    for it and the drawing's head, whose handle seed the new record moves on).
  - **Found and fixed: the links went to the end of a line's xdata.** The first run gave the 4 lines back with their two xdata groups, the
    links (`MERCATOR`) and the line's mark, the other way round: `setLinks` (`snap/src/nodes.ts`) took the links out and added them
    last, on every move of a linked point, not only a switch. It now writes them where they were (a test in `nodes.test.ts`); the run
    again gave every record back.
  - **Found by reading and fixed: a dimension's block was made anew.** A dimension that follows a moved point has its block built again,
    and `replaceBlockShapes` (`worker/annotations/anonymous-blocks.ts`) erased the old shapes and made new ones under new handles: the
    same drawing, other records. A shape now keeps the handle of the one at its place when that one is of its kind (a 3D polyline, whose
    corners have handles, is still new). The drawing of the browser run has no dimension on its points: making one there needs a point
    picked on the canvas, so the dimension is in the spec only, and that spec claimed too much (§8, "The app's tests").
  - **The hatch** follows in place: `updateAssociative` makes its boundary again from the boundary's corners and `replaceCommand` writes it
    under its handle (`view.worker.ts`, `withAssociates`); not run in the browser. **A wire** follows only in a board's drawing
    (`pcbFollowersInCommand`), where no survey point is.
  - **A point moved by hand** is proven in `job-switch.spec.ts`: named, left where it is, and moved only when the user says so; a point the
    Upload numbered again is found by its place.
  - **A coded line flat again.** A height that differs makes a flat coded line 3D (`withCornerHeights`), which never made it flat again;
    switched off, the line would have stayed 3D. The switch now draws a coded line whose corners are level again flat, as the drawer does
    (`levelledLine`, `draw-codes.ts`), and `job-switch.spec.ts` proves the drawing comes back record for record.
  - **Not run in the browser: the scans of a cloud moved with their stations.** Only a cloud made from now on keeps its job and stations;
    `scanMoves` is proven in `project-clouds.spec.ts`, and the renderer's matrix per part by S19.
- **2026-12-22, S16: two scans matched.** The 50 pairs of the proof (17 jobs), each scan's 400,000 points within 1 to 60 m of its instrument,
  matched by `planesOf` and `matchScans` (`cloud/src/match.ts`).
  - **The misfit:** 2.10 mm in the middle as the job placed them (the proof's 2.1 mm), 1.51 mm after the fit. The plan is fixed in 32 pairs of
    13 jobs: those pairs move 3.12 mm in plan in the middle (their uncertainty 0.42 mm) and turn 0.0104°.
  - **Errors put in** (30 mm, 20 mm up, 0.1°) are found back in 25 of the 25 pairs whose plan is fixed: within 0.08 mm in plan and 0.0001°.
  - **Against the prototype** on the same pairs: the plan differs by 0.19 mm in the middle and the height by 0.13 mm, and both say the same of
    whether the plan is fixed (32 of 32).
  - **Time:** the planes of a scan 64 ms; a match 230 ms in the middle, 553 ms at most.
- **2026-12-22, S7: the adjustment against another.** GNU Gama isn't to be had here, so the check is an independent solution: numpy, from the
  model as D37 and `job-adjustment.ts` state it, on 8 made-up networks with noise and with 0 to 3 observations that carry an error. The
  corrections agree within 8e-14 mm, the turns within 3.4e-18 rad and the standard deviations within 5e-13 %, and the same observations are
  left out. 400 runs with noise bear the uncertainties out: the spread over the stated uncertainty is between 0.85 and 1.15 for each part.
  Rerun after S17's fixes: the same.
- **2026-12-22, S17: the stations of the 27 jobs with scans.** 164 stations, 217 scans and 86 overlaps (17 jobs have one): each scan matched
  with its three nearest scans of other stations 2 to 60 m away, one overlap per two stations, and none that lies more than 10 mm off after
  the fit. Then each station with a scan was given an error, one at a time: 30 mm in plan and 20 mm up, or 0.1°, as a `station` correction
  of the job, with its nail tie kept as the job had it.
  - **As the jobs are:** the variance factor is 0.53 in the middle and 1.87 at nine in ten. 66 observations are left out (24 overlaps, 23 shots,
    10 nail ties, 9 shots of free stations), 21 of them as conflicts. 15 stations of 164 are proposed, each by a few millimetres: 12 in
    height (4.4 mm in the middle), 4 in plan (16.5 mm), 2 in turn (0.03°). The largest, 29 mm in plan and 18 mm in height, is a station whose
    scans put it that far from its nail; its one shot is left out, 0.47 m off in height.
  - **A turn of 0.1°:** the scans and the nails fix the turn of 71 of the 81 stations; it is proposed at 65 and found within 0.3σ at every one
    of them; at the other 6 it is smaller than its uncertainty allows. 10 aren't fixed (their ties are a conflict, or they have no other).
  - **A shift of 30 mm:** fixed at 77 of 92; proposed at 71, found within 3σ at 67. Not found where a station has a single shot and a single
    overlap that agree with neither: data snooping then leaves out the overlap and the shot rather than the nail (3), the limit of what so few
    checks can tell apart. Found 4 to 6σ off at 4 (16 mm at most): one stood 29 mm from its nail as the job is, and the
    other three rest, once the nail is left out, on one shot and one or two overlaps.
  - **Another station proposed with it:** in 13 of the 173 runs. A free station whose nails the error moved is proposed in turn: the reader
    keeps a free station where the instrument put it (M8), and the adjustment is right that it has to follow. The others lie at the edge of
    chance, or in the job whose overlaps already disagree by up to 0.3 m.
  - **Four faults found and fixed on the way.** A free station's shots carried the circle's direction from before it had one (tens of degrees):
    they are turned by what they miss, and the adjustment gives them an orientation of their own (`resection`). Two observations that only
    check each other stopped the data snooping; they are left out together, as a conflict. An aim always saw its nail, so a turn of the
    station's own was never seen: it now sees the nail turned by it. And the spike's own move of the overlaps turned them the wrong way; the
    app's move (`movedOverlaps`) is in the library and tested against the adjustment, and S17 used it.
  - **Time:** matching the scans of a job takes 3.5 s in the middle.
- **2026-12-22, M10: the comparison.** *Compare the scans* asks the server for the user's clouds, takes the one in this browser that was made
  of the job (`KeptCloud.scans.job`), and matches its scans in a worker: each scan's points read from the tiles level by level, 1 to 60 m from
  the instrument, until each has 300,000 (a scan that gets more is thinned evenly to between that and twice as many), then the pairs as S17
  made them. The overlaps were found where the job itself put the scans, and are moved to the corrections that are on (`movedOverlaps`); the
  window adjusts again at every change of the list, so a proposal added disappears from the proposals. Without a cloud of the job here, the
  stations are adjusted to their nails alone, and the window says so.
  - **The tiles give the same overlaps.** On a job of 10 scans and 8 stations, the same first 800,000 points of each scan went both ways:
    straight into `scanOverlaps`, and as a cloud tiled as the app tiles it (563 tiles in 9 levels, a step of 0.1 mm) and read back by
    `scanPoints`. All 9 overlaps come back, with the same hits to 2 %. A pair whose second scan has fewer than 150,000 points agrees to
    0.000 mm; the others differ by up to 1.9 mm in plan, because `matchScans` takes every fifth of 800,000 points, and the tiles give them in
    another order.
  - **How much that is, against the σ the match states:** five disjoint fifths of each pair's second scan, matched each against the same
    planes. Over the 9 pairs, the spread is about half of σ (RMS 0.57 in plan, 0.39 in height, 0.47 in the turn); it reaches σ only at the
    pair of 2,165 hits (1.25). The σ covers which points are taken; the matcher stays as S16 and S17 checked it. Matching all of a scan's
    points instead gives five times the hits but hardly a smaller σ, which counts planes, not points, in 0.2 to 0.9 s a pair.
  - **The app's points are another sample.** With 300,000 points spread over the whole scan, instead of S17's first ones, which are a sector of
    the sweep: 7 of the 9 overlaps (the two weakest, 2,988 and 5,730 hits, keep too few), and the same 7 differ by up to 2.8 mm in plan at a
    pair of 7,990 hits: other surfaces. Neither sample is wrong; the whole scan is the one the user sees.
  - **Time,** for 8 million points in node: the tiles 23 to 26 s (the app makes them once, with the cloud); the points from the tiles 1.3 to
    3.4 s; the matching 1.6 to 1.8 s.
  - **In the browser:** on a drawing whose job has no cloud in this browser, the window says so and adjusts its two stations to their nails
    alone (σ₀ 0.84, nothing proposed, nothing left out), with no error in the console.
- **2026-12-22, S8b: the browsers open the photographs.** The first five photographs of a panorama (2592 × 1944 pixels, 0.5 to 1.0 MB each),
  as files, each opened by `createImageBitmap` in a worker, drawn on an `OffscreenCanvas` and read back: in Chrome 159 (the test browser),
  Edge 159 (headless) and Firefox 150. All 15 open without a repair, and give the same pixels in the three (a corner of 8 by 8, alike to the
  unit). Opening takes 24 to 41 ms, and 38 to 78 ms with the pixels read back. The Exif part that is 2 bytes too short and the missing end mark
  bother none of them, so nothing is repaired.
  - **Then all 101 of one job, in Chrome:** 100 open, in 48 ms in the middle and 77 at most. The one that doesn't is broken in its file: Python's
    decoder stops in it too ("broken data stream"), and its neighbours read. Over the whole archive, decoded to the last byte at an eighth of the
    size, it is the only one of the 4,817. Before, that one photograph failed the whole cloud of its job ("The source image could not be
    decoded"); now its points keep the grey of their brightness, as a point that no photograph shows does, and the cloud is made.
- **2026-12-22, S8a: where the colours land.** Two rounds, by scripts outside the repository, counts only. None of the 19 scans at 0.0125 m is a
  whole dome: each covers part of its station's view, so each was compared with every overview photograph of its station that sees it. Of 94
  that overlap, 49 photographs of 11 scans have edges enough to tell. The scan's distances are drawn through the model into the photograph's
  pixels, and their edges are compared with the photograph's own, shifted until they fit best. The first round shifted both ways at once, and
  as the edges of distance mostly stand upright, the height lay along a flat ridge (6.2 pixels of spread). The second takes the sideways shift
  from the upright edges and the height from the level ones, with a parabola through the peak; 44 of the 49 have their peak inside the window.
  - **The camera's offset is in, turned by the telescope, as the files document has it.** Without it, the photographs of one station were 4
    to 13 pixels off sideways, all to the same side; with it, 0 to 2. With the other sign, (−4.4, −4.0) pixels, and a worse fit.
  - **What is left:** a shift of (−0.6, +0.6) pixels in the middle, and a spread of 1.2 pixels each way: 18 of 44 within 1 pixel, 29 within
    1.5. With the shift they share taken out, 26 of 44 (59 %). S8a asks 30 of 40 (75 %): **not passed.** Part of it is per station, 0.3 to 1.2
    pixels: at one station 9 of 9 are within 1 pixel. A pixel is 0.022°, so 1.2 pixels is 5 mm at 10 m and 14 mm at 30 m.
  - **The decentering distortion** (0.89 pixel in the rows, 0.16 in the columns) helps at one station and hurts at the other, in every form
    tried: on the picture's plane with its two terms either way round, and as an angle. It is left out.
  - **Face 2 couldn't be judged.** No upside-down photograph overlaps a part scan enough. On a whole dome at 0.025 m, the face-1 photographs
    don't pass either (3 of 6 within 0.5 pixel, the other 3 off by 2.5 to 5.5), so its 3 face-2 ones, off by 6 to 23 pixels, tell nothing.
    The other guess, mirroring about the main point, is the same as the documented one: the main point is the picture's centre.
  - **Not known:** where the shift per station comes from (the time between the scan and the photographs, or the calibration), and face 2.
- **2026-12-22, S8c: how long colouring takes.** In Chrome, *New project from a survey…* on a copy of a real job of 8 scans and 22,227,082
  points with 101 photographs, the computer otherwise quiet. Colouring is the first 30 % of the bar: it reached 30 % at most 9.3 s after the
  bar appeared (sampled every 0.25 s), and the whole cloud was made in 41.5 s. All of Chrome's processes together held at most 288 MB more
  than when the bar appeared (2,312 MB), measured twice a second; the tiles after it peak at 379 MB more. In
  node, without opening the photographs, the two passes take 8.8 s over the 8 scans: 1.2 to 1.5 s and 0.5 to 0.6 s for each of the four
  of 4.4 to 4.8 million points. As only two of those fit the 280 MB side by side, they are coloured two at a time. An earlier run, while
  S8a's scripts ran on the same computer, took 10.2 s. The colours show in the project's 3D view: the brick of the façades, the windows, the
  green beside the road.
- **2026-12-22, the app's tests,** run once after M6 to M11 with the host stopped: 2,243 of 2,246 passed, after one spec that M9 left
    without the drawing's `jobs` (`project-coordinates.spec.ts`) no longer stopped the build. The three that failed were written while the
    host ran and never run:
  - `tool-presets.spec.ts`: *Job corrections* (M8) has its button, and the spec's list of the viewer's own commands didn't name it.
  - `job-corrections-dialog.component.spec.ts`: the made-up job gave B1 a height of 21 m, and its level shot back from S1 (20 m, the
    instrument 1.6 m, the target 1.5 m) finds it at 20.1 m. The adjustment did as it should: the nail and the shot back only check each
    other, so both were left out as a conflict. B1 is at 20.1 m now, where its shot finds it.
  - `apply-dimensions.spec.ts` (M9's fix): a dimension's block, moved away and back, is not the block it was made with. Probed with a
    line of 10 and 25 and of 20,000 and 50,000: the dimension's own record comes back, but the block a dimension is made with is not the
    one a rebuild makes of it. Its shapes write their fields in another order, and a text that doesn't fit between the lines is placed by
    the style the rebuild reads back from the block (D28 of the annotations): the text's middle went from 4,885 to 5,760 at the same
    length. From the first rebuild on it holds: 25 gives 5,775 and 10 gives 5,760 every time, and away and back is the same block, record
    for record. The spec now settles the block first. **Open:** for S18 this means that the first switch of a correction changes a
    dimension on a moved point that was never rebuilt, even when it is switched off again. Making the first block as a rebuild makes it
    is the annotations' work, not this pull request's.
- **2026-12-22, the check before the queue,** in the browser on this build, with a real job of 8 scans of 4 stations and their
  photographs, made into a project through *New project from a survey…* (39 to 46 s, its scans coloured in the 3D):
  - **Found and fixed: a cloud never named its job (since M9).** In the cloud worker the tiles' own job (`tileJob`) had the name `job`
    and hid the survey job's name, so every kept cloud stored the tiles' job where `KeptCloud.scans.job` names the job. Nothing could find
    the cloud of a job: *Compare the scans* said there was none, and the project's 3D never moved a job's scans by its corrections (D34).
    M10's browser check had only the case without a cloud. The worker passed an object where `keepCloud` takes `string | null`, and the
    dev server reported no error: the app's build doesn't type-check its web workers, and no spec runs this one. The tiles' job is
    `tiling` now; the kept cloud names the job's file. Since #933 the app's tests depend on `test-worker-types`, which type-checks
    every worker file; it fails on this mistake (TS2345).
  - **Compare the scans,** after the fix: the 8 scans read from the tiles and compared in 13.4 s, and no overlap found. Straight from the
    files in node, the same: of the pairs of stations 26 to 39 m apart, each scan with enough planes gets fewer than 2,000 points within
    12 cm of the other's planes (`matchScans`), and the others have fewer than 200 planes. This job's scans give the adjustment nothing;
    the app gives what the library gives.
  - **D34:** the free station's instrument height 1 m more, applied: its 3 points rise 1.000 m, and its scan rises in the project's 3D. A
    zoomed picture of the 3D changes in 16.4 % of its pixels; the same state pictured twice changes in none.
  - The nail of a station moved 5 m: the window says "34 points move", and Apply moves 1. The other 33 lose their place, because the
    stations measured from that nail no longer fit, and the switch moves only a point that has a place before and after
    (\`changedPoints\`, as built in M9; no decision says what a point that loses its place should do, and it stays where it was). The rows
    say which; the count names both kinds as moving. Left as it is, for the owner to decide.
  - At 390 px the window and the survey form fit, their wide tables scroll inside, and the page doesn't scroll sideways.
  - After an edit to one worker the dev server served two other workers' scripts as 404 until the host was started again: the dev
    server's own rebuild, not the app.
- **2026-12-22, the owner on S8a:** "Keep the colors" (D31), and asked whether a shift of every pixel, of 1.2 pixels for example, would raise
  the share. Counted on the 44 photographs: no shift, 18 within 1 pixel; the shift they share, (−0.6, +0.6), 26; 1.2 pixels the same way,
  23; twice the shared one (1.7 pixels), 16. The best on a grid of 0.1 pixel is (−0.5, +0.6), with 27: the shared shift itself. With each
  scan shifted by the middle of the *other* scans, so that no scan fits itself, 25. The shift of 9 of the 11 scans goes to the same side as the shared one,
  of 10 the same way in height, and of 8 both.
