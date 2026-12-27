# Notices

This library hears notes with the network of [Basic Pitch](https://github.com/spotify/basic-pitch), Copyright 2022 Spotify AB, under the Apache License 2.0
([LICENSE-basic-pitch.txt](LICENSE-basic-pitch.txt)).

| Files | After |
|---|---|
| `assets/basic-pitch.bin` | the weights in the npm package `@spotify/basic-pitch` 1.0.1, as plain 32-bit numbers: the tone filter once instead of once for each octave, and nothing else changed. `tools/weights.py` makes it |
| `src/net.ts` | what that network calculates, written anew in TypeScript, without TensorFlow |
| `src/notes.ts` | how Basic Pitch's `note_creation` gets notes out of it, written anew in TypeScript and shortened |

The other files are our own.
