using System.Text;
using MintPlayer.MP3;

namespace MintPlayer.MP3.Tests;

/// <summary>
/// The C# build of the encoder, through the package's public API. How the sound comes back out is tested on the TypeScript build
/// (<c>libs/music/mp3/src/encode.test.ts</c>), which has a decoder.
/// </summary>
public class Mp3Tests
{
    /// <summary>What the encoder adds at the end, so that the last sample comes out of a decoder: its delay.</summary>
    private const int Delay = 1105;

    private const int FrameSamples = 1152;

    private static float[] Tone(int count, int sampleRate, double frequency = 440)
        => [.. Enumerable.Range(0, count).Select(i => (float)(0.5 * Math.Sin(2 * Math.PI * frequency * i / sampleRate)))];

    /// <summary>The number of frames from <paramref name="at"/> to the end, where each must begin with the header of this rate and bit rate.</summary>
    private static int FramesOf(byte[] file, int at, int bitRateIndex, int frameLength)
    {
        var frames = 0;
        for (; at < file.Length; at += frameLength, frames++)
        {
            file[at].Should().Be(0xFF);
            file[at + 1].Should().Be(0xFB);
            (file[at + 2] >> 4).Should().Be(bitRateIndex);
        }
        at.Should().Be(file.Length);
        return frames;
    }

    [Theory]
    [InlineData(128, 9)]
    [InlineData(192, 11)]
    [InlineData(320, 14)]
    public void Encode_writes_whole_frames_of_the_bit_rate(int kbits, int bitRateIndex)
    {
        var tone = Tone(24_000, 48000);

        var file = Mp3.Encode(tone, tone, 48000, kbits);

        // At 48 kHz a frame lasts 24 ms, so it has 3 bytes for each kbit/s. One frame more says how long the file is.
        FramesOf(file, 0, bitRateIndex, kbits * 3).Should().Be((24_000 + Delay + FrameSamples - 1) / FrameSamples + 1);
    }

    [Fact]
    public void Encode_writes_one_channel_to_both_sides()
    {
        var tone = Tone(10_000, 44100);

        Mp3.Encode(tone, 44100).SequenceEqual(Mp3.Encode(tone, tone, 44100)).Should().Be(true);
    }

    [Fact]
    public void Encode_puts_the_texts_in_a_tag_before_the_sound()
    {
        var tone = Tone(5_000, 48000);

        var file = Mp3.Encode(tone, 48000, about: new Mp3About { Title = "Étude", Composer = "Somebody" });

        Encoding.ASCII.GetString(file, 0, 3).Should().Be("ID3");
        var size = file[6] << 21 | file[7] << 14 | file[8] << 7 | file[9];
        var tag = Encoding.Latin1.GetString(file, 0, 10 + size);
        tag.Contains("TIT2").Should().Be(true);
        tag.Contains("TCOM").Should().Be(true);
        tag.Contains("COMM").Should().Be(false);
        FramesOf(file, 10 + size, 11, 576).Should().BeGreaterThan(4);
    }

    [Fact]
    public void Encode_takes_no_sound_at_all()
        => FramesOf(Mp3.Encode([], 48000), 0, 11, 576).Should().Be(5);

    [Fact]
    public void Encode_refuses_what_the_format_does_not_have()
    {
        ((Action)(() => Mp3.Encode(new float[10], 22050))).Should().Throw<ArgumentOutOfRangeException>();
        ((Action)(() => Mp3.Encode(new float[10], 48000, 200))).Should().Throw<ArgumentOutOfRangeException>();
        ((Action)(() => Mp3.Encode(new float[10], new float[9], 48000))).Should().Throw<ArgumentException>();
    }

    [Fact]
    public void Every_rate_that_is_offered_is_taken()
    {
        var tone = Tone(2_000, 48000);
        foreach (var sampleRate in Mp3.SampleRates)
            foreach (var kbits in Mp3.BitRates)
                Mp3.Encode(tone, sampleRate, kbits).Length.Should().BeGreaterThan(0);
    }
}
