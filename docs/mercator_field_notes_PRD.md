# Mercator: what the surveyor noted in the field, and a report

Phase 5 of [mercator_field_data_PRD.md](mercator_field_data_PRD.md) (#928): the attributes of a point's code, its notes, when it was measured, how
well GPS measured it, how far off it was when it was set out, and its photographs, shown on the point; and a report of the job as a file. PRD and plan
in one.

The numbers go on from phase 2's ([mercator_field_scans_PRD.md](mercator_field_scans_PRD.md)), so that a D, an F, an S or a Q says the same thing
in all three files. S6 and S9 come from the field data PRD. The formats are in [mercator_trimble_files.md](mercator_trimble_files.md); what this
phase reads of them goes there and into `libs/mercator/formats/README.md` as it is built.

## 0. Where it stands

2026-12-22: investigated and planned, by three investigators and checks of my own, and **grilled with the owner the same day.** The spikes ran the
same day (§4), and **every step of §5 is built in this pull request** (M1 to M11). S26 and S28 wait for Q8, and Q2 for a report the surveyor hands
over.

- **Almost everything phase 5 wants is in the `.job`, and can be read** (F22 to F28). S6, which phase 5 waited for, has its answer: a point's
  attributes name themselves, and Mercator's reader gives 5,930 of the 5,944 values of the archive's JobXML under the right name on the right
  point, none wrong (M1, F22).
- **A note is written whole again when it is changed** (F24): the newest record of each holds it. Reading every record as a note of its own, as M1
  first did, was found wrong by M3's comparison with the JobXML, and fixed.
- **One thing is not in it:** the fix type of a GPS point, which the archive can't show because every one of its GPS points has the same (F26).
  The job's own note was thought missing too; it is empty in every job (F24).
- **Nothing in a drawing says which job and record a point came from** (F29), and phase 2 named a job by its file's name. **The grill made every
  link one by identity** (D42): the drawing holds its sources, each point its source and record, and the corrections and the cloud of a job's scans
  the same source. No backward compatibility (D43): the data there is now may be removed.
- **The grill widened the phase:** a JobXML is a source too (D53); every photograph is kept on the server, the scans' as well (D50); the 500 MB
  limit is lifted for named accounts, with a floor of free disk for everybody (D54); and **the point clouds move to the server** (D55), which takes
  back the point clouds PRD's D2.
- **There is no report to copy** (F31): none of the 1,262 PDFs in the surveyor's archive was made by Business Center. The report is ours (D52)
  until Q2 shows one.

## 1. What was asked

Phase 5 of the field data PRD (§5):

1. S6 first.
2. Attributes, notes and the time on the point, in Properties and the points window.
3. Photographs, when the folder `<job name> Files` is given along. Where they are kept is to be decided: one job can have hundreds.
4. How far a point was off when it was set out (S9), beside the point and in the report.
5. A report as a file: the stations and how far their nails are off, the precision of GPS, what is marked and what was corrected.

The owner, 2026-12-22: "let's do it in that order, what we can actually do", after #933 (the workers' type check, pull request #934).

In the grill (§3), the owner, 2026-12-22:

- "No backward compat needed for now", and "The data currently in the development/production database collections can be removed".
- On the links: "But we already always know what 3D model/point-cloud/drawing/schema/pcb/... are linked? each drawing/projection/... should be
  linked to its source, not?" (D42).
- On the photographs: "Let's temporarily add a setting that disables the 500MB Quotum, and set it - We'll see how we'll handle the situation.
  There was also other data stored in the browser, should that also be stored on the server?" (D50, D54, D55).

## 2. Findings

### F22 — A point's attributes name themselves (S6)

Checked on the 106 jobs of the archive that have their JobXML beside them.

- **`0xd1` belongs to a point:** its owner is the point's record (`0x02`) in all 37,292 of them. The JobXML's `PointRecord` ID is that record's id
  in hexadecimal.
- **Its body, little endian:** `u8 0`, `u32` the number of codes, then per code `u8 0`, the code (text ending in 0), `u32` the number of
  attributes, then per attribute `u16` its type, its name (text ending in 0) and its value:

  | Type | Value | In the `.fxl` |
  |---|---|---|
  | 0 | `f64`; not filled in is `0x7fe1ccf385ebc8a0` | `DoubleAttribute`, `IntegerAttribute` |
  | 1 | text ending in 0 | `StringAttribute` |
  | 2 | `i16` the item's place in the list (0 is the first, -1 none), then its text ending in 0 | `ListAttribute` |
  | 8 | one byte 0: a photograph; its name is elsewhere (S25) | `PhotoAttribute` |

- **The name is in the record,** so a value is read without the code file. 11 of the 106 jobs name a `.fxl` that the archive doesn't have.
- **All 37,292 bodies are read exactly to their end** (S23). 9 give a code without the 0 before it and a second text after it; 8 of them have no
  attribute and 1 a photograph, so they hold no value.
- **Against the JobXML** (5,944 values that are filled in and are not a photograph): 5,829 read under the right name on the right point's own
  record, **0 wrong**, and 115 on a point without a `0xd1` of its own. *The first count, 5,775 with 5 names absent, had one JobXML paired with the
  wrong job (S23); the numbers here are with it paired right.*
- **Of those 115, 101 are the values of a point with the same name** that has a `0xd1`: the nearest one before it (62), else the nearest after it
  (39). The JobXML gives a point that was measured again, or a shot back to one, the attributes of the other. The 14 left are a list's word in 4
  jobs, on points that no `0xd1` covers (7 copied points, 7 whose same-named partner has none either): they show nothing.
- **A point can have more than one `0xd1`;** the last counts, as for every record (`libs/mercator/formats/README.md`).
- The field data PRD's F4 counted 5,872 values on 104 jobs; this is 106 jobs.

### F23 — The code file knows each attribute's kind, list and limits

The `.fxl`'s `Point`, `Line` and `PolygonFeatureDefinition` each hold `<Attributes>`: `ListAttribute` (with its items), `DoubleAttribute` (default,
lowest, highest, number of decimals), `IntegerAttribute`, `StringAttribute` (longest length) and `PhotoAttribute`, each with `EntryMethod`
(`Optional`, or `Required` on all 87 `IntegerAttribute`s of the archive). A record's attributes come in the code file's order in 22,743 of 22,859
codes; the other 116 have fewer than the code file. `fxl.ts` reads none of this today: it only notes that a code has attributes.

