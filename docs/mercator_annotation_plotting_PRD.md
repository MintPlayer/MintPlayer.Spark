# PRD and plan: styles, annotation and plotting (Mercator's Stage 4)

**Status (2026-12-15):** merged (#852) and deployed on 2026-12-15: the libraries, the server and the app (§7, steps 1 to 3). The E2E tests of
this stage ran here and found four defects of the app, corrected (§10, 2026-12-15). The tests on CI and the first part of the check by hand in the
browser found more, corrected too (§10, D30 to D47). Still to do (step 4): the rest of the check by hand, a try on a real phone (M8), and the samples
opened in Pythagoras, AutoCAD and Acrobat. A milestone is ticked after those. The decisions in §3 are Claude's
proposal, and the owner's answers to §4 come first.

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

### F2 — What the office puts on its own plans, and what came from others

954 different DWG files and 1,004 different PDF files beside the surveys of one surveying office, of 2005 to 2026. 947 of the DWGs could be read. The scripts and their
counts stay outside the repository.

**This finding was wrong twice before it was right** (§10). The averages hide the few real sheets, and the real sheets are mostly not the office's:

| Drawings with something drawn on the paper | How many | Whose |
|---|---|---|
| One catalogue: the same year, 30 shared layers, in millimetres | 72 | a manufacturer's. They hold 72 of the dimensioned sheets and nearly all title blocks with attributes and pen tables |
| **With the layer that the office's import of measurements makes** | **76** | **the office's,** though about one in ten has another firm's title block |
| Others | 30 | not known |

In all, 649 of the 947 drawings have that layer. Most of them (about 500) are plain exports: one sheet with one view, and nothing else on the paper.

**On the office's 76 sheets:**

- text on every one, 171 at the median; **lengths beside lines on 53 %,** short names beside corners on 88 %; hatches on 87 %;
- dimensions as AutoCAD knows them on 13 %; a title block as loose text and lines, never with attributes; no pen table;
- images on about half, probably the map, the logo and the table [U];
- one view at the median, at 1:200 (47 %) or 1:500 (32 %); 37 of the 76 have paper that is not an A size.

**On 23 of the office's delivered plans,** looked at one by one (a spread sample of PDFs, 2021 to 2026):

| On the plan | Plans | | On the plan | Plans |
|---|---|---|---|---|
| The scale, written | 23 | | Legend | 10 |
| North arrow | 16 | | Cadastral map of the place | 9 |
| **The office's title block,** the same in all years: logo, client, plan number, revisions, scale, date, the signer's name and number | 13 | | Areas | 8 |
| Lengths along lines | 12 | | **Corner names** | 7, all 6 boundary plans among them |
| **Dimension lines with arrows** | 11, none of them a boundary plan | | More than one view | 6 |
| | | | Table of coordinates | 4 |
| | | | Aerial photo | 3 |
| | | | Scale bar | 0 |

- So half of the plans have dimension lines, on façades, sections and designs, though few are stored as dimensions in the DWG. A boundary plan has lengths and corner names instead.
- **Fonts: two kinds matter.** In the office's DWGs, 80 % of the texts name `txt.shx` or `italic.shx`, AutoCAD's pen-like fonts. On the PDFs that Pythagoras wrote, the characters are Arial, and
  sometimes Calibri, Times New Roman or Cambria. 96 of its 650 drawings have letters outside ASCII: ë, ², °, é, ö, ç, Ø.

**Over all 947 drawings:**

- **Dimensions** are linear or aligned in 143 of the 145 drawings that have any. Of all 16,641 dimensions, those in blocks included, 857 have a typed text:
  - 493 keep the measured value and add something to it, and 124 are words;
  - **240 have a typed number in its place,** in 37 drawings. 78 of those are the measured value, 110 are within 2 % of it, and 52, in 21 drawings, are further off. The comparison allows for
    another unit, but not for every setting of a style, so the 52 are an estimate.
- **Text** is nearly always MTEXT (71 % of the drawings; TEXT 11 %). Its codes, as a share of all drawings with their blocks: font 77 %, underline 39 %, new
  paragraph 29 %, colour 15 %, height 9 %, stacked fractions 0.8 %.
- **Hardly used:** multileaders 1.1 %, external references 0.8 %, old leaders 0.3 %, MLINE 0.3 %, PDF underlays 0.3 %. Annotative shapes 1.1 %. No drawing has
  a TABLE, as far as the reader shows. Fields: 8 % at most.
- **Scales of the views:** 1:500, 1:200, 1:100, 1:50 and 1:1000 most often. This is computed from the view's height, so it is an estimate.

**The PDFs show how plans leave the office.** 437 of them are plans (1,000 lines or more, not from an office program):

- **Paper: 160 (37 %) are not an A size.** 101 of those have the height of an A size, mostly A1 or A3, with a length of their own. The longest is 3.05 m. A3 95, A4 69, A1 67, A2 28, A0 18.
- **Lines on a plan:** half have fewer than 11,000, one in ten more than 95,000, five more than 500,000, and the largest 1.1 million.
- 59 % have text as characters that can be searched, and 33 % have layers. 95 % are one page. None is PDF/A.
- More than half (238) were printed through a PDF printer. The 132 that name no program are Pythagoras' own: its mark is in the names of their fonts, and 95 % have layers.

**Their limits:** it is one office. "Plan", "real sheet" and "the office's" are rules, not a judgement per file, except for the 23 plans. Of 3,253 DXF files only 200 were sampled, and 9 in 10 are raw measurements
from an instrument, so they say nothing here.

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

- **No library streams one page.** A drawing can put 500,000 paths on one page; five of the 437 real plans do (F2). pdf-lib (MIT, no release since May 2022), its maintained fork
  `@cantoo/pdf-lib` (MIT) and jsPDF (MIT) build the document in memory. PDFKit (MIT, November 2026) streams its output, but buffers a page's content.
- **Our own writer is estimated at 1,500 to 2,500 lines.** It needs: objects and cross-reference table, a content stream in chunks, resources,
  layers (optional content groups), fonts and images. An A0 sheet and the longest real plan (3.05 m, F2) fit within PDF's own limit of 14,400 units (5.08 m), and the law doesn't ask for PDF/A (F3), so neither
  `UserUnit` nor PDF/A is needed for a plan.
- **Compression needs no package:** the browser's `CompressionStream('deflate')` writes the format PDF uses (S1).
- **S1 is done (2026-12-14): our own writer is worth it.** One A0 page with 1.1 million separate lines, in a worker of headless Chromium, where an empty page takes about 70 MB:

  | | Time | File | Memory at its peak |
  |---|---|---|---|
  | Our trial writer (244 lines of code) | 2.6 s | 16 MB | 174 MB |
  | PDFKit | 8.1 s | 27 MB | 860 MB |
  | `@cantoo/pdf-lib` | 9.5 s | 43 MB | 910 MB |

  - On the main thread, slowed down four times as a stand-in for a phone: 10 s, 31 s and 52 s. No real phone was tried.
  - pdf.js, Chromium's viewer and pypdf open the files. Layers switch, and the sizes of A0 and of 3.05 m × 0.594 m are right. Acrobat was not tried.
  - One content stream of 16 MB takes Chromium's viewer 10 to 40 s to show, so a page is split into several.
  - **A PDF underlay stays sharp in our PDF:** `@cantoo/pdf-lib` reads the other file, and our writer takes its page over as lines and characters. Encrypted files work with their password.
    Damaged files, turned pages and the other file's layers were not tried.
  - `DrawSink` needs: the end of a shape, dashes as a pattern, arcs, characters instead of places in the atlas, hatch patterns, clipping, images and pens.
  - **The estimate is now 1,900 to 2,400 lines,** of which fonts are 400 to 700.

### F5 — Fonts: good free replacements exist, but their licence is the owner's choice

| Font in a drawing | Free font with the same widths | Licence |
|---|---|---|
| Arial, Times New Roman, Courier New | Liberation Sans, Serif, Mono | SIL OFL 1.1 |
| Calibri | Carlito | SIL OFL 1.1 |
| Tahoma | only Wine Tahoma | LGPL [U] |

- **The OFL is not on the repository's list of permissive licences** (MIT, Apache, BSD). It covers the font file, not the program that uses it.
- **Outlines:** opentype.js 2.0.2 (MIT, released 2026-12-12). **Subsets for the PDF:** fontkit 3.0.0 or harfbuzzjs 1.6.4, both MIT.
- **S2 is done (2026-12-14).** Both licences were read in the files themselves: SIL OFL 1.1, with the family's name reserved.
  - A subset inside a PDF is allowed without more. A changed file for the browser, WOFF2 included, is a "modified version" and may not carry the name Liberation or Carlito. So the original TTF files
    are served, compressed on the way (Brotli, within 15 % of WOFF2).
  - The widths are the same as those of Arial, Times New Roman, Courier New and Calibri. The height of the capitals is not: 4 % lower in Sans, 15 % higher in Mono. So a text is scaled by the capitals
    of the font it names.
  - The characters of a plan take 6 to 8 KB per font in the PDF, with a subsetter of our own of about 100 lines. The text can be selected and searched in pdf.js and in Chromium's engine.
- **S3 is done (2026-12-14): the 71 SHX files are no text fonts.** 13 are index files of another program, and the other 58 (34 different) hold symbols for line types. Our reader of 170 lines reads all 34.
  A real text font has not been read yet, so text in a loaded SHX font is not promised.
- **Newstroke is the stroke font** (the owner asked for "an open font that carries all important characters", 2026-12-14). KiCad draws with it. Its glyph files in KiCad's repository
  (`tools/newstroke`) are CC0. KiCad's commit `4b85adb7` of 2015-11-19 names the author's permission for that; before, it was CC-BY.
  - It has all 175 characters tried: Latin letters with accents, ², ³, °, ±, Ø, €, ‰, ≤ and others. Seen beside the rest in one picture.
  - The C++ file that KiCad generates from them has a GPL header. Mercator's table is made from the glyph files, never from that one. Tried: 353 characters take 4.3 KB compressed. Of the 317 that were
    compared with KiCad's own table, all widths are the same and 312 have the same strokes.
  - **`txt` and `italic` become the stroke font, never Arial.** Pythagoras draws them as strokes too: of the `txt` texts of 5 drawings, none of 198 is text in its PDFs, where an Arial text is (strokes
    inferred from that and from the number of lines, not seen).
  - **The letter widths are measured now** (M2, 2026-12-14), as a factor on Newstroke's own widths. `txt`: letters 1.03, digits, point and comma 0.90. `italic`: letters 1.03, digits 0.66, leaning
    25.3 degrees (280 strokes; 80 % of them between 24.0 and 25.7).
    - From the drawings: 104 `txt` texts of two or more digits in 6 files, 54 texts of letters in 10 files. A digit takes 0.83 of the text height.
    - From the strokes in Pythagoras' PDFs: 5 drawings fitted to 27 PDFs. A `txt` digit takes 0.86 there (63 texts), so a user of Pythagoras sees less than 3 % difference.
    - The spike's 0.83 for all characters was wrong: it counted texts of one digit, whose two points say nothing about the width.
    - **Weak spots:** `italic` rests on 225 texts of digits, nearly all from one drawing, and 15 of letters. Its real letters are rounder than Newstroke's, so the look differs a little. The line distance
      could be measured on 5 texts only and stays at AutoCAD's.
  - *Rejected:* Hershey, whose own letters are ASCII only; the EMS fonts (OFL, 154 of the 175); Relief SingleLine (OFL, 170, a good second); LibreCAD's fonts (GPL, or no licence named).
- **SHX:** Autodesk documents the source (`.shp`), not the compiled file. Our own reader is realistic, about 300 lines. Autodesk's own SHX
  files are never shipped (D16).

### F6 — Backgrounds: GeoTIFF and PDF yes, ECW and MrSID no

- **GeoTIFF** is read already (`geotiff` 3.0.5, MIT, in `libs/mercator/core`), with windows and overviews. A **world file** is six numbers.
- **PDF underlay:** pdf.js 6.5 (Apache-2.0), about 505 KB compressed, loaded only when a drawing needs it.
- **S6 is done (2026-12-14): pdf.js is good for drawn plans, not for large scans.** Headless Chromium on a laptop; no phone was tried.

  | Page | First picture | One zoom step | Memory at its peak (page process / graphics process) |
  |---|---|---|---|
  | 11,000 lines | 0.16 s | 0.02 s | 228 / 140 MB |
  | 95,000 lines | 1.0 s | 0.2 to 0.4 s | 886 / 1,179 MB |
  | 562,000 lines | 2.3 s | 0.4 to 0.9 s | 1,396 / 378 MB |
  | 1.13 million lines | 1.2 s | 0.1 to 0.4 s | 748 / 512 MB |
  | A scan of 147 megapixels (JPEG) | 0.8 s | 0.1 to 0.25 s | 1,672 / 6,371 MB |
  | A scan of 127 megapixels (black and white) | 2.1 s | under 0.01 s | 2,668 / 7,193 MB |

  - A redraw for every zoom step is too slow, so tiles of the page are kept and reused while the user moves.
  - With the browser held to a quarter of one core, the plan of 95,000 lines took 21 s to its first picture, and the black and white scan failed.
  - **Its lines come out,** with their places: 91,857 segments of the 95,000-line plan in 0.9 s. So drawing tools can snap to them. Clipping is reported but not applied, so we do that ourselves.
  - Its layers are listed and can be switched, at the cost of a redraw.
  - Mercator's model has the underlay and its definition, but the drawing's list of PDF definitions (`ACAD_PDFDEFINITIONS`) is only a name so far: nothing reads or writes it.
- **S5 is done for a computer (2026-12-14): a phone can't show the largest scans from the stored file.** The largest JPEG has 267 megapixels (10.8 MB); the largest file (23 MB) has 215.

  | JPEG | Time | Memory of the page process |
  |---|---|---|
  | 9 megapixels | 0.05 s | 173 MB |
  | 70 megapixels | 0.4 s | 905 MB |
  | 267 megapixels | 1.3 s | 1,150 MB |

  - Asking the browser for a cut-out or a smaller copy doesn't help: it decodes the whole picture first (267 megapixels: 1,157 MB for a cut-out).
  - 215 and 267 megapixels can't be one texture on this laptop either (16,384 pixels per side at most). 4,096 is taken as safe for a phone [U].
  - So above about 10 megapixels a picture is shown in tiles. As WebP with loss, the tiles of the full size and the smaller levels together take 1.13 to 1.2 times the JPEG; without the full size
    0.35 to 0.38 times. At half size an old plan can be read, but tracing needs the full size (two scans looked at).
  - **Reading row by row solves the memory.** All 582 JPEG scans allow it (baseline, none progressive). A .NET port of libjpeg (LibJpeg.NET, BSD-3) reads 267 megapixels in 4.0 s with 57 MB, and
    LibTiff.NET (BSD-3) a black and white scan of 70 megapixels in 0.2 s with 30 MB. Neither is in the repository yet. SkiaSharp (MIT), which the repository uses already, writes the WebP tiles.
  - *Not measured:* a row-by-row reader in the browser (none could be built here), and the time the server needs to write the tiles.
  - Spark's own image processing (`IImageProcessor`) doesn't fit: it writes every image anew, which D25 forbids, and decodes it whole.
  - **Without loss,** an aerial photo (public domain, 22.5 MB raw) takes 14 % as WebP, 18 to 20 % as PNG and 21 to 31 % as Deflate. Every browser can write PNG; only Chromium writes WebP without loss [U
    for Safari]. A black and white scan is smallest in the format it has already (G4).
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
the next user can paste the shapes the previous one copied last, with their texts. Read in the code, not tried by hand. It has a pull request of its
own (#848, owner, 2026-12-14), because it is live today.

### F10 — A dimension can be built, but not always as the other program drew it (S4, 2026-12-14)

- **What the real dimensions are:** 16,641 in 164 drawings. 98.8 % are linear or aligned. Radius 83, ordinate 112 (one drawing), one angle, no diameter and no arc length. Two thirds change something
  of their style for themselves. None has tolerances, limits or a second unit. 23 drawings have a decimal comma.
- **A trial builder of a day** made 16,443 of them again and compared them with the block in the file. The same in every part, within 0.04 of the text height (0.1 mm for a text of 2.5 mm):

  | Drawings | Dimensions the same | Mean per drawing |
  |---|---|---|
  | The manufacturer's catalogue (72, one dimension style) | 95 % | 95 % |
  | All others (90) | 41 % | 50 % |
  | Of those, saved as 2007 or later (61) | 46 % | 59 % |

  - The report's "70 % per drawing" is the mean over both groups, so the catalogue lifts it. The split is my own count. The rules were tuned on these same drawings, so the numbers flatter.
  - In the other drawings the number is right in 97 %, the arrows in 77 %, the place of the text in 77 %, the dimension line in 63 % and the extension lines in 49 %.
  - 3,041 dimensions in 15 drawings have end marks of the program's own. Why the extension lines differ in 23 mostly old drawings is not found.
- **The link to the shapes** (DIMASSOC) is in 99 drawings, all of 2007 or later. Autodesk documents it for DXF. For DWG, ACadSharp (MIT) reads it and serves as the example. The work is less in the
  format than in finding the points again after every change.
- ACadSharp's own way to build the block is no base: 0.2 % came out the same.

## 3. Decisions (Claude's proposal, from the evidence; the owner may override)

### Sizes and text

- **D1 — Texts, dimensions and tables have a size on paper.** A new one is given in mm and drawn at that size × the drawing's scale, as a print-size symbol is
  (styles PRD D4, D29). When the drawing's scale changes, they change with it. A text with a height in metres stays possible.
  - *Rejected:* making AutoCAD's "annotative" shapes. They disappear in a view at another scale (F3), and 1.1 % of the real drawings use them. A file that has them keeps them.
  - **On a sheet, a size on paper is that size, whatever the scale** (2026-12-15, *mine*, found while proving the conversion). A unit of a sheet already is a piece of paper, so n mm are
    n ÷ (the sheet's mm per unit) units. Many real sheets are drawn in metres, so a unit is never taken for a millimetre. One helper (`annotation-space.ts`) gives the size in each space, and
    every command and the worker use it.
  - **What follows a change of the scale** (2026-12-15, *mine*, found by hand: from 1:500 to 1:1000, every dimension, label and table kept its old size in the drawing,
    so it was half as large on paper). In the same undo step as the scale:
    - every dimension style's DIMSCALE times (new n ÷ old n), which builds its dimensions again (D28). The style dialog then reads the same millimetres;
    - the model's boundary labels, from the options their line keeps, at the new scale. One moved by hand keeps its place and takes the new height;
    - the model's legends, from their size on paper, and its north arrows and scale bars, at the new scale;
    - the model's tables of coordinates, times the same factor: they keep their unit, not a size in mm.
    - A dimension on a sheet always keeps its own DIMSCALE (`sheetDimOverrides`), so it stays. It used to keep one only where it differed from its style's, and then the
      style's new DIMSCALE doubled it: `scale-follow.spec.ts` sees 5 → 10 without that line, and passes with it.
    - *Not followed:* a model dimension with a DIMSCALE of its own (an override written by another program) keeps it; a table of coordinates whose points are gone stays.
    - *Rejected:* scaling a table's INSERT (a refresh would make its block at the old size again, and the insert would scale it twice), and following only the styles Mercator
      made. A drawing from another program with no scale is read at 1:500 (`DEFAULT_DRAWING_SCALE`), and the dialog shows its sizes at that scale, so following every style
      keeps what the dialog shows.
    - *Why:* before, every size on a sheet was the drawing's: at 1:500 a text of 2.5 mm came out 1.25 mm, and a scale bar for 20 m was 20 mm long instead of 40 mm. A wrong scale bar on a legal
      plan is the worst mistake this stage could make.
    - *Proven:* `annotation-space.test.ts` (a 20 m bar is 40 mm on paper within 0.01 mm, on sheets in mm and in metres) and `sheet-annotation.spec.ts` (the same through the worker).
  - **A north arrow or a scale bar on a sheet belongs to one view, by the view's own handle** (2026-12-15, *mine*). On a sheet with one view that one is taken. On a sheet with more, the command asks to click in the view it belongs to,
    and says which one it took and at what scale. When a view's scale or turn changes, its arrow and bar are made again in the same undo step; a copied sheet's arrow and bar follow the copy's views.
    The check before plotting says when one doesn't match its view, and a click on it opens its sheet and selects it.
    - *Why:* a plan often has two views, the plan and an overview at 1:10,000; the first view was always taken. And nothing followed its view, because the command gave `current` where the worker looked for `yes`.
      The check never received what the drawing holds, so it found no table out of date either.
    - *Rejected:* the view of the sheet as a whole (wrong with two views), and asking always (needless with one).
  - **A dimension on a sheet has paper sizes and shows the real length** (2026-12-15, *mine*): with its points inside one view, the length in the drawing, through a factor (DIMLFAC) kept on the dimension itself,
    so AutoCAD shows the same number. With its points on the bare paper, the length in mm. The number follows a change of the view in the same undo step.
    - *Evidence:* real surveys hardly use it: 7 dimensions on paper in 700 of the files, in 2 of them. So a rule that AutoCAD reads the same way was chosen over a link to the drawing (DIMASSOC 2), which no real file used to measure through a view.
    - *Known:* the cursor doesn't snap to the drawing's shapes through a view; on a sheet the user clicks the points by eye or on the sheet's own shapes.
  - **Print-size symbols, hatches and line styles take the print scale of the space they are in: the drawing units in one metre of paper** (2026-12-15, *mine*). That is n in a drawing in metres, n × 1000 in a
    drawing in mm, and 1000 ÷ (mm per unit) on a sheet. A symbol's INSERT scale is its factor × that ÷ 1000.
    - *Why:* the styles stage took every drawing for metres: a symbol of 3 mm came out 1,000 times too small in a drawing in mm (architects' plans, which surveyors receive) and 500 times too big on a sheet.
      In a drawing in metres the number is the same as before, so no file needs a migration. Every reader of the mark (the renderer, copies, patterns, EXPLODE) already treated it this way.
    - A line style is one record for the drawing and its sheets, so it stays written at the model's print scale. A line on a sheet gets its own linetype scale (group 48), the sheet's print scale ÷ the model's,
      so AutoCAD draws it at the same size. A change of the drawing's scale leaves what is on a sheet as it is, and sets those factors again in the same command.
    - A shape pasted into another space takes that space's print scale, and a line style pasted in from another drawing is written at this drawing's print scale.
    - *Rejected:* a print scale per line style per space (a DWG has one record per name), and leaving sheets to the drawing's scale (wrong on every plan with a symbol on its sheet).
- **D22 — In a view at another scale, texts and line weights grow with it, unless the view has a correction** (owner, grill 3, 2026-12-14). A text of 2 mm on a 1:500 plan is 4 mm in its 1:250
  detail, as the file says and AutoCAD shows. A view can have a factor that corrects it, as Pythagoras' "Scale Factor" does (its manual: a 1:500 drawing in a 1:250 view
  doubles them).
  - The factor is kept in Mercator's own data in the file, because a DWG has no place for it. AutoCAD then shows that view otherwise than our PDF, and the view's settings say so.
  - *Rejected:* growing only (the texts of a detail would have to be written again on the paper), and always the same size (every DWG would differ from its PDF without anyone having chosen it).
- **D2 — A font is found in three steps:** one the user loaded, then a free font with the same widths (F5), then a stroke font. The drawing says which fonts were
  replaced. The file keeps the name it had. SHX files are read by our own reader (S3); Autodesk's are never shipped (main PRD D16).
  - **Mercator ships Liberation (Arial, Times New Roman, Courier New), Carlito (Calibri) and a stroke font** (owner, grill 4, 2026-12-14). The first two are under the SIL OFL, whose
    text stands on the app's licences page. The rule of permissive licences is about Spark's packages; none of these fonts goes into one.
  - **The stroke font is Newstroke (CC0),** upright for `txt` and the like, slanted for `italic` (F5). It was Hershey in the owner's answer. That has no é, ë, ² or °, and 80 % of the texts in the
    office's own DWGs name `txt` or `italic` (F2).
  - They are downloaded only when a drawing needs them.
  - *Rejected:* one font for everything (texts would run out of their title block), and the Arial installed on the user's computer (only Chrome and Edge on a computer can
    read it, and a drawing would look different per device). The last can be added later.
  - *Accepted:* the letters are not identical to Arial's. Verdana (15 of the 947 drawings) and Tahoma (2) have no free font with the same widths.
- **D3 — Formatted text is drawn and edited as it is:** font, height, colour, underline, paragraphs. The editor keeps what it can't show, where it now drops stacked text and columns (F1).

### Dimensions, leaders and tables

- **D4 — One builder makes the block of a dimension, a leader and a table,** for the screen, the plot and the file. It is a library of its own in `libs/mercator`, without the app or
  Angular. It is checked against the blocks in the 145 real drawings with dimensions (S4).
- **D28 — The block of a dimension in a file stays as it is until that dimension, or a shape it follows, changes** (*mine*, from S4). Opening, plotting or saving a drawing never redraws one, because our
  block is the same as the stored one for only 41 % of the dimensions outside the catalogue (F10).
  - A changed one is built again by our rules, from its own style. If the old block was not as our builder makes it, the change can be seen, and Mercator says so once for the drawing.
  - **Settings are read from the old block first** (*mine*, 2026-12-14, from building it). A changed dimension keeps its scale, the length of its extension lines and their distance as the old block shows
    them, where the style in the file says something else; its other settings come from its style. So fewer dimensions look different after a change: built that way, 59.5 % of the 15,330 outside the
    catalogue are equal, against 46.2 % from the style alone. Without the 2,062 that hold a program's own marks it is 68.8 % against 53.4 %. I ran the comparison from the style alone again and got the same.
  - *Rejected:* building all of them again on opening (a plan would look different without anyone having changed it), and copying every program's own marks.
- **D5 — Linear and aligned dimensions come first,** one by one, in a chain and from a base line. Radius, diameter, angle, ordinate and arc length follow. Tolerances, limits and second units are kept
  and can't be edited: no real dimension has them (F10).
- **How far the link of D6 goes** (measured 2026-12-14): of 3,046 real links 2,372 (77.9 %) are read in full, and the 1,840 of them that can be written came back the same after writing and reading. The other 674
  belong to a shape inside a block: they are kept as they are, and such a dimension doesn't follow. ACadSharp stops reading each point of a link early, so the layout comes from the files themselves.
- **D29 — A leader is a real MULTILEADER in the file; a table, a legend, a north arrow and a scale bar are one block** (*mine*, 2026-12-14, while building). AutoCAD's users can then edit a leader as one object,
  and a table moves as a whole and looks the same in every program.
  - *Rejected:* loose shapes that only Mercator knows belong together (the first version: in another program they fall apart), and a real ACAD_TABLE (Mercator refreshes these tables from the drawing, so nobody
    edits their cells by hand elsewhere; it would be much work for that).
- **D6 — A dimension follows its shapes.** The link is written as AutoCAD writes it, which today is dropped (F1).
- **D23 — A typed number is kept, and a panel lists them all** (owner, grill 5, 2026-12-14: "A - maybe we can provide a panel that lists all typed numbers").
  - A typed number that differs from the measured length by more than its own rounding gets a mark on the screen, never on the plot: 12.35 for 12.347 gets none.
  - **The panel** lists every dimension with a typed number: the number, the measured length and the difference, with those that differ first. A click zooms to it. For one or for several
    rows: "it is meant this way", which takes the mark away and is kept in the drawing, or "use the measured length". A typed text that keeps the measured value is not in the list.
  - The check before plotting (D12) counts those that are not settled.
  - *Why:* a number typed on purpose exists, such as a length from a deed. One that nobody corrected after a change looks the same on paper, and may have legal weight.
  - *Rejected:* keeping it silently, as AutoCAD does, and not allowing it (people would write a loose text instead, which nothing can check).
- **D7 — One command labels a boundary:** the length of every segment, and the name of every corner. The law asks for both (F3), and Pythagoras works this way instead of with dimensions.
- **D8 — The table of coordinates and the legend follow the drawing.** In Pythagoras they stay as they were when made (F3). A plan whose table differs from its drawing is wrong.
  - **A legend explains what the model holds** (2026-12-15, *mine*, found by hand: a legend listed a template's "North arrow A3" and "Title block A3", which stand on the
    sheets). A symbol or a hatch on a sheet's own paper (its title block, north arrow, a logo) belongs to the sheet, and is left out. Each symbol is drawn to fit its swatch,
    its middle on the swatch's middle: the template's north arrow (30 mm in a drawing in metres) drew 24 times the swatch before. `legend-items.spec.ts` and
    `labels-tables.test.ts` hold both; the first lists the sheet's symbol too without the change.

### The sheet

- **D9 — A sheet is the file's own layout,** so AutoCAD shows the same. A new one starts from a template (D24). Views can be added, turned, locked and given their own hidden layers.
  - **Around the sheet is grey** (2026-12-15, *mine*, found by the E2E test of the panes side by side). A sheet is drawn for paper, so a colour 7 is black on it
    and off it, as in AutoCAD. Around the sheet the frame kept the model's background (RGB 30): a line drawn there could not be seen, and a 40-pixel line added no
    edge to the layout's copy. The frame is cleared to a middle grey now (`SHEET_SURROUND`, RGB 128), against which black lines, colours and the white sheet with
    its shadow all show. Proof, by hand on the same layout: the line above the sheet adds 89 edge pixels to the copy, and 0 before; the E2E test holds it.
    Evidence for AutoCAD: its users call it "the grey area outside the paper sheet", and one Autodesk forum reply gives its colour as 191,191,191.
    *Rejected:* the model's dark background (what is drawn there can't be seen), AutoCAD's light grey (little contrast with the white sheet, in an app that is dark
    around it), and a colour 7 that is white off the sheet and black on it (a line can cross the sheet's edge; AutoCAD draws one colour for the whole layout).
- **D10 — Paper is an A size, or an A size's height with any length.** More than a third of the real plans are not an A size (F2). The length can follow from the drawing.
  - The forms of "New sheet" and "Page setup" have the length in mm: empty is the A size's own, a larger number makes a long sheet (`User_…`), less or no number is refused (2026-12-15, found by the E2E tests:
    the model had the length, the forms didn't). "Page setup" starts from the chosen sheet's own paper; before, it showed A3 whatever the sheet had, so OK on an A1 sheet made it A3.
    It sends no change when nothing changed. Proven by `paper-form.spec.ts`.
  - *Not yet:* the length doesn't follow the drawing by itself; the user types it.
  - **A sheet is plotted as the screen shows it** (2026-12-15, *mine*, found by hand). A landscape sheet's page setup stores the paper upright and a quarter turn
    (297 by 420 mm and 90 degrees), and the plot gave the paper as it comes out of a printer: a portrait PDF page with the drawing on its side, which the plot dialog
    called "A3 portrait". The app now plots with the library's `uprightPages`: the page is 420 by 297 mm with no `/Rotate`, the dialog says "A3 landscape" and
    the preview is landscape; a long sheet reads 2600 × 594 mm. `plot-run.spec.ts` holds it and fails with the old default.
    *Rejected:* the paper as it comes out (a PDF is read on a screen first, and a printer turns a page to its paper), and a portrait page with `/Rotate 90` (a viewer
    shows it upright, but a program that ignores `/Rotate` shows it on its side).
  - **A layout without a paper size gets one** (2026-12-15, *mine*). A drawing that never had a page setup has a width and height of 0: 11 of the 29 layouts the plot was compared on. It gets
    the size in its paper's name (`ISO_A0_(1189.00_x_841.00_MM)`, `A3`, `Letter`), or else A3, through `paperSizeOf`, which `sheetOf` calls. So the screen, the sheet commands and the plot see the
    same paper. Before, the screen showed no paper and the plot refused with "no paper size". *Rejected:* the fallback in the plot alone (the screen and the plot would disagree), and rounding the
    paper's own shapes up to a standard size (`paperSizeOf` can, but where `sheetOf` is called the shapes aren't known; left for later).
