# S6: do imports arrive whole?

Run on 2026-12-26, Node 24.15.0, Windows 11, one desktop. No browser was used: the parsers were bundled with esbuild
for the browser and loaded into a JavaScript context without `document`, `window` or `require`.

## How to run

Install the pinned packages **outside the repository** and point `NODE_PATH` at them:

```sh
cp package.json <work>/ && (cd <work> && npm install)
export NODE_PATH=<work>/node_modules

node abc/run-fixtures.cjs                  # 23 hand-written ABC tunes, both ABC readers
node musicxml/run-fixtures.cjs             # hand-written D16 score
node safety/measure.cjs                    # hostile files
node fetch-scores.cjs <scores>             # 30 Lieder (CC0) and the test suite (MIT); needs gh
node musicxml/measure.cjs <scores> [<dir for our exports>]
python -I musicxml/validate.py <xsd dir> <dir for our exports>     # lxml; xsd from w3c/musicxml
node midi/measure.cjs <scores>
node abc/measure.cjs <tunes.json> <work> [<abc2midi>]              # abc2midi: WSL path of the Linux binary
```

`tunes.json` is `json/tunes.json` of [TheSession-data](https://github.com/adactio/TheSession-data) (Git LFS: download it
from `media.githubusercontent.com`). **Its terms forbid processing by language models**: `abc/measure.cjs` prints counts
and categories only. Don't open the file, or the work folder, with an AI assistant.

## Parsers

| Package | Version | Licence (dependencies) | Browser bundle, min / gzip |
|---|---|---|---|
| abcjs, parser modules only | 6.7.3 | MIT (none) | 191 / 55 KB |
| fast-xml-parser + fflate + our reader and writer | 5.12.2, 0.8.4 | MIT (all MIT) | 121 / 42 KB |
| musicxml-io | 0.15.0 | MIT (fflate) | 405 / 105 KB |
| @stringsync/musicxml | 0.4.0 | MIT (xml-js MIT, **sax BlueOak-1.0.0**) | 692 / 71 KB |
| midi-file + our code | 1.2.4 | MIT (none) | 17 / 6 KB |

## ABC (abcjs parser) — passes

200 settings evenly spaced out of 56,009, one per tune.

- Parsed: **200/200**, no warnings. Bound: 98%.
- Against `abc/own-reader.cjs` (written from ABC 2.1; it refused 4 tunes): **100%** of 37,541 notes with the same start,
  length, spelled pitch and tie, repeats unrolled. Bound: 99%.
- Against abc2midi (all 200; MIDI pitch and timing only, ties merged, 8 of 1920 ticks of slack): **99.34%** of 38,423
  notes. 11 tunes differ somewhere (1 pitch, 4 note count, 6 length); they were not looked into, because that would mean
  reading the tunes. Our two readers agree on those of them that both read.
- The repeat unrolling is shared by the two readers, so only abc2midi and the fixtures check it independently.

Traps the converter has to handle (all in `abc/abcjs-reader.cjs` or below):

