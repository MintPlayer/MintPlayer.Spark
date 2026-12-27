using MintPlayer.GuitarPro.Core;

namespace MintPlayer.GuitarPro;

/// <summary>
/// Reads Guitar Pro files. The reader lives once, in <c>pg/*.pg</c>, and is transpiled to C# at build time and to TypeScript for the browser.
/// </summary>
public static class GuitarProFile
{
    /// <summary>What a <c>.gp</c>, <c>.gp5</c>, <c>.gp4</c> or <c>.gp3</c> file says. The version is told by the content.</summary>
    /// <exception cref="GuitarProException">The file can't be read; its reason says why.</exception>
    public static GuitarProDocument Read(ReadOnlySpan<byte> file)
    {
        try
        {
            return DocumentOf(ReaderModule.readGuitarPro(file.ToArray()));
        }
        catch (Exception exception) when (exception is not OutOfMemoryException)
        {
            throw new GuitarProException(ReasonOf(exception.Message), exception);
        }
    }

    // The messages of the reader's errors are codes (pg/limits.pg). Whatever else goes wrong comes from a file that says something impossible.
    private static GuitarProError ReasonOf(string code) => code switch
    {
        "truncated" => GuitarProError.Truncated,
        "unsupported" => GuitarProError.Unsupported,
        _ when code.StartsWith("limit:", StringComparison.Ordinal) => GuitarProError.TooLarge,
        _ => GuitarProError.Invalid,
    };

    private static GuitarProDocument DocumentOf(GpDocument document) => new()
    {
        Version = document.version,
        Title = document.title,
        Artist = document.artist,
        Words = document.words,
        Music = document.music,
        Copyright = document.copyright,
        Bars = [.. document.bars.Select(BarOf)],
        Tracks = [.. document.tracks.Select(TrackOf)],
    };

    private static GuitarProMasterBar BarOf(GpMasterBar bar) => new()
    {
        Beats = bar.beats,
        Unit = bar.unit,
        Fifths = bar.fifths,
        IsMinor = bar.isMinor,
        RepeatStart = bar.repeatStart,
        RepeatEnd = bar.repeatEnd,
        Endings = bar.endings,
        HasJump = bar.hasJump,
        Section = bar.section,
        IsSwung = bar.isSwung,
        Tempos = [.. bar.tempos.Select(tempo => new GuitarProTempo(tempo.position, tempo.bpm))],
    };

    private static GuitarProTrack TrackOf(GpTrack track) => new()
    {
        Name = track.name,
        IsDrums = track.isDrums,
        Program = track.program,
        Instrument = track.instrument,
        Transpose = track.transpose,
        Volume = track.hasMix ? track.volume : null,
        Pan = track.hasMix ? track.pan : null,
        LooseWords = track.looseWords,
        Staves = [.. track.staves.Select(staff => new GuitarProStaff
        {
            Tuning = staff.tuning,
            Capo = staff.capo,
            Bars = [.. staff.bars.Select(bar => new GuitarProBar
            {
                Clef = bar.clef,
                SameAs = bar.sameAs,
                Voices = [.. bar.voices.Select(voice => new GuitarProVoice([.. voice.beats.Select(BeatOf)]))],
            })],
        })],
    };

    private static GuitarProBeat BeatOf(GpBeat beat) => new()
    {
        Value = beat.value,
        Dots = beat.dots,
        Actual = beat.actual,
        Normal = beat.normal,
        IsGrace = beat.isGrace,
        Velocity = beat.velocity,
        Words = beat.words,
        Marks = beat.marks,
        Notes = [.. beat.notes.Select(NoteOf)],
    };

    private static GuitarProNote NoteOf(GpNote note) => new()
    {
        Midi = note.midi,
        String = note.@string,
        Fret = note.fret,
        IsTied = note.isTied,
        IsHammered = note.isHammered,
        Slides = (GuitarProSlides)note.slides,
        Bend = [.. note.bend.Select(point => new GuitarProBendPoint(point.at, point.semitones))],
        Vibrato = (GuitarProVibrato)note.vibrato,
        IsPalmMuted = note.isPalmMuted,
        IsDead = note.isDead,
        IsGhost = note.isGhost,
        IsLetRing = note.isLetRing,
        IsHarmonic = note.isHarmonic,
        IsTapped = note.isTapped,
        IsAccented = note.isAccented,
        HasOrnament = note.hasOrnament,
    };
}
