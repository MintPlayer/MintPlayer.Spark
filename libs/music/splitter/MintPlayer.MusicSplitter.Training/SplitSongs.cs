using System.Buffers;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace MintPlayer.MusicSplitter.Training;

/// <summary>
/// The parts of one song: 16-bit samples of left and right of each of <see cref="SplitNetShape.Parts"/>, so eight numbers for
/// each moment.
/// </summary>
/// <param name="Family">Versions and covers of one song have the same, so that none is practice while another is a test.</param>
public sealed class SplitSong(string file, string name, string family)
{
    public const int Channels = 8;

    public string Name { get; } = name;
    public string Family { get; } = family;
    public int Samples { get; } = checked((int)(new FileInfo(file).Length / (Channels * sizeof(short))));

    /// <summary>May be called from many threads at once. Outside the song it is silent.</summary>
    /// <param name="sound">One list for each channel, all of one length.</param>
    /// <param name="speed">As a record that turns faster: 2 is twice as fast and an octave higher.</param>
    public void Read(int start, float[][] sound, double speed = 1)
    {
        // Between two samples it takes a curve through the four around it.
        int before = speed == 1 ? 0 : 1, length = speed == 1 ? sound[0].Length : (int)Math.Ceiling(sound[0].Length * speed) + 5;
        start -= before;
        int from = Math.Clamp(start, 0, Samples), until = Math.Clamp(start + length, 0, Samples);
        foreach (var channel in sound) Array.Clear(channel);
        if (until <= from) return;
        // Megabytes for each window, many times a second: made anew, they fill the memory faster than it is tidied up.
        short[] rented = ArrayPool<short>.Shared.Rent((until - from) * Channels);
        var samples = rented.AsSpan(0, (until - from) * Channels);
        using var handle = File.OpenHandle(file);
        var bytes = MemoryMarshal.AsBytes(samples);
        for (int done = 0, read; done < bytes.Length; done += read)
            if ((read = RandomAccess.Read(handle, bytes[done..], (long)from * Channels * sizeof(short) + done)) == 0) throw new EndOfStreamException($"{Name} ended too early.");
        if (speed == 1)
        {
            for (int c = 0; c < Channels; c++)
                for (int i = from; i < until; i++) sound[c][i - start] = samples[(i - from) * Channels + c] / 32768f;
        }
        else
        {
            // Four samples outside the song are silent; the loop does not look further.
            int first = Math.Max(0, (int)Math.Ceiling((from - start) / speed)), last = Math.Min(sound[0].Length, (int)Math.Floor((until - start - 4) / speed));
            for (int i = first; i < last; i++)
            {
                double at = i * speed;
                int whole = (int)at, place = (start + whole - from) * Channels;
                if (place < 0) continue;
                float t = (float)(at - whole);
                for (int c = 0; c < Channels; c++)
                {
                    float p = samples[place + c], q = samples[place + Channels + c], r = samples[place + 2 * Channels + c], s = samples[place + 3 * Channels + c];
                    sound[c][i] = (q + 0.5f * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)))) / 32768f;
                }
            }
        }
        ArrayPool<short>.Shared.Return(rented);
    }
}

/// <summary>
/// The songs of a folder: <c>songs.json</c> has <c>[{ "id", "family", "test" }]</c>, and <c>&lt;id&gt;.pcm</c> the sound of each. One
/// that has no sound yet is left out.
/// </summary>
public sealed record SplitSongs(IReadOnlyList<SplitSong> Practice, IReadOnlyList<SplitSong> Test)
{
    private sealed record Entry(string Id, string Family, bool Test);

    public static SplitSongs Load(string folder)
    {
        var entries = JsonSerializer.Deserialize<Entry[]>(File.ReadAllText(Path.Combine(folder, "songs.json")), JsonSerializerOptions.Web)
            ?? throw new InvalidDataException("songs.json is empty.");
        var both = entries.GroupBy(e => e.Family).FirstOrDefault(f => f.Select(e => e.Test).Distinct().Count() > 1);
        if (both is not null) throw new InvalidDataException($"'{both.Key}' is a test in one version and practice in another.");
        var found = entries.Select(e => (e.Test, File: Path.Combine(folder, e.Id + ".pcm"), Entry: e)).Where(e => File.Exists(e.File)).ToLookup(e => e.Test, e => new SplitSong(e.File, e.Entry.Id, e.Entry.Family));
        if (!found[false].Any()) throw new InvalidDataException($"There is no song to practise with in '{folder}'.");
        return new([.. found[false]], [.. found[true]]);
    }
}
