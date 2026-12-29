# Writing music in Mintbeats

Mintbeats is the music studio in `apps/Mintbeats`: you write notes on a staff, give each track an instrument, and the browser plays it. This guide is for its
users. How it is built, and why, is in [mintbeats_PRD.md](mintbeats_PRD.md).

## A first song

1. **Music > Songs > New**, give it a title and save. The editor opens with one piano track.
2. Choose a length in the toolbar and click on the staff, or type letters. The length stays until you choose another one.
3. Press **Play**, or the space bar.

Everything is saved by itself. Beside the title it says **Saved**, or that it is still busy.

## Writing with the keyboard

| Key | Does |
|---|---|
| `C` `D` `E` `F` `G` `A` `B` | writes the note nearest to the one before it |
| `Shift` + letter | adds it to the chord |
| `7` `6` `5` `4` `3` `2` | whole, half, quarter, eighth, sixteenth, thirty-second note |
| `.` / `T` | dotted / triplet |
| `+` `-` `=` | sharp, flat, natural |
| `0` or `R` | a rest |
| arrows left and right | the note before or after; with `Shift` they select, with `Ctrl` they go a bar at a time |
| arrows up and down | move the note a step; with `Shift` a semitone, with `Ctrl` an octave |
| `S` | a slur over the selection |
| `V` | the other voice on the staff |
| `N` | write or select |
| `Ctrl` + `Z`, `Y`, `C`, `X`, `V` | undo, redo, copy, cut, paste |

A screen reader says the note you are on. **Piano** shows keys to tap, for phones, and **MIDI** takes notes from a MIDI keyboard, in browsers that have it.

## Playing along and recording notes

**Play along** turns the keys into an instrument: they sound on the track you work in, and don't write.

- Use a MIDI keyboard (press **MIDI keyboard** first), or your computer's. The middle row of letters has the white keys, the row above it the black ones. The first two letters of the bottom row change the octave.
- **Record notes** starts at the bar of the cursor, after one bar of clicks. **Stop** or the space bar ends it.
- Then choose how finely the notes are written, and **Put them in the song**. The song plays them as you did; the staff shows them on the beat. Undo takes them all away.
- Notes that are already there stay: then the recording goes to a new track with the same instrument.

## Words under the notes

**Words** opens a field for the text of the selected note. Without a selected note it starts at the cursor.

- A space goes to the next word, a hyphen to the next syllable of the same word, and `_` holds a syllable for one more note. `*` leaves a note without a syllable, and `~` keeps two words on one note.
- You can paste a whole text. Hyphens in it divide the words; Mintbeats doesn't divide them by itself.
- **Verse 2** and further write below the first one. When bars are repeated, the second time takes the second verse.
- When a clip is played in more places, **Sung here** chooses the verse for the place that the cursor is in.
- Click a syllable on the staff to change it. Arrows left and right go to the note before or after.

While the song plays, the syllable that is sung lights up. Words are in the PDF, in MusicXML, MIDI and ABC files, and in a song that you publish.

## Tablature for guitar, bass and banjo

A guitar, a bass or a banjo gets a tablature under its staff. The **TAB** button of a track chooses what you see: the staff, the tablature or both. There you also choose the tuning (drop D, DADGAD, a ukulele and more), tune each string, add or
remove one, and put on a capo. The notes keep their sound; Mintbeats works out the frets, with as little moving of the hand as it can.

Click a string, or go to the tablature with `Alt` + arrow down. Then:

| Key | Does |
|---|---|
| `0` to `9` | writes a fret; two digits in a row make one of two, such as 12 |
| arrows up and down | another string; with `Shift` the fret itself goes up or down |
| arrows left and right | the note before or after |
| `Alt` + `Shift` + up or down | puts the same sound on the next string |
| `+` `-` | a shorter or longer note |
| `H` | a hammer-on or pull-off to the next note |
| `S` | a slide to the next note; with `Shift` that note is struck too |
| `B` | a bend |
| `V` | vibrato: slight, then wide, then none |
| `P` | palm mute |
| `R` | a rest |
| `Delete` | removes the fret |

The cursor stays where it is after a fret, so that you can add the other strings of a chord. The bar at the bottom does the same for a mouse or a finger, and has the kinds of bends and slides. All of it is played as well: a bend really bends.

## The four views

Above the staff you choose how you look at the song. The notes are the same in every view.

**Piano roll** shows the track you work in as bars of sound: higher is higher in pitch, longer is longer.

- With the pencil, click to write a note, or drag to give it a length. Drag a note to move it, or its right end to make it longer. With the arrow tool, drag a frame around notes to choose them. A finger on an empty place scrolls.
- **Grid** says where notes go. Without a grid you change how a note is *played*, a little early or late, and the staff stays as it is. **Play as written** takes that back.
- The strip at the bottom says how hard each note is struck. Drag up or down there.
- On the keyboard, the arrows move the place and `Enter` writes a note. With notes chosen, the arrows move them, `Shift` + left or right changes their length, `Alt` + up or down how hard they are struck, and `Escape` lets them go.