- **D11 — A title block is a block with attributes,** and part of a template (D24). What Mercator knows fills itself in: scale, date, coordinate system, sheet number. Other
  programs see plain text.
  - The office's title block is loose text, never attributes (F2). So when a sheet is saved as a template, Mercator lists the texts on the paper. The user ticks those that differ per plan and gives each a
    name. They become fields, and their content is emptied.
- **D24 — A new sheet starts from a template in the library** (owner, grill 6, 2026-12-14). A template is a whole sheet: the paper, the title block with its logo, the place of the views, the
  legend, the north arrow, a scale bar if wanted (none of 23 delivered plans has one) and the pen table. "New sheet" asks for a template and a scale.
  - Any sheet of any drawing can be saved as a template, so an office's own sheet comes in by uploading its DWG. The title block's fields are emptied then, so no client's data comes along.
  - Mercator brings a few plain ones: A4, A3, A1 and a long one (A1 high, 2 × A1 long). Each has margins of 10 mm, one view beside a title block of seven rows, and a north arrow that follows the view; the scale, date,
    coordinate system and sheet number fill themselves in. They were missing until 2026-12-15 (found by the E2E tests). They are made in the browser on the starter's document as it is read, with the same code that
    writes every sheet, so the server and the starter's file are unchanged (*mine*: a DXF written by hand in C# would duplicate that code, and only the browser reads it back). Proven by `plain-templates.spec.ts`.
  - A table on a block that another table shows too (a copied sheet, two sheets from one template) gets a block of its own when it is made again, so the other sheet stays as it was (2026-12-15; the spec fails without it).
  - **A plain template's frame is the printable area** (2026-12-15, *mine*, found by the E2E test that clicks the title block). A sheet's paper space starts at the printable area's
    lower left corner, the margins in from the paper's (`sheetOf`). The frame was drawn from the margin to the size less the margin, so it stood 10 mm too far right and up and ran
    off the printable area. It now runs from 0 to the size less both margins; `plain-templates.spec.ts` checks it against `sheetOf(layout).printable`.
  - The coordinate system field writes the name with the code, `Lambert 72 (EPSG:31370)`, as a plan says it.
  - A template that changes later leaves the sheets made from it as they are. Mercator offers the update, as it does for placed symbols (library update PRD D5), and the user chooses.
  - *Rejected:* only the title block from the library (the rest would be placed by hand on every plan), and copying a sheet from another drawing (its client's data comes along).
- **D12 — A check before plotting a boundary plan.** It goes through the decree's list (F3) and says what is missing. It never stops the plot.

### Plotting

- **D13 — Our own PDF writer, fed by the code that draws the screen** (S1, F4). It is a library of its own that knows nothing of Mercator. Only a PDF underlay needs `@cantoo/pdf-lib` (MIT), to read the
  other file, and it is loaded only then.
- **D14 — The PDF has characters that can be searched and layers that can be switched,** one file per sheet or one for all. It is not PDF/A: the law doesn't ask for it (F3), and no real plan is (F2).
- **D15 — Pens:** without a pen table, a plot has the colours and weights of the screen, or all in black. A CTB or STB file can be loaded.
- **D16 — SVG and PNG** come from the same code.

### Pictures

- **D17 — An image is stored with the drawing and counts in its storage.** It is placed by its GeoTIFF or world file, or by points picked on it, with the fit that Stage 3 has (surveying PRD D21).
  Its size is shown before it is added.
- **D25 — Images are stored without any loss** (owner, grill 7, 2026-12-14: "Can we do a form of lossless compression"). What is compressed already, such as a JPEG, is kept byte for byte, so it
  can be downloaded again as it was. What isn't, such as most TIFF files, is compressed without loss.
  - *Evidence:* the 1,419 large images in the real PDFs are compressed already, all but one. A JPEG scan takes 0.46 MB at the median and 23 MB at most. Compressing a JPEG again without loss makes it
    larger. An aerial photo without loss takes 18 to 20 % of its raw size as PNG (S5), which every browser can write and read.
  - *Mine:* what isn't compressed yet is stored as PNG. The tiles for the screen are made from the original, with loss. They can be made again at any time, and the plot and the download use the original.
  - A download as DWG or DXF is a ZIP with the images beside the drawing, since a drawing holds only their names. An upload that names an image asks for the file, and it can be skipped. None of
    the 94 real drawings with an image has its file beside it.
  - *Rejected:* the uploaded file plus pieces of it (stored twice; since revised for large scans by D27), compressing photos with loss (my proposal), and only what the plot needs (tracing an old plan needs more than the paper shows).
- **D27 — The server cuts a large scan into tiles and keeps them beside the file** (owner, 2026-12-14: "Yes you may store sliced images. I'll leave it all up to you"). A phone can't show a large
  scan without them (S5). The owner left the details to me. *Mine:*
  - They are a temporary copy, made after the upload, row by row, in WebP with loss. The file itself stays as it is (D25), and the plot and the download use the file.
  - They don't count in the account's 500 MB: they can be made again at any time, and counting them would make a scan cost about twice its size.
  - They are deleted when the drawing hasn't been opened for 30 days, and together with the scan or its drawing. Opening the drawing makes them again.
  - Whoever may read the drawing may read its tiles, and nobody else (D18).
  - The server makes none when its disk runs low. The scan is then shown at a reduced size, and Mercator says so. No such check was found in Mercator today.
  - *Rejected:* keeping them for good and counting them, and no tiles at all.
- **D26 — PDF underlays are in this stage after all,** scans and drawn lines both (owner, grill 8, 2026-12-14). This revises D21, which had moved them to sharing a few questions earlier.
  - *Why it came back:* I had said that a scanned plan can go in as an image. The real scans are PDF files: 216 of the 1,004 hold exactly one large picture. *Rejected:* taking only the picture out
    of a scanned PDF (my advice), and images only.
  - The PDF is kept as it is, and counts in the storage. A page is chosen, placed as an image is (D17), and written into the DWG as AutoCAD's own underlay, with the file in the ZIP.
  - A page with drawn lines is drawn by pdf.js (Apache-2.0), in a library of its own that is loaded only when a drawing has one. Its tiles are kept (S6).
  - *Mine, after S6:* a page that is one large picture is still an underlay, and its PDF is kept whole. Only the drawing on the screen differs: Mercator takes the picture out of the page and shows it in
    tiles as it does an image (S5), because pdf.js takes gigabytes for it.
  - *Mine, S6 allows it:* drawing tools snap to its lines, and the plot keeps them as lines (S1).

### How it is built

- **D18 — One place decides who may read and who may edit a drawing,** before anything else is built (F8). It answers "the creator", as today. Sharing then changes one place.
- **D19 — One pull request for the stage,** as the owner chose for Stage 3 (surveying PRD §7).
- **D20 — Sharing is not in this stage** (owner, grill 1, 2026-12-14). It gets a pull request of its own right after this one (#849), because it decides who sees the
  drawings users already have and needs new legal texts. D18 prepares it. This revises the main PRD's Stage 4 (D15, D26).
  - *Rejected:* both in one (plotting would wait for the legal texts), sharing first (a finished plan is what people share), and only a link now (it needs most of the same parts).
  - *Accepted:* until then, colleagues get a file. D18 is built before the rules of sharing are known, so a part of it may be redone.
- **D21 — External references come with sharing** (owner, grill 2, 2026-12-14: "Along with the sharing feature"), so in #849. 3 % of the real sheets have one (F2). A reference points to a
  file on somebody's computer, so in Mercator it becomes another drawing of the account, and who may read that one is a question of sharing.
  - A file that has them keeps them, in the same format and version (F1). *Mine:* on opening, Mercator says that the drawing has one that it doesn't show.
  - PDF underlays were part of this answer, and came back with grill 8 (D26).
- **D30 — Three tool windows where Annotate was one** (2026-12-15, *mine*, from the browser tests on CI, run 49489918332). Annotate held texts, dimensions, leaders,
  labels, tables, sheets, views, plotting, blocks and pictures, and was 820 px high. On the tests' screen (1520 × 860, a dock of about 1280 × 750) the floating windows then
  took three columns over the drawing, and about 22 tests of earlier stages clicked on a window instead of the drawing.
  - Annotate keeps texts, dimensions, leaders, labels and tables (319 px). **Sheets** has sheets, views and plotting; **Insert** has blocks and pictures. Both start closed,
    right after Annotate, and open from the tool windows menu. A probe of the placement gave two columns at 1280 × 750: [select, navigate, measure], [draw, annotate,
    survey], [modify, organise], [properties, UCS]. `tool-windows.spec.ts` holds it.
  - A layout kept from before opens no new window by itself: on a wide screen none, on a narrow one only a window that is in the dock's list. Typed numbers used to open on
    every kept layout. `tool-windows.spec.ts` holds both.
  - Proof: `MercatorUnitsTests`, which failed on CI, pass here, 3 of 3.
  - **The typed numbers' list has no toggle in the toolbar** (2026-12-15, *mine*, from the phone tests on CI, run 49501440245). The toolbar has a toggle per window
    (§5.53), and on a phone of 390 by 844 the toggles of Sheets, Insert and Typed numbers took it from three rows to four: the drawing kept 244 px of height, and 25 px
    while the tools were customized. Without the list's toggle it is three rows again and the drawing 278 px. The list still opens from its command in Annotate, a
    dimension's menu and the Windows menu (checked in the browser).
    *Rejected:* leaving out the toggles of Sheets or Insert (tool windows as the others are), and a toolbar that scrolls in one row (the dock's own behaviour).
  - *Rejected:* a larger screen in the tests (users have screens of this size), and a scrolling Annotate window (a tool below the fold is a tool nobody finds).
- **D31 — pdf.js and the PDF writer have entry points of their own** (2026-12-15, *mine*, from `production-build.test.mjs` on CI, reproduced here with the same names).
  A bundler emits the chunk of a dynamic import for every bundle that reaches it, even where the call is never made (Stage 3 met it with geotiff:
  `@mintplayer/mercator-core/bd72-grid`, `docs/mercator_PRD.md` §5.31).
  - The workers reached `import('pdfjs-dist')` through mercator-underlay's index (mercator-snap imports it), and the page reached `import('@cantoo/pdf-lib')` through
    mercator-plot's index (the PDF writer's `addPdfPage`). The build emitted pdf.js twice (447 kB each) and pdf-lib (600 kB) with nothing to load them, and Angular's
    chunk optimizer removed two scripts that pdf-lib's chunk imports, because a page chunk had their names.
  - `@mintplayer/mercator-underlay/pdf` now reads a PDF (the page only), and `@mintplayer/mercator-plot/settings` has what the page needs of plotting: pen tables, the PNG
    limits and the notes. Neither index reaches them. The production build test passes 4 of 4 here; it failed 2 of 4 before.
  - *Rejected:* loading pdf-lib in the worker alone through a message (more code for the same result), and leaving the chunks (a script that nothing loads is 1.5 MB
    of download for the service worker, and a missing one fails at run time).
- **D32 — A save that takes a shape out of a cell measures the cell again** (2026-12-15, the owner: "Fix in this pull-request"; the design is *mine*).
  - **What the owner saw:** a drawing whose model was a dot, in the browser. The model's cell had the box (1000, 1000)–(152036, 168025), about 151 km across, while
    every shape lay near (152000, 168000). A test polyline of an earlier check by hand, at (1000, 1000), had been drawn in the model and undone. A cell's box grew with
    what a save added and never shrank (`docs/mercator_PRD.md` §5.36: "a box too large only costs a cell load"), and zoom extents fits the cells' boxes
    (`sketch-view.ts`, `extent`), so an erased shape kept the extents for good, also after a reload. This was so since the editing stage, not from Stage 4.
  - **The fix:** a save that erases an entity of the server's, or moves one, that came within a hundredth of the box's size of one of the cell's sides names the cell
    loose (`EditSaves.loose`). Before the save goes, the worker reads the cell as the server has it, applies the save's operations to it, measures every entity
    left as a new shape's box is measured, and that box goes with the same save (`tightened`). The server takes a save's cell numbers as they come, so it needed no
    change, and the cell's version moves only as the save moved it anyway. When the save goes through, the page gives the cell its new box and its view the extent
    anew (`cellBoxes`), so zoom extents fits at once, and the worker picks a selection's cells by the new box.
  - A shape well inside the box cannot shrink it, so a grip edit in the middle of a large cell measures nothing. A cell that cannot be read keeps the box the save
    gave it, which still holds all its shapes.
  - **Proof:** `saves.test.ts` (an erase at a side measures the cell and saves its box, one inside does not; a move away from a side, and after a failed save), and
    `MercatorDraftingTests.Lines_picked_or_crossed_are_erased_saved_and_undone`: the crossing erases the two lines that made the cell's lower side, the index then
    has the top line's box, zoom extents fits that line, and the reload opens fitted to it.
  - A drawing whose box grew before keeps it until a save takes out a shape at its side. Mercator's data keeps no backward compatibility, and the box only costs
    a wider zoom extents.
  - *Rejected:* a save of the cells' numbers alone after the save (a second save, and the server moves a cell's version with its numbers, so the rasters over it
    would show no more until drawn again), the server measuring the cells (it never parses a record, §5.14), and zoom extents measuring what it has loaded (a view
    of the whole drawing shows rasters, not cells). The first idea, that a table's lines in its block's own units grew the model's cell, was wrong: those lines
    are in their block's cell, and the test passed with and without that change.
- **D33 — The command line's lines let a tap through to the drawing** (2026-12-15, *mine*, from the phone test of Point on CI, runs 49501440245 and 49522439762).
  - **Cause:** the first point's label is the drawing's first text in `txt`, and the notice of the replaced fonts (D2) goes to the command line then: "1 fonts of this
    drawing are not available here and are replaced: txt is shown as Newstroke. The letter widths differ a little." On a phone of 390 px it wraps to three lines
    over the drawing, and the command box took the pointer, so Point's next tap on the drawing was lost. With Windows' letters the lines stayed below the tap,
    which is why the test passed here. With a wide font (Verdana) forced on the page it failed here too, and the element under the tap was the command line's
    text: its lines took 102 of the drawing's 285 px.
  - **The fix:** only what is pressed takes the pointer, the suggestions and the field. A tap or a click on the lines goes to the drawing below. The lines still
    wrap, as the owner asked for a long message (§5.56, D92).
  - The notice said "1 fonts … are". One font has a line of its own now, in the three languages.
  - **Proof:** `MercatorPointOnShapeTests.On_a_phone_a_tap_previews_…` now checks that the element under the middle of the lines is the canvas, so it fails
    with any font while the lines take the pointer. Here it passes with the app's own letters and with Verdana forced on the page, which failed before the change.
  - *Rejected:* fewer lines, or cut ones, on a phone (D92), the notice after the command ends (Point repeats, so it never ends between points), and leaving `txt`
    out of the notice (D2: the drawing says which fonts are replaced).
- **D34 — A sheet's own viewport is not drawn, and a sheet from a template looks at the drawing** (2026-12-15, *mine*, found by hand in the browser with an A3 plain
  sheet at 1:500).
  - **What was seen:** two lines ran from the sheet's frame up past the top of the paper, on every sheet in landscape that Mercator made (new, and from a template).
    A click on them picked a "view" of 297 × 420 mm, whose scale and place could be changed in the properties.
  - **Cause:** that is the paper's own viewport (ID 1), which every sheet has. A new sheet writes it with the paper's sides as stored, upright, beside the turn
    (`addPaperLayout`). The plot leaves it out (`representsPaper`; from a drawing in memory, and from the app's cells only since D44), but the screen drew every
    viewport's frame (`draw.ts`), so it stood above a sheet in landscape.
  - **The fix:** `draw.ts` draws no frame for the paper's own viewport, as AutoCAD doesn't. As boxes and picking go through the same drawing, it no longer counts for
    zoom extents and can't be picked. The views keep their frames. `draw.test.ts` checks both.
  - **And:** a view of a sheet from a template showed the model's origin, the template's place being no help (D24). For a drawing in a national grid it was empty.
    It now shows the middle of what the model holds, from the cells' boxes (`middleOfModel`); an empty model still shows the origin. `sheet-plans.test.ts` checks it.
    Seen in the browser: an A4 plain sheet at 1:250 shows the parcel, its lines and its table in the middle of the view.
  - *Rejected:* writing the paper's viewport turned for landscape (it would still be drawn, now 10 mm past the paper's right and top edges, as the paper's origin is
    the printable area's corner), and asking where the view looks while making the sheet ("Show in view" does that after).
- **D35 — Every tool has its tooltip** (2026-12-15, *mine*, found by hand in the browser). 77 of Stage 4's tools (blocks and attributes, text styles, sheets and
  views, pictures, PDFs, dimensions, leaders, labels and tables) showed their text key as the tooltip, as `app.cmdSheetNewTitle (NEWSHEET)`: a tool's tooltip is its
  name's key with `Title`, and those were never written. They now are, in English, French and Dutch. `tool-presets.spec.ts` checks every tool's name and tooltip
  in the three languages.
  - *Rejected:* a command that adds the missing keys to `translations.json` (the owner asked, 2026-12-15). It can't write the texts, empty ones would hide the gap
    that a key shown as itself makes visible, and a scan of the source can't find a key built at run time, as these were. The framework could warn in development
    when a key is unknown; that is an issue of its own (#854, filed 2026-12-15 on the owner's word).
- **D36 — The check before plotting shows another sheet in a pane, and a sheet from a template has its arrow at its own scale** (2026-12-15, *mine*, found by hand
  in the browser with the check run on a sheet made from "A4 plain" at 1:250).
  - **What was seen:** the check called the new sheet's north arrow stale ("the view's turn changed, or the view is gone"), and "Show" on it changed nothing that
    could be seen: the pane went on showing the sheet it showed.
  - **First cause:** a plain template's north arrow is made for its view at 1:500 (`PLAIN_SCALE`), and a sheet made from it took the new view's handle
    (`remapTemplateFollowers`) but kept the template's scale and turn. A sheet made at 1:500 matched by chance. At any other scale the check called it stale, and
    a template's scale bar would have shown the wrong lengths. Now the arrows and bars that follow a view are made again for it, in the same undo step
    (`remakeFollowers`), as a change of a view's scale already did (sheets round).
  - **Second cause:** "Show", and the trip to model space and back for a new view's window, made the sheet active in the viewer alone (`activate`). The dock, which
    decides which sheet a pane shows, never heard of it. Now they go the way a sheet's button goes (`showLayout`), but keep the running command, which the button
    ends (`enterLayout`). The trip back finds its sheet by owner, not by place in the list, which a sheet made meanwhile would move.
  - *Rejected:* making the template's arrow at the scale asked for when the template is written (a template is made once, for every scale), and leaving the arrow
    for "Refresh tables" (a new sheet would start out wrong, and the check before plotting would say so every time).
- **D37 — A scale bar's numbers stand under the bar** (2026-12-15, *mine*, found by hand in the browser on a bar of 0 to 20 m at 1:500). Each number crossed the
  bar's lower edge. Its insert is 0.4 of its height below the bar, but the text stood on it (MTEXT attachment 8, bottom centre), so it rose 0.6 of its height into
  the bar. It now hangs from it (attachment 2, top centre). A north arrow's letter keeps attachment 8: it stands on the arrow's tip. `labels-tables.test.ts` checks
  that every number hangs below the bar, and the golden `scale-bar.txt` changed with it. A bar made before keeps its numbers until it is made again: a change of its
  view's scale, or "Refresh tables".
  - *Rejected:* moving the insert down by the text's height instead (the same place, but the text would still be measured from its foot, and a larger text
    would cross the bar again).
