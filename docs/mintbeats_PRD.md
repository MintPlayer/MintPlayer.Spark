# Mintbeats: an online music studio on Spark — PRD and plan

Issue: [#731](https://github.com/MintPlayer/MintPlayer.Spark/issues/731) ("Ship Spark-based equivalent to FL Studio"). Started 2026-12-26.

**How sure a statement is.** *Owner* = decided by the owner, with the date. *Claude's* = chosen by Claude, to be changed when it doesn't please.
*Read* = seen in the source, licence or page itself. *Reported* = from a search summary or a secondary source. *Assumed* = nobody checked it.
A size, speed or limit is an estimate or a goal, unless a spike (§7.1) or the log (§10) says that it was measured.

## 0. Resume here

- **The name:** this app was called **Cadenza** until 2026-12-27 (D53). Pull requests #951 to #954, their branches and their commits still say so.
- **State (2026-12-27):** stages 1 to 4 are on master (#951, #953, #954, #956; §8.2, §8.3) and live. So is the change of name (#955). Its spikes S9 and S10 passed. S5 and S7 still need real phones, and nobody has listened to all instruments yet.
- **Stage 5** is on master (#958, 2026-12-27) and live.
- **Stage 6** is on master (#959, 2026-12-27) and live. S14 (a virtual MIDI port) is still open.
- **Stage 7,** notes from a recording, is on master (#960): **Make notes** for sound files (§8.6, D75).
- **Now:** better notes, the tempo and a track per instrument, in a plan of its own: [mintbeats_notes_and_tracks_PRD.md](mintbeats_notes_and_tracks_PRD.md) (from D81 and S23).
- **Also in #960 (2026-12-28):** the tone (D76) and the tuning (D78) are put right first, our own note network is in the app beside Basic Pitch (S22, D79), and its training is in this repository (D80).
- **No old songs (owner, 2026-12-27):** "We don't have any data stored in the database yet, so you don't need to bother about backward compat". A new field of a song is required, without a default for songs of before and without a conversion; such a song does not open any more. The format number (D74) still goes up, because it guards against an old open tab.
- **Not tried yet:** a recording with a real microphone on the live site (stage 4); of stage 5, the effects and synths by ear, the automation with a finger on a real phone, two people in one song, a second user's vote, and a moderator's decision on a request in the browser.
- **Keeping this file current (owner, 2026-12-26):** a decision, a spike's result or a finished step is written here when it exists, not at the end of a stage.
- **Known gaps:** a track has one clef for the whole song (D16 asks for changes on the way); notes of two clips can't be selected together on the staff; copying from the piano roll takes whole chords; a clip can't be dragged to another track; an ABC file is written without the instrument.
- **Branch:** one for each stage; stage 4 shared its branch with the legal pages. This file is merged together with the first implementation, not in a pull request of its own.
- **Waiting for the owner:** §6.

## 1. Goal

A user places notes on a bar, picks an instrument for each track, and hears the song. Around that grows a studio: several people in one song, a
public gallery, a piano roll, drums and patterns, own recordings, a mixer with effects.

What a user does in the first release:

1. Makes a song, adds a piano and a violin track, and picks each from a list of instruments.
2. Picks a note length and clicks or taps on the staff. The note sounds at once. The rest of the bar fills with rests by itself.
3. Presses play, on a computer or a phone, loops four bars, and changes the tempo while it plays.
4. Pastes a folk tune in ABC notation, or opens a MIDI or MusicXML file.
5. Invites a friend. They write the violin part while the user writes the piano part, and each sees the other's notes arrive.
6. Sends a link with which anyone can play the song.

## 2. What the owner decided

| # | Question | Decision (owner, 2026-12-26) |
|---|---|---|
| Q1 | Score or pattern studio? | "Everything, but we can do it in several stages." So the stored format must serve both: D1. |
| Q2 | First release | Staff and playback. |
| Q3 | Which devices edit | Everything, phones included. |
| Q4 | Sharing | A public gallery, early. |
| Q5 | Own audio | Early, and publishable in the gallery. |
| Q6 | Several people in one song | Live from the start, much as Mercator does it; several people each on their own track at the same time. Details left to Claude. |
| Q7 | Built-in sounds | Clean sets and synths, plus a full General MIDI bank. "Give credits." |
| Q8 | Name | Cadenza. **Replaced on 2026-12-27 by Mintbeats** (D53). |
| Q9 | Order after the first release | Gallery, then sequencer, then own audio. The owner added "Gallery is stage 2 or 3", so those two may still swap. |
| Q10 | Import from other sites | Files and paste first; search and import from sites that permit it later. **No pictures or PDF, ever** (owner, the same day). |

## 3. Findings

### 3.1 The platform

- **The editor's place.** Mercator makes its editor the Drawing type's own page through `sparkObjectRoute`, inside the shell, with a guard that saves first
  (`apps/Mercator/Mercator/ClientApp/src/app/app.routes.ts`). Mintbeats can do the same.
- **Working together.** Mercator has a lease per part of a drawing (two minutes, renewed every 30 s), saves that name the version they are based on, and the
  handover of a part between tabs (`viewer/part-leases.ts`, `viewer/drawing-edit-session.ts`, `Services/DrawingLeases.cs`; read). Changes made elsewhere are
  announced over `/spark/live` and fetched over HTTP (`docs/spark_live_channels_PRD.md`).
- **What Mercator does not have:** a second person. A drawing is visible only to the account that made it (D26 there). Members of a song and their rights are new.
- **Reusable as it is:** `@mintplayer/keymap`, the dock of ng-bootstrap, `MintPlayer.Spark.EditorHosting` (named snapshots with restore), live channels, share
  links, Organizations, Moderation, Files.
- **Tied to CAD today:** the command registry, the undo history, the edit session and the leases.
- **No audio code** was found in the apps and libraries searched, so an AudioWorklet in our Angular build is unproven here (S1).
- **Traps:**
  - `docs/guide-pwa.md` forbids `COOP: same-origin` on the app's pages, because it breaks the external-login popup. So `SharedArrayBuffer` is not available.
  - Mercator and MintPlayer send `microphone=()`. Copying that header would block recording.
  - File attributes allow 10 MiB by default, require a malware scanner outside Development, and know no audio formats. Upload sessions suit recordings better.
  - No generic storage quota per user was found; Mercator has its own (`MercatorQuotas`).
  - `drawing-viewer.component.ts` is over 8,000 lines. Mintbeats's editor is split from the start.

### 3.2 Other products

- No browser product was found that combines a real staff, patterns and a mixer. The products were not each inspected, so this is a lead, not a fact.
- BandLab and Soundtrap are studios without notation (none found). Flat.io and Noteflight are score editors without a mixer (none listed). openDAW and GridSound
  are AGPL: no code may be taken from them.
- FL Studio's native VST plugins cannot run in a browser. Mintbeats does not promise parity there.

### 3.3 Drawing notes

| Library | Licence | Verdict |
|---|---|---|
| [VexFlow 5](https://github.com/vexflow/vexflow) | MIT | **Chosen**: draws notes, beams, ties and tuplets. Line breaking, spanners across lines and editing are ours |
| [OpenSheetMusicDisplay](https://github.com/opensheetmusicdisplay/opensheetmusicdisplay) | BSD-3 | A viewer, not an editor |
| [Verovio](https://github.com/rism-digital/verovio) | LGPL-3 | The fallback, as a separate package, when S2 fails |
| [alphaTab](https://github.com/CoderLine/alphaTab) | MPL-2.0 | Guitar tablature; not needed now |
| [Smoosic](https://github.com/Smoosic/Smoosic) | MIT | A whole editor on a VexFlow fork; reference only |

### 3.4 Playing

- [`spessasynth_core`](https://github.com/spessasus/spessasynth_core) (Apache-2.0, active) plays SF2, SF3 and DLS, also offline. It does not read SFZ.
- Tone.js and smplr are MIT, but schedule from the main thread, where a busy page or a hidden tab disturbs the timing. FluidSynth is LGPL. WebAudioFont is GPL: excluded.
- The browser's own nodes cover volume, pan, EQ, compression, delay and reverb. Side-chain compression and a brickwall limiter need a worklet.
- Export: WAV is ours to write; Opus goes through WebCodecs where the browser has it. Every MP3 encoder found contains LAME (LGPL).
- Safari has no Web MIDI. WebKit has open reports of audio that stays silent after an interruption ([263627](https://bugs.webkit.org/show_bug.cgi?id=263627)).

### 3.5 Sounds

| Set | Licence | Use |
|---|---|---|
| [VCSL](https://github.com/sgossner/VCSL), [VSCO 2 CE](https://github.com/sgossner/VSCO-2-CE) | CC0 (read) | First choice |
| [Salamander Grand Piano](https://github.com/sfzinstruments/SalamanderGrandPiano) | CC-BY 3.0 (read) | The piano; credit is a duty |
| CC0 drum kits ([Virtuosity Drums](https://versilian-studios.com/virtuosity-drums/) and others) | CC0 (reported, check each kit) | Drums |
| [GeneralUser GS](https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/documentation/LICENSE.txt) | Its own permissive licence (read) | The rest of the 128 instruments. **Its author cannot be certain of every sample's origin** |
| Arachno, SGM, TimGM6mb, Sonatina, Virtual Playing Orchestra | Forbidden, unknown, GPL-2 or restrictive | **Not used** |

- The first three rows come as SFZ (the piano: FLAC and SFZ). They have to be converted to SF2/SF3, or a second engine is needed (S4).
- Estimate for a song with ten instruments: about 7 MB to download as Opus and about 115 MB decoded in mono. This is arithmetic on assumed sample counts. SF3 uses
  Vorbis, and an engine that loads whole banks changes it, so S4 and S5 measure it.

### 3.6 Importing from other sites

| Source | Format and licence | Verdict |
|---|---|---|
| [thesession.org](https://thesession.org/api) | ABC over a public read-only API that a browser may call (read). Its data dump forbids processing by language models | Search and import, stage 5 |
| [OpenScore Lieder](https://github.com/OpenScore/Lieder), [String Quartets](https://github.com/OpenScore/StringQuartets) | CC0 (read), MuseScore files | Built-in catalogue, stage 5 |
| [Mutopia](https://github.com/MutopiaProject/MutopiaProject) | Public domain or CC BY(-SA) per piece (reported); LilyPond and MIDI | Catalogue candidate, per piece |
| Wikipedia's score snippets | LilyPond or ABC in the page's text (reported) | Candidate |
| MuseScore.com, IMSLP, abcnotation.com, 8notes | abcnotation.com blocks copiers and 8notes limits redistribution (read); the terms of MuseScore.com and IMSLP could not be read | **Never fetched by Mintbeats.** A user may open a file they downloaded there themselves |

- **Pasting:** text works in every browser, so ABC and MusicXML text can be pasted. MuseScore Studio uses a private clipboard type, so its copy most likely
  won't paste (S6 records what it does).
- **ABC:** abcjs (MIT) has a parser that its types show apart from its drawing. Whether it runs in a worker is untested (S6).
- **Pictures** were looked at and dropped by the owner (D30). The recognition software found was AGPL or slow, and no accuracy figure was verified.

### 3.7 Law (not legal advice)

- A melody is free when its composer died more than 70 years ago (assumed: the EU's general rule; words and arrangements have their own terms). A modern
  arrangement or edition of an old melody can still be protected.
- A public gallery makes MintPlayer a host of other people's content. The Digital Services Act then asks for a way to report content and for reasons when something
  is removed (reported: articles 16 and 17).
- A cover needs rights in the composition, also when every note is typed in by hand (assumed; Sabam/Unisono is the party to ask in Belgium).

## 4. Decisions

### 4.1 The song (Claude's, following Q1)

- **D1. A song is tracks with clips.** Two investigators disagreed: one advised a single linear score, the other clips. Clips win, because the owner wants patterns
  later and a linear score is the simple case, one clip per track. In stages 1 and 2 the user sees one continuous staff and never hears the word "clip".
- **D2. Shape:**
  - **Song:** a map each for tempo, time signature and key; repeats; tracks.
  - **Track:** instrument, clef or grand staff, transposition, volume, pan, mute, solo; its clip placements.
  - **Clip:** voices with notes and chords.
  - **Note or chord:** a stable id, voice, position and written length as exact fractions, spelled pitches (F♯ is not G♭), velocity, and an optional played
    offset and played length.
  - **Tuplet and slur:** records of their own that name their span.
  - A note is stored once at its full length, also when it crosses a bar line. How it is written, with dots and ties, is worked out from the time signature. So a change
    of time signature or an inserted bar rewrites no notes.
- **D3. Written and played timing are both kept.** The staff shows the written one. The piano roll and recordings may change the played one alone.
- **D4. Derived, never stored:** rests, dots, ties, beams, bar lines inside a clip, ticks, swing, unrolled repeats, the transposed pitch on the page.
- **D5. MusicXML, MIDI and ABC are import and export formats, never the store.** Import says what it could not keep.
- **D6. Every edit is a small operation with its inverse.** Undo, autosave and working together all use it. Inserting a bar is one operation, not a change to every later
  note: the undo steps of the others move along with it instead of being lost (S3).

### 4.2 Working together (Claude's, on the owner's direction in Q6)

- **D7. One editor per track, everyone at once on different tracks.** The parts to lease are each track and `song` (tempo, time signature, key, the track list).
- **D8. A change that touches every track**, such as inserting a bar in the middle, borrows every track for that one command, as Mercator's commands do. If somebody is
  typing in one, the command waits briefly and then says who has it.
- **D9. No merging engine (CRDT or OT).** It would only be needed for two people in the same track. *The trap:* they take turns there.
- **D10. Members of a song:** owner, editor, viewer. The server checks the role on every save, lease, load and live message.
- **D11. Leases, live notices and the save loop all move from Mercator** into generic libraries without CAD types, and Mercator uses them in the same pull request
  (owner, 2026-12-26: "Move everything now"; Claude had recommended leaving Mercator's save loop for a later pull request). *The trap:* it reworks how a
  production app saves drawings. So tests that pin Mercator's messages come first, its existing tests pass unchanged, and its routes, codes and JSON stay as
  they are, because open tabs meet the new server at a deploy.
- **D12. Each person plays for themselves.** Shared playback is out of scope.
- **D36. A lease belongs to a tab *and* a signed-in user** (S3). The tab's name is chosen by the browser and told to everyone, so on its own it proves nothing.
- **D37. A track is taken when somebody edits it**, not when the song opens. Mercator's tabs take every free part, which would give the first person all tracks.
- **D38. Handing a track over is asked for between people**, with a time limit, also when the holder's tab is hidden. The owner of the song may take it.
- **D39. Removing a member works at once:** it ends their leases and their live connection, and the page says that access is gone.
- **D40. Somebody with a link to play has no live connection** in stage 1; they see the song as it was when they opened it.

### 4.3 The editor

- **D13. Note entry: length first, then pitch.** The chosen length stays until changed. A ghost note shows where the note will land. Letters A to G, the number keys and a MIDI
  keyboard (where the browser has it) work too. *Claude's.*
- **D14. A bar is always full.** A new note replaces what is there; what is deleted becomes a rest; a note too long for its bar continues with a tie. Inserting is its own mode.
- **D15. Phones have their own entry** (Q3): one or two bars zoomed in, a bar of note lengths under the thumb, and dragging up or down to correct a pitch before letting go. An
  on-screen piano is the alternative to the staff. It is designed on a phone, not scaled down from the desktop.
- **D16. First notation set:** treble, bass and percussion clef, grand staff, whole notes to 32nds, dots, triplets, ties, slurs, chords, two voices, key and time changes, simple
  repeats. Later: grace notes, notes across staves, nested tuplets, lyrics, tablature.
- **D17. VexFlow sits behind our own renderer interface**, so it can be replaced.
- **D18. Keyboard and screen reader:** every note can be reached and changed from the keyboard and is announced in words.

### 4.4 Sound

- **D19. Our own sequencer runs in an AudioWorklet** and hosts `spessasynth_core` behind an instrument interface. Messages go through `postMessage`, so no cross-origin isolation is needed (§3.1).
- **D20. The mixer uses the browser's nodes.** Stage 1 shows volume, pan, mute and solo; effects come in stage 5. A side-chain and a limiter come as our own worklets.
- **D21. Exporting to audio runs the same engine offline**, so a file sounds like the song. MP3, if wanted, is a separate package that states its LGPL licence.
- **D22. The instrument bank:** per General MIDI number the best clean recording, else a synth of ours, else GeneralUser GS. The bank is split per instrument and loaded when a song uses it.
- **D41. Every instrument comes in two sizes** (S4): small for phones, medium for the rest. A song of ten medium instruments has to stay within 150 MB decoded. Full quality is not shipped.
- **D42. An instrument's id** is `gm:0` to `gm:127` for the General MIDI programs and `drums:<number>` for the drum kits. Songs store it, so it never changes.
- **D23. Samples are not in git.** A manifest in git records each file's source, author, licence and hash; a script fetches, checks and converts. They are served from our own server.
- **D24. Credits (owner, Q7).**
  - A public credits page names every sample set and library used, with author, licence, link and what we changed. It is generated from the manifest, so no set can be missing.
  - Each song lists the sets it uses, and an exported file carries that credit where its format allows.
  - The build fails on a sound without a source and a licence in the manifest.
  - The page repeats GeneralUser GS's caveat about the origin of its samples.

### 4.4.2 Mixing (stage 5, Claude's, 2026-12-27)

- **D63. The effects are stored with the song**, in the properties of each track (`effects`) and of the song (`mix`), so everybody hears the same and a remix takes them along. A song from before has none: reading fills in the defaults, so nothing is migrated.
  Each change of a slider is one edit when it is let go, with undo; while it is dragged only the sound follows. The order is fixed: compressor, equalizer, volume, pan, then what goes to the reverb and the delay. A free chain of effects waits until somebody misses it.
- **D64. The compressor is our own, in the worklet.** The browser's delays what goes through it by 6 ms (`LIMITER_DELAY`), so a compressed track would sound behind the others; and it can't follow the level of another track, which ours can (D20's side-chain).
  It therefore comes before the equalizer, which is the browser's (three filters without a delay).
- **D65. One reverb and one delay for the song**, to which each track sends as much as it wants, after its volume and pan. The reverb is a `ConvolverNode` with a room that we compute: noise that dies away, the same every time, so there is no recording to license. The delay is in note values of the song's first tempo.
  They are made only when a track uses them. An exported file is longer by what they need to die away, 30 s at most.

- **D67. A line for the volume, the pan and each send of a track** (`TrackProps.automation`), through at most 200 points and straight between them. Without points the slider counts; a line replaces the slider, which is then locked.
  - *In the score, not in the played time.* A repeat plays the line again, as it does the notes. Bars that come in move the points along; bars that go take theirs with them, and what follows keeps its height.
  - *The worklet computes the values*, on the clock of the notes, and gives them out as signals that drive the mixer (four more kinds of outputs, a channel for each track). So playing and an exported file are the same through repeats, loops and changes of tempo.
    Scheduling them on the page (`setValueCurveAtTime`) would need planning again at each jump, loop or change of tempo.
  - *One edit for each point that is let go*, with undo. A track's properties may be 48 kB instead of 8, for four full lines.
  - *Drawn in the arrangement*, over the clips: while a line is chosen, the clips can't be moved, so that a press means one thing.

- **D68. A track that a synth plays can have a sound of its own** (`TrackProps.synth`, the numbers of `SynthPatch`), which is played instead of the instrument's.
  - It begins as the sound of the chosen instrument and is stored at the first change. Another instrument, or **Original sound**, takes it away. The track keeps the instrument, which still says the range, the clef and the program of a MIDI file.
  - *It goes to the worklet with the track*, so there is nothing to load and a note that sounds follows the slider. Until the first change is let go, the track plays the instrument that others may share, so nothing is heard while that first slider is dragged.
  - *The validator has the bounds* of what the engine plays without trouble; the sliders stay within them.
  - Recorded instruments have no editor: there the effects do the work. A library of sounds to keep and share waits until somebody misses it.

- **D69. The search in the import window asks the sources from the browser** (`libs/music/sources`, 2026-12-27). Our server has no part in it (D28), and nothing is asked before the user presses Search.
  - *Both allow it*: the API of thesession.org and GitHub's raw files answer with `Access-Control-Allow-Origin: *`. No cookies and no page address go along. The privacy policy says what they see.
  - *OpenScore* (CC0) is a catalogue of ours, 1,585 titles in 121 kB: 1,462 songs and 123 string quartets, made by `tools/openscore-catalogue.mjs` and pinned to a commit, so a score can't change or move under it.
    The other 73 of the 196 quartets are over the reader's limits (S6: 8 MB, 300,000 tags) and are left out rather than offered and refused. Run the tool by hand when OpenScore has grown.
  - *The Session* gives a tune in several versions, notes only. The head of the ABC (time signature, dance tempo) comes from the kind of tune. Its lines end with "!", as ABC was once written: those become line ends, and real decorations stay.
  - *The origin fills itself in* (D27). For OpenScore the statement is chosen too, because CC0 is a licence. For The Session the user must choose it: some tunes have a living composer.
  - *No AI model reads the tunes.* The tests have notes of our own, and the check against the real site printed counts only.

- **D66. MP3 export, with an encoder of our own** (owner, 2026-12-27: "Yes, perhaps we can write an MP3 encoder ourselves, in this .NET solution?"). So D21's package with LAME is not needed. Claude's proposal for how:
  a library of its own, written from the format's description and never from LAME's or Shine's code (both LGPL), at a constant bit rate of 192 or 256 kbit/s, where the finesse of LAME matters least.
  Written in Polyglot, it gives a .NET library and the TypeScript that the browser runs, so that the song is made into a file on the user's computer, as with WAV, and the server neither receives nor computes anything. S13 comes first.

### 4.4.1 Clips, the piano roll and the steps (stage 3, Claude's)

- **D47. A note ends where its clip ends**, on the page and in the sound. A tie or a slur never goes from one place of a clip to the next. A slur is found by its place, not by its name alone: a clip that is
  played twice has two notes of the same name.
- **D48. Bars that come in or go change only the place they are in.** A linked clip that has them inside becomes one of its own there first. A clip with a length of its own moves as a whole, also from the
  very start of the song; before, only the clip that is as long as the song could start there.
- **D49. Clips of one track never overlap.** What is put, moved or repeated somewhere takes the place of what was there, as a new note does (D14). A track of stage 1 stays one clip as long as the song,
  until its owner cuts, moves or repeats it; then it gets a length. Writing where no clip is makes the clip in front longer, or a new one for the bar.
  *The trap:* repeating over written bars takes them away; Undo brings them back.
- **D50. The piano roll shows the notes of the staff, and may hold more than a staff can.** A voice of the staff has no two notes at once. What overlaps in the roll goes to the other voice, or is written
  shorter and *played* at its full length (D3), so nothing that sounds is lost. Without a grid the roll changes only how a note is played, never how it is written.
- **D51. The step grid is for drums** and works on one clip. A step is a note that begins there. What is struck together is one chord and has one loudness.
- **D52. An exported WAV is as loud as it can be:** its loudest sample is brought to 1 dB below the maximum, the whole song alike, by at most 24 dB. S10 found a loud song at 1.08 in Chrome, which was cut off,
  and the guide's canon peaked at 0.21. The file also no longer begins with the 6 ms that the limiter needs.

### 4.5 Importing

- **D25. Stage 1:** open or drop MusicXML, MXL and MIDI; paste or open ABC. Parsing happens in a worker with limits on size and time.
- **D26. Copy and paste inside Mintbeats** keeps everything, between songs and tabs too. As text for other programs a selection copies as ABC where ABC can express it.
- **D27. Every import records its origin** from stage 1, although only the gallery needs it: source and link, licence, composer, arranger, date, and the user's own statement.
  Asking later, when the user has forgotten, is not possible.
- **D28. Our server never fetches a link that a user types.** It would let strangers send requests from our server, and make us the one who breaks a site's terms.
- **D29. Site search (stage 5) is a list of sources we checked**, with thesession.org and an OpenScore catalogue first.
- **D30. No import from pictures or PDF** (owner, 2026-12-26: "I don't think we'll do pictures, ever").

### 4.6 Sharing and the gallery

- **D31. Songs are private.** The owner invites members, or makes a link with which others can play the song and which can be revoked (stage 1).
- **D32. Publishing (stage 2)** is a deliberate step. It asks for a title, the origin (D27), a licence for others, and whether remixing is allowed. What is published is a fixed version; later edits
  don't appear until it is published again.
- **D33. Reporting, removal with a reason, and appeal** open together with the gallery, on `MintPlayer.Spark.Moderation`.
- **D34. A remix is a copy that names the song it came from**, also when that song is later withdrawn.
- **D43. The gallery has a door, and it is shut** (Claude's): `Mintbeats:Gallery:Enabled`, false unless the server's settings say otherwise (`GALLERY_ENABLED` in `.env`), true in Development. The legal check
  (O3) can so be done after the code is merged. The rights on `Publication` belong to two groups that `GalleryMembership` hands out only while the door is open, so a shut gallery has no list, no page and
  no publish button, on the server and not only in the menu.
- **D44. Licences, and who may do what** (Claude's). A song is published with all rights reserved, CC BY, CC BY-SA, CC BY-NC or CC0. A Creative Commons licence always allows a remix; with all rights
  reserved the author chooses. A remix keeps the terms of its original (`GalleryRules.MayPublishRemixAs`). Everybody with an account may like and report; nothing is earned first, and there is no vote
  against a song. Reports go to the role **Moderators**. A visitor reports without an account, because the DSA asks for that.
- **D45. Named versions** (Claude's): a fixed copy of the song under a name, at most 50 for a song, counted in its owner's storage. Going back to one is an edit like any other: it needs the tracks to be free,
  the others see it at once, and Undo takes it back.
- **D46. People publish under a name they choose** (Claude's), never their user name and never an e-mail address. Their page shows that name, a text about them and their songs. Account ids go to moderators only.
- **D53. The name is Mintbeats** (owner, 2026-12-27, instead of Cadenza, Q8). It is only used as a subdomain of mintplayer.com; no trademark is applied for.
  - Searched that day: TMview has nothing for "Mintbeats" or "Mintbeat", Apple's App Store has no such app, and a web search found no music product of that name. "Cadenza" is registered at the EUIPO in class 9 (017940268). A quick check, not legal advice.
  - Changed everywhere at once, because nothing was deployed: folders, projects, namespaces, settings (`Mintbeats:…`), the database `Mintbeats`, the networks `mintbeats-raven` and `mintbeats-mail`, the workflows, the variable
    `MINTBEATS_DEPLOY_ENABLED`, the format of a copied fragment, and the comment inside the bank's sound files. A local database `Cadenza` is not carried over.
  - The networks `cadenza-raven` and `cadenza-mail`, which the deploys of the first stages had made on the server, were removed the same day.
- **D54. Privacy policy, terms and About page** (owner, 2026-12-27): server pages on Spark's `SparkLegalPage`, as Mercator's, in English, French and Dutch, linked under every page but the editor. Who operates Mintbeats comes from
  `Spark:Legal`, in the server's `.env`.
  - They state what the code does. That includes two things Mercator's policy leaves out: the delivery record of each mail (30 days) and the address of somebody invited who has no account (14 days).
  - The gallery's paragraphs show only while the gallery is open (D43). They are a draft too, and part of the legal check (O3).
  - The sign-in providers are named only when the server offers them.
  - There is no notice in the bell for a new version, as Mercator has. Version 2 needs one: own audio (stage 4) changes the texts.
- **D55. Storage of own audio** (owner, 2026-12-27, answers O4): **200 MB per user**, apart from the 100 MB for songs, in **a folder on the server's extra volume**, next to the instrument bank.
  - 200 MB is about 4 hours of mono at 96 kbit/s (S11).
  - The volume is 9.8 GB with 8.3 GB free (looked up on 2026-12-27; the main disk has 69 GB free), so about 40 users who fill their quota would fill it. Therefore there is also **a limit for all users together**: 5 GB, a setting.
    An upload over it is refused, and the app logs a warning from 80%.
  - The folder is not in the database's backup. It needs no backup of its own yet (owner, 2026-12-27).
- **D56. An audio clip is a clip** (Claude's, 2026-12-27) whose properties name a recording: the file, the second at which it starts and its volume. So places, linked copies, moving, cutting and the arrangement work as they are.
  - It holds no notes, and it always has a length. Cutting one gives the second half a later start in the same file; nothing is copied.
  - A recording keeps its own speed: another tempo does not stretch it (time-stretching is not in stage 4).
  - It may be on any track, and sounds through that track's volume and pan.
  - The worklet plays it, as it plays the notes: so it is in time by construction, also after a jump, in a loop and in the WAV export. Rejected: `AudioBufferSourceNode`s beside the worklet, a second clock that has to follow every jump.
- **D57. A file is named by its SHA-256** (Claude's, 2026-12-27) and is on disk once. Who may read it is not in the name: a document per content key (a song, a named version, a published copy) says that this content has this file, and only that opens it.
  - A song can't reach a file by writing its hash in a clip: an unknown one answers 404, also when somebody else has it.
  - A copy of the content copies those documents, not the files. So a remix keeps its sound when the original goes (D34), and it counts for whoever made the remix.
  - An owner pays for a file once, in however many songs and versions it is. The owner of the song pays, not the member who recorded.
  - Files that no document names are removed by a daily sweep, once they are a day old: an undo can still need them.
- **D58. The browser makes the file** (Claude's, 2026-12-27): mono or stereo Opus in Ogg at 96 kbit/s (S11), from the microphone or from a file the user chooses. The server accepts nothing else: it checks the container, the number of channels and the length (10 minutes).
  A browser without an Opus encoder can play recordings but not make them, and says so.
- **D59. Rights** (Claude's, 2026-12-27, D35): an upload names one of "I recorded this myself", "I have permission" or "free licence", with the date. When a moderator removes a song from the gallery, the hashes of its files are refused in a next upload and in a next publication, until an appeal is granted. The decision arrives by message, just after the moderator's request, and can arrive late or twice; so the app follows the song's present state, not the message.
- **D60. A recording as an instrument** (Claude's, 2026-12-27): a track's instrument can be `sample:{hash}:{key}`; each key plays the recording from its start, faster or slower. The user says which note it sounds like. It counts as used, and
  goes along with copies, like a clip. **SoundFonts per user: not planned** (owner, 2026-12-27; D62 comes in their place). §5 named them for stage 4. What was found against them: one can be larger than a user's 200 MB, its licence is mostly unknown, and D58's check (Opus only) would have to make way for a format that is hard to check.
- **D62. SoundFonts are shipped once, for everybody** (owner, 2026-12-27): the owner puts them on the server, a single time, and users can ask the owner to add one. No user has fonts of their own. The instrument bank (D22, D42) already works like this:
  a new font is a source in `libs/music/bank/tools/sources.mjs`, with its licence and credits, then a build of the bank and an upload of its files. Its licence has to allow it, as for every set. **Users ask on a request list in Mintbeats** (owner, 2026-12-27, over a form that sends an e-mail): others see the requests and vote for them, and the owner marks each as added or refused.
- **D61. Placing a recording** (Claude's, 2026-12-27): it goes to the start of the bar it was recorded from, moved back by the measured delay; without a measurement, by the browser's own figure. The delay is kept in the browser per microphone. A new track is proposed
  unless the active one holds only recordings, because in a track with notes it would take their place. While recording, the song neither jumps nor loops. The recording ends 0.8 s after the song stops, or after ten minutes.
- **D35. Own audio (stage 4)** is publishable at once (Q5), with a declaration of rights per file, a quota per user, and a stop for files that were removed before (the same hash).

### 4.7 Where the code lives (Claude's)

- **App:** `apps/Mintbeats` with `Mintbeats`, `Mintbeats.Library` and `Mintbeats.Tests`; `https://mintbeats.mintplayer.com`; local https port 5023 (not used on `master`, 2026-12-26). RavenDB database `Mintbeats`,
  store-neutral like every app.
- **Framework-free TypeScript libraries, `libs/music/*`:**

| Package | Holds |
|---|---|
| `@mintplayer/music-model` | The song, operations with inverses, bars and rests, musical time |
| `@mintplayer/music-notation` | Layout, line breaking, hit-testing; VexFlow behind an interface |
| `@mintplayer/music-engine` | The worklet, sequencer, instruments, offline rendering |
| `@mintplayer/music-formats` | MIDI, MusicXML and ABC, in and out; Guitar Pro in |
| `@mintplayer/music-mp3` | The MP3 encoder, in Polyglot: a C# library (`MintPlayer.MP3`) and the TypeScript that the browser runs (D66) |
| `@mintplayer/music-guitarpro` | The Guitar Pro reader, in Polyglot: a C# library (`MintPlayer.GuitarPro`) and the TypeScript that the browser runs (D71) |
| `@mintplayer/music-transcribe` | **Make notes**: the notes, the tempo and the tuning of a sound file, heard with two networks in workers (D75, D79) |
| `@mintplayer/music-note-hearing` | What surrounds our own note network, in Polyglot (C# and TypeScript), and its training in C# (D80) |
| `@mintplayer/music-print` | The score as a PDF, with its fonts (S12) |
| `@mintplayer/music-sources` | The search in OpenScore and The Session, with OpenScore's catalogue (D69) |
| `@mintplayer/music-bank` | The tools that make the instrument bank; private |

- **The name of a .NET package starts with `MintPlayer`** (owner, 2026-12-27), or it can't be pushed to GitHub Packages: so `MintPlayer.MP3`, not `Music.Mp3`. 
  It is published (owner, 2026-12-27: "IsPackable must be true"): the workflow pushes every packed package to nuget.org and GitHub Packages. Its public API is `Mp3.Encode`; what Polyglot generates is internal. The npm packages here are private.
- **Storage:** the song's head as a Spark object; its content per track beside it, so a save touches only its own track. Loaded and saved by the app's own endpoints, as in Mercator.

## 5. Stages

| Stage | What a user gets | Done when |
|---|---|---|
| **1. Staff and playback** | §1's list: staves, entry on desktop and phone, playing, loop, tempo, volume and pan, undo, autosave, members working at once, link to play, MIDI/MusicXML/ABC import, MIDI and MusicXML export, the instrument bank, credits | §8's checks pass on the devices of S5 |
| **2. Gallery** | Publish, browse, search, like, remix; report and removal; profile page; named versions | The legal check (§6) is done and a report can be handled from start to finish |
| **3. Sequencer** | Piano roll on the same notes, step sequencer, drum kits, clips that repeat (linked, or made unique), arrangement view, WAV export | A song made in stage 1 opens unchanged |
| **4. Own audio** | Microphone recording, own samples as instruments, audio clips, publishable | Quotas, declaration and removal work; S11 passes |
| **5. Mixing and sources** | EQ, compressor, reverb, delay, sends, automation, synth editor; asking for an instrument (D62); Opus and MP3 export; search and import from checked sites; PDF of the score | The exported file matches what is heard |
| **6. Advanced** | Recording MIDI and notating it, plugins in the browser (WAM), tablature, lyrics | Each on its own merit |
| **7. Notes from a recording** | A button that writes the notes of a recording on a new track | A hummed melody and a guitar give notes that are less work to correct than to write |

**Out of scope:** importing pictures or PDF, native VST/AU plugins, ASIO drivers, two people in one track at the same moment, shared playback, mastering or composing with AI, selling songs, native mobile apps.

## 6. Open for the owner

| # | Question | Recommendation |
|---|---|---|
| O1 | One pull request per stage, or everything in one? | **Answered (owner, 2026-12-26):** one per stage. Each is queued on its own, and the next stage starts from master after the merge (Claude's choice of the two the owner named; the other was a stack that cannot be queued) |
| O2 | Is the name free? | **Answered (owner, 2026-12-27): the app is called Mintbeats** (D53). The first name, Cadenza, was not clearly free: other music products use it, among them "Cadenza Live Accompanist" (iOS), the Cadenza Practice App of Queen's University, and a US trademark application of Cadenza Studios LLC for sheet music (98262630, 2023, *reported*) |
| O3 | Who gives the legal check for the gallery (covers, Sabam, the DSA)? | Before stage 2 opens; it doesn't hold up stage 1 |
| O4 | How much storage per user, and is there room on the VPS? | **Answered (owner, 2026-12-27): 200 MB per user, in a folder on the extra volume** (D55) |
| O5 | Is stage 2 the gallery or the sequencer? | **Answered (owner, 2026-12-26: "Your choice"):** the gallery, so moderation works before own audio arrives |

### Before stage 4 was deployed

- **The folder for the recordings** has to exist before the deploy (made on 2026-12-27, with the owner's approval): `/mnt/HC_Volume_105198417/mintbeats-audio`, owned by user 1654, as whom the app runs. Docker would make it for root, and then every upload fails.
- **The operator's details** (`LEGAL_*`) in Mintbeats's `.env`, or the legal pages say "to be completed" (copied from Mercator's on 2026-12-27, with the owner's approval). There is no address or enterprise number to name (owner, 2026-12-27).

### The server

Set up on 2026-12-27, at the owner's word, as Mercator's was (`docs/mercator_PRD.md` §5.31):

- `/var/www/mintbeats` with `.env` (comments only, so sign-in is by e-mail and passkey, and the gallery is closed) and `raven-certs/`: a client certificate of the private CA, valid until 2029-03-31, renewed by `raven-cert-renew`;
- the RavenDB database `Mintbeats`. Checked as the app's own user: its database answers 200, `Coverage` answers 403;
- the bank in `/mnt/HC_Volume_105198417/mintbeats-bank`: 250 files, each compared with its hash in the manifest;
- the repository variable `MINTBEATS_DEPLOY_ENABLED`, `true`.

Still open: the sign-in providers' keys; and the gallery's legal check (O3).

**Live since 2026-12-27** (`mintbeats-deploy` run 52099505979): a valid certificate, the home page, the bank, and 401 for a song without signing in. Every merge that touches the app now deploys it.
A POST to a page's address answers 500 instead of 405, on Mercator too; it only fills the log.

**Stage 4 is live since 2026-12-27** (#956, `mintbeats-deploy` run 52111780289). Checked on the server: the legal pages have the operator's details, the app can write to the folder for the recordings, and a song's recordings answer 401 without signing in.

**The extra volume runs no programs** (owner, 2026-12-27). `/mnt/HC_Volume_105198417` holds what users upload (`mintbeats-audio`), the instrument bank and Mercator's models. The owner's worry was that malware could be uploaded there.

- **A Docker volume would shield no better:** it is a folder on the same server too, under `/var/lib/docker/volumes`.
- **What already protected it:** only signed-in people upload, to a song they may edit; the server keeps nothing but Ogg Opus, whose structure it checks to the last byte (D58); the name is the file's hash, never the uploader's;
  the app runs as user 1654, which has no account on the host; files are not executable; nothing on the server decodes or runs them, and browsers get them as `audio/ogg` with `nosniff`.
- **What that leaves:** the sound is not decoded, so arbitrary bytes can be wrapped in a valid Opus file. They lie there as data. There is no virus scanner.
- **What was added:** `nosuid,nodev,noexec`, so Linux starts no program directly from the volume. First checked: no executable, setuid or device file on it, and no process running from it. The line in `/etc/fstab`:

  ```
  /dev/disk/by-id/scsi-0HC_Volume_105198417 /mnt/HC_Volume_105198417 ext4 discard,nofail,defaults,nosuid,nodev,noexec 0 0
  ```

  The three options come after `defaults`, which would switch them off again. Applied with `findmnt --verify`, `systemctl daemon-reload` and `mount -o remount /mnt/HC_Volume_105198417`, without downtime. The old file is `/etc/fstab.before-noexec-20261227`.
- **A container keeps the options it started with.** The Mintbeats and Mercator containers that ran at the time get the new ones when they are next restarted or replaced; a new container was seen to get them. To check one: `docker exec <container> grep /dev/sda /proc/mounts`.
- **For a next app:** the volume is for data only. A program or script on it can't be started directly.

**Docker's networks are a limited supply on this server.** Its standard address pools hold about 30 networks, because `172.31.0.0/16` overlaps the host's own gateway. #955's merge needed two more (`mintbeats-raven`,
`mintbeats-mail`) and the relay's and CodeCoverage's deploys failed on it, both before they touched a running container. Three networks of older CodeCoverage set-ups, without any container, were removed. The deploys throw Docker's message away and end with "network … not found"; that stays so (owner, 2026-12-27: not worth a deploy of every app). With the two old Cadenza networks gone as well, the server has 26 of its about 30 in use. A further app needs two again: more room means `default-address-pools` in Docker's configuration and a restart of Docker, so of every site.

## 7. Spikes

Spikes live in `apps/Mintbeats/spikes` and end with a result written here. The bounds are proposals. "Phones" are one named mid-range Android phone and one named iPhone, both real devices.

### Gate stage 1

| # | Question | Passes when | If it fails |
|---|---|---|---|
| **S1** | Does an AudioWorklet with `spessasynth_core` build and run through Angular, with a separate output per track? | It plays under `dotnet run` and in the production build with the service worker; 16 outputs, crosstalk under −90 dBFS | One worklet per track, or `spessasynth_lib` |
| **S2** | Is VexFlow quick enough to edit with? 4 tracks of 100 bars | One edit redrawn in 50 ms (95th percentile) on a laptop, 100 ms on the phones; first drawing within 1.5 s; 18 of 20 hard bars without overlap | Draw only visible lines; then Verovio as a separate package |
| **S3** | Can Mercator's leases and session be freed of CAD, and carry two different users? | Two accounts edit two tracks at once in 40 random runs without a lost note; a removed member is refused at once; Mercator's two-tab tests are unchanged. **Read 2026-12-26: yes, see §7.1.** The 40 runs are made with the code (M7) | Ask the owner (D11) |
| **S4** | Can the clean SFZ sets become SF2/SF3 without audible harm? | Piano, violin and one drum kit: right pitch and velocity layers, no click at loops, start within 5 ms of the original | `sfizz` (BSD-2) as a second engine |
| **S5** | Do phones hold up? The 10-instrument song, 64 voices, 10 minutes | No dropouts; at most 150 MB decoded; sound returns after at most one tap following a call, lock or headset change, 20 times; first load within 8 s at 10 Mbit/s | Fewer velocity layers and voices on phones |
| **S6** | Do imports arrive whole? | 200 ABC tunes in a worker: 98% parse and 99% of notes correct; 30 MusicXML files keep all of D16's set; ABC paste works in Chrome, Firefox, Safari, iOS and Android; note what MuseScore's copy gives. Tunes from thesession are read by scripts, not by an AI model, because its data terms forbid that | Our own ABC parser for the common subset |
| **S7** | Can a person enter notes on a phone? | 5 people, 40 notes each: 95% land on the intended pitch and beat, corrections included | The on-screen piano becomes the default |
| **S8** | Does timing hold? | 10 minutes with the tab hidden: every note within 3 ms of its place; 1,000 edits, tempo changes and jumps without a hanging note, each heard within 50 ms | Measure where it is lost first |

### Later

| # | Stage | Question | Passes when |
|---|---|---|---|
| S9 | 3 | Linked clips on a staff | Editing a linked clip shows in every place; ties at a clip's edge draw and sound right in 10 test songs |
| S10 | 3 | Rendering to a file | A 3-minute song with 16 tracks in under 60 s in Chrome, Firefox and Safari; notes within one sample of their place |
| S11 | 4 | Recording | After calibration within 5 ms on 4 devices; storage per recorded minute measured |
| S12 | 5 | PDF of a score | Vector output, right in 3 viewers, 4 pages within 5 s |
| S13 | 5 | An MP3 encoder of our own | Three independent decoders read its files without a complaint; a 3-minute song within 30 s in the browser; at 192 kbit/s the owner hears no difference with the WAV in 5 songs |

### 7.1 Results

**S3 (2026-12-26, by reading; nothing was run).** The seam holds.

- **Moves:** the lease store, the followers, notices and kept saves on the server; `PartLeases`, `followChannel` and the save loop in the browser.
- **Stays in Mercator:** handle ranges, boards, coordinate systems, rasters, `forgetOver`, and its endpoints.
- **To add for people instead of tabs:** D36 to D39, and a free part that is kept a few seconds for the person it was released for.
- **Two people saving at the same moment:** the second is answered 409, fetches the other's save and saves again. Accepted for stage 1: one extra round trip per collision.
- **After a server restart** all leases and kept saves are gone; the stored version still protects the content. Mintbeats then reloads the other tracks and keeps the one with unsaved edits.
- **Gap in Mercator's tests:** its two-tab tests imitate the server in TypeScript, so they don't catch a mistake in the C#. Mintbeats's test with two accounts runs against the real services.

**S1 (2026-12-26): passed on this computer** (Windows, Chrome 159, Node 24.15). Code: `apps/Mintbeats/spikes/s1`.

- The worklet is bundled with esbuild first and then imported with `{ loader: 'file' }`. It works in the dev server, the production build and from the service worker.
  A plain `addModule(new URL('./x.ts', import.meta.url))` does not: Angular leaves that address as it is.
- 16 tracks on 16 outputs: what is not playing is exactly silent.
- 64 voices take 5% and 128 voices 8% of the time there is. No phone was measured.
- Instruments can be loaded one at a time: ten take 38 MB, the whole GeneralUser GS bank 61 MB. They sound identical. A single one is 0.2 MB in the median, 2.3 MB at most.
- *Traps:* a program whose bank isn't loaded silently plays another one; reading a bank blocks the sound for a moment (2 MB: 3 ms, 30 MB: 47 ms); the engine's own effects don't
  reach the separate outputs, which suits D20.

**S8 (2026-12-26): passed where it was measured, still open for a hidden tab.**

- 10 minutes with 148 tempo changes, rendered offline: every note within 0.031 ms. Live for 82 s with the window minimised: 0.010 ms, but the browser still counted the tab as visible.
- 5 × 1,000 random edits, tempo changes, loops and jumps: no hanging note. Two renderings are identical bit for bit.
- An edit takes 6 ms (added note) to 20 ms (removed note, worst). The speaker's own delay comes on top, 48 ms on this computer. So the 50 ms of the bound counts without that delay.
- The 10 minutes in a tab that is really hidden go with S5, on real devices.

**S2 (2026-12-26): passed on this computer, phones still open.** Code: `apps/Mintbeats/spikes/s2`. 4 tracks of 100 bars:

| | SVG, visible lines | Canvas, visible lines |
|---|---|---|
| First drawing on screen | 0.86 s (cold) | 0.34 s |
| One edit until the next frame, 95th percentile | 48 ms | 33 ms |
| Everything laid out again, median | 290 ms | 291 ms |

- 18 of 20 hard bars without overlap, in Node and in Chrome. The first run in Chrome gave 11, because Chrome rounds the box of small text out to whole pixels; measured ten times as large it
  agrees with Node. The one real collision: a second between two voices where the lower one is a chord. Stems, beams, slurs and ties are not in the check.
- 4,214 of 4,214 note heads are found back from their place. In 100 edits each redrew one line of music.
- SVG passes with little to spare on a fast computer, so a phone probably needs canvas (S5 decides).
- VexFlow with one music font is 475 KiB gzipped. Version 5.12 has a page layout of its own, which was not tried.

**S6 (2026-12-26): passed, except pasting in real browsers.** Code: `apps/Mintbeats/spikes/s6`.

- **ABC:** the parser of abcjs runs in a worker without a page. 200 of 200 tunes read; all 37,541 notes agree with our own second reader, 99.3% with abc2midi.
- **MusicXML:** our own reader on fast-xml-parser: 30 of 30 OpenScore songs and 183 of 185 files of the test suite; 1,000 bars within 0.8 s. What we write is valid and reads back the same.
- **MIDI:** midi-file; 31,744 notes there and back unchanged. A file with exact timing becomes the right notes in 99.6%; one that was played freely gets its starts right in 98.3%, but start and length
  together only in 64.8%. The import screen says so.
- **Limits are needed,** because the parsers have none: ABC 32 KB, XML 8 MB with 300,000 tags and depth 40 and no `<!ENTITY`, MIDI 1 MB.
- **Lost:** lyrics, chord symbols, dynamics, articulations, grace notes, pedal, jumps such as D.C.

**S4 (2026-12-26): passed, with one start just outside the bound.** Code: `apps/Mintbeats/spikes/s4`. A script on `spessasynth_core` turns the SFZ sets into SF3; no second engine is needed.

- Measured against the original recordings on a piano, a violin and a drum kit: pitch within 0.03 cents, the right velocity layer everywhere, no click at a loop. Notes start within 5 ms, except in
  the trimmed drum kit: 5.3 to 6.1 ms.
- **Full quality is too big.** Ten instruments: 36.8 MB to download and 780 MB decoded. Trimmed (fewer layers and keys, mono, 32 kHz, shorter tails): 3.6 MB and 44 MB. So D41.
- GeneralUser GS can be split into one file per instrument: 154 presets, 32 MB together, 94 kB in the median. Its licence allows changed versions.
- **Lost in the conversion:** pedal, release and hammer noises, extra round robins, the smooth choke of the hi-hat. SF3 holds Vorbis, not Opus.
- **Nobody has listened yet.** The owner's ears decide on the loops, the drum kit and the trimmed piano.

**S9 (2026-12-26): passed.** Code: `apps/Mintbeats/spikes/s9`. Ten songs with a linked clip are compared with the same music written out in full by code of its own: notes past the end, ties over a bar line, slurs,
triplets, two voices, a grand staff with a key change, clips of half a bar, drums off the bar line. As they are and after three edits they look and sound the same. So do 2,338 random commands on clips, and undo
brings back exactly what was. The check itself was tried with two faults put in: it reported 567 and 385 differences. *Fixed on the way:* slurs were found by the name of the note.

**S10 (2026-12-26): passed in Chrome and Firefox; Safari was not tried.** Code: `apps/Mintbeats/spikes/s10`. 3 minutes, 16 tracks, 16,380 notes, medium instruments, on the owner's computer:

| | Chrome | Firefox |
|---|---|---|
| Rendering | 34.0 s | 29.5 s |
| Writing the WAV (35 MB) | 0.4 s | 0.4 s |
| 300 notes over 20 changes of tempo: first sample against its place | +288.5 to +289.5 | the same |

All notes lie within one sample of each other. The 288 are the limiter's 6 ms, which are now left out of the file (D52).

**S11 (2026-12-27): the method, the file and the storage passed in Chrome 159 and Firefox 150. On the owner's computer with microphone and speakers it passed too.** Code: `apps/Mintbeats/spikes/s11`, on the owner's computer.
- **Finding the delay:** eight short rising tones are played and looked for in the recording. Through a known delay and noise, they were found in the same frame in all 24 cases per browser. So what is left to measure is the device itself.
- **Chrome's own delay:** 864 frames (18 ms) through a `MediaStream`, the same in three runs; Firefox: 0. A recording therefore always needs calibrating, and the calibration belongs to one browser with one device.
- **Storage of one minute, mono, 48 kHz, with the hiss of a room:**

| | Chrome | Firefox |
|---|---|---|
| WAV, 16 bits | 5.49 MB | 5.49 MB |
| FLAC (ffmpeg) | 2.97 (piano), 3.31 (violin) MB | the same files |
| Opus 64 kbit/s | 0.47 MB | 0.55-0.59 MB |
| Opus 96 kbit/s | 0.70 MB | 0.77-0.82 MB |
| Opus 128 kbit/s | 0.93 MB | 0.99-1.04 MB |

- **Opus keeps the time:** the browser's `AudioEncoder` in an Ogg file we write ourselves (`ogg.ts`) gives back every tone in its own frame, and exactly as many frames as went in. A minute takes under a second to encode.
- **On a device** (the owner's computer, Chrome, speakers into the microphone): 146.1 ms late, and 0.04 ms off in each of three later runs with the microphone opened again; the bound is 5 ms. No difference between the clicks of one run.
  The browser's own figures (base 10, output 42, input 10 ms) add up to 62 ms, so they can't replace the calibration.
- **`MediaRecorder` is not used:** Chrome and Firefox share only WebM, and it does not say at which frame it began. A worklet records the frames with their number.
- **Not measured:** Safari, phones, stereo, and how Opus sounds. Phones need https for the microphone, so they are measured with the calibration in the app itself.

**S12: the score as a PDF (2026-12-27, passed).** The library is `libs/music/print`. VexFlow draws on a canvas of ours (`PageCanvas`) that writes into a page of `@mintplayer/mercator-pdf`, the PDF writer
that Mercator has already: so there is one engraver for the screen and for paper, and no new package.

- **Vectors only:** the pages hold paths and text in embedded fonts, no picture. The Canon (5 parts, 23 bars, 661 notes) is 3 pages in 39 kB.
- **Three viewers:** MuPDF, PDFium (Chrome and Edge) and pdf.js (Firefox) render the three files that were made, a score, one part and a song with pianos, the same to the eye, and MuPDF gives no warning.
- **Time:** 0.3 to 0.5 s in Chromium from the click to the download, 3 pages; the criterion was 4 pages in 5 s.
- **The music font:** the writer reads plain TrueType and no WOFF2. `tools/score-font.py` makes such a file out of Bravura. The OFL calls that a modified version, which may not be named Bravura, so it is "MintPlayer Score".
  The text is in Liberation Serif, which Mercator ships too. The app reads these fonts only when a PDF is made.
- **What it looks like:** A4 upright; staves of 7 mm for one or two staves and 6 mm for a score of more; the title, composer and arranger on top; the names of the parts before the first line; page numbers; where the
  notes come from and their licence at the bottom of the first page. A line with very many parts is made smaller until it fits on a page.
- **Limits:** no US Letter, and no characters outside Latin, Greek and Cyrillic in the title and the names: a question mark stands there, and the dialog says so.

**S13: an MP3 encoder of our own (2026-12-27, passed; the owner's ears had one whole song and four short sounds, not five songs).** The encoder is in `libs/music/mp3` (`MintPlayer.MP3/pg`), written from the format's description. No code of LAME or Shine was
read or used. The format's tables (Huffman codes, bands, window) come out of minimp3, which is CC0, with `tools/tables.py`; it checks that every table of codes is complete.

- **Decoders:** ffmpeg, minimp3 and Chromium's `decodeAudioData` read the files without a complaint, and so does a plain decoder of ours, written for the tests: it gives the same samples as ffmpeg to 2 in a
  million. 36 edge cases (silence, clipping, noise at every kind of bit rate, 32, 44.1 and 48 kHz) decode in full. Files of less than 0.1 s get a hint from ffmpeg that they may not be MP3, but decode.
- **C# and TypeScript** write the same bytes (three files, among them a song of 102 s).
- **Speed** (with Polyglot 0.10; 0.12 takes about 1.5 times as long, D80): 3 minutes of sound take 6.9 s in Node 24, the engine that Chromium has too; the criterion was 30 s. It runs in a worker, so the page goes on.
- **Quality, against LAME** (as a program, inside ffmpeg) on the same input. The number is noise against a masking threshold of a simple model that is not the encoder's own, in dB: the mean and the worst 1%; lower is better.

  | Input | Ours at 192 kbit/s | LAME at 192 kbit/s |
  |---|---|---|
  | A song from the app, 102 s | -22.7, worst -19.4 | -19.5, worst -16.7 |
  | Piano without effects | -36.4, worst 2.7 | -30.4, worst 7.2 |
  | Piano with reverb and delay | -18.3, worst 1.4 | -16.9, worst -5.1 |
  | A synth lead | -19.2, worst -9.8 | -20.3, worst -14.3 |
  | White noise | -4.1, worst -2.6 | -4.6, worst -2.8 |
  | Bursts of noise out of silence | -3.3, worst 9.8 | -5.9, worst 0.0 |

  So the song and the means are level with LAME, and sudden sounds out of silence are where LAME is still better.
- **What helped most:** the short blocks have to lie at the start of the sound itself, not a granule before it; and a band may not get more noise than what its own block holds allows, because the masking model listens to a longer stretch.
- **Not measured:** how it sounds to a person. That is the owner's part of the criterion.

## 8. Plan for stage 1

Code and tests are written per milestone. The tests run on CI, once the stage is finished.

- [ ] **M0. Spikes S1 to S8.** S1, S2, S4 and S6 are independent of each other. S5 and S8 need S1; S7 needs S2.
- [x] **M1. The model** (code and tests written 2026-12-26; the tests have not run yet, that is for CI): `music-model` with operations, inverses, bars, rests and ties. Property tests: an operation and its inverse give the same song; a bar is always full.
- [x] **M2. The app** (2026-12-26; its tests, the image and the workflows run for the first time in the pull request): `apps/Mintbeats`, sign-in, songs, members and roles, storage per track, and everything the repository needs for a new app:
  - solution, `slnLaunch`, npm workspaces, `tsconfig.base.json`, route snapshot, translations (en, fr, nl), ngsw config;
  - test groups in `test.yml`, joined to existing jobs (the run is at its limit of 20), and the coverage lists;
  - Dockerfile, compose, deploy workflow, the shared RavenDB and mail networks, E2E host, CLAUDE.md.
- [x] **M3. The engine** (written 2026-12-26; not yet played in a browser): worklet, sequencer, loop, tempo, instruments, volume and pan.
- [x] **M4. The bank** (written 2026-12-26; the credits page too): manifest, fetch and convert script, split per instrument, the synths, the credits page (D24).
- [x] **M5. The staff on the desktop** (written 2026-12-26; a track has one clef for the whole song, so a change of clef on the way is still missing from D16): drawing, hit-testing, entry, selection, copy and paste, undo, keyboard and screen reader.
- [x] **M6. The staff on phones** (D15) (written 2026-12-26; tried with touch in Chromium at 390 by 780, not on a phone).
- [x] **M7. Working together** (2026-12-26: the libraries are taken out of Mercator and it uses them, `MintPlayer.Spark.EditorHosting` and `@mintplayer/ng-spark/co-editing`; and so does Mintbeats, a lease per track; tried with two accounts): the library extracted from Mercator, leases per track, live changes, handing a track over, who is where.
- [x] **M8. Import and export** (written 2026-12-26. Freely played MIDI: start and length right for 97.4% of the notes, 65% in S6; staccato and long releases still come in badly. 4 of 200 ABC tunes with repeats differ from S6's reader, not looked into) (D25 to D27).
- [x] **M9. The link to play** (written 2026-12-26), with its own page that needs no account.
- [ ] **M10. Check in the browser** (desktop done 2026-12-26) and on both phones, guide in `docs/` ([guide-mintbeats.md](guide-mintbeats.md)), first deploy.

**Order:** M1 first. M3, M4, M5 and M8 then work in separate libraries and can go side by side; M2 beside them; M6 after M5; M7 after M2 and S3; M9 after M3 and M5.

**Tests that must exist:** rights per role on every endpoint and live message; two people in one song in a random order of edits; import of broken and oversized files; the manifest check; an E2E test that enters
notes, plays, and reads the played events from the engine instead of listening.

### 8.1 Stage 2: the gallery

One pull request.

1. **Library** (`MintPlayer.Spark.Moderation`, `ng-spark/moderation`): removal with a ground and a reason, the author's objection and its decision, a notice from somebody without an account, and a hook for
   what the app does with each decision. Spark's, because every app with public content needs it.
2. **Publishing**: the action `PublishSong` with the form `SongPublish`; `Publication`, one for a song, under an id made of the song's. That way a removed song does not come back by withdrawing it and
   publishing it again: the record of the removal is found under the same id. The music is a copy under a key that no song has. Deleting the song or the account withdraws it.
3. **The pages**: `/gallery` (search, kind of music, newest or most liked), `/gallery/{song}` (play, like, remix, report, withdraw), `/gallery/artists/{author}`.
4. **Named versions** in the editor.
5. **Mail** to the author about a removal and an objection, and to whoever reported.

Done when a report can be handled from start to finish. The legal check is the owner's (O3); until then the gallery stays shut.

To open it on the server: give at least one account the role **Moderators**, set `GALLERY_ENABLED=true` in `/var/www/mintbeats/.env`, and start the container again.

### 8.2 Stage 3: the sequencer

One pull request.

1. **Model** (`music-model`): `clips.ts` (split, join, repeat, move, copy, make unique, length, remove), `roll.ts`, `steps.ts`; bars and writing with more than one clip.
2. **Arrangement**: the tracks over the bars, with their clips.
3. **Piano roll**: the same notes as bars, with velocities.
4. **Steps**: the drum grid.
5. **Export**: loudness and the first sample (D52).

Done when a song of stage 1 opens unchanged, and the same song can be edited in all four views.

### 8.3 Stage 4: own audio

Starting points were Q5, D35 and S11. The state of a step is changed here as soon as it changes.

| # | Step | State |
|---|---|---|
| 1 | **S11**: record in the browser, measure the delay between playing and recording, and the storage of a recorded minute. The bound names 4 devices; here only the browsers on the owner's computer can be measured | **passed** on 1 device (§7.1); phones and Safari follow with the calibration in the app |
| 2 | **O4 to the owner**, with S11's figures: storage per user, and where the files are kept. Needs the free space on the VPS, which only the owner can look up or allow to be looked up | **answered 2026-12-27** (D55) |
| 3 | **Legal texts** (D54): they name the recordings, the microphone, the storage limit and the fingerprints. Still version 1: it was never online without them, so there is nobody to notify | built |
| 4 | **Server**: upload, quota per user, declaration of rights per file (D35), the hash of removed files, who may read a file (members of the song; everybody for a published one) | built; the folder on the server has to be made before the deploy (§6) |
| 5 | **Model**: a clip that holds audio instead of notes, with the commands of `clips.ts` | built (D56) |
| 6 | **Engine**: playing audio clips in time with the notes, also in the WAV export; own samples as instruments (D60) | built |
| 7 | **App**: recording, choosing a file, the waveform in the arrangement | built |
| 8 | **Gallery**: publishing with own audio; the files of a song that a moderator removes are not heard or taken any more | built |
| 9 | Tests, guide, browser check, pull request | tests and guide written, browser checked (§10); the tests run on CI |

Done when quotas, declaration and removal work and S11 passes (§5).

### 8.4 Stage 5: mixing and sources

One pull request. The state of a step is changed here as soon as it changes.

| # | Step | State |
|---|---|---|
| 1 | **Effects**: equalizer, compressor with side-chain, reverb and delay (D63 to D65) | built, tried in a browser (§10) |
| 2 | **Automation**: volume, pan and the two sends that change along the song, drawn in the arrangement. Bars that come in or go move the points along (D67) | built, tried in a browser (§10) |
| 3 | **Synth editor**: the sound of a track's synth, stored with the track (D68) | built, tried in a browser (§10) |
| 4 | **Opus export**, with the encoder of stage 4, and **MP3 export** with an encoder of our own (D66, S13) | Opus built (160 kbit/s, offered where the browser can encode it; decoded with ffmpeg it is 40 dB from the WAV). MP3 built (192 kbit/s, with the credits in its tag; S13, §7.1). The owner compared five pairs of MP3 and WAV by ear and heard no difference |
| 5 | **Sources**: search and import from thesession.org and an OpenScore catalogue (D29). An AI model never opens thesession's tunes (D69) | built, tried in a browser (§10) |
| 6 | **PDF of the score**: the whole score or one part (S12) | built, tried in a browser (§7.1) |
| 7 | **Asking for an instrument**: the request list with votes (D62): Spark's own pages on `InstrumentRequest`, Moderation's votes and flags, the decision for the moderators only | built, tried in a browser with one account |
| 8 | Guide, browser check, pull request | guide written, browser checked (§10), pull request #958; the new tests run on CI |

Done when an exported file matches what is heard (§5).

### 8.5 Stage 6: advanced

One pull request, on `feat/mintbeats-advanced`. Investigated on 2026-12-27 by one agent for each part, who read code and pages; nothing was run. What they reported is *read* unless it says otherwise.
The owner answered the questions below on 2026-12-27; what D70 to D73 say beyond those answers is Claude's.

**What holds for more than one part**

- **An unknown field is dropped.** The client's validator (`formats/src/validate/fields.ts`, `records.ts`) builds each record from the fields it knows. A tab of the browser that is still open on an older version would therefore take the
  words or the strings off each note that it saves. So the version that keeps a new field has to reach everybody before, or together with, the one that lets users write it (S17).
- New fields are optional, so songs made before open as they are, and an operation replaces a whole record, so undoing works by itself.

**D70. Recording MIDI**

- *There is:* step entry only (`midi-keyboard.ts`), without velocity, pedal or time stamps. `preview` is silent while the song plays. The importer's quantizer takes ticks and lengths and can be reused; `NoteEvent.played` keeps how a note was
  played beside how it is written; `recorder.service.ts` has the count-in, the click and the locking.
- *Browsers:* Chrome and Edge with a permission, Firefox on a computer through its add-on, no Safari and no iPhone or iPad.
- *Proposed:* notes that sound for as long as a key is held, also while the song plays; record from a bar with count-in and click; turn each time stamp into score time on arrival; at stop, the importer's pipeline makes one clip, undone in one step,
  with the grid to be chosen before it is kept. The pedal lengthens the sound and not the written note. The computer's keyboard as a piano while recording is armed, which also serves Safari on a computer.
- *Built (2026-12-27):* **Play along** in the editor. Keys of a MIDI keyboard or of the computer sound on the track that is worked on, for as long as they are held and also under the pedal. **Record notes** begins at the caret's bar after a bar of clicks. The grid is chosen
  before the notes are put in the song, and one undo takes them away. Recording ends where a repeat jumps back, or where the song ends.
- *Changed (2026-12-29, D81):* each key of a chord sounds for as long as it was held, and no key is left out when a staff has no room for a third voice.
- *Never over notes (Claude's):* when the track has notes in those bars, the recording goes to a new track with the same instrument. In empty bars it goes in the clip that is there, or in a new one.
- *Places in the code:* `midi-take.ts` (app) turns the time of an event into the time of the sound; `formats/src/midi/take.ts` gathers chords and goes through the importer's quantizer; `playKey` in the engine.
- *Left out:* playing without a click, several takes, punch-in, pitch bend. A correction for a keyboard that answers late: there is none to measure with.

**D71. Tablature, and Guitar Pro files with a reader of our own**

- *There is:* VexFlow draws tab staves, bends, slides and hammer-ons, but string and fret have to be given. Our layout assumes staves of five lines in six files. MusicXML has string, fret, tuning and capo; for ABC nothing was found (its last part unread).
- *Proposed:* a track may have a tuning and a capo; a pitch may have a string, only when the user chose it; the fret is computed and never stored. A function of our own chooses strings by the shortest path over hand positions, because no
  permissively licensed library was found. Staff, tab or both; the same in the PDF. A note is moved to another string, or a fret is typed on one.
- **Techniques (owner, 2026-12-27): "Implement them now, fully, in this pull-request".** Hammer-ons, pull-offs, slides, bends, vibrato and palm mutes are stored, drawn in the tab and in the PDF, added by hand, read from Guitar Pro files, **and played**: a bend really bends and a
  slide really slides, live and in every export. Recommended was: store and draw them, and play plain notes for now.
  - So the engine learns to change the pitch of a note that sounds, the same way live and offline.
- **How it is built (Claude's, 2026-12-27):**
  - *Stored:* a track has `tab` (tuning, capo, and what is shown: staff, tab or both) or null; a pitch may have a `string` and a `technique` (`model/src/tab.ts`). `fingeringOf` chooses the strings that the user did not. The fret is never stored.
  - *Played:* `model/src/bending.ts` turns techniques into a line of pitch, a length and a force for each note. A note that is hammered or slid to is not struck again: it is heard in the note before it. The engine bends each note by itself, also in a chord.
  - *Drawn:* a tab is a staff row of its own, put in line with the staff by the same formatter; its frets, lines and signs are our own drawing (`notation/src/vexflow/tab-drawing.ts`), so the PDF has them too. Alone, it also shows stems, beams and rests.
  - *Written by hand (Claude's, 2026-12-27):* the caret can stand on a string. There digits are frets and letters are techniques, as in the common tab editors, so a letter writes no note there. The caret stays after a fret, for the other strings of a chord and the
    second digit (within 1.2 s). A press on a string only puts the caret there, because it can't say which fret; the bar under the staff has the frets as buttons, for a finger. A technique is for the string under the caret, or for all that is selected.
  - *A new track (Claude's):* guitars, basses and the banjo get staff and tab at once, with their usual tuning; other instruments on one staff can get one in the **TAB** dialog. Another instrument brings its own tuning, unless somebody tuned the strings.
  - *Measured, with small scripts:* on a SoundFont, a synth and a sampled instrument, a hammer-on and a slide strike once and reach the right pitch, and a bend of a whole tone reaches +2.00 semitones. In a SoundFont chord the other note stays at 0 cents. The player's
    pitch wheel needed a correction of 128/127. 8,000 notes get their strings in 75 ms. The C scale and the open E, C, G and F chords get their usual shapes.
- *Left out:* chord diagrams, strumming.
- *Guitar Pro* (owner: "Yes, but build it ourself"): files are opened by a reader of our own in `music-formats`, not by alphaTab. As with the MP3 encoder (D66), it is written from descriptions of the format and from files, never from the code of
  alphaTab (MPL-2.0) or TuxGuitar (LGPL). Which versions of the format, and what is written about them, is S19's to find out.

**D72. Lyrics**

- *There is:* nothing; each import counts them as lost. A cut clip would repeat a syllable, and writing over a note would lose its words. The PDF's font has Latin, Greek, Cyrillic and Hebrew letters, no Arabic, Chinese, Japanese or Korean.
- *Proposed:* a note may have syllables, each with its verse, a hyphen or an extender. Typing as in MuseScore: space for the next word, a hyphen for the next syllable, `_` to hold one. Drawn by us under the staff, also in the PDF. The second time of a
  repeat takes the second verse; a linked clip may name its verse. MusicXML both ways, `w:` in ABC, lyric events in MIDI. While the song plays, the syllable lights up.
- *Rights* (owner: "Publish the lyrics. We don't care"): lyrics are published with the song, without a question of their own. What exists stays as it is: the statement about rights when a song is published, reports, and removal (D27, D32, D33).
  To know: words have rights of their own, apart from the melody, so the legal check O3 should look at them.
- *Left out:* scripts from right to left, automatic hyphenation, a free block of text.

**D73. Plugins that we check and ship ourselves** (owner, over effects of our own)

- *Safety:* a WAM plugin is JavaScript that runs in our page, so it can do what the signed-in user can. In a shared song it would run for everybody who opens that song. A sandboxed frame hides the session, but its sound can't reach our mixer or the export.
- *State of WAM 2:* the API is an alpha of March 2023, the SDK is of July 2024, the examples were last changed in October 2024. Whether plugins render offline, which our export needs, was not verified. No plugin was found whose licence is clear
  enough to ship; not every plugin was looked at.
- *Our side:* the mixer makes a track's strip at once and has no correction for a plugin's delay; both would have to change.
- *So:* a plugin is part of our build, at a fixed version, and a song names it by an id. A song can't bring a plugin or an address of one, and plugins from any address stay out. Each needs its source, a permissive licence in writing for its code, its
  dependencies and its sounds, and a review of the code that we ship.
- *S20 comes first.* When fewer than five plugins pass on licence, or plugins don't render offline, the owner decides again; effects of our own are the way out.

**D74. A song has a format number** (Claude's, from S17)

- Each save says the newest format that its page knows, and the song keeps the highest one. A page that knows less is refused with `outdated`, so it can't drop fields that it doesn't know. The page then asks the user to load it again.
- `SONG_FORMAT` in `@mintplayer/music-formats` and `MintbeatsLimits.SongFormat` on the server go up together, with every new field: 1 is everything before the number was there, 2 has words, 3 has strings, 4 has the effects of D73, 5 has chords of which each key sounds for its own time (D81).

**What the spikes found**

*S18, passed (2026-12-27).* One part is left for the owner: typing on a real Belgian keyboard.

- *On the staff:* 40 bars with 3 verses, 615 syllables: none overlaps, and laying them out takes 148 ms against 145 ms without words. In the PDF, seen by eye in a part with two verses: the same.
- *OpenScore:* 12 songs, spread over the 1,462 of the collection. Of the 3,829 syllables in the files, 3,826 are on a note of the right pitch (99.9%). All 3,827 that we read are the same after writing the song as MusicXML and reading that. Two syllables were left out
  because the note could not carry them; the import says so.
- *Typing:* 100 syllables, with accents, sent by the browser's test tool at about 40 ms a key: none lost, and a hundred times undo took them all away.

*S15, only calculated (2026-12-27).* 100 made-up passages of two bars for each row, of ordinary rhythms with chords and triplets, with random errors in time. Nobody has played them, so the spike itself is still open.

| Error in time (standard deviation) | Quarters a minute | Starts right | Starts and lengths right |
|---|---|---|---|
| 10 ms | 90 | 99.7% | 98.9% |
| 20 ms | 100 | 97.7% | 96.0% |
| 25 ms | 110 | 92.8% | 90.7% |
| 30 ms | 120 | 85.7% | 83.1% |

*S17, decided 2026-12-27 (Claude's).* The song keeps the number of the newest format in which a page saved it, and each save says which format its page knows. The server refuses a save from a page that knows less. A page of before that change sends no
number, and is refused only in a song that a newer page has saved. Read in the shared save loop: on such a refusal the old page keeps its edits, shows that the save failed, and tries again; it destroys nothing. A newer page that is refused in the same
way, after a later change, asks the user to reload. The server still does not interpret the music.

*S16, a tab (2026-12-27): the drawing passed; the choice of strings is only partly tried.* In Chromium, with three made-up tracks that use every technique:

- 48 of 48 frets stand under their note, at most 0.1 px beside it (the goal was 1 px). 97 of 97 frets are found by a click, on the right string.
- Laying out 200 bars, best of three: 120 ms with the staff alone, 145 ms with both, 79 ms with the tab alone. The goal was at most twice the time.
- The PDF shows the same signs, seen by eye.
- *Not done:* the comparison of 10 pieces with a reference for the strings. Tried so far: the C scale and four open chords.

*S19, Guitar Pro (2026-12-27): passed for `.gp`, the version chosen first.* No repository code was changed.

| Version | Container | A description that we may use |
|---|---|---|
| `.gtp` | binary | none found |
| `.gp3`, `.gp4` | binary | [dguitar's page](https://dguitar.sourceforge.net/GP4format.html), without a licence |
| `.gp5` | binary | [notes of Editor on Fire](https://github.com/raynebc/editor-on-fire/blob/master/Guitar%20Pro%205.10%20format.txt), BSD-3: tuning, capo, meter, repeats, tempo, two voices, tuplets, ties, string and fret, lyrics |
| `.gpx` | BCFZ or BCFS with XML | none found |
| `.gp` (7 and 8) | zip with `Content/score.gpif`, XML | hardly any, but the XML explains itself |

- A trial reader took names, tunings, meters, tempo, voices, lengths, triplets, ties, strings, frets, repeats and words from 10 `.gp` files. For 280 notes the pitch was the tuning of the string plus the fret, without an exception.
- **The comparison with Guitar Pro 8 (8.1.5, the trial, installed by the owner and driven by Claude through the Windows MCP server).** The trial imports MusicXML, saves `.gp`, and exports MusicXML and `.gp5`. Eleven short exercises that we wrote ourselves went in as MusicXML
  and came out in all three formats. The trial reader gave the same 82 notes as our exercises: start, length, pitch, string, fret, tie, voice and word, and the same tempos and repeats.
  - Covered: a capo at fret 3, drop D, a bass with four strings, triplets, ties over a barline, changes of meter and tempo, a repeat that is played 3 times, first and second endings, grace notes, words, two voices.
  - Against Guitar Pro's own MusicXML there were four differences, all of that export's writing: it makes the note before a grace note shorter, puts the count of a repeat at its start too, and writes one tempo twice.
  - In its MusicXML, Guitar Pro puts the tuning, the capo and the frets in processing instructions (`<?GP ...?>`), not in the elements MusicXML has for them; the string is an ordinary element.
- *Not proved:* drums, more than one track, words of a whole track in a file made in Guitar Pro itself, and files of version 7 beyond the first 10. Drums and a second track are compared the same way when the reader is built.
- *For `.gp5`* the eleven exercises are there in that format as well (v5.10), with known contents, so that reader can be checked in the same way. Guitar Pro 8 exports no `.gp4` or `.gp3`.
- *Order (Claude's):* `.gp`, then `.gp5`, then `.gp3` and `.gp4`. Not `.gpx` and `.gtp`.
- *Test files:* the 10 trial files are MPL-2.0 and stay out of the repository. Ours are written by hand in the tests.
- *Many readers with an MIT licence* were ported from copyleft code, so they are no source for us. PyGuitarPro's written format page belongs to an LGPL project: not used, and not needed for `.gp` and `.gp5`.
- *The program's own terms* forbid decompiling and name the structure of its files as protected; they bind who runs the program. Not legal advice.

*S20, plugins (2026-12-27): the licences pass only for code that we take into our own effects.* Read by an agent; nothing was run.

- **WAM plugins as they are: fewer than five pass.** Of the 58 in the catalogue, Burns' 25 name MIT only in `package.json`, and their reverb's recordings have no stated origin. Wimmics' 33 have no licence file, and at least ten hold GPL or LGPL code.
- **Effects with a permissive licence in writing, to be written into our own worklet, are enough:** from Airwindows (MIT) Galactic3, TapeDelay2, Pressure4, Chorus and Density; Signalsmith's limiter, reverb and crunch (MIT); Stone Phaser (Boost licence, its Faust
  source CC0); a Dattorro plate reverb (public domain, in its own words). As an instrument Mutable Instruments' Plaits (MIT), without its speech words, which come from ROMs of Texas Instruments.
- They need fixed seeds for their noise, so that the export is the same each time. Only the limiter (20 ms) and crunch (32 samples) have a delay.
- *Faust:* GRAME's own library functions are LGPL with an exception for the compiled result; others in the same libraries are GPL-3.0-only, so each function has to be looked at. The `faustwasm` runtime is LGPL without an exception that was seen.
- *Claude's advice:* our own worklet and our own controls. No foreign page code, no alpha API, the export works as it does now, and only sound code has to be reviewed. **By D73 the owner decides again**, because fewer than five plugins pass as they are.
- **Decided by the owner (2026-12-27, later):** "A", so effects in our own worklet with our own controls, and no hosting of WAM plugins. On licences: "plugins without license, we should just include in the default library. Don't care. We only care about the ones having a GPL license".
- *How Claude applies that:* no GPL or LGPL code. A licence that is named only in `package.json` is enough, so Burns' 25 count as MIT, but not the recordings of their reverb. Code with no licence at all is not copied: without one its author has given no permission, and at least ten of
  those 33 plugins hold GPL or LGPL code without saying so. An effect like theirs can be written by ourselves.
- **Which ones (owner, 2026-12-27):** all of the list, in this pull request: distortion, chorus, phaser, tape delay, a bigger reverb, a second compressor, a new limiter, and the synth Plaits. Recommended was: only the first four.
- **Songs that exist (owner, 2026-12-27, as Claude recommended):** the bigger reverb and the second compressor come beside today's, with a choice of the kind. A song without that choice keeps today's, so no song sounds different.
- **The new limiter (owner, 2026-12-27, as Claude recommended):** everywhere, also in songs that exist, except while **Play along** is open: there today's stays, because it delays by 6 ms and not by 20. It is switched only while the song stands still.
- **How the effects are built (2026-12-27; Claude's choices).** All in `libs/music/engine/src/effects`, with the notices in the engine's `NOTICE.md`; the build puts that text at the end of the worklet, and the credits page names the three projects.
  - *Of a track:* its compressor, then distortion, chorus and phaser, then the mixer's equalizer. They work in the engine's worklet, without any delay. *Of the song:* the hall, the tape and the limiter have a node of their own from the same worklet, because their sound comes out of the mixer.
  - *Sources taken:* Density, Chorus, Pressure4 and TapeDelay2 (Airwindows), the limiter and the reverb of Signalsmith's basics, and Stone Phaser. Not taken: Galactic3 (Signalsmith's reverb has a decay time in seconds, as our slider has), crunch (it delays by 32 samples) and the plate.
  - *Changed against the sources:* speeds in Hz and times in seconds at every sample rate; no noise and no chance; the distortion grows evenly where Density jumps; the chorus and the phaser are a quarter of a turn apart left and right; the warm compressor
    leaves out Pressure4's "mewiness", which made a chord 20 dB softer at full pressure; the hall is as loud as the room of the same length.
  - *Measured* (48 kHz, Node on the owner's computer): the limiter lets nothing over -1 dB and passes quiet sound to the bit; the hall is 60 dB down after 0.45, 1.7, 5.3 and 13.3 s for 0.5, 2, 6 and 15 s; echoes come where they should to the millisecond. Of one processor core the hall
    takes about 3.6 %, the tape 0.5 to 2 %, the limiter 0.9 %, and each effect of a track 0.1 to 1.9 %.
  - *Format:* a compressor, the reverb and the delay each have a `kind`. The song's format is 4.
- **How the synth Plaits is built (2026-12-27; Claude's choices).** Its models are in `libs/music/engine/src/models`, one voice for each note in `src/synths/model-voice.ts`. A synth's sound is now one of two kinds: `oscillators` (D68) or `model`. The same dialog chooses.
  - *Nineteen models:* two oscillators, driven filter, phase distortion, folded wave, FM, vowels, harmonics, landscape, swarm, tuned noise, drops, string, bars and bells, and of each drum both outputs of Plaits (after a circuit, and electronic) as a model.
  - *Left out:* the speech (the words are Texas Instruments' data, as decided; its vowels went with it), the wavetables and the DX7-like FM (large tables, and for the latter sounds of others), and chords, string machine and chiptune (they play chords or arpeggios by themselves, which here are notes on the staff).
    Of the landscapes the five formulas, not the three that read the wavetables.
  - *Changed:* a note has our envelope, which drives Plaits' low-pass gate; chance begins with the same seed for each key, so that two exports are equal; a note begins with its own values instead of sliding to them; "two oscillators" is variant 0 of its source file, not the variant 2 that the module ships.
  - *Checked against the original,* compiled from its C++ and played with five settings at three pitches each: the tones, the string and the bars have the same spectrum to within 0.3 dB at the median and 3 dB in the worst band; those with chance (swarm, noise, drops, snares, hats) can only be alike, and are.
    A test keeps the levels of the original's bands.
  - *Load:* 0.3 to 1.8 % of a core for each note (48 kHz, Node, the owner's computer), with at most 16 notes of models at once. Numbers that die away to almost nothing made the bars seven times slower; they are set to nothing now.
  - *Loudness:* each model's first sound is set to the level of the bank (-30 LUFS, drums -34), measured.

**Questions for the owner**

| # | Question | Answer (owner, 2026-12-27) |
|---|---|---|
| Q1 | Outside plugins, or more effects of our own? | **Plugins we ship** (recommended was: our own). After S20: **our own**, in our worklet (see S20) |
| Q2 | Is there a MIDI keyboard to test with? May a virtual MIDI port be installed for S14? | **No keyboard; a virtual port may be installed.** So a real keyboard stays untested |
| Q3 | Guitar Pro files, with alphaTab (MPL-2.0)? | **Yes, but with a reader of our own** (recommended was: not now) |
| Q4 | May published songs have words of others? | **"Publish the lyrics. We don't care"** (recommended was: ask, as with the music) |

What Claude chooses unless the owner says otherwise: recording makes a new clip and never replaces notes; a recorded song plays as it was played; recording needs the click; no MIDI on iPhone and iPad, where browsers don't have it; staff, tab or both is
kept with the track for everybody, and a tab is off until it is asked for; the ukulele sounds as a nylon guitar; Latin, Greek and Cyrillic words; the syllable lights up, without a separate view to sing along; no `.kar` files and no chord symbols yet.

**Spikes**

| # | For | Question | Passes when |
|---|---|---|---|
| S14 | D70 | Is a played note in the right place? | 1,000 notes through a virtual MIDI port during a busy song: within 5 ms for 95%, in Chrome and Firefox. A key's clack against the click: median within 10 ms after one correction |
| S15 | D70 | Is what people play readable? | Somebody plays 20 known passages on the computer's keyboard: 90% of the starts and 80% of start and length together are right |
| S16 | D71 | A tab under the staff, and strings by itself | Notes of one moment within 1 px of each other; every number found by a click; 200 bars laid out within twice today's time; 10 pieces playable with at most 4 frets in a chord, 80% as in a reference tab |
| S17 | D71, D72 | Does an old open tab destroy new fields? | A build from before edits a song with words and strings, and none is lost with the way of releasing that we choose |
| S18 | D72 | Words under the notes | 40 bars with 3 verses: no overlap on screen or in the PDF, hyphens right across line ends. 10 OpenScore songs read, written and read: 99% of the syllables on the right note. 100 syllables typed on a Belgian keyboard without a loss |
| S19 | D71 | Can we read Guitar Pro files ourselves? | What is written about each version is listed with its source and licence. A trial reader gives the same notes, strings and frets as a MusicXML export of the same 10 files, for the version chosen first |
| S20 | D73 | Are there plugins we can ship? | At least 5 with a permissive licence in writing for code, dependencies and sounds. One effect: two offline renders equal below -90 dBFS, live against offline below -60 dBFS, state back after a reload, 10 tracks for 5 minutes without a dropout |

- *Five more exercises, the same way (2026-12-27):* techniques, drums, and two tracks. How `.gp` 8.1.5 stores them, as names of properties of a note:
  - `HopoOrigin` and `HopoDestination`; hammer-on or pull-off follows from the frets.
  - `Slide` with `Flags`, a sum: 1 to the next note, struck again; 2 to the next note, not struck (not seen in our files yet); 4 out, down; 8 out, up; 16 in, from below; 32 in, from above.
  - `Bended`, with an origin, a middle (two offsets, one value) and a destination. A value of 100 is a whole tone, an offset of 100 is the end of the note.
  - `PalmMuted`; `Harmonic` with its type. A drum has its General MIDI key as `Midi`. String 0 is the lowest one.
  - A vibrato and a glissando in MusicXML are not taken over by Guitar Pro. Two more files, marked by hand in Guitar Pro, showed the rest: `Vibrato` with `Slight`, `LetRing`, `Accent`, `AntiAccent` (a ghost note),
    and the properties `Muted` (a dead note) and `Tapped`. `Slide` 2 is indeed the slide that is not struck; 64 and 128 are pick scrapes.
- **The whole Guitar Pro reader is written in Polyglot** (owner, 2026-12-27: "Shouldn't we write it in polyglot?", then "B"), `.gp` as well as `.gp3` to `.gp5`, as a package of its own: `MintPlayer.GuitarPro`, a .NET library and the TypeScript that the browser runs,
  as with the MP3 encoder (D66). Recommended was: only the binary versions in Polyglot, because `.gp` needs zip and XML code there, and nothing in .NET reads these files today.
  - *It is built (2026-12-27).* The package turns a file into a document of its own (tracks, bars, beats, notes; `pg/document.pg`), and `music-formats` makes a song of that (`formats/src/guitarpro/read.ts`). The version is told by what is in the file.
    Versions 1, 2 and 6 (`.gpx`) are refused with a message that says to save the file as `.gp` or `.gp5`.
  - *`.gp` (7, 8):* 29 files (17 exercises of our own, two marked by hand in Guitar Pro, 10 trial files) gave the same song, byte for byte, as the TypeScript reader that was there first. That one is removed. Of the 17 exercises, all notes, strings, words, voices, meters, tempos, repeats,
    tunings and capos equal the originals, drums and a second track included; the same after writing them as MusicXML and reading that.
  - *`.gp5`:* the 19 files that Guitar Pro 8 exported are read to their last byte and equal the `.gp` files, but for the timing of bends (Guitar Pro writes other points in this export: a bend is over after a quarter of the note) and the clef, which the format doesn't have (a bass gets the bass clef).
    Guitar Pro 8 writes its texts in UTF-8 there; older ones used the computer's code page, and Windows-1252 is taken for it.
  - *`.gp3`, `.gp4` and more `.gp5`:* 99 small test files of go-guitar-pro, outside the repository, are read to the end and give valid songs. 20 exercises are there in more than one version and say the same in each, where the version can say it.
    The two descriptions differ about the size of a chord diagram (105 or 106 bytes); 106 is right, seen with 15 of them in one file. The number of an ending before version 5 is its last pass.
  - *Broken files:* 88,000 files with bytes changed or cut off, in all versions: a valid song or an error with a code, never more than 23 ms. Zip, XML and counts have limits (`pg/limits.pg`), a declaration in the XML is refused, and equal things count each time that they are used.
    This found a fault that was there before: the tuplets that are guessed for odd lengths could have more than 64 parts, which a song may not (`build.ts`).
  - *Version 5.0 is not seen in a file*, only in what the tests write by the description. The clef, volume and panning of `.gp` are as before: volume and panning are not read; those of version 3 to 5 are.
  - *The XML reader is its own,* not that of Mercator's PCB library: an import from another project's folder works in Polyglot, but its TypeScript is then written beside the other project's sources, and that reader has no limits.
  - *For the next Polyglot issue:* `for x in x.items(…)`, a loop variable with the name of what it loops over, builds, but its TypeScript throws "Cannot access 'x' before initialization".
  - A dead note becomes a muted one; let ring, harmonics, tapping, swing, ghost notes and accents are counted in the report.
  - *From memory and not seen in a file:* bars that repeat the one before (`SimileMark`), swing, jumps, trills, tremolo picking, the whammy bar, a wide vibrato, words that are not spread over the notes, a piano with two staves.
- **MusicXML** has strings, frets, tuning, capo and techniques, both ways; a staff with a tab is written as two staves. **MIDI** bends with the pitch wheel (24 semitones) where a note sounds alone, else it writes plain notes and counts the bend as left out.

**Steps**

| # | Step | State |
|---|---|---|
| 1 | The owner's answers, then the spikes S14 to S20 | answered; S17 decided, S18 passed, S19 passed, S20 researched (above). S14 to S16 come with their parts |
| 2 | "The recording can't be read" after recording with a real microphone (reported by the owner, 2026-12-27) | cause found and fixed in `ogg-opus.ts`. Checked in Chromium with a sound file of 3.95 s: stored and placed in the song. With a real microphone again: the owner |
| 3 | Lyrics (D72) | built and tried in a browser. Tests are written, and have not run yet: CI runs them with the pull request |
| 4 | Recording MIDI (D70) | built; tried in a browser with the computer's keyboard, not yet with MIDI (S14) |
| 5 | Tablature, then Guitar Pro files (D71) | model, sound, drawing and validation are written, and the drawing was seen on the screen and in the PDF (S16). MusicXML, MIDI and the Guitar Pro reader (`MintPlayer.GuitarPro`, versions 3 to 8, with tests) are written, and so are the editor's controls, the guide and tests of all parts (not run yet: CI runs them with the pull request). Tried in a browser, see the log |
| 6 | Plugins we ship (D73) | built and tried in a browser: the seven effects, and the models of Plaits (how: under S20). Tests are written, and have not run yet: CI runs them with the pull request |
| 7 | Guide, browser check, pull request | not started |

### 8.6 Stage 7: notes from a recording

Asked by the owner (2026-12-27): "the capability to extract the notes from a recording"; the trial was approved the same day.

**S21. Can the browser hear the notes?** (2026-12-27) **Yes, for one voice or one instrument.**
- **The network:** Basic Pitch by Spotify, Apache 2.0, from the npm package `@spotify/basic-pitch` 1.0.1. It hears windows of 2 s and says for each of 88 keys, 86 times a second, whether it sounds and whether it begins.
- **Without TensorFlow.js** (which the package needs): the network is nine octaves of a tone filter and six convolutions. A version of our own in 250 lines of TypeScript gives the same numbers to within 0.00001. (Since D79 the convolutions run in ONNX Runtime; the tone filter is still ours.)
  The weights that it needs are 143 kB, because the filter is the same in each octave.
- **Time:** 0.84 s for each 1.64 s of sound (Node, the owner's computer, one core); TensorFlow.js without a graphics card took 3.5 s.
- **How good,** against notes that people wrote down (vocadito: 8 of 40 excerpts of singing) or that were measured for each string (GuitarSet: 12 recordings with a microphone, two players). Both sets are CC BY 4.0 and used for measuring only: nothing of them is in the repository.
  One setting for all (onset 0.5, frame 0.4, from 6 frames); a note is right with the right key and a beginning within 100 ms:

| Recording | Found | Right, of what it says | F |
|---|---|---|---|
| Guitar, a melody | 93 % | 77 % | 85 |
| Guitar, chords | 80 % | 70 % | 75 |
| Singing | 80 % | 59 % | 68; two people who wrote down the same singing agree for 81 |

- **So:** it misses little and says too much. Extra notes are the thing to work on, most of all in singing, where a voice slides and trembles. A path through one note at a time (Viterbi over the same output) was not better: 66 for singing, 79 for a guitar's melody.
- **A piano piece with many notes at once,** played by our own engine from a MIDI file (40 s, 452 notes): 91 % found and 88 % right (F 90), or with a stricter setting (onset 0.6, frame 0.5, from 9 frames) 75 % and 99 %. Most of the wrong ones are an octave off.
- **The owner's test, a song from a phone's loudspeaker into the laptop's microphone** (102 s, Windows Sound Recorder): it heard the song's key, and the six most used notes are those of the song. Its notes can't be counted: the only MIDI file is somebody's piano arrangement, and no place in it fits the recording clearly better than others.
  Against the same song from a clean file (the owner's; it lines up at one place, 1.25 s after the recording begins), the network hears 690 notes in this part of the file and 196 through the microphone; 85 are the same, and 39 would be by chance.
  So the microphone loses about seven of eight notes. How many of the 690 are right is not known: there is no correct score of this song here.
  The recording has a singer over the music, nothing below 130 Hz, and the accompaniment fades away within seconds while it goes on, as noise suppression does. The last is a reading of its spectrum, not a proof.
- **Why the microphone loses notes** (2026-12-27; the owner: "the audio recording sounds pretty good though"). One minute of the clean file, with 428 notes heard in it, was made worse one step at a time; this is how many of them are still heard:

| Version | Still heard | By chance |
|---|---|---|
| Without everything below 130 Hz | 191 (45 %) | 26 |
| With the tone of the recording: 29 dB less at 100 to 130 Hz than at 450 to 700 Hz, 20 dB more above 1.5 kHz | 115 (27 %) | 15 |
| That tone, and an echo of a room (0.5 s) | 70 (16 %) | 14 |
| The recording itself | 59 (14 %) | 10 |
| The recording itself, most notes (the slider's end) | 108 (25 %) | 28 |
| The recording with its tone put right, for which the clean file was used | 161 (38 %) | 28 |

  So the tone is most of it: a phone's loudspeaker gives no bass, and the overtones become louder than the notes themselves. An ear fills in a missing bass; the network, which has no settings of its own, does not. Noise makes no difference.
- **The sound put right before the network hears it** (2026-12-27, the owner's idea: a Fourier transform in windows, and the sound made again from the changed spectrum). It works, also without the clean file.
  The level of each half octave, over the louder half of the recording, is brought to the usual tone of music; that was taken from six of the guitar recordings and the piano of S21. The same minute, notes of the clean file still heard:

| Version | Setting it begins with | By chance | Most notes |
|---|---|---|---|
| The recording itself | 59 (14 %) | 10 | 108 (25 %) |
| One correction for the whole recording | 192 (45 %) | 33 | 272 (64 %) |
| Half of that correction | 136 (32 %) | 25 | 217 (51 %) |
| A correction that follows the music, 4 s at a time | 197 (46 %) | 31 | 268 (63 %) |
| One correction, and a bass made from the overtones | 163 (38 %) | 37 | 264 (62 %) |

  - So one correction for the whole recording is enough, and a made-up bass makes it worse.
  - **It hardly changes good recordings:** F of four guitar recordings went from 78, 73, 94 and 79 to 77, 76, 92 and 79. Of the 461 notes of the piano, 408 were heard again, and 21 new ones.
  - **With some care:** it is one recording of one song, compared with what the network hears in the clean file and not with a score. The piano in the usual tone plays an arrangement of the same song, and one of the four guitars is in it too. More notes also means more wrong ones: 498 were heard, of which 192 are the clean file's.

**D76. The tone of a sound file is put right before the network hears it** (approved by the owner, 2026-12-27; built 2026-12-28 in `tone.ts`). For files only: the microphone still has no **Make notes** (D75).
- **How:** a Fourier transform of 4,096 samples with a Hann window, 400 pieces spread over the recording. The level of each half octave from 55 to 7,040 Hz is the mean power under a bell of 0.3 octave (standard deviation), over the louder half of the pieces.
  The gain of a half octave is the usual level minus this one, in dB; the median of all gains is taken off, and it is kept within 40 dB. It is the same for the whole recording.
- **The sound is not made again.** The network begins with a tone filter of its own, and the gain is added to its levels. Over the 20 recordings that scored the same as making the sound again; in the owner's three it finds up to 6 points fewer of the notes. It costs 0.2 s for a whole song.
- **The usual tone** is the middle between the 12 guitar and the 8 singing recordings of S21, so nothing in it comes from the song it is tested with.
- **Measured** at the setting it begins with, found / right = F at 100 ms. The phone was compared with the notes of the clean file (430 in this minute):

| Recording | Before | After |
|---|---|---|
| Guitar, a melody | 93 / 81 = 86 | 93 / 81 = 86 |
| Guitar, chords | 76 / 76 = 76 | 78 / 73 = 75 |
| Singing | 78 / 67 = 72 | 77 / 66 = 71 |
| Piano (our engine) | 91 / 89 = 90 | 88 / 96 = 92 |
| Phone, Windows' improvements on | 13 / 50 = 21 | 37 / 41 = 39 |
| Phone aimed at the laptop, improvements off | 29 / 48 = 36 | 53 / 41 = 46 |
| Phone beside the laptop, improvements off | 23 / 45 = 30 | 42 / 49 = 45 |

  The app keeps a sound file as Opus of 96 kbit/s and listens to that copy, which costs at most 2 points. In Chromium, the phone beside the laptop gave 369 notes and the tempo 125, as in the measurement.
  The slider's five settings stay as they were: they still go from many notes to few mistakes. The tempo of the phone beside the laptop was guessed at 94 before and at 125 after, which is right.

**Is there a better window?** (2026-12-28, asked by the owner) **No.** The network has a window of its own in its first filter: a Hann window of about 52 periods of each tone, 10 ms at 5.3 kHz, 117 ms at 440 Hz and 467 ms at 110 Hz. The rest of the network learned to hear through it. Over the 20 recordings (F 77.1; a difference of 1 is chance):

| Tried | F, 20 recordings | Piano |
|---|---|---|
| As it is | 77.1 | 89.8 |
| Half as long | 68.8 | 62.9 |
| Twice as long | 65.1 | 76.9 |
| Blackman-Harris, 1.4 times as long | 77.7 | 90.7 |
| Gaussian | 77.8 | 91.4 |
| Heard twice, moved by half a piece or a semitone, and averaged | 77.7 | 90 to 91 |
| Heard eight times, and averaged | 78.8 | 92.3 |
| Percussive sounds made softer | 77.7 | 91.6 |
| Loudness or tone evened out from moment to moment | 75 to 77 | 88 to 90 |

- None of these is worth its time.
- **A recording that is not at concert pitch** is another matter: 30 cents too high costs F 77 to 70, and 40 cents too low 57. Finding how far off it is and hearing it that much lower or higher brought it back to 77 and 75, for 2 % more time. Near half a semitone it can't be told which way. Built as D78.

- **Windows' sound improvements cost half of the notes** (2026-12-28). The owner recorded the song again, with "Geluidsverbeteringen inschakelen" off (Sound, Recording, the microphone's properties, Advanced); one minute of both, 430 notes in the clean file:

| Recording | Same notes | By chance | With the tone corrected as in the trial (the sound made again) | By chance |
|---|---|---|---|---|
| Improvements on | 56 (13 %) | 9 | 186 (43 %) | 31 |
| Improvements off | 126 (29 %) | 20 | 245 (57 %) | 37 |

  With them on, the level of each band goes up and down by 16 to 23 dB against the clean file, and by 4 to 9 dB with them off. There is more bass too (21 dB too little at 40 Hz and not 50).
  A third recording, with the phone beside the laptop as most people would have it: 98 (23 %, 21 by chance), and with the correction 200 (47 %, 28 by chance). Its level was good.
  The second recording was very loud (0.6 % of its samples at the limit), and other things than the setting may have differed. The guide has the tip, for whoever uploads such a recording.
- **Would taking a song apart first help?** (2026-12-28) Less than hoped. BabySlakh (CC BY 4.0, 20 songs played by a computer, with every instrument apart): 20 s of 12 songs, with their TRUE parts, so a splitter without any fault. Setting 0.6, 0.4, 5; F at 100 ms (at 50 ms):

| What the network hears | F |
|---|---|
| The song | 52 (47) |
| Without drums | 55 (51) |
| Bass, and the rest without drums | 60 (56) |
| Bass, piano, guitar and the rest, each apart | 67 (63) |

  Each apart: piano 85, bass 69, guitar 58, the rest (strings, synths, winds) 32. So with a perfect splitter the network itself is the limit. There is no singing in this set. The set writes its bass an octave higher than it sounds, in all twelve songs; that was put right first.

**What else there is** (2026-12-28, three investigations on paper; licences as the sources state them, no legal advice):
- **Better networks:** for a piano, Transkun (MIT; onset F 98 on MAESTRO). For several instruments, YourMT3+ (weights tagged Apache-2.0, its GitHub code GPL-3.0; 180 to 760 MB, for a server; onset F 85 on Slakh, 36 on real pop songs). Better ones have weights that are not for commercial use (MuScriptor, GAME).
  For one voice, SwiftF0 (MIT, 14,000 weights) gives a pitch and no notes; to be tried.
- **Splitters:** Demucs' weights have no usable licence. KUIELab-MDX-Net A (CC BY 4.0, 110 MB) and Open-Unmix UMX-HQ (MIT, 4 x 36 MB) are usable. The VPS is too small for any of them.
- **Beat:** Beat This! (MIT, code and weights; the small one is 8 MB) follows changes of tempo and finds the first beat of a bar. It is the best candidate to replace `beatOf`.
- **Words:** Whisper base or small (Apache-2.0, 200 to 600 MB in a browser) for speech and lyrics; about one word in five is wrong in singing. YAMNet (Apache-2.0) tells speech, singing and instruments apart.
- **Drums:** no network with a usable licence was found. Beginnings per band (kick, snare, hi-hat) would be our own.
- Many of these, and Basic Pitch itself, were trained partly on recordings that are not for commercial use (MAESTRO), although their weights are free to use. See D77.

**D77. Mintbeats is not commercial** (owner, 2026-12-28: "This is non-commercial use. I don't earn a dime from all this"). So a network that was trained on recordings for non-commercial use is fine, and we may train on such recordings.
A file whose own licence says non-commercial would also bind whoever takes it from this public repository, so weights like that are only added after asking the owner.
The owner also decided to go on with the plan in pull request #960, and not to merge it yet: first the tuning (D78), then a trial of our own network (S22). A splitter comes later, if at all.

**D78. A recording that is not at concert pitch is heard where its keys are** (2026-12-28, `tuning.ts`).
- **How far off it is:** the peaks of the spectrum between 100 and 2,000 Hz (Hann, 8,192 samples, 200 pieces), and how far each lies from the nearest key; the mean direction on a circle of 100 cents, weighed by level.
- **When:** only from 15 cents on, and only when the peaks agree (0.45 of 1). Guitars have 0.56 and more; voices slide and have less than 0.3, so they are left alone.
- **The sound is not played faster or slower.** The network's own tone filters are turned to the pitch of the recording, which costs nothing and keeps the time as it is.
- **Measured** with Basic Pitch alone, on the 12 guitar recordings and the piano of S21, played out of tune on purpose (F at 100 ms, at the setting it begins with); each takes 0.3 s for a whole song:

| Out of tune by | Guitar, before | After | Piano, before | After |
|---|---|---|---|---|
| 0 cents | 78 | 78 | 92 | 92 |
| 30 cents too high | 73 | 79 | 88 | 94 |
| 30 cents too low | 75 | 79 | 63 | 93 |
| 40 cents too low | 60 | 79 | 45 | 92 |

  Singing was left alone each time, so a voice that is 40 cents too low still goes from 71 to 48.
- Half a semitone off can't be told from half a semitone the other way: the notes are then a semitone too high or too low, all alike.

**S22. Can a network of our own hear more than Basic Pitch?** (begun 2026-12-28)
- **Practice:** music that a program makes up (bass, chords, pads, melodies, drums, and keys at random), played by the instrument bank of the app, each part apart, so that every note is known. Mixed anew each time, with other levels, rooms, noise, loudspeakers and sliding pitch.
- **The network** keeps the tone filter that the app has, and says for every key when it begins and sounds, for all instruments together and for six families (bass, keys, guitar, strings and organ, voice and winds, synth lead).
- **It is measured** with what Basic Pitch was measured with: 12 songs of BabySlakh, the guitar and the singing of S21, and the owner's phone. None of these is practised with. The piano of S21 is not counted, because the bank plays it.
- **It stays only if** F at 100 ms on the BabySlakh songs is at least 5 higher than Basic Pitch's 52, without losing more than 2 on guitar or on singing, and a browser hears a song in at most twice the time it takes now. The setting is chosen on practice music, not on these recordings.
- **After 23 minutes of practice** (2026-12-28, 312,000 numbers, on the owner's laptop, about 3,700 clips of 20 s at the end). The run was meant to last 45 minutes and broke off on a clip without notes. Found / right = F at 100 ms; the app has the corrections of D76 and D78:

| Recording | The app now | Ours |
|---|---|---|
| 12 songs of BabySlakh | 50 / 57 = 53.4 | 61 / 63 = 61.9 |
| The same at 50 ms | 45 / 51 = 47.5 | 59 / 61 = 60.2 |
| Guitar, melody and chords | 82 / 75 = 78.1 | 83 / 75 = 78.8 |
| Singing | 77 / 66 = 71.0 | 82 / 76 = 78.8 |

  So it does what was asked of it: 8.5 more than the app on songs, and nothing lost on guitar and singing. Practice music that it never heard: 78.6, against 59.9.
  BabySlakh is played by a computer too, though with other instruments than ours. How it does on real songs is not measured.
- **The phone:** compared with what each network hears in the clean file, ours has 48, 56 and 46 (improvements on; aimed; beside), and the app 39, 47 and 45. Ours had no tone correction yet.
- **After 95 minutes of practice** (2026-12-28, 13,775 steps instead of 3,261; stopped at 72 of the 120 minutes, because the owner needed the graphics card). F at 100 ms, each with the setting that was best on practice music:

| Recording | The app now | 23 min | 95 min |
|---|---|---|---|
| Practice music it never heard | 59.9 | 78.6 | 87.0 |
| 12 songs of BabySlakh | 53.4 | 61.9 | 64.0 |
| Guitar, melody | 86.4 | 84.1 | 78.6 |
| Guitar, chords | 75.1 | 76.8 | 80.5 |
| Guitar, both together | 78.1 | 78.8 | 80.0 |
| Singing | 71.0 | 78.8 | 79.7 |
| Phone against its own clean notes (on, aimed, beside) | 39, 47, 45 | 48, 56, 46 | 52, 56, 49 |

  Practice music gained 8.4 and the songs only 2.1, so longer practice on the same music pays less and less. A single guitar melody got worse: as many notes found (94 %), but 65 % of them right instead of 77 %. With both kinds of guitar together the rule still holds; for melodies alone it would not.
  So the next step is practice music that differs more (sounds, and single melodies). More hours, or a rented card, are not worth it now. This was the last run in PyTorch.
- **The time it takes is no problem** (2026-12-28). It was thought to be ten times too slow for a browser, because it does ten times the arithmetic (4.6 against 0.5 thousand million multiplications a window). That was wrong: in ONNX Runtime's WebAssembly, on one thread, a window took 986 ms and its picture 102 ms, where Basic Pitch in plain TypeScript took 1,041 ms on the same busy computer.
- **Trained in C#** (2026-12-28, MintPlayer/MintPlayer.AI#74): 25,000 steps from nothing with MintPlayer.AI on the owner's graphics card. It reached the level of the PyTorch network, and a little more on songs: 65.1 against 64.0.
- **Both networks together are better than each alone.** The average of their answers, half and half (chosen beforehand), with the tone (D76) and the tuning (D78) put right for both. Found / right = F at 100 ms, with the setting that is best on practice music (0.6, 0.5, 5):

| Recording | Basic Pitch, until now | Ours alone, C# | **Both** |
|---|---|---|---|
| 12 songs of BabySlakh | 50 / 57 = 53.4 | 66 / 65 = 65.1 | **70 / 66 = 68.1** |
| Guitar, melody | 93 / 81 = 86.4 | 95 / 68 = 79.6 | **95 / 81 = 87.2** |
| Guitar, chords | 78 / 73 = 75.1 | 80 / 79 = 79.8 | **83 / 78 = 80.3** |
| Singing | 77 / 66 = 71.0 | 77 / 82 = 79.7 | **79 / 82 = 80.1** |

  So the rule is met on every part of it. The setting's shortest note (more than 5 frames, not 3) does most for melodies.
- **The phone:** each network compared with what it hears in the clean file itself: both together 58, 64 and 57 (improvements on; aimed; beside; with a shortest note of 3 frames, not 5), the app until now 39, 47 and 45. In all it finds many more notes there than before (768 against 369 in the minute beside the laptop); how many are right can't be measured without the true notes.
- **Not measured:** real songs with their true notes, and a phone's processor.
- **Renting a graphics card** (prices of December 2026, from comparison sites): an RTX 4090 is about $0.45 an hour at Vast.ai and $0.89 at RunPod. Nothing is rented without the owner's word. MintPlayer.AI, the owner's own framework (ILGPU), got what it lacked on 2026-12-28 (MintPlayer/MintPlayer.AI#69, #70), and trains the network now.

- **Not measured yet:** humming, a real piano in a room, a phone's processor.

**D79. Two networks, in ONNX Runtime** (2026-12-28).
- **One file:** `tools/networks.py` puts Basic Pitch and our network in one ONNX file that averages them, `assets/note-networks.bin`. The name is not `.onnx`, because the server has no content type for that and would answer 404.
- **ONNX Runtime** (`onnxruntime-web`, MIT) runs it in WebAssembly, on one thread in each worker: more threads need a page that is isolated from others. Our own convolutions in TypeScript are gone.
- **One thing at a time** (`alone` in `net.ts`): two staggered runs in one module of ONNX Runtime damage each other, because a run keeps room on the module's stack while it waits. CI found it in a test; tried on purpose, 2 of 18 runs failed, and none since. In the app each worker has a module of its own and one window at a time.
- **Credits:** Basic Pitch and ONNX Runtime are on the credits page (`libs/music/bank/src/libraries.ts`), and the text of the Apache License is on the site beside the networks.
- **Whose they are:** Basic Pitch is Spotify's, under the Apache License 2.0. Our network learned only from music that a program made up, played by the instruments of the app, so nobody else has a say in it. Its tone filters are still those of Basic Pitch.
- **Not chosen:** ours alone (worse on single melodies), and a smaller network (not needed, see S22).

**D80. The training is here, and it is C#** (owner, 2026-12-28: "Move the library + training + tests code to this repo").
- `libs/music/note-hearing`: the picture, windows, notes and score in Polyglot (`MintPlayer.NoteHearing`), the network and its training (`MintPlayer.NoteHearing.Training`), and the generator of the practice music (`tools/practice-music.mjs`, JavaScript, because it plays on the engine of the app). It came from MintPlayer.AI, and uses that repository's packages 10.2.0.
- **Checked after the move:** the saved network scores 86.5 and 63.7 (50 ms) here, exactly as it did there; and the generator makes the same clip, byte for byte.
- **Not published:** nobody else uses it, and the name of a public package can't be taken back. `IsPackable` is one line.
- **Not in the repository:** the recordings that it is measured with and the checkpoints, which are in `data/notes` on the owner's computer (git ignores it), and the practice music. That is 12 GB in a temporary folder that Windows may clear; the generator makes it again, and `data/notes/clips.json` says where it is.
- **Polyglot 0.12.0** for all its users. `targetOptions.csharp.class` is gone, so the free functions of Gs1 are now in a class for each file. A list checks its index now: an MP3 is the same byte for byte, but takes about 1.5 times as long (20 s of music 1.2 s instead of 0.8 s). A way to leave that check out is a wish for Polyglot.
  The check also found a fault in Mercator's router: when a shove failed and the way round failed too, it said that all was well, with an empty track. It now says that it failed, as a drag already did.

**D75. Make notes, from sound files only** (owner, 2026-12-27: "I'd just stick with the mp3/wav upload then. No microphone upload (yet)").

*Changed on 2026-12-29* by [mintbeats_notes_and_tracks_PRD.md](mintbeats_notes_and_tracks_PRD.md): fewer keys without a clear beginning become notes (D83), so the table below is of before; Beat This! finds the tempo and the bars, and `beatOf` only does when that fails (D86); an empty song gets the key (D85). The networks are 6.2 MB together since then.

- **Where:** a button **Make notes** beside each sound file in **Own audio**. What the microphone recorded doesn't have it, so a stored recording now says where it came from (`SongAudio.IsFromFile`, `source=file|microphone` when it is added). The server doesn't enforce more than that: the hearing is done in the browser.
- **What it does:** it hears the notes in the browser, and puts them on a new piano track. The recording stays, so that the two can be compared. One step to undo.
- **More notes or fewer mistakes:** a slider with five settings (`STRICTNESS`), chosen anew with the two networks of D79. Over the recordings of S21 and the 12 songs, found / right in percent, at 100 ms:

| Setting (onset, frame, frames) | 12 songs | Guitar, a melody | Guitar, chords | Singing |
|---|---|---|---|---|
| 0.4, 0.4, 3: more notes | 82 / 48 | 96 / 57 | 91 / 59 | 86 / 63 |
| 0.5, 0.5, 3 | 76 / 58 | 95 / 73 | 87 / 70 | 83 / 71 |
| 0.6, 0.5, 5: where it begins | 70 / 66 | 95 / 81 | 83 / 78 | 79 / 82 |
| 0.7, 0.5, 5 | 62 / 70 | 95 / 83 | 79 / 81 | 74 / 83 |
| 0.7, 0.6, 7: fewer mistakes | 54 / 71 | 90 / 92 | 75 / 89 | 66 / 86 |

- **Tempo:** it is guessed (`beatOf`), and shown to be corrected, with the second at which a bar begins. The guess was right for all 12 guitar recordings; the beat began at the right place in 11. Long and low notes count the most: without that, steady eighth notes at 96 were taken for quarter notes at 192. It takes a steady tempo for granted.
- **The song's tempo:** with a tick, the song takes the tempo of the recording from that bar on, and the recording is put so that its beats are the song's. The tick is on when the song has no notes yet. Without it the notes come on the beat of the song, and the recording is left alone.
- **Not left out: faint notes an octave (12, 19 or 24 semitones) above a surer one that begins with them.** Many are overtones, and without them a guitar's melody went from F 86 to 89. But a piano plays real octaves: of its notes, 80 % were found then and not 91 %.
- **Speed:** at most four workers, and never more than half of the cores. A window takes 858 ms on one thread, against 673 ms with Basic Pitch in TypeScript. In Chromium on the owner's computer a minute of music took 12.9 s (it was 12.2 s).
- **How it is built:** a library of its own, `libs/music/transcribe`: the pictures, the notes, the beat and the workers. It is TypeScript, because only the browser runs it; the picture for our own network is the Polyglot code of `libs/music/note-hearing`, which the training uses too. The files are loaded when somebody presses the button: 1.4 MB of networks, and ONNX Runtime, which is 14.8 MB and about 3 to 4 MB compressed.
- **Later, not planned:** the microphone, and taking a song apart into voice, drums and bass first. That takes a much larger network, of which size and licence are to be looked into.

## 9. Risks

| Risk | What we do |
|---|---|
| Stage 1 is large: phones, live editing, import and a full bank together | The spikes come first; when one fails the owner chooses what moves to a later stage |
| Audio on iPhones | S5 on a real device before M3 is finished |
| Line breaking and layout around VexFlow grow without end | D16 limits the set; Verovio is the fallback |
| `spessasynth_core` appears to depend on one maintainer (assumed) | The instrument interface (D19); Apache-2.0 lets us keep a copy |
| A sample turns out not to be free | The manifest shows which songs use it; that instrument can be replaced alone |
| Extracting code from Mercator breaks production | Its tests unchanged, and S3 first |
| Protected music in the gallery | D27, D32, D33 and the legal check |

## 10. Log

- **2026-12-26.** Six investigations (platform, audio engine, notation, product, sounds, importing) and ten questions to the owner. The owner added importing from score sites during the grilling, and asked for credits.
  Mercator's lease and save code was read to check that it fits Q6. This file was written.
- **2026-12-26, evening.** The app ran in a browser for the first time (Chromium, `dotnet run`), with the bank built locally. Tried: writing by mouse, keyboard, touch and the on-screen piano; saving, and
  the song after a reload; playing, read from the engine's own report; two tabs and then two accounts in one song (invitation, asking for a track, handing it over); inserting a bar while somebody else holds a
  track; import of ABC; all four exports; the play page without an account; Mercator's lease in two tabs, since its code moved. What that brought up, all fixed:
  - The details page took the editor's address, so a reload opened the editor. Spark puts an object's own route in the address bar, also when that route is another page. Now a page made with
    `sparkObjectRoute({ loadComponent })` is marked, and Spark's detail page then keeps `po/{type}/{id}`. Mercator had the same fault.
  - The shell had no notification bell, so "Invitation sent" and every refusal of an action were not shown.
  - An ABC file with several voices came in with the first voice's instrument on each, named by number. Found with Pachelbel's Canon, which the owner suggested as something to hear.
  - A resize laid the score out inside the observer that reported it; the browser reported a loop. It happens in the next frame now.
- **2026-12-26, night.** Stage 2 written, and tried in a browser (Chromium, `dotnet run`) with three people: an author, a visitor on a phone-sized screen and a moderator. Tried: publishing, also with an
  incomplete form; search, kind of music and order; a like; a report without an account; the review queue; removal; the author's objection and its decision; the four mails; a named version, going back to it
  and Undo; the author's page; a remix; withdrawing. What that brought up, all fixed:
  - A prompt drew a text box for every choice from a list, because the object it is drawn from did not say which list. The role in stage 1's invitation had the same fault. Spark's: the list's name now
    travels on the object, as the description does.
  - A form that was refused did not come back: Spark refuses to send a client's own object back, so the action makes a new one with the same values.
  - The PostgreSQL tests found two references that RavenDB accepts and a relational store does not. The gallery's view reads the author's name through `Publication.Profile`, so
    the profile's own key is a typed id too (`Id<GalleryProfile>`): a view joins only on two keys of one type and one collation. And `Publication.Tally` is a foreign key, so publishing now stores the song's like counter, where Moderation makes one only at the first like.
- **2026-12-26, late.** Stage 3 written, and tried in a browser (Chromium, `dotnet run`), also at phone size with touch. Tried: writing, moving, stretching and framing notes in the roll; the gridless mode and back; velocities;
  a drum pattern that repeats; moving, copying and deleting clips; taking a track over from another tab; the canon of stage 1, which opened in every view without an edit; its WAV, which peaks at 0.891 (−1 dB)
  and starts within 1 ms. What that brought up, all fixed:
  - A finger could not drag a note: Chrome does not apply `touch-action` to a group inside an SVG. The roll now holds the page still itself when a touch begins on a note.
  - The roll opened at the caret, so the first notes of a short song were out of view.
- **2026-12-27.** The name became Mintbeats (D53). The bank was built again (6 minutes with two workers): the same sizes, new hashes. Tried in a browser (Chromium, `dotnet run`) on an empty database: sign-up, a new song, saving, playing with the rebuilt piano.
- **2026-12-27, midday.** First deploy (§6, "The server"). It waited on Docker's address pools, which were full.
- **2026-12-27, evening.** Stage 4 written, and tried in a browser (Chromium, `dotnet run`), with the sound of the page led back in as its microphone. The delay was measured at 20.7 ms. A recording of the metronome at 100 beats a minute then had all nine clicks
  0.6 ms after their beat, and the exported WAV had them 0.6 to 0.7 ms after it. Also tried: a file that is no sound; a WAV of 44.1 kHz in stereo; the volume of a clip, which halved the level in the export; the song after a reload; removing a clip and deleting its file;
  the play link without an account, where the song's own address answered 401 and the gallery's 404; and the dialog at phone size. Not tried: a real microphone in the app (S11 did that apart), Firefox and Safari.
- **2026-12-27, night.** Stage 5 begun: the effects. Tried in a browser (Chromium, `dotnet run`) on a song from before them: it opens unchanged; the settings are saved, there after a reload, and undone one at a time; the dialog opens over the drawer with the tracks on a phone. Sliders with a value outside 0 to 100 had their thumb in the wrong place, pan since stage 1: a defect of ng-bootstrap 22.44, corrected here by `range-value.directive.ts`.
  In the exported WAV a track with 4 s of reverb died away by about 16 dB a second (15 is 60 dB in 4 s), and the first sound stood at the same 0.33 ms with the compressor as without. How the effects sound has not been judged by ear.
- **2026-12-27, night.** The request list for instruments (D62). Any signed-in user sees and makes requests, also while the gallery is closed; one vote each, never for one's own; no votes against. Only moderators set the status and the answer, and only they see who asked.
  An author changes or deletes a request until it is decided. A deleted account takes its requests along. The privacy policy names requests and votes, so the legal pages are version 2, dated 2026-12-28. That is also version 1's date: a version can't take effect before the one that it replaces.
  Tried in a browser (Chromium, `dotnet run`): asking, its page and the list, as an ordinary user. A second user's vote and a moderator's decision are in `InstrumentRequestTests`, not yet tried by hand.
- **2026-12-27, later that night.** The lines of the arrangement (D67). Tried in a browser (Chromium, `dotnet run`): drawing, dragging, the keys, removing, undo, a bar put in front and taken back, a reload, and the page at 400 px wide.
  Measured in exported WAVs: a level line at the slider's 80% gave exactly the slider's file (gain 1.0000), and a line from 0 to 100% gave a gain whose square root rises straight, as the slider's own curve does.
  Two faults came up, both fixed: a point was not kept (the wrong element captured the pointer), and a double-click did not remove one (the capture sent it to the area). Not tried: a finger on a real phone, and two people in one song.
- **2026-12-27, still later.** The synth editor (D68). Tried in a browser (Chromium, `dotnet run`), also at 400 px wide: changing sliders, a wave and the number of oscillators, a reload, and back to the original.
  In the exported WAV, a filter closed to about 130 Hz with a third oscillator took the share of the sound above 1 kHz from 49% to 2%. Not judged by ear.
- **2026-12-27, the end of the evening.** MP3 export (D66, S13 in §7.1). Tried in a browser (Chromium, `dotnet run`): the downloaded MP3 is 45 dB from the WAV, and its tag has the title and the credits of the sounds, which a WAV can't carry.
- **2026-12-27, late.** The score as a PDF (S12 in §7.1), of all parts or of one. Tried in a browser (Chromium, `dotnet run`) with the Canon, one violin of it, and a song with pianos.
- **2026-12-27, last.** The search for music (D69). 120 versions of 48 tunes of The Session and three OpenScore scores went through our reader without an error; 12 other numbers belong to tunes that the site removed (410).
  Tried in a browser (Chromium, `dotnet run`), also at 400 px wide: searching both, more results, another version of a tune, the origin that is filled in, and adding a song of Clara Schumann. A string quartet of 550 bars is read in 0.8 s, download included.
- **2026-12-27, the owner listened** to five pairs of MP3 (192 kbit/s) and WAV: one whole song, three short pieces, and clicks out of silence, the hardest case. "Each pair of wav/mp3 sounds the same". So S13 has passed, with one whole song instead of the five it names.
- **2026-12-27, evening.** Stage 5 merged (#958) and live. Stage 6 begun with an investigation of its four parts (§8.5). The owner recorded with a real microphone on Mintbeats: the recording works, but "Own audio" says that it can't be read.
- **2026-12-27, the microphone fault.** It was not the microphone. The Opus encoder gets 100 ms of silence after the sound. When that silence alone filled the last page of the Ogg file, that page ended before the one that goes before it, and the server
  refused the file, as RFC 7845 has it. That holds for about 1 length in 8, for example 3.95 s; the earlier recordings had other lengths. Now the packets after the sound are left out. A file that a user chooses, and the export as Opus, went the same way.
- **2026-12-27, lyrics (D72).** Tried in a browser (Chromium, `dotnet run`), also at 400 px wide: typing with hyphens and `_`, a pasted text, a second verse, a click on a syllable to change it, a verse for one place of a linked clip, undo, the PDF, and the syllables that light up while the song plays.
  Faults that came up, all fixed: a space after `_` or a hyphen passed over a note when typed but not when pasted; and in a song whose lines are higher than the window, the staff that is worked on went out of view, also while playing. That second one was there before the lyrics.
  Not tried: Firefox, Safari, a phone's own keyboard, and the `outdated` notice in a browser (its server side is in `SongContentTests`).
- **2026-12-27, recording notes (D70).** Tried in a browser (Chromium, `dotnet run`): four keys of the computer, held for almost a quarter each while the Canon played, became four quarters on their beats in the song, and undo took them away. They were kept as about 20 ms late, which is how long the
  test script took to begin. Not tried: a MIDI keyboard, the pedal, the triplet grid by hand, Firefox and Safari.
- **2026-12-27, writing tablature (D71).** Tried in a browser (Chromium, `dotnet run`), also at 390 px wide: a chord, a fret of two digits, a hammer-on, a bend with its height, vibrato, palm mute, a slide out, the same sound on another string, removing a fret, another tuning, the tab alone, guitar to bass, and reading a `.gp5` file up to the question
  where it comes from. Faults that came up, all fixed: the caret's line ran through the digits, the line of a bend ran through the rest behind it, and on a phone the bar took half the height. Not a fault of the app: after a library is edited while the host runs, the dev server answers 404 for the import worker, and every
  import says that the file is damaged. Restart the host. Not tried: listening by ear, a finger on a real phone, Firefox and Safari.
- 2026-12-27: **A MIDI file of the owner's (141 bars, 2,673 notes) loads, draws and plays in the local app.** It showed three faults, now fixed. A file without a tempo was given our own 100 in place of the standard's 120. A file whose notes all end one tick
  early, as notation programs write them, was read as a live performance: the lengths were guessed (1 of 2,673 wrong) and the dialog said that all notes were moved. Tracks without a name got an empty one; now they get their instrument's.
- **2026-12-27, effects of our own (D73).** Tried in Chromium (`dotnet run`): all of them on one track, live and in a WAV file. Two exports of the same song differ by the last bit of 16 at most (-90 dB; the goal of S20), and the file begins with the song. With **Play along** open the quick limiter comes in, and only then.
  It showed an older fault, also in the synth's sliders: two changes right after each other, while the server still confirmed the first one, lost the first, because each wrote the whole object as it was drawn. Now a slider or a choice turns the newest song
  (`Edit` in `knob.ts`, `editTrack`). Not tried: by ear, on a phone, Firefox, Safari.
- **2026-12-27, stage 7 begun.** S21: Basic Pitch runs in our own code, and finds most notes of a guitar and a voice (§8.6).
- **2026-12-27, stage 7 written (D75).** Tried in Chromium (`dotnet run`): a guitar of 25 s (tempo 114, which is right), the slider, a whole song of the owner's (about 1,600 notes, tempo 125), the notes in the arrangement, playing, undo, and the dialog at phone size. Not tried: a real phone, Firefox, Safari.
- **2026-12-27, night.** Why a loudspeaker and a microphone lose notes: mostly the tone. The owner's idea to put the sound right first brings three times as many back (§8.6); it is approved as D76, to be built next.
- **2026-12-28.** Four investigations (windows, networks, splitters, and words, drums and beat), a test with BabySlakh, and two more recordings of the owner's phone (§8.6). The tone correction D76 is built. The tempo guess now counts long and low notes the most.
- **2026-12-28, evening.** Our own network is in the app, beside Basic Pitch (S22, D79), and its training is in this repository (D80). Tried in Chromium: the phone beside the laptop (tempo 125) and a guitar that is 40 cents too low (tempo 126, 88 notes), the slider and adding, without errors in the console.
