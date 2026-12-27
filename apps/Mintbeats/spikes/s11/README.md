# Mintbeats spike S11: is a recording in time, and what does it take to store?

Spike code for `docs/mintbeats_PRD.md` §7, S11 (#731). It is not part of any build. It needs the local instrument bank (`node libs/music/bank/tools/build.mjs`),
the engine's worklet (`nx run @mintplayer/music-engine:generate`) and `ffmpeg` for the lossless size.

```
node apps/Mintbeats/spikes/s11/serve.mjs     # http://localhost:5198/
```

- **Test my microphone and speakers:** eight clicks play four times and are recorded. The first time calibrates; `offAfterCalibrationMs` says how far off the
  others are, and the bound is 5 ms. `clicksRecognized` under about 0.3 means that the microphone did not hear them.
- **The method:** the same without a device: the clicks come back through a known delay and noise.
- **Storage:** one minute as WAV, FLAC and Opus, and whether a click is still in its place after encoding and decoding.

The results are in the PRD, §7.1.
