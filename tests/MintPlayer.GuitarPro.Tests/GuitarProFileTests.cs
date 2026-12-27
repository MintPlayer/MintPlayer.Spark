using System.IO.Compression;
using System.Text;
using MintPlayer.GuitarPro;

namespace MintPlayer.GuitarPro.Tests;

/// <summary>
/// The C# build of the reader, through the package's public API. The versions one by one are tested on the TypeScript build
/// (<c>libs/music/guitarpro/src/read.test.ts</c>).
/// </summary>
public class GuitarProFileTests
{
    private static byte[] FileOf(string name) => File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "test-files", name + ".gp5"));

    private static List<GuitarProNote> NotesOf(GuitarProDocument document, int track = 0)
        => [.. document.Tracks[track].Staves[0].Bars.SelectMany(bar => bar.Voices).SelectMany(voice => voice.Beats).SelectMany(beat => beat.Notes)];

    /// <summary>The smallest file of version 8: one bar with a quarter on the fifth fret of the lowest string, in a compressed archive.</summary>
    private static byte[] Gp8(string score)
    {
        using var stream = new MemoryStream();
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Create, leaveOpen: true))
        {
            using var writer = archive.CreateEntry("Content/score.gpif").Open();
            writer.Write(Encoding.UTF8.GetBytes(score));
        }
        return stream.ToArray();
    }

    private const string Score = """
        <?xml version="1.0" encoding="utf-8"?>
        <GPIF>
          <GPVersion>8.1.5</GPVersion>
          <Score><Title><![CDATA[Été & moi]]></Title><Music>Me</Music></Score>
          <MasterTrack><Tracks>0</Tracks></MasterTrack>
          <Tracks><Track id="0"><Name>Guitar</Name>
            <Staves><Staff><Properties>
              <Property name="CapoFret"><Fret>2</Fret></Property>
              <Property name="Tuning"><Pitches>40 45 50 55 59 64</Pitches></Property>
            </Properties></Staff></Staves>
          </Track></Tracks>
          <MasterBars><MasterBar><Time>3/4</Time><Bars>0</Bars></MasterBar></MasterBars>
          <Bars><Bar id="0"><Clef>G2</Clef><Voices>0 -1 -1 -1</Voices></Bar></Bars>
          <Voices><Voice id="0"><Beats>0</Beats></Voice></Voices>
          <Beats><Beat id="0"><Dynamic>FF</Dynamic><Rhythm ref="0" /><Notes>0</Notes></Beat></Beats>
          <Notes><Note id="0"><Properties>
            <Property name="Fret"><Fret>5</Fret></Property>
            <Property name="String"><String>0</String></Property>
            <Property name="PalmMuted"><Enable /></Property>
          </Properties></Note></Notes>
          <Rhythms><Rhythm id="0"><NoteValue>Quarter</NoteValue></Rhythm></Rhythms>
        </GPIF>
        """;

    [Fact]
    public void Read_tells_the_tuning_the_strings_and_the_frets_of_version_8()
    {
        var document = GuitarProFile.Read(Gp8(Score));

        document.Version.Should().Be("8.1.5");
        document.Title.Should().Be("Été & moi");
        document.Bars.Count.Should().Be(1);
        document.Bars[0].Beats.Should().Be(3);
        var staff = document.Tracks[0].Staves[0];
        staff.Capo.Should().Be(2);
        staff.Tuning.Count.Should().Be(6);
        var note = NotesOf(document)[0];
        note.String.Should().Be(6);
        note.Fret.Should().Be(5);
        note.Midi.Should().Be(47);
        note.IsPalmMuted.Should().Be(true);
        staff.Bars[0].Voices[0].Beats[0].Velocity.Should().Be(112);
    }

    [Fact]
    public void Read_tells_how_the_notes_of_version_5_are_played()
    {
        var notes = NotesOf(GuitarProFile.Read(FileOf("techniques")));

        notes.Count.Should().Be(17);
        notes.Count(note => note.IsDead).Should().Be(3);
        notes.Any(note => note.Slides.HasFlag(GuitarProSlides.PickUp)).Should().Be(true);
        notes.Any(note => note.IsPalmMuted).Should().Be(false);
    }

    [Fact]
    public void Read_gives_the_line_of_a_bend()
    {
        var bend = NotesOf(GuitarProFile.Read(FileOf("bends")))[0].Bend;

        bend[0].Should().Be(new GuitarProBendPoint(0, 0));
        bend[^1].Semitones.Should().Be(2);
    }

    [Fact]
    public void Read_puts_the_words_on_the_beats()
    {
        var beats = GuitarProFile.Read(FileOf("words")).Tracks[0].Staves[0].Bars.SelectMany(bar => bar.Voices).SelectMany(voice => voice.Beats);

        beats.Any(beat => beat.Words.Contains("lé")).Should().Be(true);
    }

    [Fact]
    public void Read_gives_drums_their_key_and_no_string()
    {
        var document = GuitarProFile.Read(FileOf("drums"));

        document.Tracks[0].IsDrums.Should().Be(false);
        document.Tracks[1].IsDrums.Should().Be(true);
        var notes = NotesOf(document, track: 1);
        notes.Count.Should().Be(11);
        notes.All(note => note.String == 0 && note.Midi is >= 27 and <= 87).Should().Be(true);
    }

    [Fact]
    public void Read_refuses_what_is_no_whole_file()
    {
        ReasonOf(Encoding.UTF8.GetBytes("X:1\nK:C\nCDEF|")).Should().Be(GuitarProError.Unsupported);
        ReasonOf(FileOf("bends")[..^200]).Should().Be(GuitarProError.Truncated);
        ReasonOf(Gp8("<GPIF><a></GPIF>")).Should().Be(GuitarProError.Invalid);
        // An entity of its own could make a small file a huge one.
        ReasonOf(Gp8("<!DOCTYPE GPIF [<!ENTITY a 'aaaa'>]><GPIF>&a;</GPIF>")).Should().Be(GuitarProError.Invalid);
    }

    private static GuitarProError ReasonOf(byte[] file)
    {
        try
        {
            GuitarProFile.Read(file);
        }
        catch (GuitarProException exception)
        {
            return exception.Reason;
        }
        throw new InvalidOperationException("The file was read.");
    }
}
