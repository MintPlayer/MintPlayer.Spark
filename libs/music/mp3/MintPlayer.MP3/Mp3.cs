using MintPlayer.MP3.Core;

namespace MintPlayer.MP3;

/// <summary>
/// Writes MP3 files: MPEG-1 Layer III, joint stereo, the same bit rate throughout. The encoder lives once, in <c>pg/*.pg</c>, and is transpiled to
/// C# at build time and to TypeScript for the browser.
/// </summary>
public static class Mp3
{
    /// <summary>The sample rates that MPEG-1 Layer III has, in Hz.</summary>
    public static IReadOnlyList<int> SampleRates { get; } = [32000, 44100, 48000];

    /// <summary>The bit rates that MPEG-1 Layer III has, in kbit/s.</summary>
    public static IReadOnlyList<int> BitRates { get; } = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];

    /// <summary>An MP3 file of one channel, which is written to both sides.</summary>
    /// <inheritdoc cref="Encode(ReadOnlySpan{float}, ReadOnlySpan{float}, int, int, Mp3About?)"/>
    public static byte[] Encode(ReadOnlySpan<float> samples, int sampleRate, int kbits = 192, Mp3About? about = null)
        => Encode(samples, samples, sampleRate, kbits, about);

    /// <summary>An MP3 file of two channels.</summary>
    /// <param name="left">The samples of the left side, from -1 to 1.</param>
    /// <param name="right">The samples of the right side, as many as <paramref name="left"/> has.</param>
    /// <param name="sampleRate">One of <see cref="SampleRates"/>.</param>
    /// <param name="kbits">One of <see cref="BitRates"/>.</param>
    /// <param name="about">What the file says about itself.</param>
    /// <exception cref="ArgumentException">The channels differ in length.</exception>
    /// <exception cref="ArgumentOutOfRangeException">The format doesn't have this sample rate or bit rate.</exception>
    public static byte[] Encode(ReadOnlySpan<float> left, ReadOnlySpan<float> right, int sampleRate, int kbits = 192, Mp3About? about = null)
    {
        if (left.Length != right.Length)
            throw new ArgumentException("Both channels must have the same number of samples.", nameof(right));
        if (!SampleRates.Contains(sampleRate))
            throw new ArgumentOutOfRangeException(nameof(sampleRate), sampleRate, "Expected 32000, 44100 or 48000 Hz.");
        if (!BitRates.Contains(kbits))
            throw new ArgumentOutOfRangeException(nameof(kbits), kbits, "MPEG-1 Layer III doesn't have this bit rate.");

        var tag = new Id3Tag();
        tag.title(about?.Title ?? "");
        tag.composer(about?.Composer ?? "");
        tag.comment(about?.Comment ?? "");
        var encoder = new Mp3Encoder(sampleRate, kbits, tag.bytes());
        // By the second: the encoder lets go of what it has written.
        for (var at = 0; at < left.Length; at += sampleRate)
        {
            var count = Math.Min(sampleRate, left.Length - at);
            encoder.write(ListOf(left.Slice(at, count)), ListOf(right.Slice(at, count)));
        }
        return encoder.finish();
    }

    private static List<double> ListOf(ReadOnlySpan<float> samples)
    {
        var list = new List<double>(samples.Length);
        foreach (var sample in samples)
            list.Add(sample);
        return list;
    }
}
