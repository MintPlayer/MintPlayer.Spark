# Mintbeats spikes S1 and S8: spessasynth_core and our own sequencer in an AudioWorklet

Spike code, not the engine. Both questions are answered yes, with the limits below.

## Run

Copy this folder **out of the repository** first: `npm install` inside it would install into the workspace root.

```
npm install                                   # versions are pinned in package.json
node tools/measure.ts timing|fuzz|tempo|hotload
node tools/measure.ts perf|identity bank/gu.sf2
node --expose-gc tools/measure.ts memory bank/gu.sf2
node tools/split-bank.ts bank/gu.sf2          # public/banks/{gu,piano}.sf2 for the browser runs
node tools/build-worklet.mjs                  # again after every engine change
npx ng serve                                  # or: npx ng build && node tools/serve.mjs 4318
```

`bank/gu.sf2` is GeneralUser GS (`raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/GeneralUser-GS.sf2`,
32,319,396 bytes, sha256 `9575028c…688cfe`). It is not committed. Node 24 runs the `.ts` files directly.

In the page, `window.s1` holds the browser runs (each returns JSON): `smoke('naive'|'worker'|'file')`,
`crosstalk(bankUrl?)`, `identical(bankUrl?)`, `timing(seconds)`, `liveStart(seconds)` then `liveResult()`,
`editLatency(rounds)`, `bankLoad(url)`, `perf(url, voiceCap)`.

Pinned: spessasynth_core 4.4.16 (stb-vorbis 0.0.8, fflate 0.8.3), Angular 22.2.2 (`@angular/build:application`),
TypeScript 6.0.3. Measured 2026-12-26 on Windows 11, Node 24.15.0, Chrome 159, a desktop. **No phone was measured.**

## Loading the worklet in Angular

| Construct | Dev server | Production | Production, server down (service worker) |
|---|---|---|---|
| `addModule(new URL('./engine.worklet.ts', import.meta.url))` | 404 | fails: URL is left as written | — |
| `new Worker(new URL('./engine/engine.worklet', import.meta.url)).url` with a local class named `Worker` (`src/worker-trick-url.ts`) | works | works, `worker-HASH.js` | works |
| prebundle with esbuild, then `import url from '…/engine.worklet.js' with { loader: 'file' }` (`src/file-loader-url.ts`) | works | works, `media/engine.worklet-HASH.js` | works |

Use the last one: it relies on nothing undocumented and the chunk is self-contained. It needs a build step before
`build`/`serve` (an Nx target, with a watcher in development) and `"/media/*.js"` in the ngsw asset group, because
`/*.js` does not match `media/`. The `Worker` trick needs `webWorkerTsConfig`; in the dev server its chunk imports
Vite's client and prebundled dependencies.

## Results

| # | Question | Result |
|---|---|---|
| 1 | Bundles and loads | Pass (table above) |
| 2 | 16 outputs, crosstalk < −90 dBFS | Pass: every other output is exactly zero (Node and worklet, test bank and GM) |
| 3 | Onsets within 3 ms | Pass: 10 min, 148 tempo changes, worst 0.031 ms (18,800 notes on 16 outputs in Node; 4,688 onsets in a mono mix through `OfflineAudioContext`). Live, window minimised, 82 s: 601 onsets, worst 0.010 ms |
| 3 | 1,000 random edits, no hanging note | Pass: 5 seeds × 1,000 operations, 0 violations, 0 voices after stop |
| 3 | Edit heard within 50 ms | Engine: added note median 5.6 ms (max 6.0), removed note median 8.9 ms (max 19.6). **The output device adds `outputLatency`, 48 ms here**, so at the speaker it is about 54–68 ms |
| 4 | 64 / 128 voices, 16 tracks | Node: 5 % / 8 % of real time, p99.9 block 0.8 / 1.3 ms of 2.67 ms; 0–4 blocks in 10,875 over budget, single blocks up to 34 ms, not repeatable. Chrome offline: 8 % / 12 % |
| 5 | One instrument at a time | Allowed. Ten instruments: 38 MB against 61 MB for the whole bank after playing; 10/10 render identical to the whole bank |
| 6 | Bit-identical renders | Pass: two renders give the same hash, in Chrome and in Node (effects on and off) |

**Not tested:** phones, Firefox, Safari; a really hidden tab (the automated Chrome keeps `visibilityState` `visible`
when minimised), and a live run of 10 minutes; underruns under load; SF3 (Vorbis) banks; effects in the worklet.

## What the engine has to know about spessasynth_core

- `new SpessaSynthProcessor(sampleRate, { effectsEnabled: false, eventsEnabled: false })`, then
  `process(mixL, mixR, startIndex, count, channelOutputs)`. `channelOutputs[channel % length] = [left, right]` receives
  that channel **dry**, added to what is there; the worklet's `outputs` can be passed straight in. The mix is still
  written to `mixL`/`mixR`, so give it a scratch buffer. Reverb, chorus, delay and EQ are not in the per-channel output.
- `process` accepts any count up to 128, so splitting a block at each event is sample-accurate.
- Channel 10 starts as drums: `midiChannels[9].setDrums(false)` or keep it for the drum track.
- Voices are released at least 30 ms after their start. `noteOff` releases every voice of that key on the channel, so
  the sequencer counts holders per track and key.
- `soundBankManager.addSoundBank(bank, id, 0, false)` adds a bank without a reset: a held note is unchanged, and
  channels that were waiting for the preset pick it up.
- **A program whose bank is not loaded plays another preset without any error** (program 73 sounded as strings).
  Do not start playing before the song's banks are in, or set `onMissingPreset`.
- One instrument as its own bank: `new BasicSoundBank('sf2')`, copy `soundBankInfo`, `clonePreset(preset)`, `flush()`,
  `writeSF2()`. All 128 GeneralUser presets: median 0.2 MB, largest 2.3 MB, 50 MB together (shared samples repeat).
- `SoundBankLoader.fromArrayBuffer` works inside the worklet and blocks it: 30 MB answered in 47 ms, 2 MB in 3 ms.
- Await `synth.ready` before compressed banks.
