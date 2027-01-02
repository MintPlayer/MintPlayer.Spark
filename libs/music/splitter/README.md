# @mintplayer/music-splitter

Splits music into voice, guitar, piano, bass, drums and the rest, in the browser. Why with these networks, and how well:
docs/mintbeats_notes_and_tracks_PRD.md, §7.3 and §7.4.

| Network | Where it runs | What it does |
| --- | --- | --- |
| `assets/splitter-fine.bin`, MVSep Mega 53 | on the graphics chip (WebGPU with half precision), in one worker | voice, guitar, piano and bass |
| `assets/splitter-simple.bin`, SCNet | on the processor, in several workers | the drums; voice, bass, drums and the rest where the fine one can't run |

With the fine one, "the rest" is the song without the other five.

| Where | What it is |
| --- | --- |
| `src/split.ts` | `split`: a whole recording, with one network or both |
| `src/networks.ts` | what each network gets and gives |
| `src/pictures.ts` | from sound to spectrum and back |
| `src/fine-worker.ts`, `src/simple-worker.ts` | what runs in a worker of the app |
| `src/graphics.ts` | `canSplitFinely`: whether this device can run the fine one |
| `tools/fine.py`, `tools/simple.py`, `tools/half.py` | make the two files from what their makers published |

The app serves `assets` under `/models`, with `ort-wasm-simd-threaded.wasm` and `ort-wasm-simd-threaded.asyncify.wasm` of onnxruntime-web.

## A network of our own

It is not in the app (§7.3). What it needs is written once in Polyglot (`MintPlayer.MusicSplitter/pg`) for .NET and the browser.

| Where | What it is |
| --- | --- |
| `MintPlayer.MusicSplitter/pg/spectrum.pg` | `Spectrum`: the two pictures of 5.9 seconds of sound that the network gets, and the way back from its answer to sound; `SplitWindows`: a recording in windows |
| `MintPlayer.MusicSplitter.Training` | The network, the mixer of its practice examples, and the program that trains it on the graphics card, with MintPlayer.AI |
| `fixtures`, `tools/generate_spectrum_golden.py` | What the C# and the TypeScript are compared with, and what writes that |

It reads how loud each spot is, says which share of it each part has, and multiplies the plain spectrum with that. The four pictures of that
spectrum are **real left, real right, imaginary left, imaginary right**, for the mix and for each part. In another order the shares land on the wrong
numbers, and nothing reports it.

After a change in `MintPlayer.MusicSplitter/pg`, run `npx nx run @mintplayer/music-splitter:generate`.

## Training

```powershell
# <songs> holds songs.json and <id>.pcm of each song (see SplitSongs.cs); the same command continues a stopped run
dotnet run -c Release --project libs/music/splitter/MintPlayer.MusicSplitter.Training -- train --songs <songs> --data data/splitter --half --nvidia <folder of cuBLAS and cuDNN>
dotnet run -c Release --project libs/music/splitter/MintPlayer.MusicSplitter.Training -- bench   # time and memory of a step
```

With `--grow 16x1,24x1,24x2,32x2` (channels x blocks) the network begins small, and gets the next size when the score of the test songs no longer goes
up. It keeps what it learned (`SplitGrowth.cs`, with `Net2Net` of MintPlayer.AI). `--steps` then counts from the last size. `--shift 3` plays half of the practice sounds up to 3 semitones
higher or lower. `--weigh 1,2,2,1` lets mistakes in some parts count more (vocals, bass, drums, other).
`--poor 0.3` makes three in ten examples sound like a poor recording: without the highest tones, and half of those narrower or with one channel.

`tools/practice-songs.py` adds songs that a computer plays, made from the clips of `note-hearing/tools/practice-music.mjs`.

The songs are not in the repository, and neither is `data/splitter`.