- **D38 — A sheet command saves what it read from a cell in that cell** (2026-12-15, *mine*, found by hand in the browser). After a reload, a change of a view's
  scale left a drawing that no longer opened: "The drawing could not be opened: Record 27F is loaded twice".
  - **Cause:** the sheet and view commands (`sheet-modify.ts`, `sheet-scene.ts`, both new in Stage 4) read the sheet from its cells (`freshDocument`), but did not
    tell the saves where those records are. `placeOperations` took any record that was not new and that the session had not placed for the head's. A view made in
    the same session was known, so the tests passed; one read from its cell after the drawing was opened again went to the head as well. The record stood in the
    head and in the sheet's cell (seen in the saved index: Viewport 27F in head chunk 1 and in cell `43:40:0:0`). A record removed so (a sheet deleted after the
    drawing was opened) had no place at all, and the save throws "The record … has no place to be saved in".
  - **The fix:** before `placeOperations`, `placeLoadedRecords` asks the worker (`placeLoaded`) for the cells of the blocks that own what the command changes or
    removes. The worker notes each found record for the save as a selected shape's (`noteLoaded`: its cell, measured, with the records that travel with it).
    What is still unknown is the head's (a sheet's layout and block). A record that travels with an entity the session placed (an INSERT's attribute) goes with
    it. `sheet-modify.spec.ts` checks the places a save gets. The E2E `A_view_changed_after_the_drawing_is_opened_again_stays_in_its_sheet_and_the_sheet_can_still_be_deleted`
    changes a view and deletes its sheet, each after a reload, and reopens the drawing after each.
  - **Seen in the browser:** in a fresh session the small view of Plan 1 went to 1:250; the save went to cell `43:40:0:0` (version 45), the head held no entity,
    and the drawing opened again. The owner's broken test drawing was mended by one save that deleted the head's copy (the owner: none of the drawings is
    valuable).
  - *Rejected:* noting every record `freshDocument` reads (it reads whole sheets for every plan; measuring them all for a change of one view costs too much), and
    letting the server refuse a record that is in the head and a cell (it would refuse the save the user made, not mend the cause).
- **D39 — What the annotate commands make names the drawing's own APPID record** (2026-12-15, *mine*, found by hand in the browser while checking D38). After the
  reload a scale bar no longer followed its view, and the check before plotting did not see it.
  - **Cause:** `stamp` gives a shape that has no group of Mercator's annotation data an AppId of the name alone, and the record kept it as a copy by name
    (`"appId":{"$t":"AppId","name":"MERCATOR_ANNOT"}`) instead of the record's handle (`{"$h":"49"}`). The scans that find a table, a label or a typed number in
    a cell (`placedCopies`) look for that handle in the cell's lines, so after the drawing was opened again none of them was found: no follow, no refresh, no
    check. In the test drawing the seven labels of the model and the scale bar had the copy, while the north arrow of a template (`setKeyValues`) had the handle.
    A DWG would also have no APPID to refer to.
  - **The fix:** `Work` binds the xdata of what it adds or replaces to the drawing's registered record (`bindAppIds`, after `register`). `apply-annotate.spec.ts`
    checks the record of a new scale bar and of one made again. `MERCATOR_ANNOT` is new in Stage 4, so no drawing in production holds such a copy; the test
    drawings are not mended.
  - *Rejected:* also matching the name in the scan (it would hide the copy, and the DWG would still lack the reference), and giving `stamp` the document (five
    callers, all inside `Work`, which serializes in two places).
- **D40 — A sheet's views keep their own ids in a DXF** (2026-12-15, *mine*, found by the E2E of D38). The export wrote every VIEWPORT of a sheet with id 1
  (group 69), and a reader (AutoCAD) takes the viewport with id 1 for the paper's own: a sheet's views would come back as its paper.
  - **Cause:** older than Stage 4, in the export from cells (`export.ts`, §5.43). The writer counts a viewport's id in its block's list of entities, and the
    export emptied that list before it wrote each cell of a layout, so the count found nothing and fell back to 1. A drawing imported with sheets and
    exported again lost its views' ids the same way. The DWG export reads every cell first and was not touched by it.
  - **The fix:** before a sheet's cells are written, the export lists the sheet's viewports by their places in it (`$k`, read from its cells), and while a
    cell is written the list holds them: the cell's own and stand-ins for the others. The sheet's cells are read twice; the model's, which hold no viewport,
    once. `export.test.ts` writes a sheet of three viewports in three cells and reads the ids 1, 2, 3 from the file, and the bytes of `writeDxf` on the
    whole document; without the fix it reads 1, 1, 1. The E2E of D38 finds the view by an id other than 1.
  - *Rejected:* loading a whole sheet before writing it (a sheet has no size cap either, D33 of the Mercator PRD), and writing the ids from the order of the
    cells alone (a view in a later cell would be numbered from 1 again).
- **D41 — A sheet command counts what it makes as every save does** (2026-12-15, *mine*, found by the E2E of D38, then in the browser). A sheet deleted after a
  reload was not saved: the server answered 400 `cells.primitives` ("A cell's primitives are a count"), and the page tried again for ever ("Not saved, trying
  again").
  - **Cause:** the sheet commands (`placeOperations`, new in Stage 4) counted each new entity as 1 primitive with no box, where every other save measures it
    (`placeNew`). D38 has a later session measure what it reads (`noteLoaded`) and take that off its cell when the entity goes: a title block counted 1 was
    measured at many more, and the cell's count went below 0.
  - **The fix:** `placeOperations` takes the plan's document and measures its new entities through the host (`measure`, the measurer `placeNew` uses), so the
    count and the cell's box are what a later session measures. And `EditSaves.take` never sends a count below 0: a count made otherwise (the sheets made
    before this fix, another session's estimate) still saves. `sheet-modify.spec.ts` checks the measured count and box of a cell, `saves.test.ts` the floor.
  - **Seen in the browser:** a new sheet with one view saved its cell at 2 entities and 4 primitives (it would have said 2); after a reload it was deleted and
    saved, the emptied cell left the index, and the drawing opened again. An older sheet of the test drawing, counted the old way, was deleted and saved too.
  - *Rejected:* the floor alone (the counts would keep drifting from what the cells hold), and a count of 0 for a removal the session did not place (a cell
    that loses its title block would keep its count).
- **D42 — A title block's scale is its sheet's: the first view's** (2026-12-15, *mine*, found by hand in the browser). Plan 1 of the test drawing, whose
  first view is at 1:250, showed "1:250" in its title block; UPDATEFIELD wrote "1:500", the drawing's scale. And a view set to another scale (VIEWSCALE, the
  properties) left the title block as it was. The check before plotting sees neither: a plan went out saying the wrong scale.
  - **The rule:** a sheet's scale field takes the scale of the sheet's first view, as it does when the sheet is made (`sheetScaleOf`, the views in block order).
    UPDATEFIELD gives each title block its own sheet's (`sheetScaleOfOwner` in `annotation-modify.ts`); the page knows only the drawing's. A view whose scale
    changes makes the sheet's scale fields follow in the same command, with its north arrow and scale bars (`sheetScaleCommand`, called from
    `viewFollowersInCommand`): one undo puts both back.
  - **Seen in the browser:** UPDATEFIELD on Plan 1 left "1:250". VIEWSCALE on its first view to 1:200 wrote "1:200" in the title block and made the north
    arrow again, in one command; one Ctrl+Z gave back 1:250, "1:250" and the arrow at 1:500. `sheet-fields.spec.ts` checks both, and the undo.
  - *Rejected:* the drawing's scale (wrong for every detail sheet), and leaving it to UPDATEFIELD (a plot would go out with the wrong scale, unseen).
