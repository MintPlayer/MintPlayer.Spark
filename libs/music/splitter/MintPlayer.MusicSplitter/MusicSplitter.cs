using System.Runtime.InteropServices;
using Core = MintPlayer.MusicSplitter.Core;

namespace MintPlayer.MusicSplitter;

/// <summary>
/// The pictures of 5.9 seconds of stereo sound that the splitter gets, and the way back from its answer to sound.
/// It has work space of its own, so every thread needs one of its own.
/// </summary>
public sealed class SoundSpectrum
{
    public const int Rate = 44_100, Size = 4096, Hop = 1024, Bins = 2048, Frames = 256;
    /// <summary>Numbers of a mix or of one part: real left, real right, imaginary left and imaginary right, each [frame, tone].</summary>
    public const int MixSize = 4 * Frames * Bins;
    /// <summary>Numbers of the loudness: left and right, each [frame, tone].</summary>
    public const int LoudnessSize = 2 * Frames * Bins;

    private readonly Core.Spectrum _spectrum = new();

    /// <summary>Frames of a recording: two before its beginning, and two after its end.</summary>
    public static int FramesIn(int samples) => Core.Spectrum.framesIn(samples);

    /// <param name="firstFrame">The frame of the recording with which the window begins; outside the recording it is silent.</param>
    /// <param name="mix"><see cref="MixSize"/> numbers.</param>
    public void Draw(ReadOnlySpan<float> left, ReadOnlySpan<float> right, int firstFrame, Span<float> mix)
    {
        if (left.Length != right.Length) throw new ArgumentException($"Left has {left.Length} samples and right {right.Length}.");
        if (mix.Length != MixSize) throw new ArgumentException($"The spectrum takes {MixSize} numbers, not {mix.Length}.");
        Copy(CollectionsMarshal.AsSpan(_spectrum.mix(ToList(left), ToList(right), firstFrame)), mix);
    }

    /// <summary>What the network reads: how loud each spot of a mix is.</summary>
    public static void Loudness(ReadOnlySpan<float> mix, Span<float> loudness)
    {
        if (mix.Length != MixSize || loudness.Length != LoudnessSize) throw new ArgumentException($"A mix has {MixSize} numbers and its loudness {LoudnessSize}, not {mix.Length} and {loudness.Length}.");
        Copy(CollectionsMarshal.AsSpan(Core.Spectrum.loudness(ToList(mix))), loudness);
    }

    /// <summary>Adds the frames <paramref name="from"/> up to <paramref name="until"/> of one window of a part to its sound.</summary>
    public void AddSound(ReadOnlySpan<float> part, int from, int until, int firstFrame, List<double> left, List<double> right)
    {
        if (part.Length != MixSize) throw new ArgumentException($"A part has {MixSize} numbers, not {part.Length}.");
        if (from < 0 || until > Frames) throw new ArgumentException($"A window has the frames 0 to {Frames}, not {from} to {until}.");
        _spectrum.addSound(ToList(part), 0, from, until, firstFrame, left, right);
    }

    private static List<double> ToList(ReadOnlySpan<float> values)
    {
        var list = new List<double>(values.Length);
        CollectionsMarshal.SetCount(list, values.Length);
        var to = CollectionsMarshal.AsSpan(list);
        for (int i = 0; i < to.Length; i++) to[i] = values[i];
        return list;
    }

    private static void Copy(ReadOnlySpan<double> from, Span<float> to)
    {
        for (int i = 0; i < to.Length; i++) to[i] = (float)from[i];
    }
}

/// <summary>A whole recording in windows that overlap.</summary>
public static class SplitWindows
{
    /// <summary>Of each window <see cref="Kept"/> frames count, from <see cref="Edge"/> on; the others are left to its neighbours.</summary>
    public const int Edge = 32, Kept = 192;

    public static int Count(int samples) => Core.SplitWindows.count(samples);

    /// <summary>The first frame of a window, below 0 for the first one.</summary>
    public static int FirstFrame(int index) => Core.SplitWindows.firstFrame(index);
}
