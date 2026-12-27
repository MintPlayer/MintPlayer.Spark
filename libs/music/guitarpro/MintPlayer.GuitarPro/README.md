# MintPlayer.GuitarPro

Reads Guitar Pro files, in managed code without dependencies: `.gp` (versions 7 and 8), `.gp5`, `.gp4` and `.gp3`. The version is told by what is in the
file, not by its name.

```csharp
using MintPlayer.GuitarPro;

GuitarProDocument song = GuitarProFile.Read(File.ReadAllBytes("song.gp5"));

foreach (var track in song.Tracks)
    Console.WriteLine($"{track.Name}: {track.Staves[0].Bars.Sum(bar => bar.Voices.Sum(voice => voice.Beats.Count))} beats");
```

The document has the bars with their meters, keys, tempos and repeats, and for each track its tuning, capo, instrument, beats and notes. A note says its key,
string and fret, and how it is played: ties, hammer-ons, slides, bends, vibrato, palm muting, dead and ghost notes.

- A file that can't be read gives a `GuitarProException`, whose `Reason` says why. Broken and hostile files do too: sizes have limits, and nothing is trusted.
- It doesn't write files, and doesn't read `.gpx` (version 6) or versions 1 and 2.
- Chord diagrams, sounds and page settings are skipped. What is written at a beat without being kept is named in its `Marks`.
- The reader is our own, written from a description of the format and from files that Guitar Pro 8 saved. `NOTICE.md` names the description.

Guitar Pro is a trademark of Arobas Music, which has nothing to do with this package.

It was made for [Mintbeats](https://mintbeats.mintplayer.com), the music studio in
[MintPlayer.Spark](https://github.com/MintPlayer/MintPlayer.Spark), which runs the same reader as TypeScript in the browser.
