# @mintplayer/music-mp3

Writes MP3 files: MPEG-1 Layer III, joint stereo, a constant bit rate, at 32, 44.1 or 48 kHz. `encodeMp3(channels, sampleRate, kbits, about)` gives the
bytes of a file. The encoder is our own (docs/mintbeats_PRD.md D66), written from the format's description in Polyglot (`MintPlayer.MP3/pg`), which becomes C#
and TypeScript. No code of LAME or Shine was used or read: those are LGPL.

| File | What it does |
| --- | --- |
| `filterbank.pg` | From sound to the 576 lines of a granule: 32 subbands, an MDCT in each, long and short blocks |
| `masking.pg` | How much noise each band may have before it is heard (Schroeder's and Johnston's model) |
| `granule.pg` | From lines to whole numbers, scale factors and Huffman codes |
| `encoder.pg` | Frames, the bit reservoir, block switching, middle and side, and the frame that says how long the file is |
| `id3.pg` | The tag with the title, the composer and the credits |
| `tables.pg` | The format's tables, written by `tools/tables.py` (see NOTICE.md) |

The C# build is the NuGet package `MintPlayer.MP3`; its public API is `Mp3.cs`.

After a change in `MintPlayer.MP3/pg`, run `npx nx run @mintplayer/music-mp3:generate`.
