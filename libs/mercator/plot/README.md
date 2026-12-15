# @mintplayer/mercator-plot

A sheet of a drawing as PDF, SVG or PNG (Stage 4, annotation PRD D13 to D16). No Angular, no app and no DOM,
except `plotPng`, which draws on a canvas you give it (or `OffscreenCanvas`).

## API

- `plotPdf(source, requests, options)` returns `{ output: PdfParts, notes, stats }`. One page per request, with
  bookmarks, page labels, one PDF layer per layer name (shared by all sheets), and fonts and images written once.
- `plotSvg(source, request, options)` returns the SVG as string parts. Units are mm, y is flipped, layers are
  `<g data-layer>`, text is real `<text>` for shipped fonts and outlines otherwise.
- `plotPng(source, request, { dpi, maxSide, maxStripPixels, createCanvas, decode })` draws the sheet in strips and
  encodes one PNG. `pngLimits(widthMm, heightMm, options)` says beforehand what fits. A side over `maxSide`
  (16,384 px) throws `PlotImageTooLargeError` (`reason`: `width`, `height` or `empty`, with the pixels and the limit).
  A sheet of 841 x 1189 mm at 300 dpi (9,933 x 14,043 px) fits, in strips of at most 16.7 million pixels.
- `SheetRequest`: `{ kind: 'layout', layout }` or `{ kind: 'model', area, scale | fit }`.
- `documentSource(document, extra)` makes a `PlotSource` from a document (draw order = SORTENTSTABLE).
- Pen tables: `readPenTable`, `writePenTable` (`.ctb` and `.stb`), `newPenTable`, `allBlackPen`, `greyscalePen`,
  `colorsAsTheyArePen`, `resolvePen(style, entity)`. The CTB/STB format follows ezdxf's `acadctb.py` (MIT, notice in
  `pen-table.ts`).
- `notes` is the "what a plot never shows" data: replaced fonts, fonts not embedded, missing images, underlays and
  references, views without a scale, skipped entities, unsupported features.
- Metadata: the author stays empty unless given; the creation date is passed in (`options.creationDate`).

## Decisions

- Geometry is transformed in JS to page mm (y up); PDF points are mm x 72/25.4, two decimals. A line of 10 m in a 1:200
  view is exactly 50 mm, also in a turned view and on a turned page (tested).
- A viewport maps model to paper as: translate(-target), scale, rotate(+twist), translate(paper centre - view centre x scale).
- Weights follow D22: `weight x worldPerMm x mmPerWorld`; a pen table weight is absolute mm. Hairline 0.05 mm.
- Dashes are real PDF dashes (solid below a 0.2 mm period); a dot becomes a dash as wide as the line.
- Pattern hatches are tiling patterns (`hatchAsLines` writes lines). Solid fills are opaque.
- TrueType text is an embedded subset with searchable text; stroke fonts are strokes plus invisible text; a font that
  cannot be embedded becomes filled outlines and is noted.
- Not applied: named STB styles per object (note `named-plot-styles`), gradients, image brightness and contrast, the
  layout's `ScaleLineweights`, point styles other than a dot.

## What the draw order costs for a million entities

See the header of `src/sheet.ts`. In short: SORTENTSTABLE order is kept by reading the stream in drawing order, so
memory stays flat (nothing is collected or sorted per sheet). The cost is time: each viewport reads the whole model
space once, with no culling, so time is entities x viewports. A million entities and four viewports is four million
`drawEntity` calls, with a yield to the event loop every 2,000 entities and an `AbortSignal` check at each. A paper pass
that must draw viewports first (`DrawViewportsFirst`) reads the paper stream twice. A source that can cull by bounds
would cut this; the model-space pass is the first place to add it.

## Tests

`npx vitest run --config vitest.config.ts` in this folder; `npx tsc -p tsconfig.json` for the types. Tests use invented
drawings and read the PDF back with pdf.js.
