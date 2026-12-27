# @mintplayer/music-bank

The instrument bank of Mintbeats (PRD D22 to D24, D41, D42): every instrument a song can name, its file in two sizes, how to load it, and the credits.

## In the app

```ts
import { bankLoader, chooseVariant, creditsFor, allCredits, INSTRUMENTS } from '@mintplayer/music-bank';

const loadInstrument = bankLoader({ variant: chooseVariant({ deviceMemory, coarsePointer, shortSide, saveData }), base: '/bank' });
const engine = new AudioEngine({ workletUrl, loadInstrument });
```

- Instrument ids are `gm:0` to `gm:127` and `drums:<kit>`; `drums:0` is the standard kit.
- Names: merge `@mintplayer/music-bank/translations.json` (`instruments.*`, `instrumentGroups.*`) into the app's translations;
  `INSTRUMENTS[n].nameKey` is the key.
- `allCredits()` is the credits page, `creditsFor(ids)` the sets of one song. A set's `caveat` must be shown with it.
- The app needs `resolveJsonModule`.

## The files

Audio is not in git. `tools/build.mjs` makes the folder the server serves under `/bank`:

```
instruments/<gm000|drums000>.<small|medium>.<hash>.sf3
licences/*.txt
manifest.json          a copy of src/bank.json
```

Copy that folder to the server's bank volume. File names carry their hash, so an update adds files; old ones can be removed afterwards.

## Rebuilding

Needs ffmpeg with libvorbis on the path, Node 24, and the repository's `node_modules`. From the repository root, with both folders outside the repository:

```
node libs/music/bank/tools/build.mjs  <dataDir> <outDir>      # fetches the pinned sources (under 1.5 GB), writes files and src/*.json
node libs/music/bank/tools/check.mjs  <outDir> [report.json]  # renders everything through the engine and measures it
node libs/music/bank/tools/listen.mjs <outDir> <listenDir>    # WAV files and an index.html, to judge by ear
```

The same sources, ffmpeg and packages give the same bytes; `src/provenance.json` holds the versions and the hash of every input, and a
source file that differs stops the build. `--only gm:73,drums:0` rebuilds some instruments; delete `<dataDir>/.parts` to start over.

Downloads are untrusted data: they stay in `<dataDir>`, away from the scripts.

## What is where

| File | Holds |
|---|---|
| `tools/sources.mjs` | The sets, pinned by commit, with author and licence |
| `tools/recipes.mjs` | Which numbers are recordings or synths, and how much of each is kept per size; all others are GeneralUser GS |
| `tools/gm.mjs` | Names in three languages, ranges, clefs, transposition, groups, kits |
| `src/bank.json` | Written by the build; the test fails on a sound without source, author or allowed licence |

The synths are in `libs/music/engine/src/synths`. After changing a patch, `check.mjs` shows its loudness; adjust `gain` until it is -30 LUFS.
