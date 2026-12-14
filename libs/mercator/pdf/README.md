# @mintplayer/mercator-pdf

A PDF writer in TypeScript that streams. It knows nothing of Mercator, CAD or Angular (it imports no other Mercator library), so it can
become a package of its own. Plan: `docs/mercator_annotation_plotting_PRD.md` (F4, F5, D13, D14, D16, D26).

```ts
import { PdfWriter, partsToBlob } from '@mintplayer/mercator-pdf';

const writer = new PdfWriter({ title: 'Plan', author: 'Me', creator: 'Mercator', creationDate: new Date(Date.UTC(2026, 11, 14)) });
const layer = writer.addLayer({ name: 'Walls' });
const page = writer.beginPage({ width: 2383.94, height: 3370.39 }); // points; A0
page.useLayer(layer);
page.setStrokeColor([0, 0, 0]);
page.setLineWidth(0.5);
page.moveTo(10, 10);
page.lineTo(500, 400);
page.stroke();
await page.end();
const blob = partsToBlob(await writer.finish());
```

## What it does

- **Streams.** A page's content is written as text, compressed as it grows, and cut into several streams. A finished object goes to the
  output at once, and the output is a list of `Blob`s (`PdfParts`; `partsToBlob`, `partsToBytes`), so memory is flat. In a long loop, `await page.tick()`
  now and then so the compressor keeps up.
- **Reproducible.** The same calls give the same bytes: dates are passed in, never read from the clock; objects are written in the order the
  calls were made (`end()` of pages, forms and patterns, `addImage`, `addPdfPage` are queued).
