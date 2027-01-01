using System.Runtime.InteropServices;
using System.Text.Json;
using MintPlayer.AI.ReinforcementLearning.Core.Nn;
using MintPlayer.AI.ReinforcementLearning.Core.Numerics;
using MintPlayer.AI.ReinforcementLearning.Core.Random;
using MintPlayer.MusicSplitter.Training;

namespace MintPlayer.MusicSplitter.Tests;

/// <summary>The practice material of the splitter, and its network.</summary>
public sealed class SplitCampaignTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("splitter").FullName;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    /// <summary>Songs in which each part is a tone of its own, on both sides.</summary>
    private string MakeSongs(params (string Id, string Family, bool Test)[] songs)
    {
        const int samples = SoundSpectrum.Rate * 8;
        foreach (var (id, _, _) in songs)
        {
            var sound = new short[samples * SplitSong.Channels];
            for (int i = 0; i < sound.Length; i++) sound[i] = (short)(3000 * Math.Sin(i / SplitSong.Channels * 0.02 * (1 + i % SplitSong.Channels)));
            File.WriteAllBytes(Path.Combine(_folder, id + ".pcm"), MemoryMarshal.AsBytes(sound.AsSpan()).ToArray());
        }
        File.WriteAllText(Path.Combine(_folder, "songs.json"), JsonSerializer.Serialize(songs.Append((Id: "absent", Family: "absent", Test: false)).Select(s => new { id = s.Item1, family = s.Item2, test = s.Item3 })));
        return _folder;
    }

    [Fact]
    public void Reads_the_songs_that_are_there_and_keeps_the_test_apart()
    {
        var songs = SplitSongs.Load(MakeSongs(("a", "one", false), ("b", "two", true)));
        string.Join(' ', [.. songs.Practice.Select(s => s.Name), "|", .. songs.Test.Select(s => s.Name)]).Should().Be("a | b");
        var sound = Enumerable.Range(0, SplitSong.Channels).Select(_ => new float[100]).ToArray();
        songs.Practice[0].Read(-50, sound);
        sound[3][..50].All(v => v == 0).Should().Be(true);
        sound[3][60].Should().Be((short)(3000 * Math.Sin(10 * 0.02 * 4)) / 32768f);
    }

    [Fact]
    public void Plays_a_song_faster_and_so_higher()
    {
        var song = SplitSongs.Load(MakeSongs(("a", "one", false))).Practice[0];
        var sound = Enumerable.Range(0, SplitSong.Channels).Select(_ => new float[2000]).ToArray();
        song.Read(1000, sound, speed: 1.25);
        // Each channel is a tone, which is now 1.25 times as fast.
        for (int i = 0; i < 2000; i += 37) Math.Abs(sound[3][i] - 3000 * Math.Sin((1000 + i * 1.25) * 0.02 * 4) / 32768).Should().BeLessThan(1e-3);
        song.Read(song.Samples - 100, sound, speed: 0.8);
        sound[3][200..].All(v => v == 0).Should().Be(true);
        song.Read(-100, sound, speed: 1.25);
        sound[3][..70].All(v => v == 0).Should().Be(true);
        Math.Abs(sound[3][120] - 3000 * Math.Sin(50 * 0.02 * 4) / 32768).Should().BeLessThan(1e-3);
    }

    [Fact]
    public void Refuses_a_song_that_is_practice_in_one_version_and_a_test_in_another()
        => ((Action)(() => SplitSongs.Load(MakeSongs(("a", "one", false), ("b", "one", true))))).Should().Throw<InvalidDataException>().Which.Message.Should().Contain("one");

    [Fact]
    public void An_example_is_the_same_each_time_and_its_parts_add_up_to_the_mix()
    {
        var examples = new SplitExamples(SplitSongs.Load(MakeSongs(("a", "one", false), ("b", "two", false))).Practice);
        SplitBatch first = new(2), again = new(2);
        examples.Fill(first, seed: 3, step: 5, threads: 2);
        examples.Fill(again, seed: 3, step: 5, threads: 1);
        first.Mix.SequenceEqual(again.Mix).Should().Be(true);
        first.Mix.AsSpan(0, SoundSpectrum.MixSize).SequenceEqual(first.Mix.AsSpan(SoundSpectrum.MixSize)).Should().Be(false);
        for (int i = 0; i < first.Mix.Length; i += 997) Math.Abs(first.Mix[i] - first.Parts.Sum(p => p[i])).Should().BeLessThan(1e-3f);
        first.Mix.Any(v => Math.Abs(v) > 1).Should().Be(true);
    }

    [Fact]
    public void An_example_can_sound_like_a_poor_recording()
    {
        var songs = SplitSongs.Load(MakeSongs(("a", "one", false), ("b", "two", false))).Practice;
        var batch = new SplitBatch(1);
        var examples = new SplitExamples(songs, poor: 1);
        const int tries = 40, place = 0;
        int dull = 0, alike = 0;
        for (int step = 0; step < tries; step++)
        {
            examples.Fill(batch, seed: 3, step, threads: 1);
            var mix = batch.Mix.AsSpan(place * SoundSpectrum.MixSize, SoundSpectrum.MixSize);
            bool silent = true;
            for (int row = 0; row < mix.Length; row += SoundSpectrum.Bins) silent &= !mix.Slice(row + SoundSpectrum.Bins - 1, 1).ContainsAnyExcept(0f);
            if (silent) dull++;
            int side = SoundSpectrum.Frames * SoundSpectrum.Bins;
            float apart = 0;
            for (int i = 0; i < side; i++) apart = Math.Max(apart, Math.Abs(mix[i] - mix[side + i]));
            if (apart < 1e-3f) alike++;
            for (int i = 0; i < mix.Length; i += 997)
                Math.Abs(mix[i] - batch.Parts.Sum(p => p[place * SoundSpectrum.MixSize + i])).Should().BeLessThan(1e-3f);
        }
        dull.Should().Be(tries);
        alike.Should().BeInRange(1, tries - 1);
    }

    [Fact]
    public void The_fast_pictures_are_those_that_the_browser_draws()
    {
        var random = new Random(1);
        float[] left = [.. Enumerable.Range(0, 200_000).Select(_ => random.NextSingle() - 0.5f)], right = [.. left.Select((v, i) => v * MathF.Sin(i * 0.01f))];
        float[] fast = new float[SoundSpectrum.MixSize], slow = new float[SoundSpectrum.MixSize], fastLoudness = new float[SoundSpectrum.LoudnessSize], slowLoudness = new float[SoundSpectrum.LoudnessSize];
        new FastSpectrum().Draw(left, right, -3, fast);
        new SoundSpectrum().Draw(left, right, -3, slow);
        FastSpectrum.Loudness(slow, fastLoudness);
        SoundSpectrum.Loudness(slow, slowLoudness);
        fast.Zip(slow, (a, b) => Math.Abs(a - b)).Max().Should().BeLessThan(1e-4f);
        fastLoudness.Zip(slowLoudness, (a, b) => Math.Abs(a - b)).Max().Should().BeLessThan(1e-4f);
        slow.Max(Math.Abs).Should().BeGreaterThan(1f);
    }

    [Fact]
    public void A_share_counts_for_the_real_and_the_imaginary_number_of_its_own_side()
    {
        // What goes wrong when the four of a mix are in another order, without any other sign.
        var shape = new SplitNetShape(Fine: 4, Channels: 4, Levels: 1, Frames: 4, Bins: 16);
        var network = new SplitNet(shape, new Xoshiro256StarStar(1));
        var random = new Random(1);
        Tensor picture = Tensor.Zeros(1, SplitNetShape.Picture * shape.Spots), mix = Tensor.Zeros(1, SplitNetShape.Mix * shape.Spots);
        for (int i = 0; i < picture.Length; i++) picture.Data[i] = random.NextSingle() * 2 - 1;
        for (int i = 0; i < mix.Length; i++) mix.Data[i] = random.NextSingle() + 0.5f;
        var parts = network.Forward(picture, mix);
        parts.Length.Should().Be(SplitNetShape.Parts.Length);
        foreach (var part in parts)
            for (int side = 0; side < 2; side++)
                for (int i = side * shape.Spots; i < (side + 1) * shape.Spots; i++)
                {
                    float real = part.Data[i] / mix.Data[i], imaginary = part.Data[2 * shape.Spots + i] / mix.Data[2 * shape.Spots + i];
                    real.Should().BeInRange(0f, 1f);
                    Math.Abs(real - imaginary).Should().BeLessThan(1e-5f);
                }
    }

    [Fact]
    public void Writes_a_network_that_can_be_read_again()
    {
        var shape = new SplitNetShape(Fine: 4, Channels: 4, Levels: 2, Frames: 8, Bins: 32);
        SplitNet one = new(shape, new Xoshiro256StarStar(1)), other = new(shape, new Xoshiro256StarStar(2));
        string file = Path.Combine(_folder, "network.onnx");
        SplitCampaign.WriteOnnx(one, file, step: 7);
        using (var stream = File.OpenRead(file)) other.Onnx().Read(stream);
        one.Parameters().Zip(other.Parameters()).All(p => p.First.Data.SequenceEqual(p.Second.Data)).Should().Be(true);
        one.NamedParameters().Select(p => p.Name).Distinct().Count().Should().Be(one.Parameters().Count());
    }

    [Fact]
    public void Low_tones_stay_apart_and_high_ones_come_together()
    {
        const int bins = 64, columns = 16, apart = 6;
        var random = new Xoshiro256StarStar(3);
        WidthLinearLayer closer = new(1, 1, bins, columns, random), wider = new(1, 1, columns, bins, random);
        ToneScale.Closer(closer, bins, columns, apart);
        ToneScale.Wider(wider, bins, columns, apart);

        Tensor low = Tensor.Zeros(1, bins), flat = Tensor.Full(1f, 1, bins);
        low.Data[4] = 1;
        var column = closer.Forward(low).Data;
        for (int i = 0; i < columns; i++) Math.Abs(column[i] - (i == 4 ? 1 : 0)).Should().BeLessThan(1e-5f);
        // Every column is a mean, and every tone gets its columns back.
        foreach (float value in wider.Forward(closer.Forward(flat)).Data) Math.Abs(value - 1).Should().BeLessThan(1e-4f);
    }

    [Fact]
    public void Reads_a_network_with_low_tones_apart()
    {
        var shape = new SplitNetShape(Fine: 4, Channels: 4, Levels: 1, Frames: 4, Bins: 64, Apart: 6);
        SplitNet one = new(shape, new Xoshiro256StarStar(1)), other = new(shape, new Xoshiro256StarStar(2));
        string file = Path.Combine(_folder, "apart.onnx");
        SplitCampaign.WriteOnnx(one, file, step: 7);
        using (var stream = File.OpenRead(file)) other.Onnx().Read(stream);
        one.Parameters().Zip(other.Parameters()).All(p => p.First.Data.SequenceEqual(p.Second.Data)).Should().Be(true);
    }

    [Theory]
    [InlineData(16, 1, 24, 1, 0)]
    [InlineData(16, 1, 32, 1, 0)]
    [InlineData(16, 1, 24, 1, 6)]
    [InlineData(16, 2, 24, 2, 6)]
    [InlineData(16, 1, 16, 2, 6)]
    [InlineData(16, 2, 24, 3, 6)]
    public void A_network_that_grows_goes_on_where_it_was(int channels, int blocks, int moreChannels, int moreBlocks, int apart)
    {
        var shape = new SplitNetShape(Fine: 4, Levels: 2, Frames: 8, Bins: 64, Apart: apart);
        SplitNet small = new(new SplitSize(channels, blocks).Of(shape), new Xoshiro256StarStar(1)), large = new(new SplitSize(moreChannels, moreBlocks).Of(shape), new Xoshiro256StarStar(2));
        SplitGrowth.Grow(small, large, seed: 3, noise: 0);
        var random = new Random(1);
        Tensor picture = Tensor.Zeros(1, SplitNetShape.Picture * shape.Spots), mix = Tensor.Full(1f, 1, SplitNetShape.Mix * shape.Spots);
        for (int i = 0; i < picture.Length; i++) picture.Data[i] = random.NextSingle() * 2 - 1;
        double off = small.Forward(picture, mix).Zip(large.Forward(picture, mix), (a, b) => a.Data.Zip(b.Data, (x, y) => (double)Math.Abs(x - y)).Max()).Max();
        // Copies change nothing. A new block adds a little, because one that adds nothing would learn nothing.
        off.Should().BeLessThan(blocks == moreBlocks ? 1e-4 : 0.05);
    }

    [Fact]
    public void Sizes_only_get_larger()
    {
        string.Join(' ', SplitSize.Ladder("16x1,24x1 24x2")).Should().Be("16x1 24x1 24x2");
        foreach (string wrong in new[] { "", "24x2,24x1", "24x1,24x1", "20x1", "24" })
            ((Action)(() => SplitSize.Ladder(wrong))).Should().Throw<ArgumentException>();
    }

    [Fact]
    public void The_learning_rate_stays_up_while_the_network_is_to_grow()
    {
        var options = new SplitOptions { Songs = _folder, Steps = 10_000, LearningRate = 1e-3f };
        SplitCampaign.RateAt(options, 50_000, canGrow: true).Should().BeGreaterThan(SplitCampaign.RateAt(options, 5_000));
        SplitCampaign.RateAt(options, 0, canGrow: true).Should().BeLessThan(SplitCampaign.RateAt(options, 500, canGrow: true) / 50);
    }

    [Fact]
    public void The_learning_rate_goes_up_and_then_down()
    {
        var options = new SplitOptions { Songs = _folder, Steps = 10_000, LearningRate = 1e-3f };
        float first = SplitCampaign.RateAt(options, 0), high = SplitCampaign.RateAt(options, 500), last = SplitCampaign.RateAt(options, 10_000);
        first.Should().BeLessThan(high / 50);
        last.Should().BeLessThan(high / 50);
    }
}