- **D43 — A title block's date is filled in once: when its sheet is made, or by UPDATEFIELD** (2026-12-15, *mine*, found by reading the code during D42).
  `sheetFieldsCommand` passed today's date every time, against its own comment, so making, renaming, moving or deleting any sheet set the date of every title
  block in the drawing to today: a plan dated when it was drawn lost that date at the next new sheet.
  - **The fix:** the field context's `date` may be null, and a null leaves the date fields as they are (`fieldValue` in snap). Only a sheet just made
    (`afterPaste`) passes today, and UPDATEFIELD passes the page's date as before. `sheet-fields.spec.ts` renames a sheet dated 01/12/2026: the date stays and
    the sheet number follows. `attributes.test.ts` checks that a context without a date leaves it.
  - *Rejected:* never filling it (a new sheet would have no date), and a date field that always shows today (AutoCAD's DATE field does, and a printed plan
    must keep the day it was made).
- **D44 — A plot leaves a sheet's own viewport out, also when the sheet is read from its cells** (2026-12-15, *mine*, found by hand: a plotted PDF looked at
  as a picture). Every plot of a sheet in landscape had a frame from the bottom of the sheet up past the top of the page, about 300 mm from its left side: the
  paper's own viewport, 297 by 420 mm upright. D34 had taken it off the screen and said the plot left it out; the plot library does, from a drawing in memory.
  - **Cause:** a VIEWPORT's id is its place among its sheet's viewports, and 1 is the paper's own (`representsPaper`). Both count the sheet's
    `block.entities`. The app's plot reads a sheet a bucket at a time (`CellOrder`, D13) and takes each bucket's records out of the document before it gives
    the entities, so every id was 0. The plot then drew the paper's own viewport as a view: its frame, and the model at 1:1 inside it. In a drawing in national
    coordinates that model part was empty; a drawing near its origin (an architect's plan in mm) would have had its model printed across the whole sheet.
  - **The fix:** the cad library's `SheetViewports` notes a sheet's viewports by their places (`$k`) from its records, and while the sheet's entities are used
    its list holds all of them: the ones at hand and a stand-in for each other one. `CellOrder`'s light pass notes them; each bucket is given with them in the
    list, and the list is put back after. The export's D40 code uses the same class now. `plot-order.spec.ts` checks the ids in buckets of one,
    `plot-run.spec.ts` that a sheet plotted from its cells is byte for byte the plot from memory, `sheet-viewports.test.ts` the class.
  - **Seen in the browser:** the sheet "Dash check" plotted again without the frame, one painting operation fewer.
  - *Rejected:* keeping a bucket's records loaded while it is given (a view in a later bucket would be taken for the paper), and a page-setup rule for the
    paper's viewport (a DWG from elsewhere says which it is only by its place).
- **D45 — A save that measures a sheet's cell again leaves the paper's own viewport out** (2026-12-15, *mine*, found by hand while checking D44). After a view
  was undone on a landscape sheet, its cell's box was 420 mm high, as high as the paper stood upright, and zoom extents fitted that.
  - **Cause:** the same as D44. D32's measure (`tightenCells`, `measuredBox`) measures the cell's records as detached copies, outside their sheet's list, so
    every id was 0.
  - **The fix:** `measuredBox` measures with the sheet's viewports in its list (`withSheetViewports`). `sheetViewportsOf` notes them from the cell as the save
    leaves it, and from the sheet's other cells (with the save's operations on them) only when the cell holds a viewport and the sheet has more than one cell.
  - **Seen in the browser:** a view added and undone on "Dash check": the cell's box was [0, 0, 410, 287] after the undo, where it had been [0, 0, 410, 420].
  - **Not affected:** the screen builds a sheet's scene with the sheet's loaded cells in one document, and the sheet scene and `viewportsOf` read all of a
    sheet's cells first. A command never puts the paper's own viewport in the edit layer (page setup leaves it, D34 made it unpickable).
  - *Rejected:* the measured cell alone (on a sheet of several cells, a cell without the paper's viewport would take its first view for the paper).
- **D46 — The points list shows an edit only once the page counts it as unsaved** (2026-12-15, *mine*, found by CI: run 49594322953, E2E 1/2,
  `MercatorSurveyingTests.An_uploaded_job_says_what_to_check_…`, a Stage 3 test that had passed on every run before).
  - **What was seen:** after "Checked" the list showed no doubtful point and the page said "saved"; after the reload the point was doubtful again
    (`[data-points-doubtful]` 1 where 0 was expected). The same test passed in 14 s on the owner's PC.
  - **Cause:** `applyEdit` posted the new points list first, then awaited the cells' redraw (`postEdited` → `redrawCells`), and only then posted `edited`,
    the message that turns the page's save state to "unsaved". In between, the list showed the change and the page still said "saved", so the test's wait
    for "saved" passed at once and its reload ended the worker before the edit was saved. A user who reloaded in that moment lost the change too, without
    the question before leaving: that question asks only when the state is not "saved".
  - **The fix:** the points list is posted after `edited`.
  - *Rejected:* a test that waits for the save state to change first (it would hide what a user could meet, and "unsaved" can pass faster than a poll).
- **D47 — AROUND: a sheet shows what lies around its page, on white** (2026-12-15, the owner: "in the drawing phase, the shapes around the page should
  probably also be shown. Pythagoras just renders all background white, renders the page, and all shapes. Maybe you can add a toggle button somewhere to
  let the user choose"). The grey around the sheet stays the default (the owner: "probably fine").
  - **What it does:** a toggle in the status bar, AROUND (fr AUTOUR, nl RONDOM), kept in the browser with the drafting aids, and a command
    (`toggleAround`, no key of its own, which the keyboard settings can give one). On, a sheet is drawn on white. Its largest view draws the model on the
    whole canvas, around its frame and the page too. The other views stay in their frames, each on white over it, so a detail at another scale does not
    spread over the sheet. The page is drawn as its edge, a dark frame with the printable area's edges, over the views. The sheet's own shapes were
    already drawn off the paper too. A plot is the same either way.
  - **How:** `viewportPass(…, whole)`, `mainViewport`, `sheetQuads(…, framed)` and `TiledPass.clear` in the render library; the viewer's `planFrames` and
    `drawPaper`.
  - *Rejected:* every view drawn whole (two views at different scales cover each other everywhere); a toggle per sheet stored in the drawing (it is how
    the user likes to look, as the other aids, not part of the plan); the model's own content dimmed outside the page (Pythagoras doesn't).

## 4. Questions for the owner

| # | Question | My advice |
|---|---|---|
| Q1 | *Answered on 2026-12-14 (grill 1): yes, sharing gets a pull request of its own after this one, #849.* | |
| Q2 | *Answered on 2026-12-14 (grill 4): yes, in the app (D2).* | |
| Q3 | *Answered on 2026-12-14 (grill 3): yes, unless the view has a correction, as in Pythagoras (D22).* | |
| Q4 | *Answered on 2026-12-14: external references come along with sharing (grill 2, D21). PDF underlays are in this stage (grill 8, D26).* | |
| Q5 | *Not needed any more (2026-12-14): none of the office's own sheets names a pen table, and its title block is on plans that can be read here (F2).* | |
| Q6 | *Answered on 2026-12-14: yes, the server may keep tiles of a large scan (D27).* | |

## 5. Spikes

| # | Question | How |
|---|---|---|
| S1 | Can our own writer put 500,000 paths on one page, within the memory of a phone? | The same page through our writer, `@cantoo/pdf-lib` and PDFKit: peak memory, time, size. Open it in Acrobat, Chrome and pdf.js. |
| S2 | Text as text or as outlines? | A Liberation TTF and an OTF, subset by fontkit and by harfbuzzjs: size, selecting and searching text, PDF/A-2b by veraPDF. |
| S3 | Can we read real SHX fonts? | Our reader over the 71 SHX files found beside the real drawings, compared with how DWG TrueView draws them. |
| S4 | Can our builder make the block of a dimension as other programs do? | Build it again from the dimension and its style, for the 145 real drawings that have any, and compare with the stored block: the share that is the same within 0.1 mm on paper. Also whether AutoCAD's link to the shapes can be read and written. |
| S5 | Can a phone show the largest real scans? | A JPEG of 267 megapixels (10.8 MB), one of 215 (23 MB) and one of 70: memory, time to the first picture, and zooming in. If not: which smaller pieces are needed, and whether the browser can keep them instead of the server. |
| S6 | How good is a PDF underlay through pdf.js? | The scans and the plans with up to 1.1 million lines among the real PDFs: time and memory per zoom step, whether its lines come out for snapping, and whether a page can go into our own PDF as lines. |

S1 uses the real sizes (F2): 11,000, 95,000, 500,000 and 1.1 million lines. **All six are done (2026-12-14):** S1 in F4, S2 and S3 in F5, S4 in F10, S5 and S6 in F6.

## 6. Scenarios

1. **From survey to plan.** Choose "New sheet", the office's A3 and 1:250. The view, title block and north arrow are there. Fill in the client, plot, and the PDF looks like the screen.
2. **A long plan.** A road of 600 m at 1:250 goes on a sheet as high as A1 and 2.6 m long.
3. **A boundary plan.** One command writes the length of every segment and the name of every corner. The table of coordinates is placed. The check says that the north arrow is missing.
4. **A correction.** A corner moves 4 cm. Its dimensions, its label and the table change with it.
5. **A drawing from AutoCAD.** Its dimensions, title block and fonts look as they did. Change one dimension, send it back, and AutoCAD shows it.

## 7. Plan

The order follows what the office puts on a plan (F2): text, lengths and corner names on the drawing, then the sheet, then the plot. So there is a whole way from survey to PDF after M7, and the
builder of dimensions no longer holds up the rest.

- [x] S1 to S6 (2026-12-14).

**Part 1: text on the drawing**

- [ ] **M1** One place that decides who may read and edit: D18. The notice for what isn't shown: D21.
- [ ] **M2** Fonts and text styles, with the widths and the slant measured for `txt` and `italic` (F5): D1, D2.
- [ ] **M3** Formatted text: D3.
- [ ] **M4** Labels on a boundary: D7.

**Part 2: from sheet to PDF**

- [ ] **M5** Sheets and views: D9, D10, D22.
- [ ] **M6** Blocks with attributes, title block, north arrow, scale bar, legend, and templates of sheets: D8, D11, D24.
- [ ] **M7** The PDF: D13, D14.

**Part 3: what lies under the drawing**

- [ ] **M8** Images, in tiles, tried on a real phone: D17, D25, D27.
- [ ] **M9** PDF underlays: drawn plans first, then scans, then their layers: D26.

**Part 4: dimensions, tables and leaders**

- [ ] **M10** The builder, linear and aligned dimensions, their styles, the link to the shapes, and the panel of typed numbers: D4, D5, D6, D23, D28.
- [ ] **M11** The table of coordinates: D4, D8.
- [ ] **M12** The other dimensions, and leaders: D5.

**Part 5: the rest of the plot**

- [ ] **M13** Pens, SVG, PNG, and all sheets at once: D14, D15, D16.
- [ ] **M14** The check of a boundary plan: D12.

### How it is built

Started on 2026-12-14, after the owner's word (§10). This part is kept current while the work goes, so that anybody can go on from here.

**The libraries,** all in `libs/mercator`. Nothing below knows the app or Angular.

| Library | What it does | May use |
|---|---|---|
| `text` (new) | Fonts (TrueType, SHX, Newstroke), what stands in for what, and formatted text as placed characters | opentype.js 1.3.4 |
| `pdf` (new) | The PDF writer, and pages of other PDF files | nothing of Mercator; `@cantoo/pdf-lib` for other files only |
| `annotate` (new) | The blocks of dimensions, leaders and tables; boundary labels, the table of coordinates, the legend, north arrow, scale bar; typed numbers | `cad`, the types of `text` |
| `underlay` (new) | PDF underlays (tiles, lines, layers, what is a scan) and placing images | `pdfjs-dist`, loaded when needed |
| `plot` (new) | A sheet as PDF, SVG or PNG; pen tables | `render`, `pdf`, `text`, `cad` |
| `cad` | Gets the dimension's link, PDF definitions, sheets and views made from nothing, dimension overrides, more of MTEXT | |
| `render` | Draws through `text`; images, underlays, the paper, turned views | `text` |
| `snap` | The commands, property rows, grips and snaps | `annotate`, `cad` |

**What they agree on** (*mine*):

- **The contract of fonts and text is `libs/mercator/text/src/types.ts`.** Sizes in a font are in text heights: 1 is the height of a capital of the font that the drawing asks for.
- **One drawing code for screen and plot.** `drawEntity` (`render/src/draw.ts`) sends to a `DrawSink`. Its `glyph` gets a matrix, the character and its font, no longer a place in the atlas. The sink also gets
  images, underlays, the lines of a hatch and the order of the shapes when it asks.
- **A template of a sheet (D24) is a sheet of the library's own drawing,** the one that holds the symbols and line styles. Saving one copies the sheet with its blocks, styles and images there, and "New
  sheet" copies it back, the way the clipboard copies between drawings. So templates need nothing new on the server but copying a file (a logo).
- **What follows the drawing** (dimensions, labels, the table of coordinates, the legend) is made again in the step that already lets hatches follow their boundary (`withAssociates`, `view.worker.ts`), in the same undo
  step.
- **The server takes the picture out of a scanned PDF itself,** because it must be able to make the tiles again after 30 days (D27). It also decides by itself whether a page is a scan: pdf.js starts decoding the
  whole picture as soon as it reads such a page, also when only the kind of page is asked.
- **The app serves pdf.js' own files:** its worker (378 KB compressed), and `wasm`, `cmaps` and `standard_fonts`, which are read only when a page needs them.
- **A glyph id says which font was asked for.** A stand-in scaled by another capital height gets `@<height>` behind its id, so the atlas and the PDF keep them apart.

**The order of the work:**

1. [ ] The libraries `text`, `render`, `pdf`, `cad`, `annotate`, `underlay`, the server, and in `snap` the blocks, attributes and text styles. Eight agents, each in its own folder of this branch, since 2026-12-14.
   - [x] `underlay`, commit `bcff02c5c`, 57 tests. In headless Chromium: a tile of a page with 95,000 lines takes 0.9 s the first time and 0.23 s on average, its lines for snapping 0.75 s. Not tried yet: a real
     scan, a PDF with a password, a phone.
   - [x] `text`, the same commit, 58 tests. Arial's, Times New Roman's and Courier New's advances come out equal. SHX is only tried on files made in the tests: no real SHX file was at hand.
   - [x] `pdf`, commit `ec1a89c99`, 61 tests, checked with pdf.js and seen in Chromium. Content streams are cut at 1 MiB (S1: a viewer took 10 to 40 s on one of 16 MB). Not opened in Acrobat yet.
   - [x] `annotate`, 95 tests, with a golden file for each of 20 arrows and 8 kinds of dimension. Radius, diameter, angle, ordinate and arc length follow AutoCAD's description only: no real drawing has them.
   - [ ] `cad`, first part in `e1f03d41d`, 66 tests: sheets, views, images, PDF definitions, plot styles, dimension overrides. The link of a dimension to its shapes is being worked out from the bits of about
     3,000 real ones, because ACadSharp reads only the start of it.
   - [x] The server: files of a drawing, tiles, the account's fonts and pen tables, and one place that decides who may read or edit a drawing (D18). In the last full run of Mercator.Tests 321 passed and one
     failed on a mistake in the test itself; that class passes since.
     - No cap on the number of files of a drawing (D33); only the account's storage counts.
     - **A JPEG or G4 picture is read row by row,** also inside a PDF page. A progressive JPEG needs its whole picture in memory, so it is cut up to 64 MB (about 22 megapixels); above that the client shows
       it at a reduced size. Not cut either: Flate, JPEG 2000 and JBIG2 pictures inside a PDF, and interlaced PNG.
     - Tiles are files on a volume of their own (`Mercator__Tiles__Root`), outside RavenDB and its backups, because they can always be made again.
     - **A deleted file is gone for older versions of the drawing too.** Finding out which versions use a file means reading all of them, so the app says this before it deletes.
     - The generic part is a library, `MintPlayer.Spark.Files.Images.Tiles`. It isn't published: a package on nuget.org can't be taken back. **The owner decided
       (2026-12-15): it goes into `MintPlayer.Spark.slnx`, not packable** ("I think we'll just add it to the solution, non-packable"). Done.
     - **The legal texts need a change before this goes live** (found 2026-12-14): version 2 says "Your original file itself is not kept", which is no longer true for pictures and PDFs, and the sentences on
       exporting and deleting the account don't name files and fonts. The draft is §11; the owner asked for it to be written in (2026-12-15), and version 3 is in the app, in force from 2026-12-28.
     - **A template needs nothing on the server** (checked again 2026-12-14, after an agent had asked for a new kind of file): a template is a paper layout of the user's own style drawing.
   - [ ] `render`, first version in `ccdd7c072`, now 404 tests. Its WebGL code ran in headless Chromium: texts, images, sheets and views without an error, after three corrections. A character costs 36 bytes
     on the GPU, it was 32.
     - **The direction in which a view turns was wrong and is proven now.** A positive angle (group 51) turns the plan counter-clockwise on paper, and the centre of the view (12, 22) is counted in the turned
       system, from the target. Proof: of the 40 turned views in the real DXF files, 34 then show the drawing; with any other reading 8 or 10 do. ezdxf (MIT) reads it the same way.
     - Letters higher than 120 pixels are drawn as shapes, because the atlas is only sharp up to about 100.
     - A sheet is drawn with a light background, so that colour 7 is black on the white paper.
   - [ ] `snap`, blocks, attributes and text styles in `ccdd7c072`. One test fails until the app's model (`MercatorShape.json`) has an attribute for each new property row; that comes when the rows of
     dimensions and sheets are known too.
     - [x] The letter widths of `txt` and `italic` are measured (F5).
2. [ ] In `snap` the commands for sheets, views, dimensions, leaders, tables, labels and images. The library `plot` (started 2026-12-14).
   - [x] Sheets, views, pictures and PDF underlays. **Sizes on paper follow the drawing's unit** (`drawing-units.ts`): at first every drawing was taken for metres, which would have made a view of 1:200 wrong in
     a drawing in millimetres. A template holds none of the ticked texts, nor a scale or a date; a test looks for them in all its records.
   - [x] Dimensions, leaders, labels, tables and the check of a boundary plan. Being finished: labels remember how they were made, and the check reads the title block's fields.
   - [ ] `plot` (31 tests): PDF, SVG and PNG of a sheet or of model space, pen tables (CTB and STB), pictures, underlays, all point styles; a gradient becomes its mean colour, with a note.
     - **The rules of a page setup are proven on real PDFs** (2026-12-14): on 5 A0 sheets the scale is exactly the numerator through the denominator of the page setup, and the origin of the paper lies at the margin
       plus the plot origin, to within 0.02 mm. 11 of 29 rows have a layout without a paper size; those PDFs were made from model space, so there the layout says
       nothing. 2 A1 sheets have the right scale but lie 100 mm to the side, and we don't know why: the centred flag, the rotation, the plot origin and the margins are excluded.
     - **A PDF underlay in black and white turns only itself grey** (2026-12-14). The first version also greyed what lay under it. It is drawn in a group of its own and laid over the sheet so that its white is
       see-through; checked by reading the colours of a drawn page. The contrast of an underlay is only reported, not applied.
     - **The order of shapes in a plot is exact, also across the parts of a drawing** (D13, 2026-12-14). A light pass reads only each shape's sort key; the shapes are then read in portions of 100,000 in the right
       order. On 200,000 invented shapes a plot takes 1.5 to 1.7 s instead of 1.0 s.
     - **"Bring to front" did nothing on paper or in the file when the drawing has an order table of its own** (found 2026-12-14, an older mistake): the command changed only a shape's place in the list, and such a
       table goes before that. Corrected: the moved shape also gets a new number in the table.
     - **The numbers in a saved file** (2026-12-15): "send to back" and a tie are fine inside Mercator, but a zero is no handle and we don't know how AutoCAD breaks a tie. A saved DXF or DWG therefore gets such a
       table renumbered, as a permutation of the shapes' own handles, which is what AutoCAD's full tables are. Counted in 1,619 real tables: 542 empty, 478 such a permutation, 502 a part of one, 97 with a number
       that belongs to no shape, none with a zero or a tie. So a drawing that nobody reordered is never renumbered. Rejected: also renumbering the 97, which would change files that were fine.
     - On the screen all fills are drawn before all lines, so a fill that was put above a line still lies under it there. Known, and not changed now.
     - **Repeated blocks are written out each time.** One real plan has 98 % of its lines in 1,461 repeated blocks and gives a PDF of 4.8 MB. Sharing them would make it much smaller, but the colours a block
       takes from its layer get in the way. Left for later.
     - **A view whose frame is on a layer that isn't plotted still plots its content.** Our first version dropped it. Over 110 real drawings, 156 of 158 views show shapes now; the other 2 look at an empty place.
     - Many real sheets are drawn in metres, so one unit of the paper is not always 1 mm. `sheetOf` gives `mmPerUnit` for that.
     - **`sheetOf` reads the page setup as AutoCAD plots it** (2026-12-15, after the broken `layouts.ts` was restored with the owner's word): the standard scale when the layout's flag says so, else the
       numerator through the denominator; fit for a plot of the extents, the limits or a window that is set to fit; then the plot origin, or the centre. A sheet that Mercator makes is plotted as
       "layout" at 1:1, so it is unchanged. A bare `Layout` of the CAD library means "fit the extents to the paper", so tests that build one now say what a sheet says.
3. [ ] In the app, in rounds. Written, and not seen in a browser yet (2026-12-14):
   - [x] fonts, formatted text, blocks, attributes, text styles; the account's own fonts and pen tables (`account/fonts`);
   - [x] sheets as white paper, tabs that change without reopening, views edited by hand, templates in the user's own style drawing;
   - [x] pictures and PDFs: uploading, placing, drawing in tiles, inside blocks and on sheets, missing files, copying between drawings;
   - [x] the plot window with its preview, and the editor for pen tables;
   - [x] the dialogs for dimensions, leaders, labels and tables, and the panel of typed numbers;
   - [x] dimensions, labels, tables, the panel of typed numbers and the plot window connected to the viewer (specs only; nothing seen in a browser);
   - [x] moving, copying, turning, mirroring, scaling and stretching a dimension or a leader (refused until 2026-12-15, because the code that moves shapes had no rules for them). A copy has a picture of its own and
     follows the copied shape; a dimension moved away from its shapes loses the link; mirrored text stays readable;
   - [x] the same for a copied sheet (each copy has pictures of its own) and for a conversion to another coordinate system. The proofs found two mistakes, corrected: the text of a leader didn't turn along in a
     conversion, and exploding a dimension inside a block went wrong;
   - [x] **The place of a table is its insertion point alone** (2026-12-15, *mine*): its shapes stand round zero in their block. Before, they stood at world coordinates and the options kept the place too, so after a
     conversion to another coordinate system the next refresh drew the table hundreds of kilometres away. A north arrow moves in a conversion but doesn't turn: it points at the north of the new grid;
   - [x] **dimensions, leaders and tables on a sheet** (found 2026-12-15, D1): their sizes were calculated as if the sheet were the drawing, so a scale bar for 20 m at 1:500 was 20 mm long instead of 40 mm; an arrow or a
     scale bar never followed its view; the check before plotting warned about neither. Corrected and proven (`annotation-space.test.ts`, `sheet-annotation.spec.ts`, `sheet-dimension.spec.ts`). A sheet in metres is proven as
     well since 2026-12-15 (`print-scale.test.ts`, `print-spaces.spec.ts`, `sheet-annotation.spec.ts`), read from a page setup of 1 mm per 0.001 unit as the real A0 files have it;
   - [x] **print-size symbols, hatches and line styles in a drawing in mm and on a sheet** (found 2026-12-15, an older mistake of the styles stage): their size was "scale ÷ 1000", right only for a drawing in metres. A symbol of 3 mm
     was 1,000 times too small in a drawing in mm and 500 times too big on a sheet at 1:500. Corrected (D1): proven by `print-scale.test.ts`, `print-spaces.spec.ts` and `export-print-hatch.test.ts`; the written DWG and DXF of a
     drawing in metres are byte for byte the same (`s4-written.golden.txt`);
   - [x] the exact order of shapes in a plot across the parts of a drawing, and "bring to front" in the saved file (D13);
   - [x] the stored link (D6): a dimension keeps a real DIMASSOC record. An index knows which parts of a drawing hold dimensions, so moving 1,000 shapes in a drawing of a million lines reads half a percent of it;
   - [x] changing a dimension style: every dimension that uses it is built again, in one undo step. A dimension with its style, link and block comes back the same from DXF and DWG R2000 and R2018;
   - [x] real leaders (D29): made, drawn and changed as a MULTILEADER. Compared with 99 real leaders, rebuilt from their own inputs (2026-12-15): direction right in 94; place of the text within 1 % of its height in x in 85
     and in y in 61 (27 before two rules about the attachment point were corrected). Of the 38 misses about 18 are 4 % of the text height off (the measures of the font, it seems), about 7 are 13 % off where the
     text height is overridden, and the rest is text that was moved by hand or a font we don't have. Two leaders with the same stored fields have different heights in one drawing, so no rule explains them all.
     It only matters for a new leader: one from a file keeps its stored look. Three real leaders changed and written as DXF and DWG R2000 and R2018 came back the same, 12 of 12; the C# build of our own
     library reads all 8 test files without a warning. An independent program (AutoCAD, Pythagoras) hasn't opened one yet.
   In full: the worker, the dialogs and panels (sheets, plot, images, underlays, blocks, fonts, typed numbers, replaced fonts, the check of a boundary plan), the templates, texts in three languages.
4. [ ] One build and one test run, the E2E tests of this stage, a check by hand in the browser, the pull request.
   - The app's build (2026-12-15) found two `<option [value]>` bindings with a number, where the page wants a string (the plot window's scales, the pen editor's weights), and the viewer's
     stylesheet 400 bytes over the 8 kB a component's styles may have. The two marks this stage adds over the canvas (a picture's missing file, a typed number) went into a stylesheet of their own
     beside it, `drawing-viewer-marks.scss` (*mine*). *Rejected:* raising the budget (no app in this repository has), the global stylesheet (it holds only what crosses components), and splitting the
     viewer into smaller components now (right, but far beyond this stage). The heavy code of this stage (CAD, render, fonts, PDF) is not in the first download; that is still 1.62 MB, a warning.

A milestone above is ticked when its app side works too, not when its library does.

**Tests:** S4's comparison becomes a test over invented drawings with the same patterns, since real ones can't enter the repository. The check over the real drawings stays a
local script that prints counts only.

## 8. Out of scope

- Sharing and external references (D20, D21, #849).
- ECW and MrSID images (F6), DWF and DGN underlays, OLE objects, PDF/A, and changing dynamic blocks. A file that has them keeps them.
- Making annotative shapes (D1).
- WMS and WMTS backgrounds, and turning the lines of a PDF into shapes (Stage 5).

## 9. Risks

- **A wrong number on a plan has legal weight.** A dimension, a label and a table are computed from the drawing and follow it (D6, D8).
- **The builder (D4) is the largest piece.** Only part 4 waits for it. A dimension that somebody changes can look a little different than before (D28).
- **Nothing was tried on a real phone, in Acrobat or in AutoCAD.** The phone comes in M8. The owner opens a few files in the programs they have.
- **A text in `txt` or `italic` can come out wider or narrower than in the program it came from** until M2 has measured them (F5), and a little afterwards.
- **One office is our evidence** (F2). Another may use what this one hardly does.
- **An export to another version drops what Mercator doesn't model** (F1). What this stage models for the first time, such as a dimension's link, is no longer lost.

## 10. Log

- 2026-12-14: the owner agreed to the investigation. Five investigators: what Mercator has, what real drawings use, Pythagoras and Belgian plans, PDF and
  fonts, and sharing.
- 2026-12-14: PDF and fonts (F4 to F7) and sharing (F8) are in. F9 was found while checking F8.
- 2026-12-14: what Mercator has (F1) and Pythagoras with the Belgian rules (F3) are in. The two decrees were read in full afterwards, because the investigator hadn't found the text.
- 2026-12-14: what real drawings use (F2) is in. The investigator's averages called dimensions rare and said that 80 % of the drawings use a sheet. Split by what is on the paper, 61 % have an empty
  sheet with one view, and of the 19 % with a real sheet 56 % have dimensions. The PDFs were counted afterwards: they brought the long sheets (D10) and the sizes for S1.
- 2026-12-14: decisions D1–D19, the plan, and the questions Q1–Q5 for the owner.
- 2026-12-14: the owner asked to be grilled. Grill 1: sharing apart (D20). Grill 2: external references and PDF underlays with it (D21). Grill 3: a view's own
  correction for texts and line weights (D22). Grill 4: the fonts that Mercator ships (D2). Grill 5: typed numbers
  are marked and listed in a panel (D23). The count of typed texts was split for it: most of them keep the measured value.
  Grill 6: a new sheet starts from a template in the library (D24). Grill 7: images without loss (D25). Grill 8: PDF underlays back in this stage (D26), after the PDFs showed that
  the office's scans are PDF files.
- 2026-12-14: the pen tables that the drawings name showed that F2 mixed the office's own plans with drawings from others. F2 is corrected. The owner allowed a team for further investigation ("Feel
  free to launch a new team to further investigate"). Five members: what the office's own plans contain, S1, S2 with S3, S4, and S5 with S6.
- 2026-12-14: F2 rewritten after the first report. Of the 178 real sheets, 72 are one manufacturer's catalogue, and 76 are the office's. I counted both again from the raw records, with a slightly wider rule: 650
  drawings with the office's layer, 77 of them sheets (the report has 649 and 76), and 72 sheets of one year with 30 shared layers. The report advised to move dimensions back; half of the delivered plans have them, so that is not followed.
- 2026-12-14: S1, S2 and S3 are done (F4, F5). The owner asked for an open font with every important character; Newstroke replaces Hershey.
- 2026-12-14: S5 and S6 are done on a laptop (F6). The report's sizes of the tiles leave out the full size, which it wanted to cut from the stored file. Its own measurement shows that such a cut decodes
  the whole picture, so that part went back to the investigator. Q5 is dropped.
- 2026-12-14: the answer on the tiles is in (F6): the server can make them row by row, with little memory. Storing them is for the owner to decide (Q6), because it comes close to what grill 7 didn't choose.
- 2026-12-14: the owner allowed the tiles and left the details to me (D27).
- 2026-12-14: S4 is done (F10), and with it all six. It led to D28. The widths of `txt` and `italic` can't be had from the drawings, so M2 measures them in Pythagoras' PDFs. The milestones have a new order
  and new numbers: labels, sheets and the PDF first, dimensions after the images. No question is open.
- 2026-12-14: the owner gave the word to build: "Yes, run all spikes, implement all milestones, create the pull-request". Five new libraries: `text`, `pdf`, `annotate`, `plot` and `underlay`, in
  `libs/mercator`. opentype.js is pinned at 1.3.4, because 2.0.2 was two days old.
- 2026-12-14: the first plots of real drawings came out blank, because the scale in their page setup was ignored. The plot and the white paper on the screen both get AutoCAD's rules for it.
- 2026-12-15: proving the conversion of tables showed that they were kept at world coordinates (a refresh after a conversion drew them far away) and that nothing on a sheet had its paper size. Both corrected (D1).
  Symbols, hatches and line styles have the same mistake on a sheet and in a drawing in mm, from the styles stage; being corrected.
- 2026-12-15: the owner allowed the restore of `layouts.ts`, which an agent's script had cut short. With it the page setup's rules came into `sheetOf` (M2), a sheet in metres reads as one, and
  a layout without a paper size gets one (D10). All milestones are built; what is left is one build, the test run, the browser checks and the pull request.
- 2026-12-15: the first runs of this stage's E2E tests (all six failed at first) found four defects in the app, the rest were the tests' own mistakes.
  - **A new sheet had no tab** until the drawing was opened again. The worker applies a command to the document it has open, and a command that adds a sheet puts the layout
    dictionary again. The open document made a new object for it, but the root dictionary still held the old one, which did not list the sheet. A table put again was already
    taken over (the layers); a dictionary and an entry of one now are too (`PartialDocument.load`, cad). The sheets' specs had read the records again each time, so only the
    browser showed it; `sheet-plans.test.ts` now applies a new sheet, a rename and their undo to an open document.
  - The plain templates' frame (D24).
  - **A label or table command right after a selection said there was no boundary.** What the selected shapes are (a boundary, a dimension, a survey
    point) is asked of the worker when the selection changes, without waiting; the command read it right after its select, before the answer came. A
    user who selects and then clicks the button at once meets it too. A select prompt now gives its shapes once the page has the answer
    (`CommandHost.describe`, the session), and a question for the same shapes joins the one that is out. `command-session.test.ts` holds it, for a
    selection made before the command and one picked at the prompt.
  - **Twelve prompts of this stage had no text** and showed their key (`app.promptDimLinePosition`): the dimension line's place, the next point of
    a baseline or a chain, a radius's and a diameter's place, the leader's points, a multileader's text and the arrow to remove, the text height on
    paper and the PDF's layers. They have their texts in the three languages now, and `command-prompts.spec.ts` reads every prompt from the code
    and fails on one without them (it lists these twelve on the old file).
  - The tests' own: a selection draws an outline per piece, so they wait for the first rather than count one (attached: a level piece has a box of no
    height, which Playwright calls hidden); the export form stays in the page, hidden; the drawing has AutoCAD's `Layout1`, so a new sheet is opened by
    its name, not as the second tab; the title block is clicked on its row lines, from the printable area's corner, once the tool windows that a wide
    screen floats down the drawing's right edge, over the title block, are closed.
  - The dev server did not build: `tsconfig.app.json` took in the specs' helpers that read files with Node. They are named `*-test-kit.ts` and left out of it.
- 2026-12-15: the owner saw a field without Bootstrap's look in Page setup. A select and a checkbox bring their own styles, but a plain text or number field has them only inside a
  `<bs-form>` and when its component imports `BsFormControlDirective`. Eighteen components (this stage's dialogs and some older ones) had no directive, and the properties
  panel's corner list and the survey codes panel had no form. All corrected; `form-controls.spec.ts` checks every component, and fails on each of the old ones.
- 2026-12-15: the tests on CI (run 49489918332) found four defects, each corrected at its cause:
  - `EndpointConventionsTests` (Spark.Tests): the endpoint that stores a picture's files read the request body by hand. It is an `IPostEndpoint<Stream>` now, which binds it.
  - About 22 browser tests of earlier stages: the floating tool windows covered the drawing (D30).
  - `production-build.test.mjs`: scripts that nothing loads, and two missing ones (D31).
  - The app's unit specs did not run at all: their target depends on that production build test.
- 2026-12-15: the check by hand in the browser (the app on its own host) found seven defects, corrected:
  - The OK button of six dialogs showed its key (`common.ok`); they use `app.panelOk`. `text-keys.spec.ts` reads every key in the templates and the code against
    the three languages, and fails on the old templates.
  - The dimension style dialog read the sizes of another program's style without the drawing's scale. ISO-25 (DIMSCALE 1, text 2.5, a drawing in metres) is 5 mm at
    1:500: the dialog, its sample and a dimension on a sheet now say so. A size on paper takes DIMSCALE and the drawing's scale (`paperMmOf`, `storedOfPaperMm`).
  - A change of the scale left the model's dimensions, labels and tables at their old size (D1, "What follows a change of the scale"). Once they followed, the style
    dialog still read the old sizes: a scale change is no edit request, after which the worker sends the page its snapshot of the styles. It sends it now;
    `scale-follow.spec.ts` checks the message and fails without it. In the browser the dialog reads 5 mm at 1:1000 and again at 1:500.
  - A legend listed the sheets' title block and north arrow, each at its own size (D8, "A legend explains what the model holds").
  - Each dialog was given the data of whichever dialog was open, and threw 26 errors in the console while another one opened. Now a dialog gets data only when it is the
    one open (`dataFor`); the dialogs open with no error.
  - A new sheet from a template said "no coordinate system" and "3 shapes pasted", and selected its shapes on the sheet on screen. A sheet's own paste answers nothing now.
  - A browser test's comment gave the wrong reason for typing a point: the command line's list of options covers the lower part of the drawing.
  - A landscape sheet was plotted as a portrait page with the drawing on its side (D10, "A sheet is plotted as the screen shows it").
- 2026-12-15: the tests on CI (run 49501440245) found these, each corrected at its cause:
  - The app's unit specs ran for the first time in this stage, and their build failed. Eleven of this stage's specs and test kits read the templates, a font and
    the app's own sources with `node:fs` and `__dirname`, and the plot library's `invented.ts` brought in the text library's disk loader. The app's test target
    bundles the specs for the browser, where `node:` does not resolve, and from a folder of its own. They read through `repo-files-test-kit.ts` now (Node's
    modules taken at run time, paths from the repository's root), and the fonts of the plot tests are in `testing/fonts.ts`. One spec had a path of this machine.
    The same build type-checks the specs, which a run of vitest alone does not: six of this stage's specs had type errors (a `must` that narrowed nothing, an
    optional row setter called with two of its three arguments, Node's `Buffer`). They are corrected, and the 16 specs touched build and pass in the app's own
    test target (`nx run @spark-apps/mercator:test`, 108 tests).
  - Three phone tests: the toolbar took a fourth row (D30, "The typed numbers' list has no toggle in the toolbar"). A fourth, Point's tap on a phone, failed
    for another cause, which run 49522439762 showed when it failed at the same step again: the command line's lines took the tap (D33).
  - Two tests of the panes side by side counted the bright pixels of a layout's copy. A sheet is white paper now, and a line drawn on it is dark: the count fell. They
    count edge pixels now, which a line adds on either background. One of them still failed, with the same count before and after its line: the line was drawn above
    the sheet, black on the screen's near-black. That was a defect of the app, which the test had found (D9, "Around the sheet is grey").
  - The grip test selected nothing at its second click on the parcel. The plot check's form had just closed: its content goes at once, but its modal covers the
    canvas until it has faded out, and the click landed on the modal (`div.modal.fade` under the point, seen by hand). A user's click there is lost the same way in
    any Bootstrap modal, so the test waits for the modal's footer to be hidden, as `ExportDxfAsync` already did.
  - The coverage upload missed the app's report, because its unit specs did not run.
- 2026-12-15: the owner asked why a drawing's model was a dot in the browser. Its cell's box still held a test polyline of an earlier check by hand, drawn in the
  model and undone: a cell's box never shrank. The owner chose to fix it in this pull request: D32.
- 2026-12-15: the tests on CI (run 49522439762) found one more: on a phone, the command line's lines took Point's next tap (D33).
- 2026-12-15: the check by hand found that a sheet's own viewport was drawn above every sheet in landscape, that a sheet from a template looked at the
  model's origin (D34), that 77 tools had no tooltip (D35), and that a sheet from a template kept the template's 1:500 north arrow and the check's
  "Show" could not bring another sheet into a pane (D36), that a scale bar's numbers crossed the bar (D37), that a view changed after a reload
  went to the head as well and the drawing no longer opened (D38), that the tables and labels were not found again after a reload (D39), and (its E2E) that
  a DXF gave every view of a sheet the paper's id (D40) and that a sheet deleted after a reload was not saved (D41). Seen working: the trip to
  model space for a new view's window, the click in one of two views for a scale bar, and the bar following its view's new scale. Undoing a shape at the far side of the model shrank its cell, as D32 says.
  After D38 and D39: a view went to 1:250 and back to 1:500 after reloads; it stayed in its sheet's cell, the drawing opened each time, and a new scale bar
  (its APPID by handle) followed the view after the reload, its numbers below the bar (D37). Not located yet: one run of the plot library's tests on the
  owner's PC timed out the first plot test of each of its three files at 5 s, all at once; the next run took 0.33 to 0.67 s for them and CI takes 0.94 to
  1.39 s. pdf.js and its native canvas (27.7 MB), read from fresh copies, load in under 0.4 s, so their first read is not the cause; nothing was changed.
  Filed as #855 (the owner, 2026-12-15), with the build crash of the E2E host's app build (exit 0xC0000409, no output) as #856.
- 2026-12-15, later: the check by hand went on in the browser and found D42 to D45 (the title block's scale and date, the paper's own viewport in a plot and
  in a save's measure), corrected. Also:
  - **Seen working:** a scale change of the drawing (1:250 to 1:500) made the new labels, the coordinate table and the dimension twice as big (D1), and
    changed no sheet. PLANE filled a closed polyline with the diagonal hatch. A line given the ISO02W100 style plotted with dashes of 12 mm and gaps of 3 mm
    in a view at the drawing's 1:500, and twice that in a 1:250 view, as D22 says of texts. A symbol placed on a sheet went in at scale 1, its size on paper.
  - **The plot dialog** listed Arial three times among the replaced fonts (as Liberation Sans, Bold and Italic) with the same `@for` key, and Angular warned
    (NG0955, 28 times in one session). The key is now the asked and the used font; the warning no longer shows.
  - **As decided, not changed:** Ctrl+V of a model shape onto a sheet pastes it at the same coordinates (shortcuts PRD D10), far off the paper; the user then
    moves it. The owner confirmed it (2026-12-15): "Yes, ctrl + V should paste it at the same coordinates as original". Labels, tables and bars made before D39 carry their APPID inline and follow nothing (D39). Two north arrows made before D36 are reported by the
    check before plotting as not matching their views; the message names only a turn or a lost view, though a scale that differs reports it too.
  - Two helpers stayed in the scratchpad: one reads a plotted PDF's dashes and texts, one draws its first page as a picture (pdf.js and `@napi-rs/canvas`).

## 11. The legal texts, version 3

Written from what the code does (checked 2026-12-14 in `DrawingFile`, `MercatorUserAsset`, `TileStore`, `MercatorAccountHooks` and `DrawingService.DeleteContentAsync`), not legal advice. Version 2 is in force from
2026-12-21. Version 3 needs a date on or after the day that Stage 4 goes live (`MercatorLegalPages`, leftovers PRD D31), and every account gets the notice in the bell.

**In the app since 2026-12-15** (the owner: "Legal texts: Can you write them for me?"): `MercatorLegalPages` holds version 3, items 1 to 7 below, in force from
**2026-12-28**. *Mine:* a week after version 2, so the queue and the deploy have room; the date must not lie before the day this pull request goes live, so a
merge after 2026-12-28 moves it. It went live on 2026-12-15, so the date stands. An account that already got version 2's notice gets version 3's as well; one that opens the app for the first time after the
deploy gets only version 3's. `MercatorLegalPagesTests.Version_3_names_…` holds the new items.

**1. "Your drawings":** the last sentence, "Your original file itself is not kept", becomes:

- en: "The drawing file itself (DWG, DXF or Pythagoras) is not kept."
- fr: « Le fichier de dessin lui-même (DWG, DXF ou Pythagoras) n'est pas conservé. »
- nl: "Het tekeningbestand zelf (DWG, DXF of Pythagoras) wordt niet bewaard."

**2. A new item after it, "Pictures and PDFs in a drawing":**

- en: "The pictures and PDFs you place in a drawing: the files exactly as you sent them, with their names. A photo can hold the place and time it was taken; Mercator does not remove or use that. Of a large scan the server
  also makes small pictures (tiles) to show it quickly; they are deleted when the drawing has not been opened for 30 days, and made again when needed. Kept until you delete the file, the drawing or your account."
- fr: « Les images et les PDF que vous placez dans un dessin : les fichiers exactement tels que vous les avez envoyés, avec leur nom. Une photo peut contenir le lieu et l'heure de la prise de vue ; Mercator ne les
  supprime pas et ne les utilise pas. D'un grand scan, le serveur fait aussi de petites images (tuiles) pour l'afficher rapidement ; elles sont supprimées quand le dessin n'a pas été ouvert pendant 30 jours, et refaites
  au besoin. Conservés jusqu'à la suppression du fichier, du dessin ou de votre compte. »
- nl: "De afbeeldingen en pdf's die je in een tekening plaatst: de bestanden precies zoals je ze verstuurde, met hun naam. Een foto kan de plaats en het tijdstip van de opname bevatten; Mercator verwijdert of gebruikt die
  niet. Van een grote scan maakt de server ook kleine beelden (tegels) om hem snel te tonen; die worden verwijderd wanneer de tekening 30 dagen niet geopend werd, en opnieuw gemaakt wanneer het nodig is. Bewaard tot je
  het bestand, de tekening of je account verwijdert."

**3. A new item, "Your fonts and pen tables":**

- en: "Your fonts and pen tables: the font files (TrueType, OpenType, SHX) and pen tables (CTB, STB) you add to your account, with their names. Only you can use them. Kept until you delete them or your account."
- fr: « Vos polices et tables de plumes : les fichiers de police (TrueType, OpenType, SHX) et les tables de plumes (CTB, STB) que vous ajoutez à votre compte, avec leur nom. Vous seul pouvez les utiliser. Conservés jusqu'à
  leur suppression ou celle de votre compte. »
- nl: "Je lettertypes en pentabellen: de lettertypebestanden (TrueType, OpenType, SHX) en pentabellen (CTB, STB) die je aan je account toevoegt, met hun naam. Alleen jij kan ze gebruiken. Bewaard tot je ze verwijdert, of je
  account."

**4. "Your rights":** after "the list of your drawings and folders" comes "the list of the files in your drawings, the list of your fonts and pen tables" (fr: « la liste des fichiers de vos dessins, la liste de vos polices
et tables de plumes »; nl: "de lijst van de bestanden in je tekeningen, de lijst van je lettertypes en pentabellen"), and "with all your drawings" becomes "with all your drawings, their files, and your fonts and pen tables"
(fr: « avec tous vos dessins, leurs fichiers et vos polices et tables de plumes »; nl: "samen met al je tekeningen, hun bestanden, en je lettertypes en pentabellen").

**5. Terms, about what you upload:**

- en: "Only add fonts, pictures and PDFs that you may use this way. A font's licence must allow it to be embedded in the PDFs you make."
- fr: « N'ajoutez que des polices, des images et des PDF que vous pouvez utiliser ainsi. La licence d'une police doit permettre son intégration dans les PDF que vous créez. »
- nl: "Voeg enkel lettertypes, afbeeldingen en pdf's toe die je zo mag gebruiken. De licentie van een lettertype moet toelaten dat het wordt ingesloten in de pdf's die je maakt."

**6. Terms, the quota** (found while writing them in, 2026-12-15): the storage quota counts the drawings, their snapshots, their files and the account's fonts
and pen tables together (`Storage_ByOwner`), so "{storage} of drawing data" becomes "{storage} of data (the drawings, their snapshots, their pictures and PDFs,
and your fonts and pen tables together)", in the three languages.

**7. Privacy, the browser's storage** (found the same way): Stage 4 keeps each drawing's plot settings (`mercator.plot.<drawing>`) and the style drawing last
used for a sheet template (`mercator.templateStyleDrawing`) in local storage, and the copied shapes in IndexedDB, which sign-out and another account's sign-in
empty (`drawing-cache-scope.ts`). The paragraph names the three.

**For the owner to know:** the files are kept exactly as they were sent (D25, the owner's choice), so a photo keeps its place and time. That matters more once drawings can be shared (#849).
