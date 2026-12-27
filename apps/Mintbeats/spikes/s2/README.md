# Mintbeats spike S2: is VexFlow quick and good enough to edit a score?

Spike code for `docs/mintbeats_PRD.md` §7, S2 (#731). It is not part of any build and not the future editor.

## Run

This folder is not an npm workspace. Copy it out of the repository first, so that `npm install` never touches the root `node_modules`.

```
npm install
npm run check          # type check, then the logic in Node (jsdom + Skia canvas); add -- --png <dir> to see the fixtures
npm run serve          # builds into <temp>/mintbeats-s2/site and serves http://localhost:5199/
npm run sizes          # bundle sizes
```

In the browser's console, with the tab visible:

```js
await window.runS2Benchmark()                     // plain JSON, under a minute
await window.runS2Benchmark({ canvasAll: true })  // also all ~50 systems on canvas; heavy on memory
```

Node timings say nothing about a browser. Pinned: vexflow 5.12.0, esbuild 0.28.2, TypeScript 7.1.2, jsdom 31.3.0, @napi-rs/canvas 1.2.1.

## What is here

| File | What it does |
|---|---|
| `src/model.ts` | Song, exact fractions, spelled pitch, random song and random edits |
| `src/engrave.ts` | One bar column to VexFlow objects; the bar's minimal width |
| `src/layout.ts` | Our line breaking ("sticky" greedy) and vertical spacing |
| `src/view.ts` | Measurement cache, one SVG or canvas per system, ties and slurs across breaks |
| `src/hittest.ts` | Point to track, bar, beat, line, pitch and note; note id to boxes |
| `src/overlap.ts` | Glyph ink boxes recorded from `fillText`, and their intersections |
| `src/fixtures.ts` | The 20 hard cases |
| `src/bench.ts` | `runS2Benchmark` |

The score is 4 tracks (5 staves: piano grand staff, violin, bass, drums) x 100 bars, 1200 units wide, about 49 systems.

## Found without a browser (2026-12-26)

- **Fixtures:** 18 of 20 have no intersecting glyph boxes. In a 19th the only hit is a flag's box over its own note head, where the ink is clear.
  The 20th is a real collision: a second between two voices, when the lower voice is a chord, is not offset.
- **The check covers glyphs only.** Stems, beams, ties, slurs and ledger lines are paths. Looking at the drawings: VexFlow's slur between notes with opposite stem
  directions is an ugly S shape, and slurs run through notes (no routing). Crossing voices put stems through heads.
- **Hit test:** all 4214 heads of the benchmark score give back their note and staff line. The beat from x alone is right for 4181;
  with a note under the pointer an editor should take the note's own position.
- **Bundle, minified + gzip:** `vexflow` 769 KiB, `vexflow/bravura` 475 KiB, `vexflow/core` 187 KiB plus Bravura 241 KiB and Academico 2 x 22 KiB woff2.
  Tree shaking removes nothing to speak of.

## Traps for the real renderer

- **Fonts:** the entry points call `Font.load` on import and do not wait. Await `document.fonts.load('30px Bravura')` before the first measurement, then
  `Element.clearTextMeasurementCache()`. With `vexflow/core` we call `Font.load` and `VexFlow.setFonts` ourselves; its default URL is jsdelivr.
- **Ticks:** create a `Tuplet` before adding its notes to a `Voice`. Beams come from `Beam.generateBeams` before formatting, or flags are drawn.
- **Accidentals** are derived by `Accidental.applyAccidentals(voices, key)`, per staff. Give chord keys sorted low to high, so that head indexes are ours.
- **One `Formatter` per bar column** (`joinVoices` per staff, `format` all), after `Stave.formatBegModifiers` and one shared `noteStartX`.
- **Minimal width** is `preCalculateMinTotalWidth` + modifier width + `Stave.defaultPadding`. It knows nothing about ties, slurs or height.
- **Height is ours:** room for ledger notes, stems and tuplet brackets has to be computed from the model.
- **Ties** across a break are two `StaveTie`s with one end missing. A slur that passes right through a system is not handled here.
- **Clef change at a bar line:** drawn here after the bar line. Engraving puts it before (`setEndClef` on the previous bar).
- **Ids:** `setAttribute('id', x)` gives `<g id="vf-x">` in SVG. Canvas has nothing, so keep our own boxes (`getHeadInk()`, one per head).
- **Pitch from a point:** `stave.getLineForY` counts down from the top line; note key lines count up (top line = 5). Clef, key and accidentals are ours.
- VexFlow 5.12 also ships `Sheet`, `EasyScore` and a continuous layout with its own system breaking. Not tried here; worth a look before growing `layout.ts`.

## Not tested

No browser run, no touch, no phone, no zoom or responsive width, no accessibility, no mid-bar edits of a clef, no slur spanning a whole system.
