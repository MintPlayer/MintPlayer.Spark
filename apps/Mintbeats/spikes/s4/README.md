# S4: SFZ sample sets to SF2/SF3 for spessasynth_core

Result: **passes**, with the limits below. No second engine (`sfizz`) is needed. Measured 2026-12-26 on Windows 11.

## Run

Pinned: Node 24.15.0, ffmpeg 8.0.1 (libvorbis, libopus), `spessasynth_core` 4.4.16, `stb-vorbis` 0.0.8, `fflate` 0.8.3.

Downloads are untrusted data: keep them apart from the scripts. Nothing downloaded and no bank goes into git.
Copy this folder to a work folder outside the repository, then in that folder:

```
npm install spessasynth_core@4.4.16 stb-vorbis@0.0.8 fflate@0.8.3
node fetch.mjs <dataDir>                      # only the samples the variants use, about 240 MB
node build.mjs <dataDir> <outDir>             # SF2, SF3 at q6 and q2, one manifest per variant (about 6 min)
node check.mjs <dataDir> <outDir> <id> [full|trimmed] [sf2,q6,q2]
node snr.mjs <outDir>
node split.mjs <dataDir>/GeneralUser-GS.sf2 <outDir>/gu   # download the SF2 at commit 684543d5 first
node song.mjs <outDir>
node manifest.mjs <outDir> manifest.example.json
```

`instruments.json` pins each set to a commit and names its variants. `sfz.mjs` reads SFZ, `codec.mjs` batches ffmpeg
(starting a process costs about a second here).

## Sets and licences (each licence text read)

| Set | Licence | Text |
|---|---|---|
| Salamander Grand Piano V3, `3382bf94` | CC-BY 3.0 | <https://github.com/sfzinstruments/SalamanderGrandPiano/blob/3382bf9496bba2486f5ab0de55a264d1dfc38404/LICENSE> |
| VSCO 2 CE violin section (branch `SFZ`), `6dd651d5` | CC0 1.0 | <https://github.com/sgossner/VSCO-2-CE/blob/6dd651d55dde97fd4028699be9d4481f26917891/LICENSE> |
| Virtuosity Drums, `9f04cf9a` | CC0 1.0 | <https://github.com/sfzinstruments/virtuosity_drums/blob/9f04cf9a734527edfbb0a4eee1f674e45bbf71bc/LICENSE> |
| GeneralUser GS 2.0.3, `684543d5` | GeneralUser GS License v2.0; changes allowed; sample origins not certain | <https://github.com/mrbumpy409/GeneralUser-GS/blob/684543d5e5efaef08d02be50dcda8d552478fa60/documentation/LICENSE.txt> |

## Results

`check.mjs` renders the written banks with `spessasynth_core` at 48 kHz, effects off, and compares each note with the
**untouched source file** resampled to the played pitch.

| Check | Result |
|---|---|
| Pitch against the source (log-spectrum correlation; a deliberate 7-cent error reads -7) | at most 0.03 cents, 16 to 31 notes per bank |
| Right source sample at both edges of every velocity layer | all: piano 24/24 and 12/12, violin 12/12 and 6/6, kit 72/72 and 36/36 |
| Level against the SFZ velocity curve | worst 0.2 dB violin, 1.3 dB piano, 1.1 dB kit |
| Onset: best alignment lag | 0 ms in every bank and format |
| Onset: first sample over 5 % of peak | at most 5.0 ms, **except the trimmed kit: 5.3 ms (SF2, q6), 6.1 ms (q2)** |
| Loop seam jump / largest nearby sample step (violin) | 0.98 at most |
| Level step between neighbouring root keys added by conversion | at most 0.21 dB (the sources themselves step up to 12 dB) |
| Rebuilding the same files | identical hashes (checked for the kit, same machine) |

