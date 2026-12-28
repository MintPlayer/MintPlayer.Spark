using System.Buffers.Binary;
using System.Net;
using System.Net.Http.Headers;
using Mintbeats.LookupReferences;
using Mintbeats.Services;
using Mintbeats.Tests._Infrastructure;
using Microsoft.Extensions.DependencyInjection;

namespace Mintbeats.Tests;

/// <summary>An Ogg Opus file with the structure of a real one; the packets are noise, which the server does not look at.</summary>
internal static class OpusFile
{
    public static byte[] Make(double seconds = 2, int channels = 1, int size = 200, byte fill = 1)
    {
        const int preSkip = 312;
        var head = new byte[19];
        "OpusHead"u8.CopyTo(head);
        head[8] = 1;
        head[9] = (byte)channels;
        BinaryPrimitives.WriteUInt16LittleEndian(head.AsSpan(10), preSkip);
        BinaryPrimitives.WriteUInt32LittleEndian(head.AsSpan(12), 48_000);
        byte[] tags = [.. "OpusTags"u8, 0, 0, 0, 0, 0, 0, 0, 0];
        var sound = Enumerable.Repeat(fill, size).ToArray();
        return [.. Page(head, 0, 0, 2), .. Page(tags, 0, 1, 0), .. Page(sound, preSkip + (long)(seconds * 48_000), 2, 4)];
    }

    public static byte[] Page(byte[] body, long granule, uint sequence, byte flags)
    {
        var lacing = new List<byte>();
        for (var left = body.Length; ; left -= 255)
        {
            lacing.Add((byte)Math.Min(255, left));
            if (left < 255) break;
        }
        var header = new byte[27];
        "OggS"u8.CopyTo(header);
        header[5] = flags;
        BinaryPrimitives.WriteInt64LittleEndian(header.AsSpan(6), granule);
        BinaryPrimitives.WriteUInt32LittleEndian(header.AsSpan(14), 7);
        BinaryPrimitives.WriteUInt32LittleEndian(header.AsSpan(18), sequence);
        header[26] = (byte)lacing.Count;
        return [.. header, .. lacing, .. body];
    }
}

public class OggOpusTests
{
    private static OggOpusInfo? Read(byte[] file) => OggOpus.Read(new MemoryStream(file));

    [Theory]
    [InlineData(2.5, 1)]
    [InlineData(600, 2)]
    public void It_says_how_long_a_file_is(double seconds, int channels)
        => Read(OpusFile.Make(seconds, channels)).Should().Be(new OggOpusInfo(channels, seconds));

