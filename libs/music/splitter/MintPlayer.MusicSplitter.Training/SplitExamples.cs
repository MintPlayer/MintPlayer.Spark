using System.Collections.Concurrent;
using MintPlayer.AI.ReinforcementLearning.Core.Random;

namespace MintPlayer.MusicSplitter.Training;

/// <summary>A batch in the order in which <see cref="SplitNet.Record"/> takes it: the loudness, the mix, the true parts, and the weights.</summary>
public sealed class SplitBatch(int size)
{
    public int Size { get; } = size;
    public float[] Loudness { get; } = new float[size * SoundSpectrum.LoudnessSize];
    public float[] Mix { get; } = new float[size * SoundSpectrum.MixSize];
    public float[][] Parts { get; } = [.. SplitNetShape.Parts.Select(_ => new float[size * SoundSpectrum.MixSize])];
    public float[] Weights { get; } = Ones(size * SoundSpectrum.MixSize);

    public IReadOnlyList<float[]> Inputs => [Loudness, Mix, .. Parts, Weights];

    private static float[] Ones(int count)
    {
        var ones = new float[count];
        Array.Fill(ones, 1f);
        return ones;
    }
}

/// <summary>
/// Makes practice examples: windows of a song as it is, and mixes of parts that come from different songs, which there are far
/// more of than songs. An example depends only on the seed, the step and its place.
/// </summary>
/// <param name="shift">Half of the sounds are played faster or slower, by at most this many semitones. The songs have few different bass notes.</param>
/// <param name="poor">So many of the examples, from 0 to 1, sound like a poor recording: without the highest tones, and half of those narrower or with one channel.</param>
public sealed class SplitExamples(IReadOnlyList<SplitSong> songs, double shift = 0, double poor = 0)
{
    /// <summary>How loud music is made before the network gets it, as the root of the mean square.</summary>
    public const float Level = 0.1f;
    /// <summary>Samples that the frames of one window look at.</summary>
    public const int Samples = (SoundSpectrum.Frames - 1) * SoundSpectrum.Hop + SoundSpectrum.Size;
    /// <summary>The frame whose first sample is sample 0.</summary>
    private const int FirstFrame = 4;

    private readonly ConcurrentBag<FastSpectrum> _spectra = [];
    /// <summary>Sounds of one window that nobody uses now.</summary>
    private readonly ConcurrentBag<float[][]> _sounds = [];

    public void Fill(SplitBatch batch, ulong seed, long step, int threads)
        => Parallel.For(0, batch.Size, new ParallelOptions { MaxDegreeOfParallelism = threads }, place => Fill(batch, place, new Xoshiro256StarStar(seed + (ulong)(step * batch.Size + place) * 0x9E3779B97F4A7C15UL)));

    private void Fill(SplitBatch batch, int place, Xoshiro256StarStar random)
    {
        int parts = SplitNetShape.Parts.Length;
        var sound = Silence();
        if (random.NextDouble() < 0.5)
        {
            var song = songs[random.NextInt(songs.Count)];
            song.Read(Start(song, random), sound, Speed(random));
        }
        else
        {
            var other = Silence();
            for (int p = 0; p < parts; p++)
            {
                if (random.NextDouble() < 0.1) continue; // without this part
                var song = songs[random.NextInt(songs.Count)];
                song.Read(Start(song, random), other, Speed(random));
                (sound[2 * p], other[2 * p]) = (other[2 * p], sound[2 * p]);
                (sound[2 * p + 1], other[2 * p + 1]) = (other[2 * p + 1], sound[2 * p + 1]);
            }
            _sounds.Add(other);
        }
        for (int p = 0; p < parts; p++)
        {
            if (random.NextDouble() < 0.5) (sound[2 * p], sound[2 * p + 1]) = (sound[2 * p + 1], sound[2 * p]);
            Louder(sound.AsSpan(2 * p, 2), Decibels(random.NextDouble(-5, 5)) * (random.NextDouble() < 0.5 ? -1 : 1));
        }
        int bins = SoundSpectrum.Bins;
        if (random.NextDouble() < poor)
        {
            if (random.NextDouble() < 0.5) Narrower(sound, random.NextDouble() < 0.5 ? 0 : (float)random.NextDouble());
            // From 4 kHz, in equal steps of pitch, to all that there is.
            bins = (int)(bins * Math.Pow(2, random.NextDouble(-2.5, 0)));
        }
        Louder(sound, Level / Loudness(sound) * Decibels(random.NextDouble(-6, 6)));
        Draw(sound, FirstFrame, batch, place, bins);
    }

    /// <summary>Brings left and right together: 1 leaves them as they are, and 0 makes them the same.</summary>
    private static void Narrower(float[][] sound, float width)
    {
        for (int c = 0; c < sound.Length; c += 2)
        {
            float[] left = sound[c], right = sound[c + 1];
            for (int i = 0; i < left.Length; i++)
            {
                float middle = (left[i] + right[i]) / 2, side = (left[i] - right[i]) / 2 * width;
                (left[i], right[i]) = (middle + side, middle - side);
            }
        }
    }

