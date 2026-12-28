# @mintplayer/music-note-hearing

What a program needs around a network that hears notes, written once in Polyglot (`MintPlayer.NoteHearing/pg`) for .NET and the browser, and the
training of such a network. Why and how well: docs/mintbeats_PRD.md, S22.

| Where | What it is |
| --- | --- |
| `MintPlayer.NoteHearing/pg/front.pg` | `Front`: the picture of two seconds of sound that the network looks at |
| `MintPlayer.NoteHearing/pg/notes.pg` | `Windows`, `NoteFinder` and `Score`: a recording in windows, its notes, and how many of them are right |
| `MintPlayer.NoteHearing.Training` | The network, the mixer of its practice music, and the program that trains it on the graphics card, with MintPlayer.AI |
| `fixtures`, `tools` | What the C# and the TypeScript are compared with, and what writes that |

`Front` is not the front of `net.ts` in `@mintplayer/music-transcribe`: this one measures against the loudest tone, Basic Pitch between the softest and
the loudest. A network must get the picture that it was trained with.

After a change in `MintPlayer.NoteHearing/pg`, run `npx nx run @mintplayer/music-note-hearing:generate`.

## Training

```powershell
# data/notes holds clips.json (see NoteClips.cs) and basic-pitch.bin; the same command continues a stopped run
dotnet run -c Release --project libs/music/note-hearing/MintPlayer.NoteHearing.Training -- train --data data/notes --steps 25000
dotnet run -c Release --project libs/music/note-hearing/MintPlayer.NoteHearing.Training -- bench   # time and memory of a step
```

The practice music is not in the repository, and neither is `data/notes`.
