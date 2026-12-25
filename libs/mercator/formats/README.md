# @mintplayer/mercator-formats

Reads the files that a survey comes in: Trimble's `.job` and JobXML, lists of coordinates, and the code files that say what to draw
from the codes. TypeScript only, without Angular, the DOM or the app. Nothing in it writes a file.

| File | Read by | Description of the format |
|---|---|---|
| Trimble `.job` (binary) | `openJob`, in two steps | none is published; what we found is below |
| Trimble JobXML (`.jxl`, or no extension at all) | `readJobXml` | [Trimble's schema](https://ww2.trimble.com/schema/JobXML/6_2/JobXMLSchema-6.27.xsd) |
| A list of coordinates (`.csv`, `.txt`) | `detectListFormat`, `readCoordinateList` | any separator, decimal point or comma, columns in any order |
| Trimble code file (`.fxl`, XML) | `readFxl`; each code's attributes `readFxlAttributes` | none; schema version 9 |
| Pythagoras code file (`.CDF`, text) | `readCdf` | none |

Files are recognised by what is in them and never by their name: `isJobFile`, `isJobXml`, `isFxl`, `isCdf`. The two readers of code files
give the same `CodeFile`. The lines, areas and symbols are drawn from it by `libs/mercator/survey` (`coded-lines.ts`).

Point clouds (LAS, LAZ, COPC, E57 and lists of points) are another library's: `libs/mercator/cloud`.

**This is about the `.job` alone.** The scans, the photographs and every other file on a controller, and which of them come with which type of survey, are in
[docs/mercator_trimble_files.md](../../../docs/mercator_trimble_files.md).

## Getting a file off a Trimble controller, without Trimble Business Center

1. In Trimble Access, close the job, or open another one: until then the last measurements may not be in the file.
2. Find the job, in the folder of its project under `Trimble Data\Projects`:
   - **On a Windows controller** (such as the TSC7): tap the menu icon in Trimble Access and choose *Job data* / *File Explorer*. A cable to the computer doesn't show its files, so use a USB
     stick or a network folder.
   - **On an Android controller:** connect it with a USB cable, tap the USB notification and choose *Transfer files*. File Explorer on the computer then shows its *Trimble Data* folder.
3. Copy the `.job`, and the folder `<job> Files` beside it for the scans and photographs.
4. In Mercator, choose it with *Upload* on *My drawings*. It becomes a drawing with its points.

([Trimble's own description](https://help.fieldsystems.trimble.com/trimble-access/latest/en/file-transfer.htm).) *Copy job* in Trimble Access
has a switch to write a JobXML beside the job. When there is a JobXML, prefer it: it has the instrument's own
results, and its format is public. It is also the way out when a job is refused.

## What a `.job` is

It was worked out from real jobs that had their JobXML beside them (`docs/mercator_surveying_PRD.md` F9 and F15,
`docs/mercator_survey_upload_PRD.md` F5 to F13). Nothing in it is packed or encrypted. All numbers are little-endian.

**The header** has 50 bytes. It begins with `Trimble General Survey Journal`. The version stands at byte 43: two numbers of 16 bits and one
of 8. Two versions are known, `4.19.7` and `4.5138.10` (2019). They are the same but for the numbers of the records: in the one of 2019
those from `0xcb` on are 2 lower. Jobs of the older *Trimble Survey Controller* begin with that name (`isControllerJob`), and are not read.

**A row of frames** follows, each with two zero bytes before it. The offsets count from the byte `0x2a`:

| Offset | Size | What |
|---|---|---|
| −2 | 1 | 0 to 3 |
| −1 | 1 | `0x30` to `0x3f` |
| 0 | 1 | `0x2a` |
| 1 | 4 | the id of the record that owns this one |
| 5 | 2 | the type of the record |
| 7 | 2 | its own id, which is the id in the JobXML too |
| 9 | 2 | flags |
| 11 | 8 | when: a float, in seconds since 1980 on the controller's clock (`time` of a frame) |
| 19 | 2 | the time zone in minutes: UTC is the time plus it (`zone`) |
| 21 | … | the body |
| the last 2 | 2 | CRC-16/ARC of everything from offset −2 |

**A frame doesn't say how long it is.** The next one is found by its look, and the checksum tells whether that was right. The record of the
job's own state (id 16, type `0x33` or `0x55`) is the only one whose checksum is wrong in real files.

**A record can be there more than once.** The last one counts, also for what was measured before it.

| Type | What |
|---|---|
| `0x08` | a GPS vector from the base station: x, y, z in metres |
| `0x0f` | a base station's position: latitude and longitude in radians, and the height |
| `0x11` | coordinates that were typed in: north, east, height |
| `0x15`, `0x16` | a total station's reading: circle, zenith angle and slope distance; or the angles alone |
| `0x1a`, `0x1c`, `0x1d`, `0x1b` | the weather, the instrument, the station, the bearing back |
| `0x23` | how precise a GPS point is, in plan and in height |
| `0x20`, `0x21` | a GPS point's quality: PDOP, GDOP, HDOP, VDOP, RMS and how long it was observed; the number of satellites (`gps` of a point's field data, `job-field.ts`). The fix type is *not read* |
| `0x24` to `0x29`, `0x57` | the coordinate system |
| `0x2d`, `0x2e` | the antenna, and how high it stood |
| `0x5c`, `0x76`, `0x78` | how far the instrument found itself off on known points |
| `0x87` | the target: the height and the constant of the prism |
| `0xcd`, `0xce`, `0xd0` | a point deleted or brought back, a target changed afterwards, a point's new name or (kind 2, record 0) the job's name |
| `0x5e`, `0x5f`, `0x62` | a point that was set out: how far off it was, the same along a line, and the line (`setOut` of a point's field data). A job with them is read, agrees with its JobXML within 1.1 mm, and its differences equal the JobXML's |
| `0x34` | 4 bytes, owned by a `0xd0`. *What it says isn't known*; a job with it agrees with Trimble Business Center in all its points |
| `0x36` | the settings of the codes. The name of the `.fxl` the job was made with is read (`codeFile`, the last one); the rest is *not read yet* |
| `0xd1` | the values of a point's codes' attributes: a number, a text, a list's item or a photograph (`attributes` of a point's field data). A point without one takes the nearest same-named point's, earlier first, as the JobXML does |
| `0x01` | a note, on the record it hangs on, written whole again in a new record when it is changed: the newest holds it, a line a note. Owner 0 is the job, whose notes are each a record of their own (`notes` of the field data) |
| `0xab` | a point's photograph: the point's record id at byte 1, the file's name from byte 5 (`photographs` of a point's field data) |
| `0x8b` | an SX10 scan: its station, kind, file, number of points, spacing, correction for the weather, and whether it was deleted (`readScans`, `job-scans.ts`; `scans` of a read job). Its station is placed even when no reading names it (`stationPlaces`). Fields in `docs/mercator_trimble_files.md` §5 |
| `0x8e`, `0x8c`, `0xb0`, `0xb1` | a panorama, a photograph, and the cameras: each scan's overview photographs with their camera, through the last version of their panorama, which names the scan (`readPhotographs`, `job-photographs.ts`; `photographs` of a scan). Where a scan's point falls in one: `photographProjector`. The fields are in `docs/mercator_trimble_files.md` §6 |
| `0x80`, `0x97` | the job's properties, and **the login of a correction service. Their bodies are never read, kept or shown** |

`KNOWN_RECORDS` in `job-frames.ts` has all types that real files hold, also those whose meaning isn't used. What reading the rest would bring is planned in
`docs/mercator_field_data_PRD.md`. **The field data** (`field()` of an opened job, `job-field.ts`) is read on demand and checked against the
archive's JobXML in `docs/mercator_field_notes_PRD.md` §8. A JobXML gives the same field data (`readJobXmlField`), by the same record ids, and
`isJobXmlVersionOf` tells whether one holds every record of another. `photographsOf` gives the photographs below a job's `<job> Files`.

## From measurements to points

**A `.job` has no finished coordinates.** Mercator repeats the instrument's computation:

- **GPS:** the base's position and the vector give a place on the earth, less the height of the antenna. NGI's grid turns it into Lambert 72, and
  hBG18 gives the height. Those grids are the caller's (`PlaceOnGrid`), so this library holds no data.
- **Total station:** `job-network.ts` first places all stations among the points that were measured or typed in. Then every reading becomes a point
  (`job-station.ts`): the weather, the prism, the scale of the projection, sea level, the curve of the earth and the refraction.

How good that is stands in `docs/mercator_survey_upload_PRD.md` F11 and F12.

## What is refused, and why

A misread file gives numbers that look right, and a surveyor signs for them. So what isn't fully understood is refused, with what was found
(`JobRefusal`): another version, a type of record that no checked file has, a checksum that is wrong, a coordinate system other than Belgian
Lambert 72 or a plain one of the job's own, and a total station other than the SX10, whose corrections are the only ones known.

What concerns one point or one station refuses no job. A point that can't be computed is named, and one that isn't certain is marked with the
reason (`file-points.ts`).

**Trimble can change this format with any version.** When a new one is refused, take a few of its jobs with their JobXML, compare, and only then
add the version to `KNOWN_VERSIONS`.

## Tests

Real surveys are private and never in the repository. `job-builder.testing.ts` writes jobs that are made up, frame by frame. The end-to-end test's
survey is one of them (`job-sample.test.ts`).
