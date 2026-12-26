# @mintplayer/music-engine

Plays a `Song` of `@mintplayer/music-model`: a sequencer and SoundFont instruments in an AudioWorklet, one output per track, live and into a file.

## What the app has to add

1. Build the worklet before `build` and `serve`: `dependsOn: ["^generate"]` on those targets (the app depends on this library).
   While developing, `nx run @mintplayer/music-engine:generate:watch` rebuilds it on every change.
2. Import its address and hand it to the engine:

   ```ts
   import workletUrl from '@mintplayer/music-engine/worklet' with { loader: 'file' };

   const engine = new AudioEngine({ workletUrl, loadInstrument, voiceCap: phone ? 64 : 128 });
   ```

3. Add `"/media/*.js"` to an `installMode: "prefetch"` asset group of `ngsw-config.json`: the file is served as `media/engine.worklet-HASH.js`,
   which `/*.js` does not match.
4. `loadInstrument(id)` resolves a track's instrument id to `{ kind: 'soundfont', bank, program, bankNumber?, drums? }`.
5. Call `unlock()` or `play()` from a tap or a key press.

## Tests

`HeadlessEngine` (`@mintplayer/music-engine/headless`) runs the same sequencer and instruments in Node and lists every note it plays.
In the browser, `setReporting(true)` and the `played` event give the same list from the worklet.
