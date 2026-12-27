# Mintbeats spike S10: how long does a WAV export take, and is every note in its place?

Spike code for `docs/mintbeats_PRD.md` §7, S10 (#731). It is not part of any build. It needs the local instrument bank (`node libs/music/bank/tools/build.mjs`).

```
node apps/Mintbeats/spikes/s10/serve.mjs     # http://localhost:5198/
```

In the browser's console, with the tab visible:

```js
await window.runS10('medium')   // 3 minutes, 16 tracks: seconds to load, render and write
await window.runS10('timing')   // 300 notes over 20 changes of tempo: samples between where a note starts and where it should
```

`timing` looks for the first sample that is not silent. How fast a note grows after that differs by up to a block of 128 samples, so measuring at half of the
note's level says nothing about its start. The results are in the PRD, §7.1.