**Steps** is for a track with a drum kit. Each row is a drum, each column a step of the bar. **Accent** strikes harder. **Repeat this bar** plays it in the next bars too.

**Arrangement** shows all tracks over the bars, with their notes in clips.

- Drag a clip to another bar, or with `Ctrl` to play it there too. Drag its right end to change its length. **Split** cuts it at the cursor, **Join** joins it with the next one.
- **Repeat** plays it again right after. What was in those bars makes place for it.
- Clips with a dashed edge and a number are linked: they are the same notes in that many places, so what you change in one changes in all. **Make unique** gives a place notes of its own.

**Lines in the arrangement** let the volume, the left and right, the reverb or the delay of a track change along the song, for example to fade out.

- Choose one in the list that says **Clips**. Each track shows its line; a dashed one is only the track's slider.
- Click to put a point, and drag it. Double-click a point to remove it. **Point at the cursor** and **Remove the line** are for the track you work in.
- On the keyboard, go to a point with `Tab`: up and down change it (with `Shift` in small steps), left and right move it, `Delete` removes it.
- While a track has a line, its slider is locked. Choose **Clips** to move clips again.

## Bars, tempo, key

Put the caret in a bar and open **Bars…**. Tempo, time signature and key hold from that bar on. Bars are inserted, deleted and repeated there too.

## Bringing in music

**Import** reads MusicXML, MXL, MIDI, ABC and Guitar Pro files (`.gp3`, `.gp4`, `.gp5` and `.gp`), and ABC notation that you paste. Mintbeats asks where the music comes from and whether you may use it, and keeps
the answer with the song. It never fetches a web address by itself.

**Search for music** is in the same window. OpenScore has songs and string quartets of the 19th century that everybody may use. The Session has traditional tunes, mostly Irish, often in several versions.
Mintbeats fills in where the music comes from. For a tune of The Session, check whether it has a composer and choose yourself whether you may use it.

To try it, paste the opening of Pachelbel's Canon, which is in the public domain:

```
X:1
T:Canon in D
C:Johann Pachelbel
M:4/4
L:1/4
Q:1/4=56
V:1 clef=treble name="Violin 1"
V:2 clef=treble name="Violin 2"
V:3 clef=bass name="Cello"
K:D
V:1
%%MIDI program 40
z4 | z4 | f e d c | B A B c | d c B A | G F G E |
V:2
%%MIDI program 40
z4 | z4 | z4 | z4 | f e d c | B A B c |
V:3
%%MIDI program 42
D, A,, B,, F,, | G,, D,, G,, A,, | D, A,, B,, F,, | G,, D,, G,, A,, | D, A,, B,, F,, | G,, D,, G,, A,, |
```

**Export** writes the sheet music as a PDF, of the whole score or of one part, for the player of it. It also writes MusicXML, MIDI, ABC (one track), or the sound as a WAV, an MP3 or an Opus file. An MP3 plays everywhere, is about eight times smaller than a WAV, and has the title and the credits of the sounds in it. An Opus file is about nine times smaller; it is offered when your browser can make one. The sound is as loud as it can be without being cut off.

## Working together

- On **Details**, the owner chooses **Invite…** and gives an e-mail address and a role: an editor writes, a viewer looks and listens. The owner's own address must be confirmed.
- Two people can write at once, each in a track of their own. A track belongs to whoever starts to write in it, until they stop for a while. Its name stands on the track.
- To write in a track that somebody else has, choose **Ask for it**. They can hand it over or keep it; without an answer it is yours after half a minute.

**Share link**, also on Details, makes a link with which anybody can play the song, without an account. The link is shown once. **Stop sharing** ends it.

## Effects

The button with the sliders, beside a track's instrument, opens its effects. It is blue when the track has any.

- **Equalizer:** more or less of the low, the middle and the high tones.
- **Compressor:** makes loud moments softer, so that the track is more even. **Follows the level of** another track makes room for that one, for example the bass for the bass drum. There are two kinds. **Precise** does exactly what its numbers say. **Warm** works as an old one
  with tubes: one slider for how hard it presses, and it makes the track louder.
- **Distortion:** from a little rough to an electric guitar at full drive. **Keeps low tones out** keeps a bass or a chord clear. Turn **Level afterwards** down when it gets too loud.
- **Chorus:** as if several players play the same. **Phaser:** a sound that turns slowly.
- **Reverb** and **Delay:** how much of the track goes into the song's reverb and its echoes. All tracks share these two; how they sound is under **For the whole song**. The reverb is a **Room** or a **Hall**, which is bigger and livelier. The delay is **Clean**, or on **Tape**:
  then each echo is warmer than the one before, and you choose how bright and how unsteady the tape is.

