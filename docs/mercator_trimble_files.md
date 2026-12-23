# What a Trimble controller delivers: the files, per type of survey

What stands on a field controller with Trimble Access after a survey, and how each file is built up, in enough detail to write a reader without a Trimble program.
The plan that uses it is [mercator_field_data_PRD.md](mercator_field_data_PRD.md). The inside of a `.job` is in
[libs/mercator/formats/README.md](../libs/mercator/formats/README.md) and isn't repeated here.

**Where it comes from:** everything on one surveyor's controller, copied on 2026-12-21: 5,414 files, 23 GB, from 2022 to 2026, a TSC7 with Windows 10 and Trimble Access 2019.10, with an SX10 total station
that scans and with GPS. The surveyor's older archive has a JobXML beside many jobs, and is what the records were checked against. Trimble publishes none of these formats. They were worked out from
the files alone, and no Trimble program was taken apart.

**How sure it is:** a number such as "238 of 238" was counted. Everything else is marked *guess*. The files are private: nothing of them is in this repository.

All numbers are little-endian, unless it says otherwise.

## 1. In short

1. **A survey is a `.job`.** It holds what was measured: angles, distances, GPS vectors. It has no computed coordinates.
2. **There is no list of points.** No `.csv` with X and Y, and no JobXML, was delivered for any of the 59 jobs. Such a list is made afterwards, by Trimble Business Center or by an
   export on the controller. Mercator computes the coordinates from the `.job` itself.
3. **Scans are separate files** (`.rwcx`), and they can be read completely. The job says which station a scan was made from, and that is all it takes to put it in its place, to within millimetres.
4. **Photographs are ordinary JPEG files.** The job says of each where the camera looked.
5. **The code file (`.fxl`) isn't with the job.** It is in `System Files`, once for all jobs.

## 2. What is delivered, per type of survey

59 jobs, sorted by what they hold:

| Type of survey | Jobs | Points | Beside the `.job` |
|---|---|---|---|
| **GPS** | 21 | 919 | Nothing |
| **GPS, total station, scans and photographs** | 20 | 8,246 | 186 `.rwcx`, 3,320 `.jpg`, the scan databases |
| **Total station, scans and photographs** | 8 | 929 | 52 `.rwcx`, 1,496 `.jpg`, the scan databases |
| **Total station without scans**, one of them with GPS | 2 | 80 | Nothing, or one photograph |
| **GPS base station alone, no points** | 5 | 0 | Nothing |
| **One typed-in point** | 1 | 1 | Nothing |
| **Empty** | 2 | 0 | Nothing |

- One of the 21 GPS jobs and one of the two total station jobs aren't read yet (§3). The 80 points include the 76 of the second.
- **A total station survey nearly always has scans:** 28 of 30. With the SX10, a survey of distances and angles and a scan are one job.
- 10 of those 30 have a free station, 19 jobs have typed-in points.
- **Setting out:** 4 jobs have points that were set out, 6 points in all. A point set out is an ordinary measured point with a few records more (§3). There is no separate file for it.
- **None has levelling.** What that looks like is not known.

**What to copy for a complete survey:** the `.job` and the folder `<job> Files` beside it. The `.fxl` has to be copied once, from `System Files`.

## 3. The folders

```
Projects/
  <project>/
    ProjectInformation.xml        the project's list of files                    §7
    LastJob.jnl                   settings for the next job                      §7
    <job>.job                     the survey                                     readme of libs/mercator/formats
    <drawing>.dxf                 a drawing the surveyor took along              §7
    <list>.csv                    a list of points the surveyor took along       §7
    <job> Files/
      OverviewCamera_….JPG        photographs                                    §6
      <job>.sdb, .bk              the scan program's own data                    §5
      SdeDatabase.rwi/
        <scan>.rwcx               a scan                                         §4
        .db1, .lay, .dmt          the scan program's own data                    §5
  System Files/                   the settings, and the code file (.fxl)         §8
```