    /// <summary>A window of a song as it is, beginning at one of its frames.</summary>
    /// <param name="gain">What makes the whole song as loud as <see cref="Level"/>.</param>
    public void Fill(SplitBatch batch, int place, SplitSong song, int firstFrame, float gain)
    {
        var sound = Silence();
        song.Read((firstFrame - FirstFrame) * SoundSpectrum.Hop, sound);
        Louder(sound, gain);
        Draw(sound, FirstFrame, batch, place, SoundSpectrum.Bins);
    }

    /// <summary>What makes a song as loud as <see cref="Level"/>.</summary>
    public static float GainOf(SplitSong song)
    {
        // Piece by piece: a whole song takes half a gigabyte.
        var sound = NewSound();
        double squares = 0;
        for (int start = 0; start < song.Samples; start += Samples)
        {
            song.Read(start, sound);
            squares += Squares(sound);
        }
        return Level / Loudness(squares, song.Samples);
    }

    /// <param name="sound">Goes back to those that nobody uses.</param>
    /// <param name="bins">There is silence from this tone up.</param>
    private void Draw(float[][] sound, int firstFrame, SplitBatch batch, int place, int bins)
    {
        if (!_spectra.TryTake(out var spectrum)) spectrum = new();
        var mix = batch.Mix.AsSpan(place * SoundSpectrum.MixSize, SoundSpectrum.MixSize);
        mix.Clear();
        for (int p = 0; p < batch.Parts.Length; p++)
        {
            var part = batch.Parts[p].AsSpan(place * SoundSpectrum.MixSize, SoundSpectrum.MixSize);
            spectrum.Draw(sound[2 * p], sound[2 * p + 1], firstFrame, part);
            if (bins < SoundSpectrum.Bins)
                for (int row = 0; row < part.Length; row += SoundSpectrum.Bins) part[(row + bins)..(row + SoundSpectrum.Bins)].Clear();
            for (int i = 0; i < mix.Length; i++) mix[i] += part[i]; // the parts add up to the song
        }
        FastSpectrum.Loudness(mix, batch.Loudness.AsSpan(place * SoundSpectrum.LoudnessSize, SoundSpectrum.LoudnessSize));
        _spectra.Add(spectrum);
        _sounds.Add(sound);
    }

    private static float[][] NewSound() => [.. Enumerable.Range(0, SplitSong.Channels).Select(_ => new float[Samples])];

    private float[][] Silence()
    {
        if (!_sounds.TryTake(out var sound)) return NewSound();
        foreach (var channel in sound) Array.Clear(channel);
        return sound;
    }

    private static int Start(SplitSong song, Xoshiro256StarStar random) => random.NextInt(Math.Max(1, song.Samples - Samples));
    private double Speed(Xoshiro256StarStar random) => shift > 0 && random.NextDouble() < 0.5 ? Math.Pow(2, random.NextDouble(-shift, shift) / 12) : 1;
    private static float Decibels(double db) => (float)Math.Pow(10, db / 20);

    private static void Louder(ReadOnlySpan<float[]> sound, float gain)
    {
        foreach (var channel in sound)
            for (int i = 0; i < channel.Length; i++) channel[i] *= gain;
    }

    /// <summary>Of all parts together; silence counts as very soft instead of as nothing.</summary>
    private static float Loudness(float[][] sound) => Loudness(Squares(sound), sound[0].Length);

    private static float Loudness(double squares, int samples) => (float)Math.Max(1e-3, Math.Sqrt(squares / (2.0 * samples)));

    private static double Squares(float[][] sound)
    {
        double squares = 0;
        for (int side = 0; side < 2; side++)
            for (int i = 0; i < sound[0].Length; i++)
            {
                double sum = 0;
                for (int c = side; c < sound.Length; c += 2) sum += sound[c][i];
                squares += sum * sum;
            }
        return squares;
    }
}

/// <summary>Makes the batches of the coming steps while the device works on this one, in a fixed number of buffers.</summary>
public sealed class SplitBatchQueue : IDisposable
{
    private readonly SplitExamples _examples;
    private readonly ulong _seed;
    private readonly int _threads;
    private readonly Queue<Task<SplitBatch>> _ready = new();
    private long _next;
    private Task _last = Task.CompletedTask;
    private SplitBatch? _lent;
    private volatile bool _stopped;

    public SplitBatchQueue(SplitExamples examples, int batch, ulong seed, long firstStep, int threads, int ahead = 3)
    {
        (_examples, _seed, _next, _threads) = (examples, seed, firstStep, threads);
        for (int i = 0; i < ahead; i++) Prepare(new(batch));
    }

    private void Prepare(SplitBatch buffers)
    {
        long step = _next++;
        // One batch after the other: the examples of one are already spread over the threads.
        var task = _last.ContinueWith(before =>
        {
            before.GetAwaiter().GetResult();
            if (!_stopped) _examples.Fill(buffers, _seed, step, _threads);
            return buffers;
        }, TaskScheduler.Default);
        _last = task;
        _ready.Enqueue(task);
    }

    /// <summary>The batch of the next step. The one before it is filled anew, so it must be done with.</summary>
    public SplitBatch Next()
    {
        if (_lent is not null) Prepare(_lent);
        return _lent = _ready.Dequeue().GetAwaiter().GetResult();
    }

    /// <summary>Stops after the batch that is being made now, and waits for that. What went wrong with it does not matter any more.</summary>
    public void Dispose()
    {
        _stopped = true;
        Task.WhenAny(_last).Wait();
    }
}
