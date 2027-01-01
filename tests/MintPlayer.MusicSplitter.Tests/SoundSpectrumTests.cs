using System.Text.Json;

namespace MintPlayer.MusicSplitter.Tests;

/// <summary>
/// The pictures of a sound against PyTorch, and the way back to sound. The fixture and the script that writes it are in
/// libs/music/splitter; the TypeScript is tested with the same numbers.
/// </summary>
public class SoundSpectrumTests
{
    private static readonly JsonElement Golden = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "spectrum_golden.json"))).RootElement;

    private static float[] Left(int count) => [.. Enumerable.Range(0, count).Select(t => (float)(0.4 * Math.Sin(t * 0.0627) + 0.2 * Math.Sin(t * 0.2071 + 1) * Math.Exp(-t / 90000.0) + 0.01 * Math.Sin((double)t * t * 0.000003)))];
    private static float[] Right(int count) => [.. Enumerable.Range(0, count).Select(t => (float)(0.3 * Math.Sin(t * 0.0313 + 2) + 0.05 * Math.Sin(t * 1.37) + 0.02))];

    [Fact]
    public void The_pictures_of_a_sound_match_PyTorch()
    {
        int samples = Golden.GetProperty("samples").GetInt32(), step = Golden.GetProperty("step").GetInt32();
        float[] mix = new float[SoundSpectrum.MixSize], loudness = new float[SoundSpectrum.LoudnessSize];
        new SoundSpectrum().Draw(Left(samples), Right(samples), Golden.GetProperty("firstFrame").GetInt32(), mix);
        SoundSpectrum.Loudness(mix, loudness);
        Compare("mix", mix, 1e-5);
        Compare("loudness", loudness, 1e-4);

        void Compare(string name, float[] drawn, double tolerance)
        {
            int at = 0;
            foreach (var expected in Golden.GetProperty(name).EnumerateArray())
            {
                Math.Abs(expected.GetDouble() - drawn[at]).Should().BeLessThan(tolerance, $"number {at} of {name} is {drawn[at]} instead of {expected}");
                at += step;
            }
            at.Should().Be((drawn.Length + step - 1) / step * step);
        }
    }

    [Theory]
    [InlineData(1)]
    [InlineData(5_000)]
    [InlineData(230_000)]
    public void All_windows_of_a_recording_give_the_same_sound_again(int samples)
    {
        float[] left = Left(samples), right = Right(samples), mix = new float[SoundSpectrum.MixSize];
        List<double> toLeft = [.. new double[samples]], toRight = [.. new double[samples]];
        var spectrum = new SoundSpectrum();
        for (int w = 0; w < SplitWindows.Count(samples); w++)
        {
            int first = SplitWindows.FirstFrame(w);
            spectrum.Draw(left, right, first, mix);
            spectrum.AddSound(mix, SplitWindows.Edge, SplitWindows.Edge + SplitWindows.Kept, first, toLeft, toRight);
        }
        // The highest tone is left out, so it is not exact.
        left.Zip(toLeft, (a, b) => Math.Abs(a - b)).Max().Should().BeLessThan(1e-3);
        right.Zip(toRight, (a, b) => Math.Abs(a - b)).Max().Should().BeLessThan(1e-3);
    }
}