**Mercator's reader on the 59 jobs:** all 59 are read since phase 1 of the field data PRD (#928), with 10,176 points. Before, 57 were, with 10,099. All are of
version 4.19.7. 30 of the 59 weren't seen before. 48 of them name their code file (`0x36`), which Mercator now uses to pick the code library.

- **Against JobXML:** 16 of the jobs have one in the older archive. All 4,961 points have the same name, and lie within 1.1 mm in plan and 0.2 mm in height. 108 have another code, and
  Mercator marks all 108 with "check the code" already.
- **Against Business Center:** of one survey with GPS and a total station, which the reader had never seen, there is Business Center's own list. All 76 points are in both, with the same names, within 2.1 mm in plan
  and 0.5 mm in height. 74 have the same code, and 3 are marked. It is the first of the two jobs below, read with its unknown record allowed.
- **Two were refused until phase 1**, each for a type of record that no earlier job had. Those records are allowed now, and change no point:

| Record | Where | What is known |
|---|---|---|
| `0x34` | 8 at the end of a job with GPS and a total station | 4 bytes each, owned by a `0xd0` (a new name, or the job's name). When it is allowed, the job is read, and every point agrees with Business Center (above). So it changes no point. What it says is unknown |
| `0x62` and `0x5f` | One each, in a job where one point was set out on a line | What was set out, and how far off it was (below). When they are allowed, the job is read, and its point and both references agree with the JobXML within 1.1 mm |

### A point that was set out

Known from a JobXML that the surveyor exported on the controller for one of the two jobs that were refused. The records belong to the measured point (`0x1f`). All values are f64, in metres, and 1e308 or more means "not given".

| Record | Offset | What | In the JobXML |
|---|---|---|---|
| `0x5e`, 25 bytes. With every point set out | 1, 9, 17 | **How far off:** north, east, height | `GridDeltas` |
| `0x5f`, 41 bytes. Only on a line | 1, 9, 17, 25 | The same along the line, sideways, in height, and square to a sloping line. *The first and the last weren't given, so which is which is a guess* | `LinearDeltas` |
| `0x62`. Only on a line | 6 | The name of the line, a text that ends with 0 | `LineDesign/Name` |
| | n | Where along the line. *n* is the byte after that 0 | `Station` |
| | n + 58 | The length of the line | `ElementLength` |

- **Off is the design minus the measured,** so how far there is still to go. Checked for the height. North and east are taken to be the same way round.
- **The heights are of no use when the drawing has none.** The line that was set out had height 0, so the height is off by the point's own height. Two other points are 60 m off in the same way.
- The way of setting out (`ToTheLine` here) is in the JobXML as a word. Where it stands in the `.job` isn't known.
- It is one point on one line. Points set out on an arc, a road or a surface weren't seen.
- **Mercator reads them** (`setOut` of a point's field data, field notes PRD M1). On that job, all five differences agree exactly with the JobXML's.

### What the surveyor noted in the field

Read by `job-field.ts` (field notes PRD M1, S6, S23 to S25). Checked against the archive's 106 JobXML: the scripts print counts only.

| Record | What | Checked |
|---|---|---|
| `0xd1`, owned by the point | **The attributes' values.** `u8 0, u32 codes`; per code `u8 0, text, u32 n`; per value `u16 kind, text name, value`. Kinds: 0 a number (f64, `0x7fe1ccf385ebc8a0` when not filled in), 1 a text, 2 a list's item (`i16` item and the text), 8 a photograph (one byte 0). In 9 records a code has no 0 before it and a second text after it; none of them has a value | All 37,292 records read to their end. 5,930 of 5,944 values equal the JobXML's, none differ |
| | **A point without one** takes that of the nearest point before it with its name that has one, else the nearest after it, as the JobXML does: a shot back to a point, a point measured again. The 14 values left are a list's word in 4 jobs, on points that no `0xd1` covers | 101 values come this way |
| Frame time | **When a point was measured:** the time of its record's first version, and the zone | 34,554 of 34,554 points |
| `0x01` | **A note:** the text, CRLF between the lines, and 0. It hangs on its owner: a point, a station, a target, a scan, or 0, the job. Texts are UTF-8 (18 notes hold an `ë` as `c3 ab`); bytes that aren't UTF-8 read as Windows-1252 | 101 of the 103 notes the surveyor wrote, one more equal but for its spaces, one not found; the other 106 are one text the export adds itself |
| `0xd0` kind 2 | **The job's name**, record 0, owned by 0: one in every job. Not a note | 495 jobs |
| `0x20`, `0x21` | **A GPS point's quality**, records point + 3 and + 4. `0x20` (174 bytes): PDOP at 30, GDOP 38, HDOP 46, VDOP 54, RMS 94, the observation's start and end as week (u16) and seconds (f64) at 122/124 and 132/134. `0x21`: the satellites, u8 at 1. The fix type isn't read | 1,831 points: the DOPs and the time all; RMS 1,819 (the JobXML has none for the 12 others); satellites 1,806 (the 25 others have no `0x21`) |
| `0xab` | **A point's photograph:** the point's record id (u16) at 1, the file's name from 5; owned by 0. The point's attribute of kind 8 doesn't name it. The file stands in the job's `<job> Files` folder | 7 records; the JobXML's `MediaFileRecord` names the same point in 2 of 2 |

## 4. Scans: `.rwcx`

**238 files, 0.1 to 356 MB, 1,018,519,654 points.** All were read twice, by two readers that were written apart from each other. In all 238 the number of points, the outer limits and every
byte of the file agree.

A scan has the points as the instrument saw them. **It has no colour, no name of its station, and no place in the survey**; §5 has that.

### The file

| From | To | What |
|---|---|---|
| 0 | 56 | The header |
| 56 | at most 65,536 | Four blocks, one after the other. Zeros after them |
| 65,536 | the end | The points, in slabs without a gap |

**Header**

| Offset | Type | What |
|---|---|---|
| 0 | 8 bytes | `52 57 5a f4 51 fb a7 27` |
| 8 | u32 | 300, always. *A version, as a guess* |
| 12 | u32 | 40, always |
| 16 | 5 × u64 | Where the four blocks begin, and a 0 |

**Each block** begins with an id of 8 bytes, a u32 that is always 100, and the length of what follows as a u32. The ids below are the bytes in the
order the file has them.

| Block | Id | Holds |
|---|---|---|
| 0 | `79740b8dbfca73ba` | A text: u32 number of characters, then UTF-16, `Survey.exe <day>/<month>/<year> - <time>`. Then a u32 with a time in seconds since 1970, and 8 zero bytes |
| 1 | `bdbe9e6216e3d79d` | u32 number of points; u32 0; six f64: the smallest x, y, z and the largest x, y, z, in millimetres as the points are |
| 2 | `3f6b8c00fd02c297` | The slabs: their number twice (u32), then for each three u64: where it begins, its length in bytes, and `cap`. Then 8 zero bytes |
| 3 | `5fd3499cd616508e` | The cells: their number twice (u32), then 64 bytes for each (below). Then 8 zero bytes |

**A cell** is a part of the space, with at most 131,072 points. Cells never overlap.

| Offset | Type | What |
|---|---|---|
| 0 | u32 | How many points it has |
| 4 | u32 | The last slab in which it has points |
| 8 | u32 | How many it has in that slab |
| 12 | u32 | 0 |
| 16 | 6 × f64 | Its limits: the smallest x, y, z and the largest x, y, z |

**The points of a cell are spread over the slabs:** 256 in the first, 512 in the second, then 1,024, 2,048, and 4,096 in every one after that. That number is the slab's `cap`. So the first slab has some
of every cell, and is a rough picture of the whole scan.

To read slab *k*, go through the cells in their order:

- a cell whose last slab comes after *k* has `cap` points here;
- a cell whose last slab is *k* has the number from offset 8;
- the others have none.

They follow each other without a gap. The slab is filled up with zeros to a multiple of 4,096 bytes, and the length in block 2 includes that.

**A point has 20 bytes:**

| Offset | Type | What |
|---|---|---|
| 0 | 3 × f32 | x, y, z, in millimetres. z is up, and 0, 0, 0 is the axis of the instrument, not the mark on the ground |
| 12 | u32 | 0, in every point |
| 16 | u32 | How bright the reflection was, 0 to 255 |

### For a reader

- Everything that has to be known first is in the first 65,536 bytes. After that the file can be read from the front to the back.
- **The order of the points means nothing.** Within a cell they are shuffled. The rows and columns of the scan can only be found again from the angles.
- There are no invalid points: none at 0, 0, 0, and none that isn't a number.
- The limits are f64, but were made from f32. Compare them as f32.
- It takes 20.02 bytes per point, as much as a plain LAS. Node reads 3.2 GB in under 6 seconds.
- The farthest point is 995 m away.
- **One survey can have a lot of them:** 8 scans with 22 million points (0.4 GB) in the middle one of the 28 jobs, and 31 scans with 185 million points (3.7 GB) in the largest.

## 5. Where a scan stands in the survey

**The `.job` and the `.rwcx` files are enough.** The scan program's own files beside them (`.sdb`, `.bk`, `.db1`, `.lay`, `.dmt`) have no coordinates:

- `.db1`, `.lay` and `.dmt` are SQLite files with the same standard rows in all 28 folders, and nothing else;
- `.sdb` is a tree with the names of the stations and scans, and `.bk` an older copy of it.

### The record of a scan: `0x8b`

Every scan is there twice: first when it was planned, without a file, and then when it was done. **The last one counts.** Checked against the JobXML: all 119 scans that have one agree in every field below that isn't marked.

| Offset | Type | What |
|---|---|---|
| 1 | u32 | **The id of the station** (`0x1d`) |
| 5 | u32 | The id of the bearing back (`0x1b`) |
| 13 | u32 | 1: a part, 2: a full circle, 3: the full dome |
| 21 | f64 | The correction for the weather, in millionths |
| 29 | text, ends with 0 | **The file**, seen from the folder `<job> Files`, with backslashes |
| then | text, ends with 0 | The scan's own id (a GUID) |

The rest counts from the end of that second text (*g*, the byte after its 0):

| Offset | Type | What |
|---|---|---|
| g | u32 | The number of points. The same as in the file |
| g + 4 | f64 | How long it took, in seconds. *A guess* |
| g + 12 | f64 | 50: the distance for which the spacing below holds, in metres |
| g + 20, g + 28 | f64 | The step between points, horizontal and vertical, in radians |
| g + 36, g + 44 | f64 | The same as a spacing in metres: 0.05, 0.025 or 0.0125 |
| g + 52 | f64 | How much the instrument's tilt changed during the scan, in radians |
| g + 60 | u8 | 1: the instrument warned about that |
| g + 61 | u8 | 1: the scan was deleted. Its file is still there (4 of 238) |

- All 238 files are named by a job, once each, and no job names a file that isn't there. All 238 stations are in the job.
- The number after `Station` in the name of the file is not the station's id. Use the record.

### The rule

```
East   = the station's east   + x / 1000
North  = the station's north  + y / 1000
Height = the station's height + the height of the instrument + z / 1000
```

**Nothing has to be turned.** The instrument was pointed north when the station was set up, and the scan's x is east and its y is north. A correction of the coordinates that pointed it turns the scan with the station: *A station's orientation*, below. The height of the instrument is the station's (`0x1d`). The station's place isn't in the file:
Mercator computes it from the network of nails (`job-network.ts`), with NGI's grids for a nail that was measured with GPS. That gives 236 of the 238 scans a place. The other two stand on stations where the surveyor only scanned, which Mercator's reader leaves out today: one of them is on a nail and gets its place from it (237), the other is a free station without readings and has none ([mercator_field_scans_PRD.md](mercator_field_scans_PRD.md) F13).

### The proof

Two scans from different stations see the same walls and floors. Placed by the rule, they have to coincide. That was tried on 50 pairs of scans from 16 jobs, with their stations 2 to 49 m apart:

| | Half of the pairs | Nine in ten | The worst |
|---|---|---|---|
| Distance between the two scans, as placed | 2.1 mm | 4.2 mm | 9.3 mm |
| Shift in plan that would fit better | 2.4 mm | 5.0 mm | 8.7 mm |
| Shift in height that would fit better | 1.0 mm | 4.2 mm | 8.6 mm |
| Turn that would fit better | 0.008° | 0.025° | 0.032° |

- An error put in on purpose (30 mm, 20 mm in height, 0.1°) was found back exactly in 14 of 15 pairs.
- **It says something about the stations too:** Mercator's own computation places them within millimetres of each other.
- *Not explained:* two pairs in one job, which share a small surface, lie 43 mm apart. It can be the two sides of something thin.
- The scan is in true distances. Lambert 72 makes 50 m a few millimetres longer or shorter. For more than that precision, scale it as Mercator scales a reading (`placeOf` in `job-station.ts`).

### A station's orientation

When a station is set up, the instrument's circle is turned so that it reads bearings on the grid: 0 is north, and they go clockwise. **The controller computes that bearing from coordinates:** from those it has of the station's nail to those of the nail of its first shot back. A JobXML's `BackBearingRecord` shows it. Its `OrientationCorrection` is that bearing less the circle at the shot back (`Face1HorizontalCircle`):

| Stations | Agree with the bearing from the coordinates |
|---|---|
| 670 with a correction of 0 | to 0.004 mrad on average, 0.053 mrad at most |
| The 113 others | to 0.007 mrad at the 90th percentile, 1.289 mrad at most |

- **Which nail, when several have the name:** the last point of its own before the station (typed in, measured with GPS or with the instrument), or else the first shot back to it. That holds at all 89 stations (of 747) where the nails tell it apart: the best within 0.02 mrad, the next 0.05 mrad off or more. The nail nearest to where the shot lands is the one at only 74.
- **A shot back of the angles alone,** a reading without a distance, checks nothing, and the circle was turned to its nail all the same. Of the 696 stations whose orientation a nail explains, 36 have only such a shot back.
- **What follows:** a correction of either nail turns the station, with its readings and its scans, by as much as that bearing changes. So does every station after it that stood on a point it measured. Mercator does that (`job-network.ts`, field scans PRD D33).
- *Not explained:* 8 stations have nails of the name, and none of them explains their orientation. 43 have no nail of the name before them: a bearing that was typed in, or a new point.

## 6. Photographs: `.jpg`

**4,817 files, 4 GB.** Every one is named by a job, and every name has its file.

| Name | Files | Pixels | From |
|---|---|---|---|
| `OverviewCamera_<5 digits>_<date>_<time to the millisecond>.JPG` | 4,815 | 2592 × 1944 | The SX10's overview camera |
| `IMG<5 digits>.JPG` | 1 | 864 × 648 | The SX10's telescope camera |
| `WIN_<date>_<time>_Panorama.jpg` | 1 | 1280 × 648 | The controller's own camera |

- **No photograph belongs to a point.** Each of the 4,815 belongs to a panorama, and each panorama to a station.
- A panorama has most often 24 photographs for a full circle (65 of 93; also 32, 16 or 8) and 40 for the full dome (51 of 53; also 14 or 8), and 1 to 33 for a part. 235 panoramas in all, most often one per station. 9 of the 238 scans have none.
- **The files are slightly out of the standard:** the length of the Exif part is 2 bytes too short, and the mark at the end of the file is missing. Python's and .NET's decoders read them all the same, and so do
  Chrome, Edge and Firefox, in a worker (field scans PRD S8b).
- **One of the 4,817 is broken in itself,** an overview photograph: no decoder reads it to the end. Mercator colours that photograph's points grey.
- The Exif part has the time, the exposure and the instrument, but no direction and no place.

### Their records in the `.job`

Checked against 20,040 photographs, 855 cameras and 890 panoramas in the archive's JobXML. Angles are in radians here, and in degrees in the JobXML.

**`0x8c`, a photograph**

| Offset | Type | What |
|---|---|---|
| 1 | u32 | The id of the station |
| 5 | u32 | The id of the bearing back |
| 9 | u32 | The id of the camera (`0xb0`) |
| 13 | u32 | The id of a point. 0 in all of them |
| 17 | u32 | The id of the panorama (`0x8e`) |
| 22 | text, ends with 0 | The name of the file, without its folder |

The rest counts from the 0 that ends the name (*e*):

| Offset | Type | What |
|---|---|---|
| e + 3, e + 11 | f64 | The horizontal and the vertical angle. A vertical angle over π is face 2 |
| e + 19, e + 23 | u32 | Width and height |
| e + 27 to e + 39 | 4 × u32 | The part of the picture that counts. Always the whole |
| e + 45 | u8 | 1: the picture is upside down (face 2) |
| e + 46 | 3 × f64 | The offset of the telescope. Always 0 |
| e + 70 | 3 × f64 | **How the telescope was turned**, as a rotation vector: its direction is the axis, its length the angle |

**`0xb1`, the design of a camera:** at 1 its type as a text (`Camera: Overview` or `Camera: Primary`). For the overview camera, height and width stand at 18 and 20 (u16), the size of a pixel at 22 (f64, 1.4 µm), and the kind of lens at 30: 1
for f-theta, 0 for a plain one. For the telescope camera all of that is one byte earlier.

**`0xb0`, a camera at a station**

| Offset | Type | What |
|---|---|---|
| 1 | u32 | The id of its design |
| 5 | u8 | 4 for the overview camera, 6 for the telescope camera |
| 25, 33, 41, 49 | f64 | The distortion: *k3*, *k5*, *k7* and *k9* |
| 57, 65 | f64 | The decentering distortion |
| 73, 81 | f64 | The main point in pixels: the column and the row, both negative |
| 89 | f64 | The focal length in pixels, negative |
| 97 | 3 × f64 | Where the camera is, seen from the instrument's axis, in metres |
| 121 | 3 × f64 | How it is turned against the telescope, as a rotation vector |

**`0x8e`, a panorama.** It is there twice, and the second one counts: only that one has the scan.

| Offset | Type | What |
|---|---|---|
| 1 | u32 | The id of the scan (`0x8b`). 0 in the first record. 229 of the 235 panoramas have one |
| 5 | u8 | 1: a part, 2: a full circle, 3: the full dome |
| 7 | f64 | At which distance the pictures fit together, in metres |
| 15 | u32 | How much they overlap, in percent |
| 19 | u8 | 1: the exposure is the same for all |
| 20 | u32 | The number of photographs |

**`0xab`, a point's photograph:** its name stands at 5, and the point's record id at 1 (§3, "What the surveyor noted in the field").

### From a pixel to a direction

For the pixel in column *c* and row *r*, counted from the top left:

1. When the picture is upside down, use 2591 − *c* and 1943 − *r*.
2. *x* = *r* + 0.5 + the main point's row, *y* = *c* + 0.5 + its column, *d* = √(*x*² + *y*²).
3. *t₀* = *d* / the focal length without its sign. *t* = *t₀* (1 + *k3 t₀*² + *k5 t₀*⁴ + *k7 t₀*⁶).
4. In the camera: (sin *t* · *x*/*d*, sin *t* · *y*/*d*, −cos *t*).
5. Turn it by the camera's rotation vector, and then by the telescope's, both as they are stored. The result has z up, and the horizontal angle goes clockwise from y. *Found by trying all eight orders and signs on one dome: only this one fits (field scans PRD F18).*
6. The camera isn't in the axis but 8 cm beside it. Turn its place by the telescope's rotation too. For what is near, that matters.

**Checked on photographs that overlap:** the same detail comes out in the same direction, within 0.3 to 0.6 pixel for half of the details and about 1 pixel for nine in ten. A pixel is 0.022°. That is measured on 6 pairs.

**Checked against the scans** (field scans PRD S8a): the edges of a scan's distances drawn through these steps, against the edges in 44
photographs of 11 scans. Step 6 is needed: without it, one station's photographs were 4 to 13 pixels off sideways. With it, the scan and the
photograph are 0.6 pixel apart sideways and 0.6 in height in the middle, with a spread of 1.2 pixels each way. 18 of 44 photographs are within
1 pixel, and 26 with that shift taken out. The decentering distortion (`0xb0` at 57 and 65, about 0.9 pixel) helps at one station and hurts at
another, so it is left out. *Not checked:* step 1, as no upside-down photograph could be measured.

## 7. The other files of a project

| File | What it is | Needed? |
|---|---|---|
| `ProjectInformation.xml` | **Not a JobXML.** The project's list of files, with for each job which files belong to it and as what (`FilesFolder`, `BackgroundFileListRec`, `AttachedFilesRec`, `MediaFileRec`). Its sizes can be old, and its checksums are empty | To check that nothing is missing. It has the address of a server and folders of the controller |
| `LastJob.jnl` | Built like a `.job`: the settings for the next job in this project, without a point | No. It has nothing that the project's jobs don't have |
| `.dxf` | **Taken along by the surveyor**, as a background. 18 drawings made by CAD programs: AutoCAD 2000, 2010 and 2018, in metres. 15 are in Lambert 72 | No. In two projects the job is in coordinates of its own, and the drawing isn't |
| `.csv` | **Taken along too, not measured.** One file: 17 rows of name, x, y, z and a remark, without column names | No |

## 8. `System Files`

| File | What it is | Needed? |
|---|---|---|
| **`.fxl`** | The code file: XML, with the codes and the lines, symbols and labels they draw | **Yes, once** |
| `.xsl` (24) | How the controller makes a `.csv`, a `.dxf` or a report from a job | No |
| `.ixl` (5) | How it reads a list of points: name, two coordinates, height | No, but it tells what a list for setting out must look like |
| `.ggf` (2), `.sgf` (1) | The height models and the grid of Belgium, in Trimble's own form | No. Mercator has them from NGI |
| `.dat` | The antennas | No |
| `.jot` (3), `.jnl` (1) | Templates for a job. Built like a `.job` | No |
| `.sty` (6) | How to measure, for example with which correction service. Built like a `.job`, with other records | **No, and don't copy it: it can hold a login** |
| `.xml` (4), `.cfg`, `.log` (5) | Contacts, services, settings, and what the program did | **No, and don't copy them, for the same reason** |
| `.mcd` (2), `.esd` (5), `.scprf`, `.dmp` | Groups of codes, other devices, the form of a job, an empty file | No |

**The same code file can have other bytes.** The controller's `.fxl` differs from the older archive's in its indents, and Mercator reads exactly the same out of both: 47 codes and 68 symbols and line styles. **And one name can stand for two contents:** the
archive has a second version with that name, in which 2 codes and 5 symbols or styles differ. So neither the bytes nor the name tell which code file it is.

## 9. What isn't known yet

| What | What would tell |
|---|---|
| Setting out on an arc, a road or a surface, and the rest of `0x62` (§3) | A job that has it, with its JobXML |
| What levelling looks like | A job that has it |
| Whether a photograph's direction is right in itself (§6) | Within 1.2 pixels for an upright photograph (§6). What gives the shift of 0.3 to 1.2 pixels per station, and whether an upside-down photograph is right: a station whose upright photographs fit, with upside-down ones that see the same |
| The fields marked *guess* | Not needed for reading |
| Other instruments than the SX10, and other versions of Trimble Access | Files from them. A reader has to refuse what it doesn't know |
