namespace MintPlayer.GuitarPro;

/// <summary>What a Guitar Pro file says, whatever its version.</summary>
public sealed record GuitarProDocument
{
    /// <summary>The version that the file names, such as <c>8.1.5</c> or <c>FICHIER GUITAR PRO v5.10</c>.</summary>
    public required string Version { get; init; }

    public required string Title { get; init; }

    public required string Artist { get; init; }

    /// <summary>Who wrote the words.</summary>
    public required string Words { get; init; }

    /// <summary>Who wrote the music.</summary>
    public required string Music { get; init; }

    public required string Copyright { get; init; }

    public required IReadOnlyList<GuitarProMasterBar> Bars { get; init; }

    public required IReadOnlyList<GuitarProTrack> Tracks { get; init; }
}

/// <summary>What a bar is for all tracks.</summary>
public sealed record GuitarProMasterBar
{
    /// <summary>The upper number of the meter.</summary>
    public required int Beats { get; init; }

    /// <summary>The lower number of the meter.</summary>
    public required int Unit { get; init; }

    /// <summary>The key: sharps above zero, flats below.</summary>
    public required int Fifths { get; init; }

    public required bool IsMinor { get; init; }

    public required bool RepeatStart { get; init; }

    /// <summary>How often the repeat that ends here is played; 0 when none ends.</summary>
    public required int RepeatEnd { get; init; }

    /// <summary>The passes of the ending that this bar is in.</summary>
    public required IReadOnlyList<int> Endings { get; init; }

    /// <summary>A coda, a segno, or a jump to one.</summary>
    public required bool HasJump { get; init; }

    public required string Section { get; init; }

    public required bool IsSwung { get; init; }

    public required IReadOnlyList<GuitarProTempo> Tempos { get; init; }
}

/// <param name="Position">Where in its bar, from 0 to 1.</param>
/// <param name="Bpm">Quarters in a minute.</param>
public sealed record GuitarProTempo(double Position, double Bpm);

public sealed record GuitarProTrack
{
    public required string Name { get; init; }

    public required bool IsDrums { get; init; }

    /// <summary>The instrument in General MIDI, from 0.</summary>
    public required int Program { get; init; }

    /// <summary>The kind of instrument, such as <c>steelGuitar</c>; empty before version 7.</summary>
    public required string Instrument { get; init; }

    /// <summary>From what is written to what sounds, in semitones.</summary>
    public required int Transpose { get; init; }

    /// <summary>From 0 to 1; null when the reader doesn't know it.</summary>
    public required double? Volume { get; init; }

    /// <summary>From -1 (left) to 1 (right); null when the reader doesn't know it.</summary>
    public required double? Pan { get; init; }

    /// <summary>Words that Guitar Pro has not put on the notes yet, a line for each verse.</summary>
    public required IReadOnlyList<string> LooseWords { get; init; }

    public required IReadOnlyList<GuitarProStaff> Staves { get; init; }
}

public sealed record GuitarProStaff
{
    /// <summary>The MIDI keys of the open strings without the capo, from the lowest string to the highest. Empty for drums.</summary>
    public required IReadOnlyList<int> Tuning { get; init; }

    public required int Capo { get; init; }

    /// <summary>One for each bar of the document.</summary>
    public required IReadOnlyList<GuitarProBar> Bars { get; init; }
}

public sealed record GuitarProBar
{
    /// <summary><c>treble</c>, <c>bass</c>, <c>alto</c>, <c>tenor</c> or <c>percussion</c>; empty before version 7.</summary>
    public required string Clef { get; init; }

    /// <summary>1 for "as the bar before", 2 for "as the two bars before", 0 for neither.</summary>
    public required int SameAs { get; init; }

    public required IReadOnlyList<GuitarProVoice> Voices { get; init; }
}

public sealed record GuitarProVoice(IReadOnlyList<GuitarProBeat> Beats);

/// <summary>What is struck at one moment, or a rest.</summary>
public sealed record GuitarProBeat
{
    /// <summary>1 is a whole note, 4 a quarter.</summary>
    public required int Value { get; init; }

    public required int Dots { get; init; }

    /// <summary>In a tuplet, how many are played in the time of <see cref="Normal"/>; otherwise 1.</summary>
    public required int Actual { get; init; }

    public required int Normal { get; init; }

    /// <summary>Grace notes take no time of the bar.</summary>
    public required bool IsGrace { get; init; }

    /// <summary>From 1 to 127.</summary>
    public required int Velocity { get; init; }

    /// <summary>A line for each verse. A syllable that goes on in the next beat ends with a hyphen.</summary>
    public required IReadOnlyList<string> Words { get; init; }

    /// <summary>None for a rest.</summary>
    public required IReadOnlyList<GuitarProNote> Notes { get; init; }

    /// <summary>What else is written here: articulation, ornament, dynamic, whammy, text, chord, program, mix.</summary>
    public required IReadOnlyList<string> Marks { get; init; }
}

public sealed record GuitarProNote
{
    /// <summary>The MIDI key that sounds, with the capo; for drums the General MIDI drum.</summary>
    public required int Midi { get; init; }

    /// <summary>From 1, the highest string; 0 for none.</summary>
    public required int String { get; init; }

    /// <summary>From the capo.</summary>
    public required int Fret { get; init; }

    /// <summary>Tied to the next note of its key.</summary>
    public required bool IsTied { get; init; }

    /// <summary>A hammer-on or a pull-off to the next note on its string.</summary>
    public required bool IsHammered { get; init; }

    public required GuitarProSlides Slides { get; init; }

    /// <summary>In order of time; empty without a bend.</summary>
    public required IReadOnlyList<GuitarProBendPoint> Bend { get; init; }

    public required GuitarProVibrato Vibrato { get; init; }

    public required bool IsPalmMuted { get; init; }

    /// <summary>Struck on a string that is held so that no pitch is heard.</summary>
    public required bool IsDead { get; init; }

    public required bool IsGhost { get; init; }

    public required bool IsLetRing { get; init; }

    public required bool IsHarmonic { get; init; }

    public required bool IsTapped { get; init; }

    public required bool IsAccented { get; init; }

    /// <summary>A trill, or tremolo picking.</summary>
    public required bool HasOrnament { get; init; }
}

/// <param name="At">The part of the note that has passed, from 0 to 1.</param>
/// <param name="Semitones">How far the string is bent.</param>
public sealed record GuitarProBendPoint(double At, double Semitones);

[Flags]
public enum GuitarProSlides
{
    None = 0,
    /// <summary>To the next note, which is struck.</summary>
    Shift = 1,
    /// <summary>To the next note, which isn't struck.</summary>
    Legato = 2,
    OutDown = 4,
    OutUp = 8,
    InFromBelow = 16,
    InFromAbove = 32,
    /// <summary>The scrape of a pick along the string, down.</summary>
    PickDown = 64,
    /// <summary>The scrape of a pick along the string, up.</summary>
    PickUp = 128,
}

public enum GuitarProVibrato
{
    None = 0,
    Slight = 1,
    Wide = 2,
}
