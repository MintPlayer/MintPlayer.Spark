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

### F1 — What Mercator has (waiting for the investigation)

### F2 — What real drawings use (waiting for the investigation)

### F3 — How Pythagoras does it, and what a Belgian plan must show (waiting for the investigation)

### F4 — A PDF of a large drawing needs our own writer

- **No library streams one page.** A drawing can put 500,000 paths on one page. pdf-lib (MIT, no release since May 2022), its maintained fork
  `@cantoo/pdf-lib` (MIT) and jsPDF (MIT) build the document in memory. PDFKit (MIT, November 2026) streams its output, but buffers a page's content.
- **Our own writer is estimated at 1,500 to 2,500 lines.** It needs: objects and cross-reference table, a content stream in chunks, resources,
  layers (optional content groups), `UserUnit` for sheets above 14,400 units, fonts, images, and the metadata of PDF/A.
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
