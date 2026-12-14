# PRD and plan: styles, annotation and plotting (Mercator's Stage 4)

**Status (2026-12-14):** investigation running on `feat/mercator-annotation-plotting`. Nothing is built, and nothing is decided until §4 is
answered.

This file is both the PRD and the plan of Stage 4 (`docs/mercator_PRD.md` §6). It details D16 (fonts), D21 (plotting), D4, D15, D26 and D28
(sharing) of the main PRD, and revises them where it says so. Line types, hatch patterns and plain TEXT and MTEXT are built already (#801).

## 1. Goal

A surveyor finishes a plan in Mercator. They add the dimensions, the texts and the table of coordinates, put the plan on a sheet at a scale
with its title block, north arrow and legend, and hand over a PDF that prints as it looks.

## 2. Findings

Five investigators on 2026-12-14. Real surveys are client data: only counts are recorded here, never a name, a place or a coordinate.
**[U]** marks what was not verified.

### F1 — Mercator reads and keeps almost everything, but makes nothing

| Subject | In the file | On screen | Missing |
|---|---|---|---|
| Text styles | kept | ignored: every text is drawn in one Arial atlas | real fonts |
| MTEXT | kept as its code | codes stripped, no columns or mask | formatting; our editor drops stacked text and columns when it saves |
| Dimensions | 8 kinds and DIMSTYLE kept | only from the block stored in the file | making and changing one; the link to the geometry is not modelled |
| LEADER, MLEADER | kept | simplified, one fixed arrow | drawing by style, making one |
| TABLE | kept, in detail | from the block stored in the file | making and changing one, the table of coordinates |
| Blocks with attributes | kept | attributes drawn | defining, editing, filling in |
| External references | name and path only | nothing | everything |
| Images | kept | only the frame (`draw.ts:1065`) | the pixels |
| PDF underlays | kept | nothing | everything |
| Layouts and viewports | kept | tabs and viewports since Stage 1 (main PRD §5.23) | the sheet itself, a turned view, making and changing them |
| Plot settings (paper, scale) | kept | not used | using them |
| CTB and STB | only the name | nothing | reading them |
| Fields | not modelled | the last text | everything |
| MLINE | kept | only its reference line | its lines |

- **The biggest piece is making the block of a dimension, a table and a leader.** The drawing programs store such a block in the file, and Mercator shows
  that. It can't make one, so it can't make or change a dimension either.
- **Screen and plot can share the drawing code.** `drawEntity` sends lines, arcs, texts and fills to a `DrawSink` (`libs/mercator/render/src/draw.ts:68`), with
  the colour and the line weight in mm already resolved. A PDF writer is a second sink. What it lacks: a text as characters (now an index in the
  atlas), hatches as lines, the order of the shapes, clipping to a viewport, pen settings, and images.
- **Fonts come before plotting.** Text is the one thing on screen that a plan can't be printed from.
- **What Mercator doesn't model survives only in the same format and version** (main PRD D9). An export to another version drops fields, the link of a
  dimension to its geometry, DWF and DGN underlays and the data of dynamic blocks, without saying so.

### F2 — What real drawings use (waiting for the investigation)

### F3 — What a Belgian boundary plan must show, and how Pythagoras makes a plan

**The law gives a checklist.** It is article 2 of the ministerial decree of 18 November 2013, as
[replaced on 31 August 2021](https://www.ejustice.just.fgov.be/cgi/article_body.pl?language=nl&caller=summary&pub_date=21-08-31&numac=2021031920)
([the original](https://etaamb.openjustice.be/nl/ministerieel-besluit-van-18-november-2013_n2013003401.html)). Both were read in full. The decree of 11 May 2015 between
them was not. On the plan:

- the municipality, the cadastral description of the parcels and of the adjoining ones, and the date;
- **the scale and the north;**
- the corners of the boundaries, the boundary markers, and the corners of the adjoining boundaries;
- **the length of every segment, and the name and the x and y of every corner,** with the coordinate system;
- **the area of every new parcel to the square metre,** and its name; for lots, also the outline of the whole;
- roads and watercourses along it, fences, hedges and walls found on site, buildings, and known easements;
- the author's identity, signature and number, and the source of every existing boundary.

It goes in as a PDF, DXF or shp, or on paper from A4 to A0, with the text file of coordinates (surveying PRD F5). **Not mentioned:** which scales are allowed, decimals, a legend, margins,
colours, PDF/A, a file size, or several sheets. A plan that misses something gets no reference number, so a checklist in Mercator has real value.

**How Pythagoras makes a plan** (from its manual and help):

- A drawing holds several sheets, each with its own paper, scale, rotation and title block. The drawing's coordinates never change for it.
- Title block, legend and views are "page" objects: they keep their place on the paper when the drawing moves or gets another scale.
- It documents **no dimension tool**. Lengths and coordinates are labels on the objects themselves.
- A table of coordinates is a report pasted on the page. The legend and the table **don't follow the drawing** afterwards.
- The PDF has vector lines and layers that can be switched, one file per sheet or one for all.

**What people find hard in AutoCAD and BricsCAD:** a text with an "annotative" scale disappears in a view at another scale. Autodesk's own help says so, and forum threads
ask about it often.

**Not found:** what must be on an ordinary survey plan ("plan van opmeting") or its report, and how Belgian surveyors place old plans and aerial photos.

### F4 — A PDF of a large drawing needs our own writer

- **No library streams one page.** A drawing can put 500,000 paths on one page. pdf-lib (MIT, no release since May 2022), its maintained fork
  `@cantoo/pdf-lib` (MIT) and jsPDF (MIT) build the document in memory. PDFKit (MIT, November 2026) streams its output, but buffers a page's content.
- **Our own writer is estimated at 1,500 to 2,500 lines.** It needs: objects and cross-reference table, a content stream in chunks, resources,
  layers (optional content groups), fonts and images. An A0 sheet fits within PDF's own limit of 14,400 units (5.08 m), and the law doesn't ask for PDF/A (F3), so neither
  `UserUnit` nor PDF/A is needed for a plan.
- **Compression needs no package:** the browser's `CompressionStream('deflate')` writes the format PDF uses. [U] until the spike.
- `@cantoo/pdf-lib` and PDFKit are the fallbacks when the spike shows that our own writer is not worth it.

### F5 — Fonts: good free replacements exist, but their licence is the owner's choice

| Font in a drawing | Free font with the same widths | Licence |
|---|---|---|
| Arial, Times New Roman, Courier New | Liberation Sans, Serif, Mono | SIL OFL 1.1 |
| Calibri | Carlito | SIL OFL 1.1 |
| Tahoma | only Wine Tahoma | LGPL [U] |

- **The OFL is not on the repository's list of permissive licences** (MIT, Apache, BSD). It covers the font file, not the program that uses it.
- **Outlines:** opentype.js 2.0.2 (MIT, released 2026-12-12). **Subsets for the PDF:** fontkit 3.0.0 or harfbuzzjs 1.6.4, both MIT.
- **Hershey stroke fonts** are free to use when their notice is shipped with them and the data is not turned into the NTIS format. That is a
  licence of its own, not a standard one.
- **SHX:** Autodesk documents the source (`.shp`), not the compiled file. Our own reader is realistic, about 300 lines. Autodesk's own SHX
  files are never shipped (D16).

### F6 — Backgrounds: GeoTIFF and PDF yes, ECW and MrSID no

- **GeoTIFF** is read already (`geotiff` 3.0.5, MIT, in `libs/mercator/core`), with windows and overviews. A **world file** is six numbers.
- **PDF underlay:** pdf.js 6.5 (Apache-2.0), loaded only when a drawing needs it. Whether its lines can be used for snapping is [U].
- **ECW and MrSID** can't be read in the browser: their SDKs are proprietary. Mercator says so and asks for a GeoTIFF.
- **JPEG 2000** would need OpenJPEG as WebAssembly.

### F7 — Plot styles, SVG and PNG

- **CTB and STB** files can be read: a header of 60 bytes and a compressed text with one block per style (shown by ezdxf). About 200 lines.
- **SVG** can be written in parts. **PNG** at print resolution is larger than a canvas may be in some browsers, so it is drawn in bands and
  written by us. The exact limits are [U].

### F8 — Sharing touches every place that asks who made the drawing

- **Ready:** organisations with roles, invitations and a row rule (`libs/organizations`, in use by SeoTester); snapshots
  (`libs/editor_hosting`); the live channel and the edit lease, with an E2E test of two tabs.
- **Nowhere yet:** share links that fit a drawing, Remix, report and takedown. Of D28's "Editor blocks" only the snapshots landed. Spark's own
  share link shows an object's attributes as JSON, and a drawing is content in chunks.
- **"Only the creator" is assumed in about a dozen places:**
  - the two owner checks in `DrawingService` (`:1039`, `:1055`), called by update, delete, save, images, the lease, the live channel and snapshots;
  - the row filters of drawings, folders and libraries, and filing a drawing in a folder;
  - the quotas, the upload sessions, and the delete and export of an account;
  - the live channel, which sends every change to every socket and never checks again whether someone may still read;
  - the lease, which is held by a tab and not by a person.
- **The privacy policy and the terms become untrue.** They say that data is shown "only to you" and that the operator "shows them to you"
  (`MercatorLegalPages.cs:111`, `:158`; version 2, in force from 2026-12-21). Users then get a new version, announced by the bell.
- **Size:** organisation drawings large (a data migration of real users' drawings); share link medium to large; live viewers medium; report and
  takedown medium; Remix small to medium.

### F9 — A leak that exists today: copied shapes stay in the browser after a sign-out

The browser's cache of drawings is emptied when somebody signs out or another account signs in (main PRD §5.26, `drawing-cache-scope.ts`). The shape
clipboard came later (shortcuts PRD D29) and is not part of it: `clearDrawingCaches` leaves the `mercator-clipboard` database. So on a shared browser
the next user can paste the shapes the previous one copied last, with their texts. Read in the code, not tried by hand.

## 3. Decisions

None yet. The owner's answers come first (§4).

## 4. Questions for the owner

Collected while the investigation runs:

- **Q1 — Sharing:** a pull request of its own, after this one? The investigator says yes: a finished plan is what people share, and sharing moves
  real users' data and changes the legal texts. Against it: every endpoint built now has an owner check that sharing must change later, so this stage
  would start with one place that decides who may read and who may edit.
- **Q2 — Fonts:** may Mercator (the app, not a Spark package) ship fonts under the SIL OFL?

## 5. Spikes

| # | Question | How |
|---|---|---|
| S1 | Can our own writer put 500,000 paths on one page, within the memory of a phone? | The same page through our writer, `@cantoo/pdf-lib` and PDFKit: peak memory, time, size. Open it in Acrobat, Chrome and pdf.js. |
| S2 | Text as text or as outlines? | A Liberation TTF and an OTF, subset by fontkit and by harfbuzzjs: size, selecting and searching text, PDF/A-2b by veraPDF. |
| S3 | Can we read real SHX fonts? | Our reader over the SHX files that the real drawings name, compared with how DWG TrueView draws them. |

## 6. Log

- 2026-12-14: the owner agreed to the investigation. Five investigators: what Mercator has, what real drawings use, Pythagoras and Belgian plans, PDF and
  fonts, and sharing.
- 2026-12-14: PDF and fonts (F4 to F7) and sharing (F8) are in. F9 was found while checking F8.
- 2026-12-14: what Mercator has (F1) and Pythagoras with the Belgian rules (F3) are in. The two decrees were read in full afterwards, because the investigator hadn't found the text.
