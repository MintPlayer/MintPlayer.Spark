# Notices

This library hears notes with two networks: one of our own, and that of [Basic Pitch](https://github.com/spotify/basic-pitch), Copyright 2022 Spotify AB, under the Apache License 2.0
([LICENSE-basic-pitch.txt](LICENSE-basic-pitch.txt)).

| Files | After |
|---|---|
| `tools/basic-pitch.bin` | the weights in the npm package `@spotify/basic-pitch` 1.0.1, as plain 32-bit numbers: the tone filter once instead of once for each octave, and nothing else changed. `tools/weights.py` makes it |
| `assets/filters.bin` | the first part of that file: the tone filters |
| `assets/note-networks.bin` | the other part, in an ONNX file together with our own network, which averages the two. `tools/networks.py` makes it |
| `src/levels.ts` | what comes before that network, written anew in TypeScript |
| `src/notes.ts` | how Basic Pitch's `note_creation` gets notes out of it, written anew in TypeScript and shortened |

It finds the beats with the small network of [Beat This!](https://github.com/CPJKU/beat_this), Copyright (c) 2024 Institute of Computational Perception, JKU Linz, Austria, code and
weights under the MIT License ([LICENSE-beat-this.txt](LICENSE-beat-this.txt)).

| Files | After |
|---|---|
| `assets/beat-network.bin` | its weights `small0`, in an ONNX file with the large matrices in 8 bits. `tools/beats.py` makes it |
| `src/beats.ts` | what comes before and after that network, written anew in TypeScript; the steady beat at the end of the file is our own |

The other files are our own, and so is our network: it learned from music that a program made up (`libs/music/note-hearing`).

The networks run in [ONNX Runtime](https://github.com/microsoft/onnxruntime), Copyright Microsoft Corporation, under the MIT License, from the npm package
`onnxruntime-web`.