### F24 — A note hangs on what it is about; the job's own note is in the properties

- **`0x01` is the note's text itself:** ending in 0, with CRLF between lines, no header. Its owner is a point in 8,134 of the archive's 9,174
  notes; the others hang on a target, a station, a scan, an antenna, or 0: the job itself (S24).
- **The 18 bodies with bytes above 127 all hold `c3 ab`,** an `ë` in UTF-8; Windows-1252 would make it `Ã«` (S24). Mercator reads UTF-8, and
  Windows-1252 for bytes that aren't UTF-8.
- **Of the JobXML's 209 notes, 106 are one and the same text of 41 characters,** one per file, which the export writes itself. Of the 103 others,
  101 are found with the same text, 1 differs only in its spaces and 1 isn't found. **The job's own note (`JobNote`) is empty in all 106 JobXML**,
  so nothing is lost by never reading the job's properties (`0x80`, D32). The job's notes are the `0x01`s owned by 0.
- **A record's note is one text, written whole again in a new `0x01` when it is changed** (counted with M3, §8): the newest `0x01` of a record
  holds it, and the JobXML gives its lines as notes of their own. Read so, 1,225 of the 1,226 points with a note in either file agree with
  their JobXML, and 44 of the 46 jobs' own notes (which are records of their own, each one kept). Every `0x01` taken as a note of its own,
  as M1 first did, agreed on none of the 895 points whose note was changed.
- **`0xd0` of kind 2 is the job's name** (S24): record 0, owned by 0, one in each of 495 jobs, equal to the file's name in 107 of 107. Not a note.

### F25 — Every record has its time, in local time with its zone

The frame's header (`job-frames.ts`) holds an `f64` at offset 11, seconds since 1980-01-01 (not the GPS epoch of 1980-01-06), and an `i16` at
offset 19, the zone in minutes (-60 or -120; UTC is the time plus the zone). **The time of a point's record's first version equals the JobXML's
`TimeStamp` in 34,554 of 34,554 points**, to the second (M1, with the pairing of S23; the first count, 33,601 of 33,619, took the last version).
`JobFrame` gives `time` and `zone` since M1.

### F26 — GPS quality is all there, but the fix type can't be checked

The records that follow a GPS point's record, in the archive's 1,639 GPS points that have them all, against their JobXML:

| Record | At | What | Matched |
|---|---|---|---|
| `0x23` | point + 2 | precision in plan and in height (already read) | 1,664 of 1,664 |
| `0x20` | point + 3 | PDOP, GDOP, HDOP, VDOP now and when stored, RMS, the GPS week and the start and end of the observation | 1,639 of 1,639 |
| `0x21` | point + 4 | the number of satellites used | 1,639 of 1,639 |

M1's reader on all 1,831 GPS points of the paired JobXML: the DOPs and the observation's length in all; the RMS in 1,819, and the 12 others have
none in the JobXML either; the satellites in 1,806, and the 25 others have no `0x21`. The number per constellation (GPS, GLONASS, Galileo, BeiDou)
wasn't found. **The fix type can't be checked:** every GPS point of the archive's
JobXML is `NetworkFix`, so no byte can be matched with it (S26). `job-gps.ts` doesn't read it today (its `null`).

### F27 — Setting out: the differences are read, on one point

`0x5e` holds how far the point was off in north, east and height (offsets 1, 9 and 17, `f64` metres), and `0x5f` the same along and across the line
(9 and 17). On the one JobXML the surveyor exported on the controller (S9) they are exactly its `GridDeltas` and `LinearDeltas`; M1's reader gives
all five equal. The other 10 `0x5e`
of the corpus have no JobXML to check against. The 4 jobs on the controller that set out did 6 points (field data F4).

### F28 — The photographs are the scans'; a point's own is rare