- The parser gives only the accidental that is written. Key signature, accidentals lasting to the bar line (we take "same
  octave", as on a staff; ABC 2.1's default is every octave) and ties carrying an accidental over the bar line are ours.
- `(5`, `(7`, `(9` without `q` in compound time: abcjs takes 2 where ABC 2.1 says 3. Worked around in the converter.
- Durations are floats; tuplets arrive as a multiplier. Repeats are not unrolled.
- Only the first tune of a pasted book is read; a blank line ends a tune.
- In a chord, only the first note's inner length counts.
- **Lost:** `P:` part order, D.C./D.S., `transpose=` and `%%MIDI transpose`, the octave of `clef=treble-8`. Read by abcjs
  but not converted by the spike: grace notes, chord symbols, decorations, lyrics, tempo, title and composer.
- Quadratic in open slurs, and about 70 bytes of heap per byte of input: limit the input to 32 KB.

## MusicXML / MXL — passes with a thin reader of our own

Files: 30 `.mxl` songs from OpenScore Lieder and 185 files of the MusicXML test suite. The yardstick is the count of
D16's elements in the input text (no parser involved), against the count after reading and writing again.

| | Lieder keeping all of D16 | Test suite | 1,000 bars (read) | Hostile files |
|---|---|---|---|---|
| Our reader on fast-xml-parser | 30/30 | 183/185 | 0.4–0.8 s | all refused |
| musicxml-io | 30/30 | 183/185 | 0.05–0.08 s | reads truncated files; no size limit |
| @stringsync/musicxml | 30/30 | 185/185 | 2.3–3.4 s (**fails** the 2 s bound) | out of memory on large ones |

- Onset, length and pitch of our reader and musicxml-io agree in 214 of 215 files (33,757 of 33,760 notes).
- Export: our writer's output validates against the MusicXML 4.0 schema (216/216), and our reader reads it back equal
  (215/215). Not tried in MuseScore or any other program.
- Our reader's two misses in the suite: unmeasured time (`senza-misura` is dropped from the count) and different key
  signatures on the two staves of one part (only the first is read).
- **Lost by our reader, on purpose in the spike:** lyrics, dynamics, articulations, fermatas, text, hairpins, beams,
  chord symbols, layout; D.C./segno jumps; grace notes are kept without their slash. `score-timewise` is refused.
- **Not done yet:** `midi-unpitched` (needed to play percussion with the right drum), one transposition per part only.
- musicxml-io keeps more (all but some dynamics and fermatas) and is faster, but at 0.15.0 it accepts cut-off XML,
  has no limit on size or unpacking, and needs `crypto` in the worker.

## MIDI (midi-file) — works; getting notation back is the real work

- Round trip of the 30 songs (31,744 notes, 67 tracks): **30/30 identical** ticks, lengths and keys.
- Quantising back to written time (one straight or triplet grid per quarter): exact files 99.8% right starts, 99.6% right
  start and length. With ±15 ms of jitter and notes released at 85–98%: 98.3% starts, **64.8%** start and length: the
  importer needs a rule for articulation gaps.
- 29% of notes start while an earlier note of the track still sounds: **voice separation is needed**, and is not built.
- Spelling from the key signature alone matches the composer's in 95.0% of notes.
- Also needed: hand/staff split for piano, tie splitting at bar lines, a drum map, pickup-bar detection.
- midi-file's traps: it accepts a cut-off file silently (we check chunk lengths first), reads text as Latin-1, throws
  strings, and gives running status without a status byte a confusing error.
- **Lost:** sustain pedal, other controllers, pitch bend, program changes within a track, sysex.

## Safety — passes with these limits

Each file ran in a fresh worker (256 MB heap, terminated after 5 s). With our limits nothing took over 2 s:

| Format | Limit |
|---|---|
| ABC | 32 KB |
| MusicXML | 8 MB, 300,000 tags, 40 deep, no `<!ENTITY`; MXL: 100 entries, the root file only |
| MIDI | 1 MB (143 MB peak, 0.2 s) |

The slowest accepted file is 300,000 empty XML elements: 1.3–1.8 s and 230–300 MB on this desktop, so a phone will be
slower. The heap cap of a Node worker has no browser equivalent: **the limits in the readers are the protection**, plus
`terminate()` on a timer. 300 randomly damaged files per format never hung (slowest 80 ms); damaged ABC is mostly
accepted (287/300), so an import should show what it got.

## Not tested: needs a real browser

- The bundles inside a real module worker in Chrome, Firefox and Safari (here: a bare `vm` context).
- Pasting ABC and MusicXML text (`paste` event and a "paste" button with `navigator.clipboard.readText`) in Chrome,
  Firefox, Safari, iOS and Android, including CRLF and iOS smart punctuation turning `"` into curly quotes.
- What MuseScore Studio's copy puts on the clipboard (`event.clipboardData.types`).
- Whether iOS and Android file pickers let `.mxl`, `.mid` and `.abc` be chosen.
- Parse times and memory on phones.
