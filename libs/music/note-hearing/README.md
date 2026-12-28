# @mintplayer/music-note-hearing

What a program needs around a network that hears notes, written once in Polyglot (`MintPlayer.NoteHearing/pg`) for .NET and the browser, and the
training of such a network. Why and how well: docs/mintbeats_PRD.md, S22.

| Where | What it is |
| --- | --- |
| `MintPlayer.NoteHearing/pg/front.pg` | `Front`: the picture of two seconds of sound that the network looks at |
| `MintPlayer.NoteHearing/pg/notes.pg` | `Windows`, `NoteFinder` and `Score`: a recording in windows, its notes, and how many of them are right |
| `MintPlayer.NoteHearing.Training` | The network, the mixer of its practice music, and the program that trains it on the graphics card, with MintPlayer.AI |
| `tools/practice-music.mjs` | Makes the practice music: it makes up songs and plays them on the engine and the instruments of Mintbeats |
| `fixtures`, the other `tools` | What the C# and the TypeScript are compared with, and what writes that |

`Front` is not the picture of `levels.ts` in `@mintplayer/music-transcribe`, which is for Basic Pitch: this one measures against the loudest tone, Basic Pitch between the softest and
the loudest. A network must get the picture that it was trained with.

After a change in `MintPlayer.NoteHearing/pg`, run `npx nx run @mintplayer/music-note-hearing:generate`.

## Training

```powershell
# Practice music: clips 0 to 99, in a folder of your choice. It plays the built instrument bank.
node libs/music/note-hearing/tools/practice-music.mjs <folder of the built bank> <folder for the clips> 0 100

# data/notes holds clips.json (see NoteClips.cs) and basic-pitch.bin; the same command continues a stopped run
dotnet run -c Release --project libs/music/note-hearing/MintPlayer.NoteHearing.Training -- train --data data/notes --steps 25000
dotnet run -c Release --project libs/music/note-hearing/MintPlayer.NoteHearing.Training -- bench   # time and memory of a step
```

The practice music is not in the repository, and neither is `data/notes`.

The training saves `notenet.onnx`. To bring a new network into Mintbeats, put it together with Basic Pitch, and choose the settings of
`STRICTNESS` in `libs/music/transcribe/src/notes.ts` again:

```powershell
python libs/music/transcribe/tools/networks.py libs/music/transcribe/tools/basic-pitch.bin data/notes/notenet.onnx libs/music/transcribe/assets
```