The equalizer and the two at the bottom follow while you drag a slider; the others change when you let it go.

Everybody who opens the song hears them, and so does an exported sound file.

## The sound of a synth

A track with a synth, such as **Saw lead** or a synth bass, has a button with a sound wave. It opens the sound itself, and is blue once you changed it.

**Way of making the sound** is a choice of twenty. The first, **Oscillators and a filter**, is what our own instruments use:

- **Oscillators** make the tone. Two that are a little out of tune with each other sound fuller.
- **Volume over time** says how a note begins and dies away, and **Filter** how dull or bright it is. The filter can open and close during a note.
- **Movement** adds vibrato, a filter that moves slowly, or frequency modulation.

The other nineteen are models, each with a line that says what it is: for example two sines, vowels, a swarm, a plucked string, bars and bells, and two each of bass drum, snare drum and hi-hat.

- Three sliders make the sound, and are named after what they do in that model.
- **Start of a note** lets a note begin somewhere else, and come back within the time you set. A **Pitch** that starts high gives a zap or a drum.
- **Volume over time** is the same as with oscillators. A string, bells and drums also die away by themselves. **Stays bright when softer** at 0% makes a sound duller as it gets softer.

In both:

- **Listen** plays one note. While the song plays, you hear a change as you drag.

**Original sound** brings the instrument's own sound back, and so does choosing another instrument.

## Your own recordings

The microphone button in the editor opens **Own audio**.

- **Record from bar…** plays the song from the bar of the cursor while you sing or play, after a bar of clicks if you like. Use headphones, or the song is recorded too. **Stop and keep** ends it. Listen to it, give it a name, and put it in the song.
- **Measure** once on each device. A recording always comes in a little later than you sing; Mintbeats plays clicks through your speakers, hears how much later, and moves every recording back by that.
- **From a file** adds a sound file of at most ten minutes.
- For each recording you say why you may use it.
- In the arrangement a recording is a green clip with its wave. You move, split, copy and shorten it like other clips, and set its volume.
- **Instrument**, in the list of recordings, makes a track that plays the recording with notes. Say which note it sounds like, so that it is in tune.
- **Make notes**, in the same list, writes down the notes of a sound file on a new track. It is not there for what you recorded with the microphone. It works best with one instrument or one voice; from a full song you get a rough start. A song of a few minutes takes about a minute, longer on a phone. The first time, your browser downloads about 10 MB for it.
  - Move the slider to **More notes** or **Fewer mistakes**.
  - Did you record it with a computer's microphone? Windows makes speech clearer and spoils music by that. Switch it off first: **Sound > Recording**, the microphone's **Properties**, **Advanced**, **Enable audio enhancements**. Put the microphone close to the instrument.
  - Correct the tempo, and the second at which a bar begins, when the guess is wrong. Half or twice the right tempo is the most common mistake.
  - A song without notes also gets the key of the recording, and three beats in a bar when the recording clearly has those. Change them under **Bars…** when they are wrong.
  - Tick **Give the song this tempo from here on** to hear the recording and the notes together. Without it, the notes follow the tempo of the song.
- **Delete** is there for a recording that the song and its versions no longer play.
- Recordings count for the song's owner: 200 MB, apart from the songs. An hour of one voice is about 45 MB.

Recording needs a recent Chrome, Edge or Firefox. Every browser plays recordings.

## Versions

**Versions…** in the editor keeps the song as it is now, under a name. You can go back to a version later; **Undo** takes that back. Only people who may write in the song can keep, use or delete versions.

## The gallery

The gallery is there when whoever runs Mintbeats has opened it.

- **Publish…** in the editor, for the song's owner, asks for a title, the name you want to be known by, where the music comes from and what others may do with it. What is published is the song as it is then. When
  you change the song later, publish it again.
- Anybody can search the gallery and play a song. With an account you can like it, or choose **Remix** for a copy of your own that names the original.
- **Withdraw** takes your song out of the gallery. You keep the song, and remixes that exist stay.
- **Report** is for a song that should not be there, for example because it is somebody else's music. You don't need an account. A moderator looks at it.
- When a moderator removes your song, its page tells you why, and you can object there.

## Asking for an instrument

Is there an instrument you miss? **Ask for an instrument** in the menu lists what others asked for. Vote with ▲ for what you
would like to have too, or press **New** and say which instrument it is, what it is for, and where a free recording of it can be
found if you know one. The requests with the most votes are on top. The moderators mark each one as added or refused, with an
answer. An instrument that is added is there for everybody.

You can change or delete your own request until it is decided. Nobody but the moderators sees who asked.

## The sounds

The instruments are recorded by many people, who are named on the **Credits** page and, for the instruments in a song, below the song on its play page and in the export.