    [Fact]
    public void Anything_else_is_refused()
    {
        var good = OpusFile.Make();
        Read([]).Should().BeNull();
        Read("RIFF....WAVEfmt "u8.ToArray()).Should().BeNull();
        Read(good[..^1]).Should().BeNull();
        // Something behind the last page, such as a page that a browser would run.
        Read([.. good, .. "<script>"u8]).Should().BeNull();
        Read(OpusFile.Make(channels: 3)).Should().BeNull();
        Read(OpusFile.Make(seconds: 0)).Should().BeNull();
        // Without its sound.
        Read(OpusFile.Page([.. "OpusHead"u8, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0, 0, 6)).Should().BeNull();
    }
}

/// <summary>The recordings of songs (docs/mintbeats_PRD.md D55-D59): who hears them, what they take, and when they go.</summary>
[Collection(MintbeatsHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class SongAudioTests(MintbeatsHostFixture host)
{
    private static byte next;

    /// <summary>A file no other test has.</summary>
    private static byte[] Sound(int size = 200) => OpusFile.Make(size: size, seconds: 1 + Random.Shared.NextDouble(), fill: ++next);

    private async Task<Answer> AddAsync(TestSong song, TestUser? user, byte[] file, string rights = "Own", string name = "Voice", string source = "microphone")
    {
        var body = new ByteArrayContent(file);
        body.Headers.ContentType = new MediaTypeHeaderValue("audio/ogg");
        var answer = await host.SendAsync(HttpMethod.Post, $"/api/songs/{song.Key}/audio?name={name}&rights={rights}&source={source}", user, body);
        await host.WaitForIndexesAsync();
        return answer;
    }

    private async Task<string> AddedAsync(TestSong song, TestUser user, byte[] file)
    {
        var added = await AddAsync(song, user, file);
        added.Status.Should().Be(HttpStatusCode.OK, added.Raw);
        return added.Body.GetProperty("file").GetString()!;
    }

    private Task<Answer> PlayInAsync(TestSong song, TestUser user, string file, int version = 0)
        => host.SaveAsync(song, user, new
        {
            baseVersion = version,
            origin = "t",
            head = new { bars = 2 },
            tracks = new[] { new { id = "t1", value = new { name = "Voice" } } },
            records = new object[]
            {
                new { kind = "clip", track = "t1", id = "c1", value = new { id = "c1", length = new[] { 1, 1 }, audio = new { file, name = "Voice", seconds = 2, start = 0, volume = 1 } } },
                new { kind = "placement", track = "t1", id = "p1", value = new { id = "p1", clip = "c1", at = new[] { 0, 1 } } },
            },
        });

    private async Task<(TestUser Owner, TestSong Song, string File)> RecordedAsync()
    {
        var owner = await host.UserAsync("ann");
        var song = await host.CreateSongAsync(owner, "Sung");
        var file = await AddedAsync(song, owner, Sound());
        (await PlayInAsync(song, owner, file)).Status.Should().Be(HttpStatusCode.OK);
        return (owner, song, file);
    }

    [Fact]
    public async Task Members_hear_a_recording_and_nobody_else_can_tell_that_it_exists()
    {
        var (owner, song, file) = await RecordedAsync();
        var (viewer, stranger) = (await host.UserAsync("vic"), await host.UserAsync("sam"));
        await host.JoinAsync(song, owner, viewer, ESongRole.Viewer);
        var url = $"/api/songs/{song.Key}/audio/{file}";

        (await host.GetAsync(url, owner)).Status.Should().Be(HttpStatusCode.OK);
        (await host.GetAsync(url, viewer)).Status.Should().Be(HttpStatusCode.OK);
        (await host.GetAsync(url, stranger)).Status.Should().Be(HttpStatusCode.NotFound);
        (await host.GetAsync(url, null)).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await AddAsync(song, viewer, Sound())).Status.Should().Be(HttpStatusCode.Forbidden);

        // Writing its hash in a song of one's own opens nothing.
        var other = await host.CreateSongAsync(stranger);
        (await PlayInAsync(other, stranger, file)).Status.Should().Be(HttpStatusCode.OK);
        (await host.GetAsync($"/api/songs/{other.Key}/audio/{file}", stranger)).Status.Should().Be(HttpStatusCode.NotFound);
        var copy = await host.PostAsync($"/api/songs/{other.Key}/copy", stranger, new { title = "Mine" });
        (await host.GetAsync($"/api/songs/{copy.Body.GetProperty("key").GetString()}/audio/{file}", stranger)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_sound_file_is_told_from_what_the_microphone_recorded()
    {
        var owner = await host.UserAsync("ann");
        var song = await host.CreateSongAsync(owner);
        (await AddAsync(song, owner, Sound(), name: "Sung")).Status.Should().Be(HttpStatusCode.OK);
        (await AddAsync(song, owner, Sound(), name: "Chosen", source: "file")).Status.Should().Be(HttpStatusCode.OK);

        var files = (await host.GetAsync($"/api/songs/{song.Key}/audio", owner)).Body.GetProperty("files").EnumerateArray()
            .ToDictionary(f => f.GetProperty("name").GetString()!, f => f.GetProperty("isFromFile").GetBoolean());
        files["Sung"].Should().BeFalse();
        files["Chosen"].Should().BeTrue();
    }

    [Fact]
    public async Task A_link_plays_the_recording_until_it_is_revoked()
    {
        var (owner, song, file) = await RecordedAsync();
        var token = (await host.PostAsync($"/api/songs/{song.Key}/share-link", owner)).Body.GetProperty("token").GetString();

        (await host.GetAsync($"/api/play/{song.Key}/{token}/audio/{file}", null)).Status.Should().Be(HttpStatusCode.OK);
        (await host.GetAsync($"/api/play/{song.Key}/x{token}/audio/{file}", null)).Status.Should().Be(HttpStatusCode.NotFound);
        await host.SendAsync(HttpMethod.Delete, $"/api/songs/{song.Key}/share-link", owner);
        (await host.GetAsync($"/api/play/{song.Key}/{token}/audio/{file}", null)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task What_is_not_a_recording_or_has_no_declaration_is_refused()
    {
        var owner = await host.UserAsync("ann");
        var song = await host.CreateSongAsync(owner);

        (await AddAsync(song, owner, "not a sound"u8.ToArray())).Error.Should().Be("audioUnreadable");
        (await AddAsync(song, owner, OpusFile.Make(seconds: 601))).Error.Should().Be("audioTooLong");
        (await AddAsync(song, owner, Sound(), rights: "")).Error.Should().Be("audioRights");
        (await AddAsync(song, owner, Sound(), rights: "1")).Error.Should().Be("audioRights");
        (await AddAsync(song, owner, Sound(), source: "File")).Error.Should().Be("audioSource");
        (await AddAsync(song, owner, Sound(), name: "%20")).Error.Should().Be("audioName");
        (await host.GetAsync($"/api/songs/{song.Key}/audio", owner)).Body.GetProperty("files").GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task An_owner_pays_for_a_file_once_and_only_for_as_much_as_they_may()
    {
        var owner = await host.UserAsync("ann");
        var (first, second) = (await host.CreateSongAsync(owner), await host.CreateSongAsync(owner));
        var large = Sound(MintbeatsWebAppFactory.MaxAudioBytes / 2);

        await AddedAsync(first, owner, large);
        await AddedAsync(second, owner, large);
        var used = (await host.GetAsync($"/api/songs/{second.Key}/audio", owner)).Body.GetProperty("usedBytes").GetInt64();
        used.Should().Be(large.Length);
        (await AddAsync(second, owner, Sound(MintbeatsWebAppFactory.MaxAudioBytes / 2))).Error.Should().Be("audioFull");
    }

    [Fact]
    public async Task A_recording_is_removed_only_when_nothing_plays_it()
    {
        var (owner, song, file) = await RecordedAsync();
        var url = $"/api/songs/{song.Key}/audio/{file}";
        (await host.SendAsync(HttpMethod.Delete, url, owner)).Error.Should().Be("audioInUse");
        (await host.PostAsync($"/api/songs/{song.Key}/versions", owner, new { name = "First" })).Status.Should().Be(HttpStatusCode.OK);
        await host.SaveAsync(song, owner, new { baseVersion = 1, origin = "t", tracks = new[] { new { id = "t1", value = (object?)null } } });
        (await host.SendAsync(HttpMethod.Delete, url, owner)).Error.Should().Be("audioInUse");

        var version = (await host.GetAsync($"/api/songs/{song.Key}/versions", owner)).Body[0].GetProperty("key").GetString();
        await host.SendAsync(HttpMethod.Delete, $"/api/songs/{song.Key}/versions/{version}", owner);
        (await host.SendAsync(HttpMethod.Delete, url, owner)).Status.Should().Be(HttpStatusCode.NoContent);
        (await host.GetAsync(url, owner)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_recording_that_is_an_instrument_counts_as_played_and_goes_along_with_a_copy()
    {
        var owner = await host.UserAsync("ann");
        var song = await host.CreateSongAsync(owner);
        var file = await AddedAsync(song, owner, Sound());
        await host.SaveAsync(song, owner, new { baseVersion = 0, origin = "t", tracks = new[] { new { id = "t1", value = new { name = "Voice", instrument = $"sample:{file}:60" } } } });

        (await host.SendAsync(HttpMethod.Delete, $"/api/songs/{song.Key}/audio/{file}", owner)).Error.Should().Be("audioInUse");
        var copy = (await host.PostAsync($"/api/songs/{song.Key}/copy", owner, new { title = "Copy" })).Body.GetProperty("key").GetString();
        (await host.GetAsync($"/api/songs/{copy}/audio/{file}", owner)).Status.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_copy_keeps_its_sound_and_the_file_goes_with_the_last_song_that_has_it()
    {
        var (owner, song, file) = await RecordedAsync();
        var files = host.Factory.Services.GetRequiredService<AudioFiles>();
        var sweep = host.Factory.Services.GetRequiredService<AudioSweep>();
        var copy = (await host.PostAsync($"/api/songs/{song.Key}/copy", owner, new { title = "Copy" })).Body.GetProperty("key").GetString()!;
        var contents = host.Factory.Services.CreateScope().ServiceProvider.GetRequiredService<SongContentStore>();

        await contents.DeleteAllOfAsync(song.Id, CancellationToken.None);
        await host.WaitForIndexesAsync();
        File.SetLastWriteTimeUtc(files.Find(file)!, DateTime.UtcNow - AudioSweep.Age - TimeSpan.FromHours(1));
        await sweep.RunAsync(CancellationToken.None);
        (await host.GetAsync($"/api/songs/{copy}/audio/{file}", owner)).Status.Should().Be(HttpStatusCode.OK);

        await contents.DeleteAllOfAsync("songs/" + copy, CancellationToken.None);
        await host.WaitForIndexesAsync();
        await sweep.RunAsync(CancellationToken.None);
        files.Find(file).Should().BeNull();
    }
}
