using System.Text.Json;

namespace MintPlayer.NoteHearing.Tests;

/// <summary>
/// The sound front end, the note finder and the score against what they replace: the Python that trained the first network,
/// and the TypeScript of the app. The fixtures, and the scripts that write them, are in libs/music/note-hearing.
/// </summary>
public class NoteHearingTests
{
    private static string Fixtures => Path.Combine(AppContext.BaseDirectory, "Fixtures");
    private static JsonElement Golden(string name) => JsonDocument.Parse(File.ReadAllText(Path.Combine(Fixtures, name))).RootElement;
    private static float[] Numbers(int count, Func<double, double> value) => Enumerable.Range(0, count).Select(i => (float)value(i)).ToArray();

    /// <summary>Filters with the shape of the real ones.</summary>
    internal static float[] Filters()
    {
        static double Hann(int i) => 0.5 - 0.5 * Math.Cos(2 * Math.PI * (i / 36) / 256);
        static double Turn(int i) => 2 * Math.PI * (i / 36) * (0.12 + 0.0065 * (i % 36));
        return [.. Numbers(256 * 36, i => Hann((int)i) * Math.Cos(Turn((int)i))), .. Numbers(256 * 36, i => Hann((int)i) * Math.Sin(Turn((int)i))),
            .. Numbers(256, i => 0.5 * Math.Sin(Math.PI * (i - 127.5) / 2) / (Math.PI * (i - 127.5) / 2) * (0.5 + 0.5 * Math.Cos(Math.PI * (i - 127.5) / 128))),
            .. Numbers(309, i => 0.05 + 0.001 * i)];
    }

    [Theory]
    [InlineData("plain")]
    [InlineData("tilted")]
    public void The_picture_of_a_sound_matches_PyTorch(string name)
    {
        var sound = Numbers(SoundPicture.Window, t => 0.4 * Math.Sin(t * 0.0627) + 0.2 * Math.Sin(t * 0.2071 + 1) * Math.Exp(-t / 9000) + 0.05 * Math.Sin(t * 1.37) + 0.01 * Math.Sin(t * t * 0.00003));
        var picture = new float[SoundPicture.Size];
        new SoundPicture(Filters()).Draw(sound, name == "tilted" ? Numbers(309, i => 6 * Math.Sin(i * 0.05)) : [], picture);
        var golden = Golden("sound_picture_golden.json");
        int step = golden.GetProperty("step").GetInt32(), at = 0;
        foreach (var expected in golden.GetProperty(name).EnumerateArray())
        {
            Math.Abs(expected.GetSingle() - picture[at]).Should().BeLessThan(2e-3f, $"number {at} is {picture[at]} instead of {expected}");
            at += step;
        }
        at.Should().Be((picture.Length + step - 1) / step * step);
    }

    private static (float[] Notes, float[] Onsets) Answers(int frames, long seed)
    {
        long state = seed;
        double Next() => (state = state * 16807 % 2147483647) / 2147483647.0;
        float[] notes = new float[frames * 88], onsets = new float[frames * 88];
        for (int i = 0; i < notes.Length; i++) (notes[i], onsets[i]) = ((float)(Next() * 0.3), (float)(Next() * 0.2));
        for (int n = 0; n < frames; n++)
        {
            int k = (int)(Next() * 88), from = (int)(Next() * frames), length = 3 + (int)(Next() * 40);
            double level = 0.4 + Next() * 0.6, clear = Next();
            for (int f = from; f < Math.Min(frames, from + length); f++) notes[f * 88 + k] = (float)Math.Max(notes[f * 88 + k], level * (1 - (f - from) / (2.0 * length)));
            if (clear >= 0.7) continue;
            onsets[from * 88 + k] = (float)level;
            if (from + 1 < frames) onsets[(from + 1) * 88 + k] = (float)(level * 0.8);
        }
        return (notes, onsets);
    }

    [Fact]
    public void Notes_and_scores_match_the_app()
    {
        foreach (var c in Golden("notes_golden.json").EnumerateArray())
        {
            int frames = c.GetProperty("frames").GetInt32();
            var (sounding, beginning) = Answers(frames, c.GetProperty("seed").GetInt64());
            var found = Recording.Notes(sounding, beginning, frames, new(c.GetProperty("onset").GetDouble(), c.GetProperty("frame").GetDouble(), c.GetProperty("shortest").GetInt32()));
            var expected = c.GetProperty("notes").EnumerateArray().Select(n => new Note(n[0].GetDouble(), n[1].GetDouble(), n[2].GetDouble(), n[3].GetDouble())).ToArray();
            found.Count.Should().Be(expected.Length);
            foreach (var (e, a) in expected.Zip(found))
            {
                (a.Key, a.Start, a.End).Should().Be((e.Key, e.Start, e.End));
                Math.Abs(a.Level - e.Level).Should().BeLessThan(1e-9);
            }

            var truth = c.GetProperty("truth").EnumerateArray().Select(n => new Note(n[0].GetDouble(), n[1].GetDouble(), 0, 1)).ToArray();
            foreach (var (tolerance, hits) in new[] { 0.05, 0.1 }.Zip(c.GetProperty("hits").EnumerateArray().Select(h => h.GetInt32())))
            {
                var score = new NoteScore();
                score.Add(truth, found, tolerance);
                Math.Abs(score.F - 200.0 * hits / (truth.Length + found.Count)).Should().BeLessThan(1e-9);
                Math.Abs(score.Found - 100.0 * hits / truth.Length).Should().BeLessThan(1e-9);
                Math.Abs(score.Precise - 100.0 * hits / found.Count).Should().BeLessThan(1e-9);
            }

            Note[] twice = [.. found, .. found.Select((n, i) => n with { Start = n.Start + i % 3 * 0.04 })];
            NoteScore.Once(twice).Select(n => (n.Key, n.Start)).SequenceEqual(c.GetProperty("once").EnumerateArray().Select(n => (n[0].GetDouble(), n[1].GetDouble()))).Should().Be(true);
        }
    }

    [Fact]
    public void Windows_cover_a_recording_without_gaps()
    {
        const int samples = 100_000;
        var sound = Numbers(samples, i => i + 1);
        Recording.WindowsIn(samples).Should().Be(3);
        var window = new float[SoundPicture.Window];
        for (int w = 0; w < 3; w++)
        {
            Recording.CopyWindow(sound, w, window);
            int start = w * (SoundPicture.Window - 2 * Recording.Edge * SoundPicture.Hop) - Recording.Edge * SoundPicture.Hop;
            for (int i = 0; i < window.Length; i += 501) window[i].Should().Be(start + i >= 0 && start + i < samples ? start + i + 1 : 0f);
        }
        (Recording.FramesIn(samples) * 256 is > samples - 500 and < samples + 1500).Should().Be(true);
    }

    [Fact]
    public void Wrong_sizes_are_refused()
    {
        ((Action)(() => new SoundPicture(new float[10]))).Should().Throw<ArgumentException>();
        var picture = new SoundPicture(Filters());
        ((Action)(() => picture.Draw(new float[5], [], new float[SoundPicture.Size]))).Should().Throw<ArgumentException>();
        ((Action)(() => picture.Draw(new float[SoundPicture.Window], new float[3], new float[SoundPicture.Size]))).Should().Throw<ArgumentException>();
        ((Action)(() => picture.Draw(new float[SoundPicture.Window], [], new float[3]))).Should().Throw<ArgumentException>();
    }
}