- The controller's 42 `<job name> Files` folders hold 4,817 JPEGs, 4,238 MB in all (99 KB to 2.6 MB, half under 817 KB).
- **4,816 belong to scans** (named by `0x8c`, phase 2 colours the scans with them) **and 1 to a point.**
- **A point's photograph is `0xab`** (41 bytes): the point's record id as a `u16` at offset 1, the file's name from offset 5, owned by 0 (S25;
  the first reading took the owner for a `0xd0`). There are 7: 6 in the archive (3 copies each of 2 photographs, across a job's versions) and 1
  on the controller, whose file stands directly in `<job name> Files`. The JobXML's `MediaFileRecord` names the same point in 2 of 2. The point's
  attribute of type 8 doesn't tie in: none of the 7 points has one, so a point's photographs are found by their `0xab`.

### F29 — Nothing ties a point in the drawing to its record

A surveyed point is an INSERT with the attributes `Pointnumber`, `Comment` (its code) and `Z`, and its quality and marks in `SURVEY_APP` xdata
(`libs/mercator/cad/src/survey-points.ts`). Which record of the job it came from is known while the drawing is made (`JobPoints.records`) and
then dropped. The job switch (phase 2, `viewer/points/job-switch.ts`) finds a point by its place, within 1 µm, and prefers the same number; *Upload*
renumbers a number that comes twice, so a number alone doesn't find it.

### F30 — The kept job can be read when it is needed, by editors

The `.job` is a `DrawingFile` of kind `job` (D32), read back with `DrawingFilesService.download` and `openSurveyJob`, as the corrections window does
each time it opens. Only those who may edit the drawing can download it: anyone else gets 404.

### F31 — The report has a writer, and no example

- `libs/mercator/pdf`'s `PdfWriter` writes pages of text, fonts, images and bookmarks; `plotPdf` turns a sheet of the drawing into a page.
- **None of the 1,262 PDFs in the surveyor's archive was made by Business Center** or names Trimble. They are plans, forms, orders and scanned
  paper. The report's layout therefore comes from this PRD (§1, item 5) until the surveyor shows one (Q2).

### F32 — The shared server has 41 GB free

The VPS that runs Mercator also runs CodeCoverage, SeoTester and mintplayer.com: 150 GB, 104 GB used, 41 GB free (2026-12-22). Mercator's files are
attachments in RavenDB on it. One controller's photographs are 4.2 GB (F28), and sign-up is open. A full disk stopped every site on it once
(2026-11-25).

### F33 — Only the point clouds hold data in the browser alone

What Mercator keeps in the browser is caches of what the server has (drawings, bytes), the clipboard, an import that isn't finished, export folders
and display settings, **and the point clouds:** their tiles and index are only there (point clouds PRD D2), and the server has each cloud's record,
box and fingerprint. D2 left the server out only for the 500 MB limit: a cloud of 100 million points is 0.8 GB of tiles. The tiles hold the files'
whole numbers (its D3), so the source files aren't needed again once they are made.

## 3. Decisions

Grilled with the owner on 2026-12-22. "Owner" marks an answer of the owner; the others are Claude's and were not asked, because no branch hung on
them.

| # | Decision | Why |
|---|---|---|
| D42 | **Owner: every link is by identity, to the source.** The drawing holds a link to each source it was made from: the kept job's file, by its id, as `Drawing.Links` holds a `DrawingLink` to its source. Each surveyed point holds its source and its record, as `SURVEY_APP` values on its INSERT. The corrections (field scans D33) and the cloud of a job's scans (`KeptCloud.scans`) hang on the same source. A name is only shown. **A job measured further and uploaded again is a newer version of the same source** (owner: A), when every record of the kept file is in the new one unchanged (S31): the points keep their link, and corrections, field data and the scans' cloud use the newest file | Owner: "each drawing/projection/... should be linked to its source". F29; Mercator links by id everywhere else (project members, `DrawingLink.SourceId`), and phase 2's name was what let #931's cloud bug through. A name can come twice in one drawing (`keep-job.ts` keeps two files of one name when their sizes differ). The trap: a job copied on the controller and measured on in two directions looks like a newer version of the first |
| D43 | **Owner: no backward compatibility.** The job switch finds a point by its link alone; a drawing made before phase 5 has none, and its corrections no longer apply. The drawings, clouds and kept jobs now in the development and production databases may be removed | Owner: "No backward compat needed for now", "The data currently in the development/production database collections can be removed". Finding by place (phase 2) stays only to tell a point moved by hand (`handMoved`), now from where the link's record puts it |
| D44 | **Owner: field data is read from the kept source when it is shown, not copied into the drawing** | D33: the job is what was measured and stays unchanged; F30: the corrections window already reads it this way. The drawing stays as large as it is. The trap: only editors see field data (F30, D32), and a DXF or DWG sent out doesn't carry it (Q7) |
| D45 | **Owner: an attribute is read under the name its record gives,** with the code file only for how it is shown (the list's items, the number of decimals). A point without a `0xd1` of its own takes that of the nearest point before it with its name that has one, else of the nearest after it, as the JobXML does (S23) | F22, F23. 5,930 of 5,944 values then come out as Business Center has them, and none wrong; taking the last one in the file instead gives 5,876. The trap: the 14 left show nothing |
| D46 | **A point's time is when its record was first stored, shown in local time with its zone** (as "UTC+1") | F25: 34,554 of 34,554 to the second. A later version is an edit, not the measurement |
| D47 | **Notes are shown on what they hang on:** a point's on the point, a station's on the station and in the report, a scan's in the scan's row, the job's own (owner 0, S24) at the head of the report. The note the export writes itself isn't shown | F24: the job's own note is empty in every job, so leaving the job's properties unread (D32) loses nothing |
| D48 | **GPS quality shown and reported:** precision (as now), PDOP, HDOP, VDOP, RMS, the number of satellites and when the observation began and ended. The fix type stays unread | F26. A fix type without a single case to check against would be a guess |
| D49 | **Owner: the set-out differences are shown now** on the set-out point and listed in the report: north, east and height, and along and across the line when there is one. S28 checks them when a second set-out job comes as JobXML; a field that doesn't fit is taken out with the reason | F27, S9: checked on one point. The trap: on another kind of setting out (an arc, a road) a field may mean something else, and is wrong until S28 |
| D50 | **Owner: every photograph is kept on the server when the job's folder is given along,** a point's and the scans', as they come, as `DrawingFile`s of a kind of their own. A point's are shown in its field data; a scan's are there for later | Owner: "Let's temporarily add a setting that disables the 500MB Quotum, and set it - We'll see how we'll handle the situation" (D54). F28: 4,816 of the 4,817 are the scans', 4.2 GB for one controller |
| D51 | **Owner: Properties gets a section *Field data*** for a surveyed point: the code's attributes, the notes, when it was measured, GPS quality, the set-out differences and the photographs. **The points window gets a column *Measured* and a mark for a note or photograph,** and its search finds attribute values | §1, item 2. Each code has attributes of its own, so a column per attribute would make the window as wide as the code file. The trap: one attribute across many points (every tree's diameter) is compared in the report or the search, not in a column |
| D52 | **Owner: the report is a PDF in our own layout, from the kept source and the drawing,** written with `PdfWriter`: the job and its coordinate system, the stations (instrument height, the nail and how far off the known points are), the corrections that are on (D33), the GPS points with their quality, the set-out points, and per code a table of its points' attributes. Notes come with what they hang on | F31, §1 item 5. The trap: when the surveyor shows the report they hand over (Q2), it may have to change |
| D53 | **Owner: a JobXML is a source too.** It is kept with its drawing as a `.job` is, after the server has taken out what could be personal (S29, as `SurveyJobFile` empties `0x97` and `0x80`), and its field data is read from it. It can't be corrected: it holds finished coordinates | Owner: A. 55 of the archive's 126 refused jobs have a JobXML (survey upload PRD F4), and it holds the same field data. A list of points stays without field data |
| D54 | **Owner: the 500 MB limit is lifted for the accounts a setting names, and no upload may leave less than 10 GB free on the disk,** for any account | Owner: A, after F32. The setting is set on production for the owner's and the surveyor's accounts. The floor protects the other sites on the VPS. The trap: the surveyor's account must be named, and an upload can be refused when the disk runs low |
| D55 | **Owner: the point clouds move to the server, in phase 5, for every account.** The browser makes the tiles as now and uploads them (owner: A), resuming after a break as a drawing's upload does; the server stores and serves them by tile; every browser keeps what it showed as a cache. A cloud counts in its account's storage like a drawing's content, and one that doesn't fit is refused before its tiles are made, with the room it needs (owner: A) | Owner: B, "There was also other data stored in the browser, should that also be stored on the server?" F33: only the clouds hold data in the browser alone, and the point clouds PRD's D2 kept them off the server only for the limit. **Takes back that D2.** The traps: an account with the limit can't make a large cloud at all, and the uploading browser must stay open until its upload ends |

## 4. Spikes

S6 passed (F22): the 68 values and the 9 bodies it leaves are S23.

| # | Question | How | Passed when |
|---|---|---|---|
| S23 | Where do the 68 values come from that the JobXML has and the reader doesn't, and what are the 9 other bodies? | The 39 whose record holds other values first: compare the record's versions over time (F25) with the JobXML | Each kind is explained and read, or is counted as not read in the upload's summary. Doesn't hold M1 back |
| S24 | Which character set are the notes in, and what is `0xd0` of kind 2? | The 18 notes with bytes above 127: read as UTF-8 strictly, as Windows-1252 and as Latin-1, and see which gives text without a broken character; compare `0xd0` kind 2 with what the job does at that moment | A set reads all 18; kind 2 is named, or left out with the reason |
| S25 | How does a point's photograph tie in with its attribute of type 8? | The 7 `0xab` of the archive and the controller's one, with their `0xd0` and the point's `0xd1` | Each photograph of a point is found from the point, and its file in the folder |
| S26 | What is the fix type of a GPS point, and how many satellites of each system? | A JobXML of a job with points that are not `NetworkFix` (Q8) | A byte matches the JobXML's method in every point; until then D48 leaves it out |
| S27 | Does a point's field data stay right through the job switch? | A made-up job: attributes, a note and a time on a point; switch a correction on and off, renumber the point, undo | The section shows the same before and after, on the point that moved |
| S28 | Do the set-out differences fit on more than one point? | A second set-out job exported as JobXML on the controller (Q8) | Every difference within 0.1 mm of the JobXML; until then D49 shows them |
| S29 | What in a JobXML could be personal, as `0x97` and `0x80` are in a `.job`? | Every element and attribute of the 106 JobXML by name, how many, how long, and whether it looks like a name, a login or a serial: never the value (as S15 did for the jobs) | Every text is accounted for; the server takes out each one that can hold a login, a person's name or a serial before D53 keeps the file |
| S30 | How are a cloud's tiles stored and served? | A cloud of the controller's largest job: how many tiles, their sizes; one RavenDB attachment per tile against packs of tiles; the time to upload, and to show the first view on another browser | One way is chosen with its numbers: the first view on a browser without the cloud within 5 s of the one with it, and no RavenDB limit near |
| S31 | Is a job measured further always a newer version of its earlier file? | Jobs that are in the archive or on the controller at two moments: does the later one hold every record of the earlier one unchanged? And two different jobs with one name: never | The rule of D42 holds in every pair; a pair where it fails is named, and D42 changes before M4 |

**Results, 2026-12-22** (three investigators; counts only, scripts kept on this machine):

- **S23 passed.** 58 of the 68 open values came from one JobXML paired with the wrong job: all 100 of its points are in another `.job`. Paired
  right, 5,829 values are on the point's own record and 115 on points without one; 101 of those are a same-named point's, the nearest before it
  (62) or else the nearest after it (39); D45 says so now. The 14 left are a list's word in 4 jobs that no `0xd1` covers. The 9 other bodies are a
  code without its 0 and with a second text; read that way, all 37,292 reach their end, and none holds a value (F22).
- **S24 passed.** All 18 notes beyond ASCII hold `c3 ab`, an `ë` in UTF-8 (F24). `0xd0` of kind 2 is the job's name, in all 495 readable jobs,
  record 0, owned by 0; it equals the file's name in 107 of 107. Two of the three odd notes were the wrong pairing; in the right job they are
  `0x01`s owned by 0, the job. The third has a point's id, and the point holds a `0x01` with the same text.
- **S25 partly.** A point's photograph `0xab` names the point by its record id at offset 1 and is owned by 0 (F28): found from the point in 7 of
  7. The attribute of type 8 isn't the tie (none of the 7 points has one). The controller's photograph is in its `<job> Files` folder; the archive
  has no such folders, so its 6 aren't checked.
- **S29 passed.** No user, login, password, e-mail, phone or IMEI exists in a JobXML. The server empties: the controller's serial
  (`JOBFile@controllerSerialNumber`), the instrument's `Serial` and `UserDefinedName`, the receiver's and antenna's serial numbers, the NTRIP
  source's `IPAdress`, `IPPort` and `MountPoint`, the job properties' `Operator` and `Description` (empty in every file, emptied anyway), and the
  paths of `ActiveMapFiles` and `LinkedFiles` (2 of 46 hold a drive and folders), keeping the file's base name. Notes, attributes, times and media
  file names stay: they are the field data. Residual: 6 of 2,446 notes look like two capitalised words, and the job's name.
- **S30 passed, the 5 s estimated.** The controller's largest job (31 scans, 185 million points) tiles to 6,114 tiles, 937 MB, at most 2.5 MB a
  tile; levels 0 to 5 are 42 tiles, 7.2 MB. One attachment per tile (6,000 on one document, 33,000 for a billion points) and one document per tile
  are the wrong shape. **Chosen: slabs of at most 4 MB**, the tiles ordered by level, one attachment each on one document per cloud, a tile never
  across two; the index records each tile's slab and offset and goes up last. A slab is one part of the existing upload sessions (4 MB), served
  with `Range`, cached in the browser's cloud folder. A range on a RavenDB attachment reads from its start, so 4 MB bounds that. The first view
  draws within 5 s on 50 Mbit/s when it asks for levels 0 to 6 first (26 MB); not timed on a host.
- **S31 passed.** Of 276 distinct jobs (1,093 files), 42 pairs pass the rule (the state record, id 16, left out): all have the same name and a
  larger, later file, and they chain 67 jobs. **No pair of different jobs passes**: 0 of 2,029 with one name, 0 of 23,084 across templates. One
  pair misses 12 of 4,342 frames (two records rewritten, ten gone with a deletion): the rule keeps it as a source of its own, the safe direction.
  D42's rule stands.

## 5. Plan

One pull request. Each step has its tests, with made-up jobs (`job-builder.testing.ts`); the checks with real files are run here and their numbers
go in the log (§8).

- [x] **M1 — The field data out of the job** (`libs/mercator/formats`): `JobFrame` gives its time and zone; `0xd1`, `0x01`, `0x20`, `0x21`,
  `0x5e`, `0x5f` and `0xab` read; `JobPoints` gives each point's field data by its record (D45 to D49). The README's rows and
  `mercator_trimble_files.md`. Checked against the archive's JobXML with the counts of F22 to F27. *Done: `job-field.ts`, `field()` of an opened
  job, read once on demand; `job-field.test.ts`.*
- [x] **M2 — The code file's attributes** (`fxl.ts`, F23): each code's attributes with their kind, list, decimals and limits.
  *Done: `readFxlAttributes` gives each code's attributes, in the file's order, as `CodeAttribute` (list, number, whole number, text or
  photograph; required, items, default, limits, decimals, longest). `readFxl` and its fingerprint are unchanged. Checked on the shape of the
  archive's 94 code files (the names of their elements and attributes only): a list's items are `ListItems/Item`, and a list has no default.*
- [x] **M3 — A JobXML as a source** (D53): its field data read (`jobxml.ts`); S29, and the server takes out what it finds before keeping the file.
  *Done: `readJobXmlField` gives a JobXML's field data in the `.job`'s shape, by the record's hexadecimal id (a point's features, else its
  reduction's, D45; "no item" is written 65535 and read as none). `readJobXml` gives each point its record, so a JobXML's points name their
  source as a job's do, and `isJobXmlVersionOf` tells a kept one by its records (kind, id and time), never by its bytes: the server keeps it
  written anew. A JobXML and the `.job` it was written from are two sources; the corrections stay the `.job`'s (D53). The server's kind
  `jobxml` (`SurveyJobXml`) is editors-only like a job, takes no DTD, and empties S29's fields: the controller's and the instruments'
  serial numbers, the correction service's host, port and mount point, the operator and the descriptions, and every `File` but its own name.
  On the archive's 106 pairs: 0 refused; 34,554 points in both; attribute values 18,425 agreeing, 0 differing; times 34,554 of 34,554; GPS
  1,831 of 1,831 (RMS 1,819, satellites 1,806); photographs 3 of 3. The notes disagreed on every point, which found M1's reading wrong (F24).*
- [x] **M4 — Sources by identity** (D42, D43): the drawing's sources by their kept file's id; each surveyed point's source and record, when the
  drawing is made and on *Import points*; the corrections and the scans' cloud on the source; a job measured further as a newer version (S31); the
  job switch by the link alone. S27. *Done, with one change to D42's wording: the source is an id of its own (32 hexadecimal digits, made by
  the browser when it reads the job), not the kept file's id, because a newer version is another file of the same source. The kept
  `DrawingFile` carries it (`Source`, refused with 400 `file.source` when it isn't one); the drawing's kept job files are its links. Each
  point holds `source` and `record` in `SURVEY_APP`; `KeptSurveyJob.source` and `KeptCloud.scans.source` name it. `sourceOfJob` finds
  the source a job is: the same file (name and size), or a newer version of a source's newest file (`isNewerJobVersion`, S31); else a new
  one. The project page gives the open-cloud window the sources of its drawings. The job switch finds points by `source` + `record`, and
  tells a point moved by hand by its place (S27: a switched point keeps its link, `job-switch.spec.ts`). The comparison with the scans'
  cloud still reads a cloud whose tiles are in this browser (made here, or opened from the server and cached).*
- [x] **M5 — The storage limit** (D54): the setting of the accounts without a limit, and the floor of free disk for every upload. *Done:
  `Mercator:Quotas:UnlimitedStorageAccounts` (ids or e-mail addresses) and `MinFreeDiskBytes` (10 GB in the app's settings, 0 when not set);
  every storage check goes through `DrawingService.RoomRefusalAsync`, which refuses with 507 `storage.disk` a write that adds to a disk
  below the floor, and an unlimited account's meter shows what the disk leaves above it.*
- [x] **M6 — Properties** (D44, D51): the section *Field data*, read from the kept source once per drawing and kept while it is open. *Done:
  the worker's answer names the one selected point's source and record (`pointSource`); `FieldSources` reads the newest file of a source
  once per drawing (again after a job is kept), and `fieldView` turns a point's field data into the section's lines, lengths in the
  user's unit. Only an editor can download the kept job (field scans D32), so anybody else sees no section.*
- [x] **M7 — The points window** (D51): the column *Measured*, the mark for a note or photograph, the search in attribute values. *Done:
  a row carries its point's link; `PointsHost` reads each source its points name once (`FieldSources`, again after a job is kept), and the
  table sorts by the time and searches the attribute values through it. The column shows only when a point has a time, as *Precision*
  shows only when one has a quality.*
- [x] **M8 — The photographs** (D50): every photograph of the folder kept when it is given along; a point's shown in its field data. After S25.
  *Done: the folder comes along in *New project from a survey…* (the import window takes a job and its code files, no folder).
  `photographsOf` gives every JPEG or PNG below `<job> Files`, at any depth, a point's and a scan's alike; `keepPhotographs` sends each
  one the source doesn't have yet (by name and size) as a picture of the drawing under the job's source, one at a time, and stops when
  there is no room. Properties shows a point's photographs, matched by their own name in lower case (`photographKey`), as thumbnails
  that open the picture; one that wasn't given along is named.*
- [x] **M9 — The point clouds on the server** (D55): S30; the tiles uploaded as they are made, served by tile, kept as a cache; the room checked
  before the tiles are made. The point clouds PRD's D2 marked as taken back. *Done as S30's c′: the browser makes the tiles as before, then
  cuts them in slabs of at most 4 MB (by level, then place; a tile never across two, so a larger tile is a slab of its own, up to 16 MiB)
  and sends them as the parts of an upload session of kind `mercator.cloud`, the whole `KeptCloud` gzipped as the last part `index`. The
  commit checks the slab count, the bytes and that each tile lies in its slab; `PointCloud.TileBytes`, `Slabs` and `Stored` are
  `[IgnoreProperty]`, so the model is unchanged, and `Storage_ByOwner` counts `TileBytes` from the commit. `POST point-clouds/room` checks
  the room first (7.8 bytes a point, through `RoomRefusalAsync`); the index and the slabs are served to the owner with an immutable cache,
  a slab by range. A browser without the tiles reads them from the server, a whole slab once more than half of it is wanted, and keeps
  what it fetched in the cloud's OPFS folder (`remote.json`). A closed tab starts the upload again; a cloud made before this has no tiles
  on the server.*
- [x] **M10 — The report** (D52): *Report of the job…*, a PDF from the kept source and the drawing.
  *Done: the button is in Properties' *Field data*, for the selected point's job: it knows the source, where a command would have to ask
  which job, and the corrections window lists no JobXML. `reportPdf` (`@mintplayer/mercator-survey/pdf`) writes the library's `Report`, the model the
  fit report's text and HTML already share, on A4 pages in Liberation Sans, with a bookmark per table; a table too wide for the page is
  written smaller, down to 6 pt, and a text that still doesn't fit is cut with an ellipsis; a table that goes on takes its column heads
  along. The page makes the `Report` and the view worker writes it, where the plot's PDF writer is; `reportPdf` is an entry point of its own,
  outside the survey library's index, as the plot's settings are (annotation PRD D31). The production build's check refused both other ways:
  written in the page, the page's build got a second writer and two chunks of its PDF reader that nothing loads; reached through the index,
  the page's build emitted pdf-lib again, and Angular's chunk optimizer took three scripts the worker's copy imports. `jobReport` makes the
  `Report`: the job, the drawing, its system, the zone and the job's own notes at the head (D47); the
  stations with their kind, instrument height, how far their worst nail is off and their notes, read with the corrections that are on; the
  corrections that are on, worded as the corrections window words them (`correctionWhat`, `correctionValue`, now shared); every point of
  the job as the drawing has it now (the worker's `sourcePoints`); GPS and setting out a column per value; per code a table of its
  attributes, a point whose attributes came by its name (D45) marked `*`. A JobXML has no stations or corrections to show. The note a
  JobXML's export writes itself is left out by where it stands (§8).*
- [x] **M11 — The documents and the check:** the field data PRD's §0 and §5, `mercator_plan.md`, the README; the app at 1920 and 390 px in the
  browser on a real job; the app's tests. At the deploy: the setting of D54 on production, and the old data removed (D43), the way agreed then.
  *Done: the documents, and one run of the tests (the log, 2026-12-22, M11's run). In the browser, on a real job with three small scans (counts
  only): the new project was made in 13 s, points, cloud and photographs; the cloud's index and slabs come from the server, a range as 206;
  the points window shows Measured on every point and the note mark on the two with notes; Properties' Field data gives the job, the time
  with its zone and the notes, at 1920 and at 390 px without overflow; and the report came back from the worker in 0.6 s, 4 pages with a
  bookmark per table. Found there: the report kept a column no row fills (a job without photographs, a station without notes), now left out;
  and the report's button stood against the notes above it. The deploy's two steps are left for the deploy.*

## 6. Questions

| # | For | Question | Proposed |
|---|---|---|---|
| Q2 | The surveyor | (From the field data PRD, still open.) Which reports do you hand over? | Shapes the report (D52). Doesn't block: it is built from §1 until then |
| Q7 | The owner | Should a point's attributes also be written into the drawing, as attributes of its block, so that a DXF or DWG sent out carries them? | Not in phase 5: the owner chose D44 (shown from the source). A command that writes them in can follow, if the surveyor's clients want them |
| Q8 | The surveyor | Could you export, as JobXML on the controller, a job with GPS points that were not all fixed, and one more job that set out points? | Doesn't block: S26 and S28 need them; until then the fix type is left out (D48) and the set-out differences are marked as checked on one job (D49) |

## 7. Risks

- **The archive's GPS points are all alike** (F26), so the GPS quality is checked only on network fixes.
- **Setting out is checked on one point** (F27). The 4 jobs that set out are all the controller has.
- **Field data is for editors only** (F30, D44). A drawing shared to read shows none of it.
- **The disk of the shared server** (F32): photographs and clouds without a limit fill 41 GB quickly. The floor (D54) refuses uploads before the
  other sites are hurt; a larger disk or another store is the owner's decision when it is reached.
- **The phase grew in the grill** (D50, D53 to D55): the clouds on the server alone are a project of the size of the point clouds PRD. One pull
  request still (rule 8); each spike that fails leaves its part out with the reason.
- **The report has no example** (F31). Its layout may change after Q2.

## 8. Log

- **2026-12-22, investigated:** three investigators: the attributes (S6), the other field records (notes, time, photographs, setting out, GPS), and
  the app's side and the reports in the archive. Nothing of the corpus left this machine; the numbers above are counts.
- **2026-12-22, S6 checked again:** a decoder of my own, written from the layout of F22 alone on the library's frame reader, gives the same
  counts as the investigator's: 37,283 of 37,292 bodies to their end, 5,775 values matched, 0 wrong, 164 on points without a `0xd1`, 5 names
  absent. The 9 other bodies start their code without the 0 byte, and reading on as if it were there doesn't reach their end either: another shape
  (S23).
- **2026-12-22, the job's own note:** the investigator took the JobXML's 109 notes without a `0x01` for the job's note in `0x80`. Counted again: the
  `JobNote` element is empty in all 106 files, and 106 of the 109 are one text of 41 characters, one per file (F24).
- **2026-12-22, the grill:** D42 to D45 and D49 to D55 answered by the owner (§1 quotes them); D46 to D48 are Claude's and were not asked. Before
  D54 the VPS's disk was read (`df`, read-only): 41 GB free of 150 GB (F32).
- **2026-12-22, the spikes:** S23 to S25, S29 to S31 run by three investigators (§4); S26 and S28 wait for Q8, S27 is a test of M4.
- **2026-12-22, M1 checked on the archive:** the library's `field()` on the 106 pairs with S23's pairing, against their JobXML: 0 refused;
  attributes 5,930 of 5,944, 0 wrong, 14 missing (the last record of the name, anywhere in the file, gave 5,876, so D45 takes the nearest);
  times 34,554 of 34,554 with the record's first version; GPS of 1,831 points all agreeing (F26); 101 of the 103 notes (F24); 0 bodies unread.
  The set-out job's five differences equal its JobXML's (F27).
- **2026-12-22, M3 found M1's notes wrong:** comparing each point's notes in order with its JobXML (the investigator of M2 and M3), none agreed.
  In 858 points with two `0x01`s the newer held the older's text after a line of its own, and the JobXML gave only the newer's lines. Counted
  again for three readings: every `0x01` as is agreed on 330 (the points with one), the newest record's lines on 1,225 of 1,226. The job's
  own notes are not versions: every record's lines agree on 44 of 46. `readField` reads so now, and a JobXML's notes are split in lines too.
- **2026-12-22, built:** M4 to M10 in this pull request, one commit each but M4's two (the points and corrections, then the cloud) and M2 with
  M3's library and server (an investigator's, cherry-picked). M9 was built by an investigator in a worktree of its own and cherry-picked; the
  translations' one conflict was resolved by hand. Nothing was run between the steps: the build and the tests ran once, at M11.
- **2026-12-22, M11's run:** the libraries (formats 226 tests, survey 130, cad 1,014, cloud 98) and the server's touched classes (203) passed; the
  model synchronize only put `pointsImport` in its order. What it found, each fixed at its cause:
  - the report's PDF test waited on pdf.js's first load (5.7 s), which the plot's tests load before the clock starts; so does it now;
  - the app's production build refused the report written in the page, then reached through the survey index (M10, above);
  - one type error of M9's (a `.then` typed by `Uint8Array`'s overloads), and four specs of older steps whose fixtures had no `source` (M4);
  - five specs that expected what a later step changed: the points without a time sorted descending come by their number descending, as
    equal heights do (M7); the corrections window and the project made of a survey name the source and the drawing (M4, M8); a JobXML is
    kept (D53); and the room is asked for before the tiles are made, so the cloud's document is what the server refuses there (M9).
- **2026-12-22, the export's own note:** D47 leaves out the note a JobXML's export writes itself, and its text can't be named in the code.
  Counted by where it stands: it is the first `NoteRecord` of the field book, right after the job's `UnitsRecord` or
  `CoordinateSystemRecord`, in 106 of the 106 files; none of the 103 other notes stands there. `readJobXmlField` leaves it out so.
- **2026-12-22, what the pull request's checks found:** four jobs failed, each for its own cause, and none was seen in the local run, which ran
  on RavenDB and one suite at a time.
  - **A cloud's slab was not served on another store.** `PointCloudService.LengthOfAsync` listed the file store by a whole key. RavenDB keeps
    the files as attachments and has no such check; the file system and object stores take an entity's prefix only and refused it ("Not a
    key prefix of this file store", the PostgreSQL leg). It lists the cloud's prefix now, as every other listing in the app does.
  - **`MercatorAccessTests` found `CreatedBy` in the upload of a cloud's tiles** (M9). That is the cloud's owner, not a drawing's access:
    `PointCloudUploadHandler.cs` joins `PointCloudService.cs` on the test's list.
  - **Two tests of the cloud library ran past vitest's 5 s** (the colours of a scan read in pieces, and D39's outer tiles), though M9 changed
    neither them nor what they run. On #931's run they took 2.0 and 2.2 s, with 3 suites in the job. This branch changes
    `tsconfig.base.json`, which makes every project affected: about 40 suites ran, three at a time, and the two took 5.9 and 5.0 s beside
    cad, pcb and snap. The formats library, unchanged, went from 4.0 to 7.2 s in the same way. They are pure computation, waiting on nothing,
    so each gets the budget its work needs (30 s, with the timings in a comment), as `core`'s box index already does.
  - **`TagWriterTests`' timeout test** (CodeCoverage's versioning, untouched here) ran `git log` with a timeout of one tick and expected it to
    be killed. A one-tick `CancelAfter` fires from the thread pool, and on this run git finished first. The test now gives git an alias that
    sleeps 30 s, with a 200 ms timeout: 2 s on Windows, where Git's shell starts slowly.
- **2026-12-22, D54's setting reaches the app through the compose file:** #935 read `Mercator:Quotas:UnlimitedStorageAccounts` from the
  configuration, but on the server nothing could set it. `mercator-app`'s environment lists each setting it passes, the server's `.env` only
  fills their `${…}`, and every deploy downloads the compose file again from master, so an edit on the server would not last. The compose file
  now passes `MERCATOR_UNLIMITED_STORAGE_ACCOUNT` (in `.env.example`, which `tools/verify-mercator-deploy.test.mjs` checks). Its value is the
  account's id as drawings store it in `CreatedBy` (`sparkusers/<guid>`): the bare guid matches none. The disk floor needs no setting:
  `DiskPath` defaults to the app's own folder, which is on the root disk with RavenDB's volume, where the slabs go as attachments.
