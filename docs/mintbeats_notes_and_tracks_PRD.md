# Mintbeats: better notes from a recording, on a track per instrument — PRD and plan

Started 2026-12-29. It continues stage 7 of [mintbeats_PRD.md](mintbeats_PRD.md) (§8.6: S21, S22, D75 to D80), and its decisions and spikes go on from there: **D81** and **S23** are the first new ones.

**How sure a statement is.** *Measured* = a script ran, and the number is its output. *Read* = seen at the source. *Inferred* = concluded from the two. *Owner* = decided by the owner. Everything else is Claude's proposal.

## 0. Resume here

- **State (2027-01-01):** milestones 1, 2 and 3 (§8) are on master and on the live site (#962, #963).
- **The splitter on the live site is not good enough** (owner, after trying it on a song of their own): the voice has much of the other instruments in it. §7.3 has what was found. The cause is our network, not the transform and not the app.
- **Now** (branch `feat/mintbeats-better-splitter`, D96 to D103): **Split audio** uses MVSep Mega 53 for voice, guitar, piano and bass on the graphics chip, and SCNet for the drums (§7.4), and hears the notes of each part apart (§7.5). Built and tried in the browser. **Next:** a network of our own with a new design (S37).
- **The training of the first design is over** (§7.2). Its rounds are in `data/splitter` on the owner's computer: `b2c32a160` (fourth), `grow` (fifth), `grow-more` (sixth), `grow-slakh` (seventh, the one in the app, at step 107,433). Going on with it is not expected to help (§7.3).
- **Files:** `data/notes/stage8` on the owner's computer (git ignores it): the scripts, and the split parts of the test song to listen to.

## 1. What the owner asked

2026-12-29, after **Make notes** on "A Sky Full Of Stars" (4:35, the slider in the middle, 125 bpm, "4223 notes found"):

- "The generated notes sound more or less correct, but they seem to overlap quite a lot. Is that expected? Can we improve the result, and better split out the several tracks (singing, piano, guitar)?"
- "Anything that further improves the note detection can be included in the plan."
- In the conversation with the outside review: can the tempo, and other things that a person has to fill in now, be detected too?

After trying milestones 1 and 2 on the live site, with the slider one step to fewer mistakes (2026-12-29): "I'm not entirely satisfied with the result." And: "I would expect each track from the source-file to appear as its own track in the 'own audio' popup and its own track in the final song-page." *Seen* in that song: 125 bpm, G flat major and 4/4 are right, and all notes are on one piano. So milestone 3 is what is asked for: a row for each part in **Own audio**, to choose from, and a track for each part in the song.

## 2. The answer in short

1. **Is the overlap expected?** For the most part. All instruments go to one piano, and a mix like this has 6 to 7 notes at once. On 12 songs with known notes, 76 % of the time that we let a key sound, a true note of that key sounds.
2. **Part of it is a fault of ours,** after the hearing: chord notes are held as long as the longest of the chord, and about 7 % of the notes get lost without a word (§3.2).
3. **Splitting is possible, but not with what is in the app.** Our network names the right kind of instrument for 59 % of the notes. The loudest part of a good splitter names it for 73 %.
4. **Splitting the sound and hearing each part apart makes more notes, not fewer:** 11.2 at once for this song instead of 6.7. So the parts should say *whose* a note is, and the mix *that* it is there (D82).

## 3. Findings: the overlap

### 3.1 What was heard

*Measured* with the library of the app in Node, on the Opus copy that the app makes: 4,224 notes, where the owner saw 4,223.

| | Notes | At once: mean, 95 %, most | Same key still sounding |
|---|---|---|---|
| As heard | 4,224 | 6.75, 9, 12 | 0 |
| As the song plays it | 3,931 | 6.22, 9, 14 | 376 |
| As it is written | 3,931 | 4.53, 7, 9 | 5 |
| If each note kept its own length | 3,931 | 6.02, 9, 12 | 124 |

The song that is stored on the server has 3,938 notes and 397 of the last kind, so this is what the owner hears.

**Where the sounding time goes,** on the 12 songs of BabySlakh, whose notes are known:

| Share | What |
|---|---|
| 76 % | a true note of that key is sounding |
| 11 % | a wrong key, an octave or another overtone above a sounding note |
| 8 % | a right key, held after its true end |
| 5 % | another wrong key |

- Notes don't end late as a rule: the middle error is 3 ms; 29 % end too late and 30 % too early.
- The true notes of those songs are 9.7 at once, and we hear 5.6. So 6 to 7 at once says "a full mix", not "wrong".
- 18.5 % of this song's notes have no clear beginning (the second pass of `notesOf`). In the 12 songs only 106 of 326 such notes were right; in singing 44 of 61.
- 57 % begin within 50 ms of the end of the same key, against 27 % of the true notes in the 12 songs. *Inferred:* held notes are cut into repeated ones.

### 3.2 Two faults after the hearing

Both were in `libs/music/formats/src`, and *measured* on this song. Milestone 1 mends them (D81):

- **A chord sounds as long as its longest note.** `playedOf` (`build.ts`) gives all notes of a chord the largest played length. That makes every overlap of more than 50 ms with the same key: 94 now, none with a length for each note. A song stores one `played` for each event (`libs/music/model/src/song.ts:110`), so this touches the model.
- **Notes get lost.** A staff has two voices. `intoVoices` leaves out what needs a third: 290 notes here (6.9 %), and it shortens 833 chords. Imports of files report that; **Make notes** and recording MIDI (D70) don't.

Also *seen* in the live song: the score has no key signature, though the song is in G flat major, so it is full of accidentals.

### 3.3 Stricter settings of the note finder

About 40 variants were scored on the 12 songs, the guitars and the singing. The best: a note without a beginning needs a mean level of 0.65, and a faint note an octave, twelfth, two octaves or 28 semitones above a surer one that begins with it (under 0.7 of its level) goes out.

- This song: 4,224 to 3,436 notes, 6.75 to 5.56 at once.
- F +1.2 (0.5 to 2.0), over four sets. It was chosen from 40 on the same recordings, so count on less.
- **Checked on 60 practice clips that no network has seen** (S25): only the first half holds. Asking 0.6 instead of 0.5 of a note without a beginning gives +1.0 (0.5 to 1.6) on the recordings and +0.5 (0.1 to 0.9) on the clips; this song then has 3,751 notes, 6.2 at once. Leaving out the faint notes above another gives nothing on the clips, and takes real octaves from a piano (D75). So D83 takes the first alone.
- **Not worth it:** a limit on the notes at once (4: F −2.3), joining repeated notes (−0.7 to −2.8), another patience (nothing).
- An end level of 0.6 nearly halves the overlap (3.8 at once), but costs 4 points on the 12 songs.

## 4. Findings: a track per instrument

### 4.1 What our own network says already

It has 14 answers: a note begins and a note sounds, each for all instruments and for bass, keys, guitar, strings, voice and synth lead. `tools/networks.py` keeps only "all". *Measured,* for the correctly found notes of the 12 songs:

| | Right kind of instrument |
|---|---|
| Always "keys" | 44 % |
| By pitch alone | 50 % |
| The network's "begins" | 59 % |
| The same, and a vote of the notes around it | 67 % (chosen on these songs, so less) |

- Bass 77 %, keys 65 %, strings 53 %, guitar 46 %, **voice 35 %**.
- On the owner's song it says "strings" for about 60 % of the notes and finds nearly no voice. That can't be right for a song that is sung.
- Alone, singing is named right for 84 % of its notes and a guitar for 55 to 61 %.
- **Why** (*read* in the generator): only 434 of the 11,669 parts of the practice music are choir or synth voices, and none has words. The families are also learned as separate yes-or-no questions with a quarter of the weight, so they never compete.

### 4.2 Splitting the sound first

F at 100 ms on the 12 songs. A note that two instruments begin together counts once, as in S22:

| What is heard | All together | Bass | Piano | Guitar | Other | Notes in "vocals" (nobody sings) |
|---|---|---|---|---|---|---|
| The mix | 68.1 | | | | | |
| True parts, a perfect splitter | 76.9 | 91.0 | 89.1 | 68.8 | 49.7 | |
| BS-RoFormer-SW, 6 parts | 72.9 | 76.0 | 79.9 | 52.6 | 39.2 | 45 |
| SCNet, 4 parts | 64.8 | 54.6 | | | | 947 |
| htdemucs_6s, 6 parts | 58.0 | 36.9 | 45.9 | 39.1 | 23.9 | 1,500 |

- **More notes at once:** the owner's song goes from 6.7 to 11.2 with BS-RoFormer-SW, because several parts hold the same note.
- **An almost silent part still gives notes** (62 and 71 in two songs), because the tone and the level of each part are put right. Leaving out notes whose part is more than 30 dB under the song, and hearing the bass without the tone correction, brings 72.9 to 74.6 (chosen on the same songs).
- **Two controls passed:** in Sandstorm and in the instrumental of Papaoutai, the vocal part is silent.

**Cost and licence** (*read* at the source, no legal advice; time for 30 s of sound):

| Splitter | Weights | Graphics card (RTX 3060 laptop) | Processor, 4 threads | Licence of the weights |
|---|---|---|---|---|
| BS-RoFormer-SW | 351 MB | 6.8 s, 5.6 GB | 184 s, 8.9 GB | **none was given** ([page](https://huggingface.co/Ryan5453/unblend)) |
| htdemucs_6s | 110 MB | 1.9 s | 28 s | unclear, probably not for commercial use ([README](https://github.com/adefossez/demucs#license)) |
| SCNet | 42 MB | 0.9 s | 28 s | MIT, [confirmed by its author](https://github.com/starrytong/SCNet/issues/35) |
| KUIELab-MDX-Net A | 110 MB | not run | not run | [CC BY 4.0](https://zenodo.org/records/5717356) |

- **In a browser** (WebGPU, on the laptop's Intel graphics, fed with zeros, answers not checked): about 6 minutes for a song of 4 minutes with htdemucs_6s and 11 with BS-RoFormer-SW (extrapolated).
- **Not on the server** (*measured*): 4 cores, 2.0 of 7.8 GB memory available and 2.0 GB of swap in use.

**The splitter that the owner listened to, and how to run it again:**

- **Model:** `bs_roformer_sw` (BS-RoFormer-SW), six parts: bass, drums, other, vocals, guitar and piano, at 44.1 kHz. For tests on the owner's computer only.
- **Files:** `bs_roformer_sw_fp16.onnx` (graphics card) and `bs_roformer_sw_fp32.onnx` (processor), from [Ryan5453/unblend on Hugging Face](https://huggingface.co/Ryan5453/unblend). The program is [unblend](https://github.com/Ryan5453/unblend), looked at in commit `c4a2f427`; we only used its files and ran them ourselves with ONNX Runtime.
- **To run it:** `data/notes/stage8/splitters/split.py song bs_roformer_sw`. It expects the files in a folder `models` beside the folder of the script, and the path of the song is written in the script. 70 s for a song of 4:35 on the RTX 3060.
- **Where the weights come from** (*read* in unblend's `metadata.yaml`): trainer unknown; published again by jarredou as BS-ROFO-SW-Fixed, whose account is gone; a copy is at `enerjazzer/BS-ROFO-SW-Fixed`, licence "unknown". The copy `elicwhite/bs-roformer-sw-6stem-onnx` says MIT, without being the maker.
- **Free for the voice:** `melband_roformer_kim` in the same program (S32).

### 4.3 The mix says that a note is there, the parts say whose it is

*Measured.* The notes of the mix stay as they are, and each goes to the part with the most energy at its first three harmonics, from 50 ms before its beginning to 300 ms after it. The method was fixed before it was tried.

| Parts of | Right instrument | F: bass | Piano | Guitar | Other |
|---|---|---|---|---|---|
| a perfect splitter | 84 % | 58.6 | 61.6 | 50.4 | 37.0 |
| BS-RoFormer-SW | 73 % | 57.4 | 57.2 | 42.7 | 29.1 |
| SCNet (bass, vocals, the rest) | 91 % of three groups | 55.1 | | | |

- The owner's song keeps its 4,328 notes (from the MP3) and 6.9 at once, over five tracks: bass 1.5, piano 3.5, guitar 2.0, other 2.8 and voice 2.3 at once, each counted while that track sounds.
- **A voice has one note at a time,** so 2.3 shows overtones or accompaniment in it. S27 is about that.
- Hearing each part apart is better **for each track** (piano 79.9 against 57.2, bass 76.0 against 57.4), and this is better for the number of notes. Which of the two, or what mixture, is S28.

## 5. Findings: the outside review

The owner asked another assistant for a review of the code and this plan's subject (2026-12-29), and asked to have it investigated.

**Already measured, or not as it says:**

| It says | What we know |
|---|---|
| The user has to give the tempo | `beatOf` guesses one steady tempo and the first bar, and the user corrects them. Key, time signature, chords and changes of tempo are indeed missing |
| The network has no instrument in its answer | It has six families; the app drops them (§4.1) |
| Make training music with separate parts, mixed anew each time | Done so in S22 |
| Our tone correction may harm a mix | On the 12 songs it helps a little; on a bass by itself it harms: F 82.6 without and 76.0 with it |
| Demucs doesn't split piano and guitar | A version with 6 parts exists and is worse than no splitting (§4.2) |

**A second review,** by another assistant (2026-12-29), got the relevant code and this file as it was then. Most of what it says is this file again, so it confirms nothing by itself. What it adds, not measured:

- Show how sure a note is: the level is known for every note and is only used for its loudness. Doubtful notes could be dimmed.
- One note at a time for a bass too, not only for a voice.
- Leave the tone correction out when the tone is already near the usual one (part of S25).
- Give no notes to a part that is nearly silent (more than 30 dB under the mix) when the parts say whose a note is (part of S28).
- Take the key from the notes before faint overtones are removed, and tempo at half or twice the speed from the bass and the first beats (part of S26).
- For the training of the families: let them compete where a note sounds, and practise with parts left out and with parts that leak into each other (part of S27).

Its "drift at the edges of windows" is no fault: every time in seconds goes through `timeOf`, which allows for it. It agreed when it was told (the same day), and added:

- "Nearly silent" has to be judged against the mix at that moment, not against the whole song, or quiet passages lose their notes.
- Whether a sound is a split part or a whole mix is something that we know, so the tone correction can use that beside the limit of D84.
- A family should only be taught on what sounds, and be punished for hearing a part that was left out.

**S25. What the reviews say about our code** (*measured* 2026-12-29; differences in F at 100 ms, mean of the four sets, with the 95 % interval over the recordings):

| Claim | Result |
|---|---|
| Clearing the neighbouring semitone loses notes | True, and it hardly matters: 7 % of the songs' notes sound beside a neighbour; we find 140 of those 223, and 164 without clearing. F −0.3 (−0.6 to −0.0) on the recordings and +0.8 on the practice clips; singing loses 1.2 |
| The two networks don't mean the same with 0.7 | True: where Basic Pitch says that a key sounds with about 0.7, it is right for 90 %, and ours for 38 % |
| So don't average them half and half | Nothing better was shown: other weights −1.1 to −7.0, first corrected and then averaged −0.8, the maximum −4.9, a small learned mixture +0.2 (−0.3 to 0.8), the average of the logits +0.5 (−0.0 to 1.1) |
| The tone correction does harm | Only when the top is missing: a split bass −6.6 (−10.9 to −2.6). On songs +1.0 (−0.1 to 1.8), on an imitated phone +3.1 (1.7 to 4.4) |
| Hear everything twice, a bit shifted | +0.3 (−0.1 to 0.6) for twice the time |
| Use the bars that a song repeats | Hardly measurable, because the test pieces take 20 s: one of the 12 songs repeats a bar |

- **For the tone** (D84): leave the correction out when it would raise the half octaves from 1.2 kHz up by more than 10 dB on average. That gives a split bass back its 6 points and changes nothing for songs and the imitated phone. The limit was chosen on these recordings, and a truly dull recording was not tried.

**S24. Networks that name the instruments themselves** (*measured* 2026-12-29, F at 100 ms, the mean of the recordings):

| | App | YourMT3+ | Did it learn from these? |
|---|---|---|---|
| 12 songs, all instruments | 68.1 | 92.8 | **yes** |
| Guitar melody | 87.2 | 93.7 | **yes** |
| Guitar chords | 80.3 | 91.6 | **yes** |
| Singing | 80.1 | 68.0 | no |

- **The high numbers count for nothing:** it was trained on those songs and on those guitar pieces. On the only recordings that it had not seen, the app is better.
- On the owner's song it gives 6,913 notes, of which 207 are sung. Nobody has listened to that.
- It takes 112 s for that song on the RTX 3060, and 719 s for 30 s of sound on 4 processor threads. So a browser and our server are both out of the question. Weights Apache 2.0, code GPL 3.0.
- **MuScriptor was not tried:** its weights are only given to somebody who accepts the conditions, and those forbid commercial use (CC BY-NC 4.0). Its authors report 48.2 against 21.9 for YourMT3+ on their own music.
- **DeFormer** splits sound and hears no notes. Also not for commercial use; the large one doesn't fit on a card of 6 GB, and the small one did not finish 20 s in ten minutes on the processor. Not scored.

**S26. Tempo, bars, key and chords** (*measured* 2026-12-29). *Beat This!* (small) is a network of 12.3 MB that says where beats and first beats are; code and weights are [MIT](https://github.com/CPJKU/beat_this).

| | `beatOf` | Beat This! | librosa |
|---|---|---|---|
| 42 guitar pieces: tempo right / two or three times off / wrong | 29 / 8 / 5 | 35 / 3 / 4 | 22 / 8 / 12 |
| The same: F of the beats, of the first beats (70 ms) | 76, 66 | 90, 83 | 48 |
| 11 songs: tempo | 7 / 3 / 1 | 10 / 1 / 0 | 8 / 2 / 1 |
| The same: F | 80, 47 | 94, 92 | 88 |
| 7 known songs: tempo, against what is published | 5 / 0 / 2 | 5 / 2 / 0 | 4 / 0 / 3 |

- On the owner's song both say 125, but they put the beats about half a beat apart. Nobody has listened to which is right.
- **Time signature:** when at least 90 % of the bars have the same number of beats, that number was right for 35 of 36 pieces; below 60 %, for 5 of 12. It can't tell 6/8 from 3/4. Songs in 3/4 are not tested: the test pieces for that had a fault.
- **Changes of tempo:** all 16 songs that we made drift or jump were noticed, but so were 12 of 62 steady ones.
- **The key,** from the length times the level of the heard notes for each pitch class, against the profiles of Krumhansl: 7 of 7 known songs, 36 of 42 guitar pieces, 5 of 8 songs of BabySlakh. Nothing was better: from the sound itself 7, 23 and 5; the network S-KEY 7, 28 and 5, and that one is not for commercial use.
- **Chords,** for each bar from the heard notes: 91 % right on 36 guitar pieces, against 88 % for the network lv-chordia. The surest two thirds are right for 96 %. Not tried on whole songs.

## 6. Decisions

| | Decision | Why |
|---|---|---|
| **D81** | Each key of a chord sounds for its own time: a pitch can have a `part` of its chord's played length. What was played and needs a third voice joins the chord that begins with it. The form of a song goes to 5 | §3.2: a chord held as long as its last key made all overlaps of the same key, and 290 notes got lost. A song from before stays as it is: nothing needs a migration |
| **D82** | The notes come from the mix; the parts of a splitter only say whose they are | §4.3: right for 73 %, and no more notes than now. S28 can still change this for single instruments |
| **D83** | A key that sounds without a clear beginning must be at least 0.6 sure, at every place of the slider | §3.3. *Measured* for each place: +1.9, +1.1, +1.0, +1.1 and 0.0 |
| **D84** | Leave out the tone correction when it would raise the top by more than 10 dB on average, or when the sound is a bass part | S25. Only with split parts (milestone 3): for whole songs it changes nothing, and a dull recording has to be tried first |
| **D85** | An empty song gets the key of the notes that are put in it | S26. A song that has notes, or a key that somebody chose, keeps its own. One undo takes it back |
| **D86** | Beat This! finds the tempo, the beats and the first beats; `beatOf` stays for when that fails. The time signature is filled in when at least 90 % of the bars agree | S26 |
| **D87** | Not now: chords and changes of tempo | A song has no place for chord names, and 12 of 62 steady pieces were called unsteady |
| **D88** | No YourMT3+, MuScriptor or DeFormer in the app | S24: too slow for a browser, or not for commercial use |
| **D89** | Our splitter gives each spot a share from 0 to 1, in windows of 4,096 samples; it has 32 channels, and four workers run it | §7.2. *Measured:* perfect shares come far enough, larger windows add 0.4 dB at most, and 48 channels take longer than 2 minutes for the test song. That limit is gone (D94), so the number of channels is open again |
| **D90** | A part is stored as Opus, as every recording is, with the rights of the whole recording | It is made on the visitor's device by the encoder that is there already: about 3 MB for a part of a song of 4 minutes, instead of 48 MB as WAV |
| **D91** | Each part gets two tracks: one with its sound, and a muted one with its notes. The parts take the place of the whole recording in the song | Both at once would sound double. *Proposal:* the sound is what a visitor wants to hear first |
| **D92** | The instrument of "the rest" is a vote of its notes, by the answers of our note network for keys, guitar, strings and synth lead | *Measured* (`families/vote.py`, true notes without the bass): it names the most frequent instrument for all 12 guitar recordings and 8 of 12 songs of BabySlakh; always "piano" is right for none and 6. In 22 of the 24 it names one that plays at least a quarter of the notes. Voice, bass and drums are named by the splitter itself. The visitor can change each |
| **D93** | The splitter begins small and grows while it trains: the next size comes when the score of the test songs has not gone up for a while. It begins from nothing, and the network of the fourth round is kept | The owner's idea (2026-12-30): they think a growing network learned faster when they trained the Rubik's cube solver with MintPlayer.AI. *Not measured yet for this network* (§7.2, fifth round) |
| **D94** | No limit of 2 minutes for splitting a song. The time is measured, and the popup shows how far it is | The owner, 2026-12-30: "I wouldn't bother about that." The limit was a proposal in S33, never asked for by the owner |
| **D95** | The app gets our own network now, though its bass and drums miss what S33 asked. It is improved in a later stage | The owner, 2027-01-01: "stop the training, deploy this net, make sure the import-mp3/wav feature keeps working and merge the current pull-request. We can improve the net even further in a later stage" |
| **D96** | The splitting stays in the visitor's browser, never on the VPS | The owner, 2027-01-01: "I prefer not to do these complex computations running en masse on my VPS, since it would throttle my vps performance." This replaces the proposal of §7.1 |
| **D97** | The voice comes from Mel-Band RoFormer with its weights in 4 bits, about 128 MB instead of 474 | The owner hears no difference between the two ("Both sound pretty much the same"), and finds it "by far the best" of Mel-Band RoFormer, SCNet and ours. *Measured:* §7.3 |
| **D98** | A network of our own starts over with another design, and learns the voice from Mel-Band RoFormer. It goes in the app only after the owner has listened to it | The owner: "I'm willing to start over, trying to achieve the Melband results instead of the SCNet." Decibels alone let a network through whose voice they find the worst of the three |
| **D99** | What counts is every instrument as a channel of its own (voice, guitar, bass, piano, and more), and the pitches of each over time | The owner, 2027-01-01: "We mostly need to be able to extract the different channels (guitar, bass, piano, voice, ...) and then for each channel determine the pitches over time" |
| **D100** | MVSep Mega 53 gives voice, guitar, piano and bass, and SCNet the drums. "Other instruments" is the song without those five | The owner listened (2027-01-02): voice and piano "perfectly clean", guitar "pretty good", bass "good for what we want"; the strings hold the electric guitar and "the synths contain too many sound". *Measured* on that song: the synth part holds nearly all of the bass (−3 dB) and the strings part nearly all of the guitar (−2 dB); in the rest there is −23 dB of the guitar, −21 of the piano and −40 of the bass |
| **D101** | Without a graphics chip that can do it (WebGPU with half precision), and on phones, SCNet gives voice, bass, drums and other, and the popup says why there is no guitar and piano | On the processor Mega 53 takes 82 s for 10 s of sound, and its answer there is wrong. It takes too much memory for a phone (*not tested*) |
| **D102** | A sound file and its parts are stored at 160 kbit/s; what is recorded with a microphone stays at 96 | The splitter reads the stored file. *Measured:* storing both at 96 leaves the parts 14 to 18 dB from those without storing, at 160 it is 17 to 22 |
| **D103** | The notes are heard in each part apart, and a part keeps a note when it has at least 10 % of all the sound at that key. This replaces D82 for **Split audio**; the beats are still heard in the whole song | *Measured* (S38, §7.5): better for every instrument, 57 instead of 46 for all together. D82 was right for parts that were less clean, and heard without the 10 % |

## 7. Spikes to come

| | Question | Good enough when |
|---|---|---|
| **S23** | A fair yardstick: whole recordings with known notes that no network here learned from. All claims above come from 26 pieces and synthetic songs | 20 pieces of at least four kinds of music, with voices |
| **S27** | Teach our network whose a note is: families that compete where a note sounds, and only for what sounds; sung practice music; parts left out and parts that leak. And one note at a time for voice and bass, perhaps with a pitch follower for voices (SwiftF0) | right for 73 % of the notes without a splitter; then none is needed |
| **S28** | For each instrument: the notes of the mix, or of its own part, or both? Notes only where the part is within 30 dB of the mix *at that moment* | better tracks without more notes at once than the mix has |
| **S29** | Beat This! on a phone. On a computer it is done: §8, milestone 2 | a quarter of the length of the song at most |
| **S30** | Do held notes get cut in two (§3.1)? | fewer repeated notes on the 12 songs at the same F |
| **S31** | Two guitars in one part (heard by the owner in the test song): can strummed chords and a melody line go to a track each, by how many strings begin together, by height and by place in the stereo sound? | right for 80 % of the notes on songs with two guitars whose parts are known; otherwise one guitar track |
| **S32** | Splitters with a free licence: Mel-Band RoFormer for the voice, then SCNet for bass, drums and the rest. How near do they come to the parts that the owner liked, and how long do they take in a browser? | the voice as good to the owner's ear, and at most three times the length of the song. *Begun 2026-12-29, voice only* (`splitters/kim.py`): on the test song it differs from the voice of BS-RoFormer-SW by 18.3 dB less than that voice itself, is just as silent where nobody sings, and is 6 dB or more softer in 6 of the 274 seconds (4:01, 4:02, 4:07, 4:08, 4:25, 4:26). 37 s for the song on the RTX 3060, 474 MB (fp16). *In a browser* (WebGPU, the laptop's Intel graphics, fed with zeros, answers not checked): 13.9 s for 8 s of sound, so about 11 minutes for this song (extrapolated, a quarter overlap). *SCNet on what is left without the voice* (`splitters/free.py`): 10.5 s on the RTX 3060; against BS-RoFormer-SW bass agrees within 10.8 dB, drums 13.3, and the rest (its piano, guitar and other together) 11.6. To do: the owner's ear, the notes heard in the parts. SCNet alone, and where it can run: §7.1 |
| **S34** | Mel-Band RoFormer in 4 bits in the browser: does it run with WebGPU and without, how long does a song take, how much memory, and is the voice the same as in Python? | a song of 4 minutes within 15 minutes with WebGPU; the voice within 20 dB of the full network; a clear message where a device can't do it |
| **S35** | The rest of the song, after the voice is taken out, through SCNet: are bass, drums and other better than from the whole song? And are the notes of each part better than with our network? | at least as good as SCNet on the whole song, in decibels and to the owner's ear |
| **S36** | Guitar and piano apart: which network may be used for it or as a teacher, and if none, can our own learn it from music whose parts are known (Slakh2100, our practice music)? | the owner finds the guitar and the piano usable; the notes of both in the right group more often than by the vote of D92 |
| **S37** | A new design for our own network, for the voice first: a longer look over time and over all tones, a complex mask, and a loss that minds leaks. Small trials side by side before a long training | better than SCNet's voice against Mel-Band RoFormer on recordings that it never heard (12 dB on the test song), then the owner's ear |
| **S38** | The notes of each part: now they are heard in the whole song, and the parts say whose they are (D82). Is it better to listen to the guitar, the piano, the bass and the voice each on its own, now that they are clean? | more right notes on the right track, on songs whose notes are known. **Done: yes** (§7.5, D103) |

### 7.1 SCNet alone, and where a splitter can run (2026-12-29)

*Measured,* for the test song of 4:35:

| | SCNet (42 MB) | Mel-Band RoFormer, voice only (474 MB) | BS-RoFormer-SW (no licence) |
|---|---|---|---|
| VPS, 2 of its 4 cores | **2.1 min, 1.3 GB** | doesn't fit | doesn't fit |
| Laptop, 4 threads | 2.2 min, 1.1 GB | 26 min, 4.1 GB | 28 min, 8.9 GB |
| Browser on the laptop | 5 min (WebAssembly, 4 workers) | 11 min (WebGPU, Intel) | not run again |

- All times of a whole song are calculated from one or a few pieces, with a quarter overlap, and without decoding and putting the pieces together.
- **Against BS-RoFormer-SW,** SCNet alone agrees within 11.2 dB for the voice, 10.8 bass, 13.4 drums and 10.4 for the rest. Mel-Band RoFormer has 18.3 for the voice.
- **On the VPS** the container had no network, no rights, a read-only disk, at most 1.5 GB, 2 cores and 64 processes. Mintbeats and CodeCoverage answered as fast during it as before (within 80 ms). One run at a time was tried; 3.0 GB was available. Everything of the test was removed.
- **As ONNX** (`splitters/export.py`): the Fourier transforms inside the network became fixed tables. It gives the same parts as the original (58 to 76 dB). The input is a spectrogram of 11 s.
- **Owner (2026-12-29):** it may run on the VPS, in a container of its own; the splitting belongs inside the popup, which says the instrument of each part.
- *Proposal:* the VPS. It is faster than a browser, costs a visitor no download and works on a phone. One song at a time, the others wait; the browser decodes the file and sends plain samples of a limited length; the container has no network but the one to the app, no secrets and no database; signed-in users only, with a daily limit; the sound is deleted there when it is done; the privacy page says so. The browser stays possible for when the queue is long. *Not chosen yet:* see §7.2.

### 7.2 A splitter of our own (the owner's wish, 2026-12-29)

The owner heard the four parts of SCNet and finds them good ("sound similarly good"). They would much rather have a network of our own, trained with MintPlayer.AI on their computer and run in a worker in the visitor's browser: a splitter on the server costs memory and money. Their idea: split songs with SCNet here, and let our network learn to do the same.

**S33. Can a network of our own learn the splitting from others?** *Proposal:*

- **Teachers:** SCNet for bass, drums and the rest, and Mel-Band RoFormer for the voice, which it does better (§7.1). Both are MIT. BS-RoFormer-SW is no teacher: it has no licence.
- **Piano and guitar** have no free teacher. They come from music whose parts are known: our own practice music, Slakh and recordings of one instrument, mixed anew.
- **Songs to split:** Free Music Archive, 106,574 tracks, each under the licence its artist chose (*read*, [README](https://github.com/mdeff/fma)); only those that permit it. Whole songs are enough, because the teachers make the parts.
- **Music with true parts** (*read*): Slakh2100 is CC BY 4.0, played by a computer and without singing. MUSDB18-HQ and MoisesDB are not for commercial use. No free source of the parts of well-known songs was found.
- **Built from convolutions,** as our note network is, because the recurrent layers of SCNet are slow in a browser.
- **What MintPlayer.AI has for it** (*read* in its source, commit `696f6ee`): convolutions, also for each channel apart and with steps that shrink the picture, normalisation, training of a whole graph on the graphics card, and a loss for yes-or-no answers with a weight for each. That is enough for a first network that says for every spot of the sound picture which share of it each part has. What a good one needs besides is asked in nine issues of [MintPlayer.AI](https://github.com/MintPlayer/MintPlayer.AI/issues), which the owner takes up in one pull request (2026-12-29): putting channels together (#75), enlarging the picture (#76), a layer that connects all frequencies (#77), masks and gates (#78), losses for numbers (#79), a normalization for small batches (#80), adding up the gradients of small batches (#81), several inputs in the ONNX file (#83), and faster steps (#82, the only one that can wait). No fault was found in the parts that the splitter uses. Recurrent layers are not asked: they are slow in a browser.
- **What goes in and comes out** (owner's choice, 2026-12-29): the file gives back the finished parts, not only the shares. It gets two pictures: the loudness on a logarithmic scale, which the network reads, and the plain spectrum (real and imaginary, left and right), which the shares are multiplied with. So the multiplication is recorded once, for training and browser. *Not chosen:* only the shares, with the multiplication again in the app, where a difference would go unnoticed; and one picture for both, because a network learns worse from the plain one (*inferred*, not measured).
- **Still made twice** without care: the two pictures, and the way back from spectrum to sound. They are written once in Polyglot, as for the note network, with a test here that compares C# and TypeScript.
- **It stays if,** on songs that it never heard, each part is within 2 dB of its teacher against true parts, the notes get the right group as often as with SCNet (91 %). Otherwise SCNet does it. (A limit of 2 minutes for the test song stood here too, until D94.)

**The trial (begun 2026-12-29).** It learns from songs on the owner's computer, which stay there, as do their parts. Songs that are there in several versions, covers too, count as one, so that none is both practice and test. The parts are made by `split_all.py`, 31 to 51 s for a song; voice, bass, drums and the rest add up to the song exactly. Everything is outside the repository. Some of the songs are kept apart as a test.

**The network (2026-12-29),** in `libs/music/splitter`: a U-Net of convolutions with 3.7 million weights. It looks at 5.9 seconds at a time, first at every tone, then at a quarter of them, and three times at half of what it had. Each level has a layer that connects all tones of a moment.

*How good can shares get?* Perfect ones, made from the parts of the teachers (12 songs, 40 s of each), in decibels against those parts:

| Window | Voice | Bass | Drums | Rest |
|---|---|---|---|---|
| 2,048 samples | 15.4 | 9.9 | 12.6 | 12.6 |
| **4,096** | 16.5 | 10.8 | 13.4 | 13.5 |
| 6,144 | 16.5 | 11.1 | 13.6 | 13.8 |
| 8,192 | 16.4 | 11.2 | 13.4 | 13.8 |

The bass has the least room. Shares up to 2 instead of 1 add 0.3 to 0.8 dB, which is not worth a new operation yet.

*How fast is it?* Untrained, because training doesn't change that, for the test song of 4:35 (62 windows), while the laptop was also splitting songs:

| Channels | Processor, 4 threads | Browser, 4 workers (WebAssembly) |
|---|---|---|
| 24 | 36 s | not measured |
| **32** | 55 s | 77 s (4.8 s for four windows) |
| 48 | 82 s | 140 s (8.8 s) |

*Does it learn?* A trial of 12 minutes (2026-12-29, 1,440 steps of four examples, half of the songs), on songs that it doesn't practise with, in decibels against the parts of the teachers:

| Steps | Voice | Bass | Drums | Rest | Mean |
|---|---|---|---|---|---|
| 320 | 0.1 | -1.1 | 0.2 | 1.1 | 0.07 |
| 700 | 1.5 | 0.0 | 1.4 | 3.0 | 1.46 |
| 1,080 | 2.7 | 1.2 | 4.1 | 2.9 | 2.72 |
| 1,440 | 3.0 | 1.5 | 5.5 | 3.0 | 3.25 |

The exam at the end (`own/exam.py` and `live/assign2.py`) is on the 12 songs of BabySlakh, whose true parts are known and in which nobody sings:

| | Bass | Drums | Rest | Notes in the right group |
|---|---|---|---|---|
| SCNet | 7.4 | 11.6 | 8.8 | 91.3 % |
| Ours after the trial | 0.9 | 4.6 | 3.8 | 83.4 % |

*Twice as deep:* two blocks for each level instead of one (7.0 million weights) take 57 s for the test song on four threads of the processor, where one block takes 38 s at the same moment. In the browser that is about 80 s (calculated from the ratio in the table above). So the long run has two blocks.

*Steps and examples:* a step of four examples took 334 ms with one block, and drawing the pictures of the examples took longer than that. `FastSpectrum` draws as many frames at once as the processor has numbers in a vector: 200 to 270 ms for a batch instead of 690 to 730, equal to the shared code within 0.00003. After that the graphics card waited 0 to 5 % of the time.

*The long run* (2026-12-29 23:11 to 08:29, 55,982 steps), on the test songs, in decibels against the parts of the teachers:

| Steps | Voice | Bass | Drums | Rest | Mean |
|---|---|---|---|---|---|
| 1,060 | 3.0 | 2.9 | 3.6 | 2.5 | 2.98 |
| 7,139 | 4.8 | 4.5 | 6.6 | 3.8 | 4.95 |
| 25,433 | 5.9 | 5.4 | 7.4 | 5.2 | 5.97 |
| 40,787 | 6.6 | 5.7 | 7.8 | 5.4 | 6.37 |
| 50,023 | 7.1 | 5.8 | 7.8 | 5.6 | 6.57 |
| 55,982 | 6.8 | 5.8 | 7.9 | 5.5 | 6.53 |

The last quarter gained almost nothing, so more of the same songs would not help much.

*The exam was unfair until 2026-12-30.* SCNet got the `mix.wav` of BabySlakh, with 10 s of music on both sides. Ours got the recordings of the note network, whose levels are others than those of the true parts (10 dB apart in the first song), without that music. *Seen* because our parts added up to the sound that it got (27 dB), and not to the true parts. Now both get the same:

| | Bass | Drums | Rest | Notes in the right group |
|---|---|---|---|---|
| SCNet | 7.4 | 11.6 | 8.8 | 91.3 % |
| Asked (within 2 dB) | 5.4 | 9.6 | 6.8 | 91 % |
| Ours after the long run | 1.5 | 6.3 | 6.6 | 90.3 % |
| Ours after 48 minutes of the second round | 1.5 | 6.1 | 6.8 | 89.1 % |

The row "Ours after the trial" above is still from the unfair exam.

*The second round* (2026-12-30, stopped after an hour) went on from the night's network with 180 more songs, made up and played by a computer. `tools/practice-songs.py` makes them from the clips that the note network practised with, whose instruments are apart. The idea was that the network only knew recordings. It did not help, but the loss held the bass back then (see below), so it proves nothing. (Slakh2100 was tried first: its 104 GB are in no order, so a part of it is of no use, and it came at 2 MB/s.)

*What is wrong is the bass:* it is heard, and given to the rest. In most songs SCNet gives 70 to 97 % of the bass to the bass, and ours 13 to 65 %. The mistakes are from 60 to 250 Hz (`own/why.py`). Those are 18 of the 2,048 tones, and the first step of the network puts four together, so 4 or 5 are left, while the high tones keep hundreds.

*So the third round* (2026-12-30, from the beginning, the same songs and steps as the long run) had another first step (`ToneScale`): the lowest 160 tones, up to 1.7 kHz, stay apart, and the higher the others are, the more of them come together. It starts like that and training may move it. It takes as long as before: 60 s for the test song on four threads, against 61. After 3,900 steps the exam gave 5.7 for the drums and 6.7 for the rest, about what the long run had at its end, but the bass was 0.0: the network gave it nothing.

*The loss was the cause* (`own/shares.py`). It was the mean of the absolute errors. The bass is silent in most places, so nothing is a cheap answer, and a share that is nearly zero hardly gets a signal any more. The long run had it too, in a milder form: in five of six test songs it gave the bass too little (0.30 of the sound from 60 to 250 Hz where 0.67 is right). Now the squared error is added, which is what decibels measure. A missing bass costs 0.32 there, a good one 0.01.

*The fourth round* (2026-12-30, from 10:40, from the beginning) has both, the scale and the loss. On the test songs, against the long run at about the same step:

| | Steps | Voice | Bass | Drums | Rest | Mean |
|---|---|---|---|---|---|---|
| Long run | 1,060 | 3.0 | 2.9 | 3.6 | 2.5 | 2.98 |
| Fourth round | 959 | 3.6 | 4.6 | 5.1 | 3.0 | 4.07 |
| Long run | 4,100 | 4.3 | 4.2 | 6.1 | 3.4 | 4.49 |
| Fourth round | 3,859 | 5.3 | 5.5 | 6.6 | 4.1 | 5.36 |
| Long run | 7,139 | 4.8 | 4.5 | 6.6 | 3.8 | 4.95 |
| Fourth round | 6,856 | 6.1 | 5.6 | 6.6 | 4.6 | 5.72 |

The exam at step 6,856: bass 1.7, drums 5.9, rest 7.2, and 88.9 % of the notes in the right group. The rest is where it has to be. Bass and drums are far better on recordings than on BabySlakh, so from there on (11:55) the songs that a computer plays are practised with too.

| Fourth round, exam | Bass | Drums | Rest | Notes in the right group |
|---|---|---|---|---|
| Asked (within 2 dB of SCNet) | 5.4 | 9.6 | 6.8 | 91 % |
| Step 6,856 | 1.7 | 5.9 | 7.2 | 88.9 % |
| Step 12,434 | 2.8 | 5.8 | 8.1 | 91.3 % |
| Step 29,008 | 2.3 | 5.6 | 8.3 | 91.8 % |

The notes and the rest are where they have to be. The bass and the drums do not get better in the exam, while the score of the test songs still goes up slowly (5.71 dB at step 12,434, 6.10 at step 29,008; the long run ended at 6.53).

*Too small, or too few songs?* Both (`own/learned2.py`, step 29,008, the middle one of 14 songs, 60 s of each, in decibels):

| | Voice | Bass | Drums | Rest |
|---|---|---|---|---|
| Recordings that it practised with | 8.4 | 7.6 | 7.6 | 6.9 |
| Recordings that it never heard | 7.2 | 5.3 | 6.8 | 5.4 |
| Songs played by a computer, practised | - | 8.9 | 5.7 | 12.5 |

The bass is 2.3 dB worse in songs that it does not know: it needs more different ones. The drums of a computer stay at 5.7 even in songs that it practised with, about what the exam gives, so there the network falls short. Each gets its answer in the fifth round: it grows, and half of the practice sounds are played faster or slower, up to 3 semitones higher or lower (`--shift 3`), so that the bass plays other notes. Both change at once, so the outcome will not say which of the two helped.

*The fifth round: a network that grows* (D93). MintPlayer.AI can widen and deepen a network without losing what it learned (`Net2Net`), and tells when it is time (`GrowthPlateau`). No training gets this by itself, and ours did not have it: every round before this one kept its size. The widening in the library is for networks of one trunk. Ours is a U-Net with convolutions, so `SplitGrowth` does it here (since MintPlayer.AI 10.4 the library fills convolutions too, and `SplitGrowth` only says which layers belong together; *measured*: the same weights, bit for bit, in 12 cases):

- **Wider:** whole groups of 8 channels are copied (16 in the second level, and so on), and everything that listens to them takes a part from each copy. No norm changes, so the answers stay the same. The copies then get 5 % noise, or they would stay equal for ever.
- **Deeper:** a new block at the end of each level begins with almost no effect (0.01).
- **When:** every 1,000 steps it looks at the score of the test songs. After three looks without 0.05 dB more it takes the next size. BabySlakh stays the exam only.
- **Learning rate:** the same until the last size, and only then down along a cosine, over `--steps`.
- **Limit:** the memory of the graphics card, 6 GB. With four examples at once, 48x2 takes 4.6 GB, 64x2 5.9 and 48x3 6.2, so it ends at 48x2. Fewer examples at once would leave room for more. How long the visitor waits is no limit any more (D94).
- **Checkpoint:** it holds the size too, so the same command continues it. Those of before can still be read.

*Tried first* (900 steps through all sizes, 16x1, 24x1, 24x2, 32x2 and 40x2, which is channels x blocks): the score was the same before and after each of the four times that it grew (0.75, 1.20, 1.82 and 2.35 dB), and a run that was stopped comes back at its size with the same score. All sizes fit in the 6 GB of the graphics card. *Time* for the test song on four threads, one after another on a warm laptop: 86 s for 32x2 (60 s when it was cool) and 128 s for 40x2. The browser is still to be measured.

*Does it learn faster?* Not in the beginning. After 33 minutes (step 5,000, 16x1) it had 4.89 dB; the fourth round had 5.36 after 40. A step takes 0.37 s against 0.64, because the layers of the whole picture cost the same at every size. It also practises with harder examples from its first step.

*Its sizes so far* (paused by the owner from 2026-12-30 18:57 to 2026-12-31 12:37, at step 12,493):

| Size | Steps | Score of the test songs |
| --- | --- | --- |
| 16x1 | 0 to 19,000 | to 5.70 dB |
| 24x1 | 19,000 to 23,000 | 5.71 to 5.78 dB |
| 24x2 | 23,000 to 28,000 | 5.77 to 5.88 dB |
| 32x2 | 28,000 to 37,000 | 5.88 to 6.14 dB |
| 40x2 | 37,000 to 41,000 | 6.14 to 6.20 dB |
| 48x2 | 41,000 to 71,000, with the learning rate going down | 6.20 to 6.56 dB |

At step 33,584 it had 6.08 dB, where the fourth round had 6.33 at step 33,946 with the same size. So it does not learn faster. In the exam it does better, though: the network of step 36,323 (6.07 dB) has bass 3.0, drums 6.2 and other 8.6 dB, with 91.6 % of the notes in the right group. The fourth round had 2.3, 5.6, 8.3 and 91.8 % at step 29,008, with about the same score (6.10 dB). That can come from the shifted practice songs, from growing or from the extra steps; this comparison does not tell which. The bass (5.4 asked) and the drums (9.6 asked) are still far off. The owner (2026-12-31) keeps this round running.

*At its end* (step 71,000), in the exam and on 26 recordings that no network practised with (`own/realbass.py`, 60 s of each, against the parts of the teachers; a tone is right when it goes to the same part as with the teachers):

| | Exam: bass | Drums | Other | Notes in the right group | Bass notes found | Recordings: voice | Bass | Drums | Other | Tones right |
|---|---|---|---|---|---|---|---|---|---|---|
| Fourth round (exam at step 29,008, recordings at 33,946) | 2.3 | 5.6 | 8.3 | 91.8 % | 57 % | 7.2 | 6.4 | 6.8 | 5.4 | 83.5 % |
| Fifth, 40x2 (step 40,822) | 3.0 | 6.4 | 8.5 | 92.2 % | 59 % | 7.1 | 6.1 | 6.9 | 5.3 | 83.6 % |
| Fifth, at its end | 2.9 | 6.1 | 8.4 | 91.6 % | **37 %** | 7.5 | 6.4 | 7.1 | 5.7 | 84.5 % |
| SCNet | 7.4 | 11.6 | 8.8 | 91.3 % | | | | | | |

The last 30,000 steps made it better on recordings and not on the music of a computer, where it leaves more of the bass in the rest (in 11 of the 12 songs). The share of notes in the right group hides that: few notes are of the bass. On recordings it finds as many bass tones as the others do (77 to 79 %). To let the bass count more when the notes are divided does not help (tried from 1.5 to 4 times: the tones that are right stay within 0.6 %).

*The sixth round: more music.* The network is better in songs that it knows, above all in the bass (table above), and all songs of the owner are in use. So these came with them:

- **Free music:** 2,880 clips of 30 s by 1,761 artists from [FMA](https://github.com/mdeff/fma) (the Free Music Archive; M. Defferrard, K. Benzi, P. Vandergheynst and X. Bresson, ISMIR 2017), 24 hours. *Read* in its own list: each clip has a Creative Commons licence of its maker. The artists take turns, and Experimental and Instrumental were left out because they seldom have a bass or drums. SCNet made all four parts, the voice too: it splits 34 times as fast as the music plays, and the voice model about 5 times. Eight clips behind each other are one practice song.
- **Music of a computer:** 229 more songs by `tools/practice-songs.py`, from clips with other numbers than before.
- **`--weigh 1,2,2,1`:** mistakes in the bass and the drums count double.

The test songs and the exam stay the same. It goes on from the end of the fifth round for 20,000 steps, and the learning rate begins at a third. All three change at once, so the outcome will not say which of them helped. If this network goes in the app, FMA gets its credit in `NOTICE.md` and on the credits page.

*Halfway* (step 81,616): 6.68 dB on the test songs, and in the exam bass 2.8, drums 6.2, other 8.3, 91.7 % of the notes in the right group, 38 % of the bass notes found. So more music and a heavier weight help on recordings, and not in the exam. *Measured* why:

- **The sound of the instruments:** nearly all that is lost of the bass lies from 60 to 500 Hz and goes to "other" (`own/why.py`). SCNet keeps it in most of the songs.
- **The sound of the exam:** it is the 16 kHz version of BabySlakh, with one channel and nothing above 8 kHz. 14 unheard recordings made so lose 1.1 dB of the voice, 0.6 of the bass, 1.5 of the drums and 1.1 of the rest, compared with the same change after the split (`own/poorsound.py`). One channel alone costs nothing (−0.2 to +0.2); the missing treble does. People have such recordings too.
- **No help:** hearing a song twice, with the windows half a step further or left and right changed over, and averaging: +0.04 dB for twice the time, +0.05 for four times (`own/twice.py`, 14 recordings). Dropped.

*At the end of the sixth* (step 91,000, 2027-01-01 06:51): 6.75 dB. Exam: bass 2.9, drums 6.3, other 8.3, 91.7 % in the right group, 37 % of the bass notes found. The 26 recordings: voice 7.6, bass 6.6, drums 7.3, other 5.8, and 84.9 % of the tones right. So it is the best on recordings by a little, and as before in the exam.

*The seventh round: true parts, and poor recordings.* It goes on from the end of the sixth for 40,000 steps, and the learning rate begins at 0.4 of the full one.

- **448 songs of [Slakh2100](https://zenodo.org/records/4599666)** (E. Manilow, G. Wichern, P. Seetharaman and J. Le Roux, WASPAA 2019; *read*: CC BY 4.0), 90 s of each, with the true parts instead of those of a teacher. The songs 1 to 20, which are BabySlakh, and the ones that are left out of its "redux" as doubles are not used.
- **`--poor 0.3`:** three in ten examples lose their highest tones, from 4 kHz or higher, and half of those become narrower or get one channel.

**From here on the exam is easier for ours than for SCNet.** No song of it is practised with, but the sampled instruments are the same, and SCNet did not learn from them. So the 26 unheard recordings decide which network is the best, and the exam's numbers are told with this beside them.

*After 4,000 steps* (step 95,177): exam bass 3.8, drums 7.4, other 9.2, 93.7 % in the right group, 51 % of the bass notes found. The test songs: 6.69 dB.

*Stopped at step 107,433* (2027-01-01 10:36, 16,433 of the 40,000 steps) to go in the app (D95). The test songs: 6.68 dB. All of ours beside each other, each at its end:

| | Exam: bass | Drums | Other | Notes in the right group | Bass notes found | Recordings: voice | Bass | Drums | Other | Tones right |
|---|---|---|---|---|---|---|---|---|---|---|
| Fifth round | 2.9 | 6.1 | 8.4 | 91.6 % | 37 % | 7.5 | 6.4 | 7.1 | 5.7 | 84.5 % |
| Sixth | 2.9 | 6.3 | 8.3 | 91.7 % | 37 % | 7.6 | **6.6** | **7.3** | **5.8** | 84.9 % |
| **Seventh, in the app** | **3.9** | **7.5** | **9.5** | **93.2 %** | **49 %** | **7.7** | 6.5 | 7.2 | 5.6 | **85.1 %** |
| Asked (S33) | 5.4 | 9.6 | 6.8 | 91 % | | | | | | |
| SCNet | 7.4 | 11.6 | 8.8 | 91.3 % | | | | | | |

*Half as large:* `tools/half.py` stores the weights in half precision, and the browser turns them into ordinary numbers when it opens the network. 70 MB becomes 35. The split differs by less than −70 dB (*measured* on one recording), and the last row was measured with that file.

*In the browser* (the owner's computer, four workers): an MP3 of 3:53 took 5 minutes, notes included, and 2.7 GB of memory. A WAV of a minute took 91 s while another program used the processor too. Both are from BabySlakh: bass, drums and other came out with an instrument each, the voice was rightly called silent, and the tracks were there after a reload.

*Memory at 48x2:* 15.5 GB for a moment at each save (1.3 to 4.5 GB otherwise). On 2026-12-31 at 21:17 the training was stopped during a save because the computer had too little left; it went on from that save.

*Memory:* the first start of the long run was stopped after a minute, because the computer had too little memory left. The training took 17.7 GB and more. Three causes, all measured: MintPlayer.AI 10.3 keeps every result of the recorded network (10.9 GB; our `RecordedGraph` let go of them, and since 10.4 nothing is calculated while recording, so that it could go), each example made its buffers anew, and the level of a test song was measured on the whole song at once. Now it takes 1.7 GB, and 6.9 for a moment at each save.

**The order of the spectrum** is real left, real right, imaginary left, imaginary right, for the mix and for each part. MintPlayer.AI repeats the two shares behind each other, so in another order they land on the wrong numbers, and nothing reports it. A test holds the network to it (`SplitCampaignTests`). The two pictures and the way back to sound are written once in Polyglot, and both languages are compared with PyTorch.

**Recordings of one instrument, and who made them** (all CC BY 4.0, *read* at Zenodo; names of all makers are in `SOURCE.json` beside each download):

| Collection | What | For |
|---|---|---|
| [GuitarSet](https://zenodo.org/records/3371780) | acoustic guitar, melody and chords | guitar; the 12 recordings that S21 measures with stay apart |
| [Guitar-TECHS](https://zenodo.org/records/14963133) | electric guitar | guitar |
| [MusicNet](https://zenodo.org/records/5120004) | classical music, among it piano alone | piano |

Not taken: RGTM-PNO (piano made by a computer, which we can do ourselves), and the Piano Syllabus Dataset (pictures of the sound, not the sound).

Each of these collections that a network in the app learned from is named in the `NOTICE.md` of its library and on the credits page (owner, 2026-12-29: credits for anything we use in this repository).

### 7.3 The split on the live site, and what is wrong with it (2027-01-01)

The owner split a song of their own on the live site, and the voice was full of the other instruments ("The dft leak on the voice channel is pretty huge"). In the order of the owner's ear, on that song: Mel-Band RoFormer ("by far the best"), SCNet ("also somewhat distorted"), ours last. Three sub-agents looked for the cause. All of this is *measured* on that song unless it says otherwise. Our network had practised with it.

**Not the cause:**

- **The transform and the app.** The TypeScript gives the parts of the Python reference (57 to 62 dB), without steps at the edges of windows. The four parts add up to the song (−29 dB). Playing them in a song changes nothing but their volume.
- **Opus.** An upload is stored at 96 kbit/s, and the splitter reads that copy. That costs 0.1 dB of the voice and 0.5 to 1.2 dB of the other parts, against the teachers, compared with the mp3 itself. Worth mending, not what is heard.

**The cause is the network:**

| The voice, in dB | Ours | SCNet | Mel-Band RoFormer |
|---|---|---|---|
| Too much in it while somebody sings, against the voice | −20 | −27 | −31 |
| Missing from it | −17 | −18 | −29 |
| In the gaps (105 s), against the mix | −40 | −32 | −52 |
| As the voice of Mel-Band RoFormer, while somebody sings | 9.7 | 12.2 | |

(The third column is against BS-RoFormer-SW, the other two against Mel-Band RoFormer. Neither is the truth.)

- What leaks is piano (38 %), synths (39 %) and guitar (18 %), from 150 Hz to 2 kHz, where the voice is. It is steady, and not the flicker of a wrong transform.
- **Room in the method:** on 6 other recordings, perfect shares from 0 to 1 would give 17.2 dB for the voice, perfect complex ones 27.9. Ours gives 4.9 there.
- **Why** is *inferred*: it looks mostly at what is near in time and pitch. SCNet, Mel-Band RoFormer and HT-Demucs all have recurrence or attention over the whole window (*read*). More practice songs and a larger network of the same design brought little (§7.2).
- **Repairs afterwards** don't solve it. A gate with a soft floor makes the gaps 18 dB quieter, makes the voice worse in 4 of 6 songs, and does nothing while somebody sings.
- **The instrumental version** of the song lines up with it (0.82 s later, no drift), but the song minus that is no clean voice: −12 dB is left in the gaps.

**What the decibels hid.** 9 dB against the teacher looked fair and sounds bad. A network goes live only after the owner has heard it (D98), at the places where it is worst (`team/quality`, *worst error* and *worst leak*).

**Which splitter was which.** What the owner liked on 2026-12-29 with guitar and piano apart was BS-RoFormer-SW, whose maker and licence nobody knows. Mel-Band RoFormer is by Kimberley Jensen, MIT, and gives only the voice.

**Mel-Band RoFormer, smaller** (`team/melsmall.py`, blocks of 32 weights with a scale of their own, 8 s of 5 songs, against the full network):

| | Size | The voice, dB |
|---|---|---|
| Half precision | 474 MB | |
| 8 bits | 242 MB | 45 to 48 |
| **4 bits** | **128 MB** | **21 to 23** |
| 3 bits | 100 MB | 14 to 17 |
| Our network, beside it | 35 MB | 7 to 9 |

The table of the mel bands (8 million numbers, nearly all zero) is not in these sizes.

### 7.4 One splitter for all instruments: MVSep Mega 53 (S36, 2027-01-01)

**What it is.** A BS-RoFormer by Roman Solovyev (ZFTurbo), 53 instruments, [release v1.0.21](https://github.com/ZFTurbo/Music-Source-Separation-Training/releases/tag/v1.0.21). *Read* in the maker's own words ([#245](https://github.com/ZFTurbo/Music-Source-Separation-Training/issues/245), 2026-09-25): "I have released the model weights for 53-stem model under the MIT License", and also "I do not hold the copyright to all audio data used to train this model". Which music that was, they have not said. The maker of SCNet says the same of its weights: MIT.

**Why it suits us.** 26 million weights are shared by all instruments, and each instrument adds 12 million. What we don't need is left out of the file.

**Quality**, *measured* (`team/mega.py`, `mega2.py`, `mega3.py`):

| dB | Voice | Guitar | Piano | Bass | Drums |
|---|---|---|---|---|---|
| The owner's song, against BS-RoFormer-SW (the one they liked) | 20.0 | 5.2 | 12.7 | 14.5 | 0.9 |
| 8 other recordings (20 s each), against our teachers | 15.5 | | | 10.8 | 9.4 |
| Our network on those 8 | 7.0 | | | 5.1 | 8.5 |

- The voice of Mel-Band RoFormer was 18.3 dB in the first row (§7.1). The second row favours neither: its teachers are Mel-Band RoFormer and SCNet.
- **Drums are its weak side.** It hardly hears the electronic drums of the owner's song, not in its separate kick, snare and cymbals either (4.0 dB for all of them together). SCNet does.
- Guitar differs from BS-RoFormer-SW. Which of the two is right takes ears, or songs whose parts are known.
- Parts overlap, and don't add up to the song: piano, keys and synth share sound.

**In the browser** (`team/mega_export2.py`, `mega_small.py`): seven parts, 10 s at a time, the attention in slices of 8 bands, at most 6 inputs for each step that joins (WebGPU refuses 62).

| | Size | Against the original, dB (lowest and highest of the seven parts) |
|---|---|---|
| Half precision | 228 MB | 42 to 63 |
| 8 bits | 123 MB | 26 to 44 |
| **Core in 8 bits, the ends in 4** | **80 MB** | **25 to 35** |
| All in 4 bits | 92 MB before tidying | 3 to 23: the guitar breaks |

17 to 19 s for 10 s of sound with WebGPU on the owner's laptop (Intel graphics). With a quarter overlap that is about 11 minutes for a song of 4:35, for all seven parts. Mel-Band RoFormer in 4 bits takes 12 s for 8 s of sound, about 9 minutes, for the voice alone. *Not tested:* without WebGPU, a phone, and memory.

**As it was built** (2027-01-02). Four parts of Mega 53 (58 MB) and SCNet in half precision (22 MB). Windows of 10 s that share 2.5 s with each neighbour: with 1.5 s the guitar falls from 14.0 to 9.2 dB against the average of many windows, with 5 s it rises to 17.6 for half as much work again. The answer on the Intel chip is the one of Python (27 to 35 dB for the shares).

*Tried in the browser* with 40 s of a song of BabySlakh, against its true instruments (in brackets what the whole song would score): guitar 10.3 dB (−12.3), piano 5.2 (−8.1), bass 15.5 (−4.8), drums 12.3 (−6.0), other 8.8 (−2.2). The voice was rightly not heard. 124 s with the graphics chip, notes included, and 66 s without it. Tracks, notes and the message of D101 were there. *Not tested:* a whole song in the app, a phone, another make of graphics chip.


### 7.5 The notes of each part apart (S38, 2027-01-02)

*Measured* (`team/ways.py`) on 20 s of the 12 songs of BabySlakh, with the strictness of the app. The score is F: 100 when all notes of an instrument are on its track and no others, within 0.1 s.

| With the parts of §7.4 | Bass | Piano | Guitar | Other | All | Found / right, % |
|---|---|---|---|---|---|---|
| Heard in the song, and given to the loudest part (D82) | 57 | 59 | 42 | 29 | 46 | 44 / 49 |
| Heard in each part | 62 | 73 | 44 | 28 | 50 | 67 / 40 |
| **Heard in each part, with at least 10 % of the sound at that key** | **70** | **77** | **50** | **33** | **57** | **60 / 54** |
| The same with 25 % | 74 | 72 | 48 | 33 | 55 | 54 / 56 |
| The same with 50 % | 71 | 62 | 40 | 30 | 48 | 42 / 56 |

With the four parts of SCNet alone: 62 before, 66 with 10 %. The 10 % was chosen on these same 12 songs, but 25 % is nearly as good, so it is not a lucky number. Adding the notes of the whole song that no part has made it worse.

It costs more time: 150 s instead of 124 for the 40 s of §7.4. *Not measured:* the notes of a voice, and recordings with real players.

## 8. Milestones

1. **What is heard is what is stored** (D81, D83, D85). *Measured* on the owner's song: 3,751 notes heard and 3,748 stored (before: 4,224 and 3,931), one overlap of the same key (before: 94), 6.2 notes at once, and a score in G flat major.
2. **Tempo and bars** (D86, S29). The network is 4.8 MB in 8 bits and finds the same beats as in full (12.3 MB) on 30 s of seven songs; our TypeScript before and after it gives the beats of the original for 98.9 to 100 % on those songs. It takes about 3 s for 30 s of sound on one thread. One steady tempo is drawn through all beats together, because counting them one after another goes wrong where the network adds or skips one (the first try gave 125.69 and 175 instead of 125 and 136). *Measured* with the stored answers of S26, before → now:

   | | Tempo right / off by a factor / wrong | F of the beats | F of the first beats |
   |---|---|---|---|
   | 11 songs | 7/3/1 → 10/1/0 | 80 → 86 | 47 → 78 |
   | 42 guitar pieces | 29/8/5 → 36/2/4 | 76 → 90 | 67 → 79 |
   | 7 known songs | 5/0/2 → 5/2/0 | | |

   A bar of four was filled in for 34 of the 53 pieces, and no wrong one. *Not tested:* songs in 3/4, and a phone. *Tried in the browser* with a song of BabySlakh (3:38): 150 bpm, as its MIDI file says, and 49 s for everything on the owner's computer.
3. **A track per instrument** (D82, D84, S27, S28, S33). *Asked by the owner (2026-12-29).* Built; since 2027-01-02 with the networks of D100:
   - **Split audio** is inside the popup of **Own audio**. It shows how far it is.
   - A row for each part of the sound file, with its instrument filled in. *Proposal:* it can be listened to and changed there, and a tick says whether it goes in the song.
   - Each chosen part becomes a track of its own in the song, with its sound and its notes. Drums have only sound: the app can't write drum notes yet.
   - **Make notes** without splitting stays, for a recording of one instrument.
   - The sound of the parts is kept as D90 says, the tracks as D91, the instruments as D92.
   - *Tried in the browser* (2026-12-29, an untrained network, a song of BabySlakh of 3:39, while the laptop was training): about 2 minutes to split and 1.5 for the notes and the sound files. The four parts and their tracks were there, and one undo step.

   With it, **moving the chosen notes to another track** from the piano roll. The owner counts on that to put right what lands on the wrong track (2026-12-29), and today it takes cut and paste, which takes whole chords: a low and a high note that begin together can't be parted that way. *Built:* a list **To another track** beside the grid of the piano roll, as soon as notes are chosen. A note of a chord goes alone, at the same time, with its own length. Tracks with only a recording are not in the list, because a recording holds no notes; what finds no room stays where it is.
4. **Doubtful notes dimmed** in the roll: the level of each note is known.

S23 comes before milestone 3, because that is where a wrong yardstick costs most.

## 9. For the owner

1. **Do the parts sound clean?** `data/notes/stage8/listen` has the six parts of the song, by BS-RoFormer-SW. *Owner, 2026-12-29:* the voice sounds excellent, the piano pretty good with a little guitar in it, the guitar promising, with the electric guitar and the strumming together in one part; bass and other are still to be heard. At 3:25 the low notes of the guitar cover the electric guitar a bit; "I'm happy with what we've got here". *Measured* there (3:20 to 3:35, `live/at325.py`): 37 of the 196 guitar notes are below E3, as strong as the others, and 14 of those are louder in the bass part, so D82 takes them to the bass. *Measured* (`live/leak.py`): of the 3,618 notes heard in the piano part, 60 are clearly from the guitar (the same note at the same time in the guitar part, 10 dB louder there); for 583 the guitar is louder at that key, which can also be both playing. A minimum level doesn't take the leak out: 20 dB under the mix removes 25 of the 60, and 356 of the other 3,558 notes too. Comparing the parts key by key, as D82 does, is what helps.
2. **Which splitter?** The parts that the owner heard are by BS-RoFormer-SW, run with [unblend](https://github.com/Ryan5453/unblend) (its code is MIT). *Read* in unblend's `metadata.yaml`: nobody knows who trained the weights, the account that published them is gone, and no step on the way gave a licence. Somebody else's copy says MIT, but only the maker can give that. **So there is nobody to ask, and it can't go in the app.** SCNet is free to use, but keeps piano and guitar together. For the voice alone there is Mel-Band RoFormer by Kimberley Jensen, with MIT given by its maker ([page](https://huggingface.co/KimberleyJSN/melbandroformer)); tried in S32, and very good, but too heavy for a server or a visitor. *Since then* the owner found the parts of SCNet good, and prefers a splitter of our own (S33, §7.2).
3. **MuScriptor:** want to try it? It takes a Hugging Face account and accepting its conditions, which nobody can do for somebody else. It can never go in the app under its present licence.
4. **Training material:** *answered (2026-12-29):* CC BY is fine, with the credit in our markdown files; "anything that helps can be downloaded". CC BY-NC (MAESTRO, MoisesDB) stays out of what goes in the app, unless the owner says otherwise.

## 10. Log

- **2026-12-29:** asked, investigated by five sub-agents (overlap, own network, splitters, claims, and S24 and S26), three outside reviews read. Milestones 1 and 2 built.
- **2026-12-29, afternoon:** #962 on master and live. The owner tried it, isn't entirely satisfied, and wants a track for each instrument. Splitters with a free licence measured on the laptop, in a browser and on the VPS (S32, §7.1). The owner finds SCNet's parts good and prefers a splitter of our own; the trial for it has begun (S33, §7.2).
- **2026-12-29, evening:** the library of the splitter, **Split audio** in the popup, a track for each part and **To another track** built (D89 to D92). The long run began.
- **2026-12-30:** the long run is ready. The exam turned out to be unfair to our network, and was put right. Two causes of its weak bass found, the first step and the loss; the fourth round has neither. The owner: "You can just continue however long you wish."
- **2026-12-30, afternoon:** halfway, the fourth round gives the notes to the right group as often as SCNet does, but its bass and drums stay behind. The owner pointed out that MintPlayer.AI can widen and deepen a network by itself, which our training did not use, and proposed a fresh network that grows (D93). Built (`--grow`), tried, and begun at 17:36. The fourth round is set aside at step 33,946.
- **2027-01-01, night:** the growing network is ready: the best on recordings, not in the exam. The owner: "You can do anything you want to in order to improve the neural network", with the goal to get closer to SCNet. The sixth round began with three times as many practice songs. Halfway it was no better in the exam; the cause was looked for and found in the practice material, and the seventh round was made ready with Slakh2100 and poor recordings.
- **2027-01-01, afternoon:** the owner tried the live site: the voice leaks too much. A team of three looked for the cause and found it in our network (§7.3). The owner compared three splitters by ear, prefers Mel-Band RoFormer, wants nothing of this on the VPS, and is willing to start over. In 4 bits it sounds the same to them. Branch `feat/mintbeats-better-splitter` begun (D96 to D99, S34 to S37).
- **2027-01-01, later:** S36 found MVSep Mega 53, MIT, with guitar and piano, and 80 MB for seven parts (§7.4). The owner has yet to listen to it.
- **2027-01-02:** the owner listened to Mega 53: "All'n'all it's a good start", but the synths hold too much. One part for all that is left solves that (D100). Built into **Split audio** and tried in the browser. The owner asked about the VPS once more; it stays in the browser (D96).
- **2027-01-02, later:** the notes are heard in each part apart (D103, §7.5), in the same pull request.
