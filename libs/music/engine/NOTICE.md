# Notices

Parts of this library are ports of code by others, rewritten in TypeScript and changed: the files name what each comes from.

| Files | After | Licence |
|---|---|---|
| `src/effects/{distortion,chorus,warm-compressor,tape}.ts` | Density, Chorus, Pressure4 and TapeDelay2 of [Airwindows](https://github.com/airwindows/airwindows) | MIT, Copyright (c) 2018 Chris Johnson |
| `src/effects/{limiter,hall}.ts` | the limiter and the reverb of [Signalsmith's basics](https://github.com/Signalsmith-Audio/basics) | MIT, Copyright 2022-2025 Signalsmith Audio / Geraint Luff |
| `src/effects/phaser.ts` | [Stone Phaser](https://github.com/jpcima/stone-phaser), by Jean Pierre Cimalando | CC0-1.0 (chosen out of "CC0-1.0 or BSL-1.0") |
| `src/models/*.ts`, and the kinds in `src/synths/model-voice.ts` | [Plaits](https://github.com/pichenettes/eurorack/tree/master/plaits) and [stmlib](https://github.com/pichenettes/stmlib), by Emilie Gillet | MIT, Copyright 2012-2021 Emilie Gillet |

The build puts this text at the end of the worklet, as those licences ask.

## The MIT licence

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
