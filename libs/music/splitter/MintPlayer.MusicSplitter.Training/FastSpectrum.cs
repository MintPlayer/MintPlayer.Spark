using System.Numerics;
using System.Runtime.InteropServices;

namespace MintPlayer.MusicSplitter.Training;

/// <summary>
/// The pictures of <see cref="SoundSpectrum"/>, many times as fast, because a training step takes less time than those need: it transforms as
/// many frames at once as the processor has numbers in a vector. The tests hold it to the same numbers. It has work space of its own, so every
/// thread needs one of its own.
/// </summary>
public sealed class FastSpectrum
{
    private const int Size = SoundSpectrum.Size, Hop = SoundSpectrum.Hop, Bins = SoundSpectrum.Bins, Frames = SoundSpectrum.Frames;
    /// <summary>As <c>Spectrum.Scale</c>, twice, because left and right are taken apart by adding two halves.</summary>
    private const float Scale = 1 / 8f;
    private static readonly int Wide = Vector<float>.Count;
    private static readonly float[] Fade = [.. Enumerable.Range(0, Size).Select(i => (float)(0.5 - 0.5 * Math.Cos(2 * Math.PI * i / Size)))];
    private static readonly float[] Cosines = [.. Enumerable.Range(0, Size / 2).Select(i => (float)Math.Cos(2 * Math.PI * i / Size))];
    private static readonly float[] Sines = [.. Enumerable.Range(0, Size / 2).Select(i => (float)-Math.Sin(2 * Math.PI * i / Size))];
    private static readonly int[] Order = [.. Enumerable.Range(0, Size).Select(i => (int)(Reverse((uint)i) >> 20))];

    private readonly Vector<float>[] _re = new Vector<float>[Size], _im = new Vector<float>[Size];

    /// <summary>The highest 12 bits are those of <paramref name="i"/> in the other order.</summary>
    private static uint Reverse(uint i)
    {
        uint turned = 0;
        for (int b = 0; b < 32; b++) turned |= (i >> b & 1) << (31 - b);
        return turned;
    }

    /// <summary>As <see cref="SoundSpectrum.Draw"/>.</summary>
    public void Draw(ReadOnlySpan<float> left, ReadOnlySpan<float> right, int firstFrame, Span<float> mix)
    {
        if (left.Length != right.Length || mix.Length != SoundSpectrum.MixSize) throw new ArgumentException("Left and right have the same length, and the spectrum takes MixSize numbers.");
        for (int f = 0; f < Frames; f += Wide) Draw(left, right, firstFrame, f, Math.Min(Wide, Frames - f), mix);
    }

    private void Draw(ReadOnlySpan<float> left, ReadOnlySpan<float> right, int firstFrame, int from, int count, Span<float> mix)
    {
        Span<float> re = MemoryMarshal.Cast<Vector<float>, float>(_re.AsSpan()), im = MemoryMarshal.Cast<Vector<float>, float>(_im.AsSpan());
        re.Clear();
        im.Clear();
        for (int k = 0; k < count; k++)
        {
            int start = (firstFrame + from + k - 2) * Hop - Size / 2;
            for (int i = Math.Max(0, -start), until = Math.Min(Size, left.Length - start); i < until; i++)
            {
                int to = Order[i] * Wide + k;
                re[to] = left[start + i] * Fade[i];
                im[to] = right[start + i] * Fade[i];
            }
        }
        Transform(_re, _im);
        const int picture = Frames * Bins;
        for (int b = 0; b < Bins; b++)
        {
            int at = b * Wide, mirrored = (Size - b) % Size * Wide;
            for (int k = 0; k < count; k++)
            {
                float a = re[at + k], c = im[at + k], d = re[mirrored + k], e = im[mirrored + k];
                int to = (from + k) * Bins + b;
                mix[to] = (a + d) * Scale;
                mix[picture + to] = (c + e) * Scale;
                mix[2 * picture + to] = (c - e) * Scale;
                mix[3 * picture + to] = (d - a) * Scale;
            }
        }
    }

    private static void Transform(Vector<float>[] re, Vector<float>[] im)
    {
        for (int half = 1; half < Size; half *= 2)
        {
            int step = Size / 2 / half;
            // Block after block, so that what is near in memory is done together.
            for (int block = 0; block < Size; block += 2 * half)
            {
                Span<Vector<float>> ra = re.AsSpan(block, half), rb = re.AsSpan(block + half, half), ia = im.AsSpan(block, half), ib = im.AsSpan(block + half, half);
                for (int k = 0; k < ra.Length; k++)
                {
                    Vector<float> c = new(Cosines[k * step]), s = new(Sines[k * step]);
                    Vector<float> x = rb[k] * c - ib[k] * s, y = rb[k] * s + ib[k] * c;
                    rb[k] = ra[k] - x;
                    ib[k] = ia[k] - y;
                    ra[k] += x;
                    ia[k] += y;
                }
            }
        }
    }

    /// <summary>As <see cref="SoundSpectrum.Loudness"/>.</summary>
    public static void Loudness(ReadOnlySpan<float> mix, Span<float> loudness)
    {
        if (mix.Length != SoundSpectrum.MixSize || loudness.Length != SoundSpectrum.LoudnessSize) throw new ArgumentException("A mix has MixSize numbers and its loudness LoudnessSize.");
        var real = MemoryMarshal.Cast<float, Vector<float>>(mix[..loudness.Length]);
        var imaginary = MemoryMarshal.Cast<float, Vector<float>>(mix[loudness.Length..]);
        var to = MemoryMarshal.Cast<float, Vector<float>>(loudness);
        var scale = new Vector<float>((float)(0.5 / Math.Log(10)));
        for (int i = 0; i < to.Length; i++) to[i] = Vector.Log(real[i] * real[i] + imaginary[i] * imaginary[i] + new Vector<float>(1e-6f)) * scale + Vector<float>.One;
    }
}