- **Compression** is `CompressionStream('deflate')` (zlib, which PDF's FlateDecode is). Without it (older Node, a worker without it),
  pass `deflate` and `inflate` in the options.
- **Content stream size: 1 MiB** before compression (`contentChunkBytes`). One stream of 16 MB took Chromium's viewer 10 to 40 s to show
  (S1); at 1 MiB a stream is about 100 to 200 KB compressed, and each extra stream costs a 40-byte object. Streams are cut between operators,
  so `q/Q` and marked content may span streams (the spec allows it). The cut is made at 64 KiB steps, so a stream is 1 MiB to 1.07 MiB.
  Not measured against viewers; only the structure is tested.
- **Cross-reference stream**, not a table. **No object streams:** nearly all bytes are in content streams, and a file has a few dozen small objects, so object streams
  would save a few hundred bytes.
- **Page size** in points. Above 14,400 on a side the page gets a `UserUnit` (`page.userUnit`), and `page.width`, `page.height` and all coordinates
  are then in units of `userUnit` points. Rotate and `cropBox` are page options.
- **Numbers** are written with `precision` decimals (default 2), as short as that allows.

## Drawing (`PdfPage`, `PdfForm`, `PdfPattern`: all a `Canvas`)

State: `save`/`restore`, `transform`, `setLineWidth`, `setLineCap`, `setLineJoin`, `setMiterLimit`, `setDash(pattern, phase)`,
`setStrokeColor`/`setFillColor` (`[r, g, b]` or a grey, 0 to 255), `setOpacity(fill, stroke)`, `setFillPattern`. A state that is already set is not written again.
Paths: `moveTo`, `lineTo`, `curveTo`, `rect`, `closePath`, `arc`, `ellipseArc` (Bezier curves within a `tolerance`, never over 90 degrees a piece), `circle`, `polyline`;
`stroke`, `closeAndStroke`, `fill('nonzero' | 'evenodd')`, `fillAndStroke`, `clip`, `endPath`.

**Path chaining:** `new PathChainer(canvas, { begin, isDashed })` takes separate `segment(ax, ay, bx, by, dist, key)` and
`arc(cx, cy, r, start, sweep, dist, key)` calls and joins those whose ends meet and whose dash distance runs on into one path; a path that ends
where it began is closed. `begin(key, dist)` is where the pen and the dash phase are set. Call `flush()` at the end.

**Layers** (optional content): `writer.addLayer({ name, visible, printable, locked, parent })`; `page.useLayer(layer | null)` for a run of entities each on a layer,
or `beginLayer`/`endLayer` to nest. `restore()` closes layers opened after its `save()`. Written: `OCProperties` with `D` (`BaseState`, `OFF`, `Order` with children, `Locked`,
`AS` for Print and View) and `Usage` on each layer. pdf.js lists the nested child as a group of its own; Acrobat shows it under its parent.

**Forms:** `writer.beginForm({ bbox })`, draw, `end()`, then `page.drawForm(form, matrix)` as often as needed.
**Patterns:** `writer.beginPattern(...)`, or `writer.hatchPattern({ angle, spacing, lineWidth, dash?, color? })` (cached); `page.setFillPattern(pattern, color?)` then `fill('evenodd')`
for a hatch with holes. An uncoloured pattern takes the colour it is selected with.

**Fonts:** `writer.embedFont(trueTypeBytes)` returns a `PdfFont`; `page.text(font, size, string | GlyphRun[], { matrix, renderMode, horizontalScale })`.
`font.glyphForCodePoint` reads the font's cmap (formats 4, 6, 12); or give the glyph ids yourself (`{ gid, text, adjust }`). The subset keeps the glyph ids
(`CIDToGIDMap /Identity`), drops hinting, and is written at `finish()` with `/W` widths and a ToUnicode map, so text is selectable and searchable.
A font whose licence forbids embedding or subsetting (OS/2 `fsType` 2, 0x100, 0x200) throws `PdfFontLicenceError`; a file that is not TrueType (CFF, WOFF, TTC) or is
damaged throws `PdfFontError`. `page.invisibleText(text, matrix, width)` writes render mode 3 text stretched to `width`, in a built-in font of empty glyphs, so any character works.

**Images:** `await writer.addImage(input)` then `page.drawImage(image, matrix)` / `drawImageRect`. The same bytes are written once.
`jpeg` (byte for byte; grey, RGB, CMYK with Adobe's marker gets `/Decode`), `png` (the IDAT goes through with PDF's predictor when the picture is not interlaced and has no alpha; else decoded
and written again, alpha as a soft mask, palette alpha as a soft mask, a single transparent colour as a mask; 16 bit kept, alpha reduced to 8), `raw` (gray, rgb, graya, rgba), `bilevel`,
`stencil`, `ccitt` (G4 or G3, passed through). A refused image rejects with `PdfImageError` and does not spoil the file.

**Pages of other PDF files:** `await writer.addPdfPage(bytes, { pageIndex, password, box, applyRotation, layerPrefix })` returns a form (`width`, `height` of the upright page, `layers`).
`@cantoo/pdf-lib` reads the file and is loaded by `import('./underlay')` only on the first call, so it is not in the main bundle (`underlay.ts` is the only file that imports it).
/Rotate and CropBox/MediaBox are applied; the file's layers stay layers with a prefix, listed under one label, with their default state; blank pages become an empty form.
Errors are `PdfImportError` with `reason` `password`, `damaged` or `page`. Annotations of the source are left out.

**Document:** `PdfWriterOptions` has title, author, subject, keywords, creator, producer, dates and language (Info dictionary and XMP). `writer.setOutline(items)` and
`writer.setPageLabels(ranges)`. Not PDF/A.

## Not done

Encryption of the output; PDF/A; tagged PDF; Type 3, CFF and variable fonts; stroking with a pattern; shadings; blend modes; an object stream; a balanced page tree (all pages hang under one `Pages` node,
which readers handle up to thousands of pages).

## Tests

`npx vitest run --config vitest.config.ts` in this folder; `npx tsc -p tsconfig.json`. Files are checked with pdf.js (legacy Node build, `src/testing/pdfjs.ts`) and with a structural
check of our own (`src/testing/structure.ts`: cross-reference offsets, stream lengths, references, balanced `q/Q`, `BT/ET`, `BDC/EMC`). Test fonts, PNGs and JPEG headers are made in code
(`src/testing/fixtures.ts`). `large.test.ts` writes 200,000 segments and checks the structure, not the time.