Source properties, not conversion faults: the piano's top keys read 13 to 60 cents sharp and A0 19 cents flat against
equal temperament (stretch tuning; the 60 is the method's limit and was not verified); violin notes reach 5 % of peak
only after up to 90 ms.

### Opcodes

Carried: `sample key lokey hikey lovel hivel pitch_keycenter pitch_keytrack tune transpose volume amplitude
amp_veltrack amp_velcurve_N pan width offset loop_mode ampeg_attack/hold/decay/sustain/release group off_by
seq_position seq_length trigger sw_last sw_default lorand hirand locc hicc`, plus `#include`, `#define`, `default_path`.

Approximated:

- `amp_veltrack` below 100 and `amp_velcurve_N`: extra velocity zones, within 0.75 dB.
- `group`/`off_by`: SF2 exclusive class, which cuts at once instead of fading by the SFZ release.
- `loop_mode=one_shot`: a release of 101 s.
- `ampeg_release`: SF2's envelope shape, not SFZ's (not compared).
- Controller modulation (`*_oncc`, `*_curvecc`): applied once at the controller's default, then gone.
- Positive `volume`: SF2 only attenuates, so gain is baked into the samples and the rest is `playerGainDb`.

Lost: `note_polyphony`, `off_time`, `off_mode`, the key switch (`sw_lokey/hikey`, retuned piano), `ampeg_dynamic`,
every round robin but the first, all release-triggered samples (string resonance, hammer), pedal noise, live
controllers, and all but the overhead microphone of the kit.

The violin has no loops in the source (no SFZ opcode, no WAV `smpl` chunk). `build.mjs` searches one and crossfades it.

### Sizes (bytes on disk; decoded is 32-bit float)

| Bank | SF2 | SF3 q6 | SF3 q2 | Decoded | Opus 96k / 64k |
|---|---|---|---|---|---|
| Piano full (4 layers, 30 roots, stereo) | 321 MB | 27.8 MB | 16.0 MB | 642 MB | 40.6 / 25.7 MB |
| Piano trimmed (2 layers, 15 roots, mono, 32 kHz, 6 s) | 11.6 MB | 1.43 MB | 0.83 MB | 23 MB | 2.33 / 1.42 MB |
| Violin full | 31.7 MB | 4.5 MB | 2.9 MB | 63 MB | 5.0 / 3.6 MB |
| Violin trimmed (1 layer, mono, 32 kHz) | 3.2 MB | 0.60 MB | 0.37 MB | 6.5 MB | 0.72 / 0.52 MB |
| Kit full (10 keys, 4 layers, stereo) | 32.8 MB | 3.2 MB | 1.8 MB | 65 MB | 3.5 / 2.1 MB |
| Kit trimmed (9 keys, 2 layers, mono, 32 kHz, 2.5 s) | 2.4 MB | 0.38 MB | 0.24 MB | 4.8 MB | 0.40 / 0.24 MB |

Median signal to noise against SF2: q6 31 to 36 dB (piano, violin), 17 dB (kit); q2 23 to 28 dB, 12 dB (kit). This is
not a perceptual measure.

Ten instruments (these three plus seven GeneralUser presets): full 36.8 MB (q6) or 21.6 MB (q2) to download and 780 MB
decoded; trimmed 3.6 MB or 2.3 MB and 44 MB decoded.

**Opus:** SF2/SF3 has none; `spessasynth_core` decodes only Vorbis and WAV. Opus would need our own container that is
decoded in the browser and handed to `BasicSample.setAudioData`. Not built. At equal bitrate settings above, Opus files
were not smaller than SF3 q2/q6, and quality was not compared.

### GeneralUser GS, split

154 of 287 presets (all bank-0 programs and all drum kits). SF2 122 MB, q6 32.4 MB, q2 23.3 MB in total (kits share
samples, so the total exceeds the 32 MB original); median per preset 301 / 94 / 69 kB. Every fourth split SF2 (39)
renders identically to the full bank. Of 767 loops, Vorbis made 4 seams audibly worse by the seam measure at q6 and 15
at q2; keeping those samples as PCM in the SF3 would avoid it (not built).

## Recommendation

SF3 at **q6**, one file per instrument. Trimmed variants as the default on phones; the full piano is far over S5's
150 MB, so desktop needs a middle variant (for example fewer seconds, mono) that is not built. `spessasynth_core` has
a `decodedSampleBudget` option that was not tried.

## Not done

- **Nothing was listened to.** Loop repetition, Vorbis artefacts, choke behaviour, release tails, mono downmix and
  32 kHz resampling are unheard.
- No browser, phone or AudioWorklet run; no decode time or live memory.
- Release times, effects, pitch bend, sustain pedal and other SF2 players were not tested.
- Drum pitch was not measured. VCSL was not used.
