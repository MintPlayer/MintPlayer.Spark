# Mercator: the scans of a survey, straight from the controller

Phase 2 of [mercator_field_data_PRD.md](mercator_field_data_PRD.md) (#928): the SX10's scans (`.rwcx`) come off the controller with their survey,
and stand in a project's 3D in their place, without Trimble Business Center. PRD and plan in one.

The numbers go on from the field data PRD's, so that a D, an F or an S says the same thing in both files. The formats are in
[mercator_trimble_files.md](mercator_trimble_files.md) §4 to §6. The clouds themselves (reading, tiles, storage, drawing) are
[mercator_point_clouds_PRD.md](mercator_point_clouds_PRD.md), built in #929.

## 0. Where it stands

- **2026-12-21: investigated and planned,** by four investigators and checks of my own (§8). Nothing is built yet.
- **Branch** `feat/mercator-field-scans`, on top of phase 1 (#930).
- **What is there already:**
  - the clouds: LAS, LAZ, E57 and lists, one file or many as one cloud with parts, in the browser's own storage (clouds PRD D2, D8);
  - the survey: the stations' places, computed among the nails (`job-network.ts`), with NGI's grids for GPS;
  - phase 1: *New project from a survey…*, which takes the `.job` and its code file together.
- **What is missing:** a reader for `.rwcx`, the scans out of the `.job`, the place of each scan, and a way to hand over the job's folder.

## 1. What was asked

- 2026-12-21, "Do you think you can write an alternative to "Trimble Business Center" to extract data from a field controller?" (#928)
- 2026-12-21, after phase 1: "start phase 2, launch a new team to further investigate, then create a new PRD/Plan file, which may include several spikes".
- Phase 2 as the field data PRD has it (§5): a reader for `.rwcx`; the scans, stations and panoramas out of the `.job`; the folder `<job> Files` chosen
  or dropped with the `.job` (D12), and the scans clouds of the project, each in its place; colours from the photographs when S8 passes.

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
    bytes between them. All four have 36 slabs.
  - So nothing has to be decoded, as LAZ has to (0.87 million a second, clouds PRD F3). With C2's four workers, the middle survey (8 scans,
    22 million points) takes about 5 to 8 s, and the largest (31 scans, 185 million) 40 to 60 s. *An estimate:* S13 measures it.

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
  as two scans differ from each other (2.1 mm, files document §5). One station has +152 ppm, which Lambert 72 shouldn't give in Belgium:
  *not explained* (S12).
- Sea level adds −0.8 to −12 ppm (−0.1 to −1.2 mm on 100 m).
- The bend of the earth is not a scale: d²/2R is 0.8 mm at 100 m and 78 mm at 1 km. A scan reaches 995 m at the farthest.

### F15 — An E57 scan already has a place and a turn of its own

- An E57 part keeps a pose, a 3 × 4 matrix, and every point goes through it while it is read (`e57/e57.ts:197`, `:224`). The part's offset is the
  middle of its box after the pose (`:125-126`). So tiles, storage and the renderer don't know where a part came from.
- A scan is the same: x and y times the scale, the station added. Nothing has to be turned (files document §5).
- A cloud's fingerprint is made of a digest of each file (`look.ts:64-78`), from stretches of it, so 3.7 GB is known again quickly. A pose isn't in it.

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

## 3. Decisions

All of them are Claude's proposals, unless the owner is named.

| # | Decision | Why |
|---|---|---|
| D20 | **A survey's scans are one cloud, and each scan is a part of it.** A part can be hidden and keeps its name. *Takes back D12's "every scan becomes a cloud"* (Q4) | F15, clouds PRD D8: many files are already one cloud with parts, and a part that can't be read is left out with the reason. On another computer it is one folder to give again. Rejected: a cloud per scan, 31 members and 31 files to ask for |
| D21 | **A scan's place is a pose from the job:** east = E + k·x, north = N + k·y, height = H + the instrument's height + z, with k the scale of the projection and of sea level at the station. The reader of `.rwcx` takes the pose as E57's does | F14, F15. The scale is as large as the noise between scans. Rejected: no scale (−2.4 mm on 50 m); the bend of the earth, which can't be in a matrix and is under 1 mm within 100 m (§7) |
| D22 | **A scan has the job's coordinate system:** Lambert 72 and Ostend heights for a job in Lambert 72. For a job in coordinates of its own, none and k = 1, as its drawing | The project places it as every cloud (`originFrom`, `placeByCoordinates` in `projects/project-coordinates.ts:68`, `:85`) |
| D23 | **The fingerprint of a survey's cloud has the poses in it,** to 0.1 mm | The same scans placed otherwise, such as after a correction (phase 3), are another cloud. Rejected: the `.job`'s digest, which changes with every point measured later |
| D24 | **`libs/mercator/formats` gives out the scans** (`0x8b`: file, station, kind, points, spacing, deleted) **and the stations,** also those that only scan: place, state, doubt, instrument height and scale | F13 |
| D25 | **Left out and named:** a deleted scan (4) and a scan whose station has no place (1). A scan on a doubtful station is placed, and named as that station's points are (phase 1) | D13, now with its numbers (F13) |
| D26 | **The scans are the files the job names,** found by their path below `<job> Files`. Nothing else in the folder is read | F13: every file named is there. The folder also has 179 photographs and the scan program's own files (F16) |
| D27 | **The folder is given in one of three ways:** dropped with its `.job`; the project's folder dropped; or the project's folder chosen. A folder with several jobs asks which one. Only what all four browsers have | F16. Rejected: `showDirectoryPicker`, Chrome and Edge only |
| D28 | **Where:** *New project from a survey…* makes the drawing, the code library and the survey's cloud. A project's *Open a point cloud…* takes a `.job` with its folder too. *Upload* on *My drawings* makes the drawing, and says that the scans go into a project | A cloud is a member of a project (clouds PRD D1). Upload has no project |
| D29 | **No picture from the first slab** | F12: too thin, and the tiles are there in seconds |
| D30 | **The room asked before the tiles is measured for scans** (S13), not LAZ's 28 bytes | F17: 5.2 GB asked for 1.5 GB of tiles |
| D31 | **Colours from the photographs only when S8a and S8b pass.** Until then: brightness, and a colour per scan. If they don't pass, the colours are out of this plan, with the reason in the log | F18 |

## 4. Spikes

S8 of the field data PRD is split in three. S2 (Mercator on the controller) stays there, after the release.

| # | Question | How | Passed when |
|---|---|---|---|
| S8a | Does a colour land on the right point? | A scan at 0.0125 m and its photographs: a picture of the distances from the scan against the edges in the photograph, shifted ±3 pixels in steps of 0.25 | The best shift is within 1 pixel (0.022°) in at least 30 of 40 photographs |
| S8b | Does a browser open the photographs? | The first five of a station, through `createImageBitmap` in a worker in Chrome, Edge and Firefox | Every one opens without a repair, in under 0.2 s |
| S8c | How long does colouring take? | 22 million points in four workers | Under 10 s, with less than 300 MB more |
| S10 | Does our reader read every scan? | `rwcx.ts` over all 238 | Each gives its number of points, its box, and the same sum of its values as the prototype. A made-up `.rwcx` in the tests |
| S11 | Does the job give every scan's station? | The scans and stations out of all 59 jobs (D24) | 238 scans, 237 placed, 4 deleted, 1 without a place; the same shape from a made-up job (`job-builder.testing.ts`) |
| S12 | Do the scans stand where they should? | The 50 pairs of the files document's proof, placed by D21 | Half within 2.1 mm and all within 9.3 mm; counted apart for near and unchecked stations. And where the +152 ppm comes from (F14) |
| S13 | Can the largest survey be opened? | 31 scans, 185 million points, 3.7 GB, from its folder, in Chrome | It finishes; a worker stays under 512 MB; the time and the most room used on the disk are known, and D30 asks for that |
| S14 | Does the folder arrive in every browser? | The three ways of D27, in Chrome, Edge and Firefox | The scans are found by the job's paths, nothing else is read, and the page's memory doesn't grow with the folder |

## 5. Plan

One pull request. Each step has its tests; the checks with real files are run here and their numbers go in the log (§8).

- [ ] **M1 — The scans and stations out of the job** (`libs/mercator/formats`, D24). `0x8b` taken apart; the stations that only scan added to the network;
  the places given out. S11. The formats README's rows for `0x8b`, `0x8e` and `0x8c`.
- [ ] **M2 — The reader** (`libs/mercator/cloud`): `rwcx.ts` with `openRwcx` and `readRwcx`, `CloudPart.kind` `'rwcx'`, `.rwcx` in
  `CLOUD_EXTENSIONS`, and a pose given from outside (D21). S10. A made-up `.rwcx` writer for the tests.
- [ ] **M3 — The poses** (D21 to D23): from a station and its scale to a part's pose, the parts' coordinate system, and the poses in the
  fingerprint. S12.
- [ ] **M4 — The folder** (D26, D27): one helper that takes dropped entries or a chosen folder and gives the `.job` and the scans it names;
  the choice of job when there are several. S14.
- [ ] **M5 — In the app** (D20, D25, D28): *New project from a survey…* and *Open a point cloud…* take the folder; the cloud of the survey with its
  scans as parts; what was left out, named; Upload says where scans go. Texts in English, French and Dutch.
- [ ] **M6 — The largest survey** (D30): S13, and the room asked before the tiles set to what it measures.
- [ ] **M7 — Colours** (D31), only when S8a and S8b pass: the photographs of each scan, one at a time in a worker. S8c.
- [ ] **M8 — The documents:** the field data PRD (§0, phase 2), the clouds PRD (a fifth kind of file), `mercator_plan.md`, and this file's §0.

## 6. Questions

| # | For | Question | Proposed |
|---|---|---|---|
| Q4 | The owner | A survey's scans as one cloud with a part for each scan (D20), and not a cloud per scan (D12)? | Yes |
| Q5 | The surveyor | Do you move scans in Business Center after the survey, so that they fit better? Do you colour them with the photographs? What do you draw from them? | The answers decide whether the controller's places are enough (D21) and how much the colours are worth (D31) |

## 7. Risks

- **The bend of the earth is left out** (D21): 0.8 mm at 100 m, 7 mm at 300 m, 78 mm at 1 km. Points that far are few in a survey of streets
  and buildings; how few isn't counted.
- **A scan is as good as its station.** 30 scans stand on a near station (a nail up to 10 cm off) and 15 on an unchecked one. S12 counts them apart.
- **Room in Firefox** on a small disk: 10 % of it, unless the user allows more.
- **The photographs** may not open in a browser (S8b); then there are no colours.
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
