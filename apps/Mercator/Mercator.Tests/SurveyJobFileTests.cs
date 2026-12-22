using System.Buffers.Binary;
using System.Text;
using Mercator.Services;

namespace Mercator.Tests;

/// <summary>
/// A survey's job as a drawing keeps it (field scans PRD D32, S15): the bodies of the login of a correction service (0x97) and of the
/// job's properties (0x80) emptied in place with their checksums made again, every other byte as it came, and a job whose records
/// can't be found not kept at all. The jobs are made here, the way the browser's tests make theirs (job-builder.testing.ts); no real
/// survey is used.
/// </summary>
public sealed class SurveyJobFileTests
{
    /// <summary>A record of a made-up job: its type, its id and its body.</summary>
    internal sealed record Frame(int Type, int Seq, byte[] Body);

    internal static readonly byte[] MadeUpLogin = Encoding.ASCII.GetBytes("made-up-user\0made-up-secret\0");
    internal static readonly byte[] MadeUpProperties = Encoding.ASCII.GetBytes("Made-up operator\0Made-up reference\0");

    /// <summary>A job of these records: the header, then each record with its CRC, and 4 bytes between records.</summary>
    internal static byte[] Job(IReadOnlyList<Frame> frames, (int Format, int Software, int Database)? version = null, int? damaged = null)
    {
        var (format, software, database) = version ?? (4, 19, 7);
        var bytes = new List<byte>(Encoding.ASCII.GetBytes("Trimble General Survey Journal"));
        while (bytes.Count < 43) bytes.Add(0);
        bytes.AddRange([(byte)format, (byte)(format >> 8), (byte)software, (byte)(software >> 8), (byte)database, 0, 0, 0, 0]);
        for (var i = 0; i < frames.Count; i++)
        {
            var frame = frames[i];
            var whole = new List<byte> { 0, 0x31, 0x2a, 0, 0, 0, 0, (byte)frame.Type, (byte)(frame.Type >> 8), (byte)frame.Seq, (byte)(frame.Seq >> 8), 0, 0 };
            whole.AddRange(BitConverter.GetBytes(1.5e9));
            whole.AddRange([0xc4, 0xff]);
            whole.AddRange(frame.Body);
            var sum = SurveyJobFile.Crc16([.. whole], 0, whole.Count);
            // A damaged record keeps the checksum it was written with.
            if (damaged == i) whole[^1] ^= 0xff;
            bytes.AddRange(whole);
            bytes.AddRange([(byte)sum, (byte)(sum >> 8)]);
            if (i + 1 < frames.Count) bytes.AddRange([0x11, 0x22, 0, 0]);
        }
        return [.. bytes];
    }

    /// <summary>A job with a point, the login and the properties in the middle, and the record of the job's own state last.</summary>
    internal static byte[] MadeUpJob(int? damaged = null, (int, int, int)? version = null) => Job(
    [
        new(0x00, 1, Encoding.ASCII.GetBytes("\0Made-up job\0")),
        new(0x97, 2, MadeUpLogin),
        new(0x02, 3, Encoding.ASCII.GetBytes("\0\0P1\0")),
        new(0x80, 4, MadeUpProperties),
        new(0x33, 16, Encoding.ASCII.GetBytes("\0state\0")),
    ], version, damaged);

    private static int IndexOf(byte[] bytes, byte[] part) => bytes.AsSpan().IndexOf(part);

    [Fact]
    public void Empties_the_login_and_the_properties_in_place_and_leaves_every_other_byte()
    {
        var job = MadeUpJob();
        var kept = SurveyJobFile.Kept(job)!;

        kept.Length.Should().Be(job.Length);
        IndexOf(kept, Encoding.ASCII.GetBytes("made-up-secret")).Should().Be(-1);
        IndexOf(kept, Encoding.ASCII.GetBytes("Made-up operator")).Should().Be(-1);
        var login = IndexOf(job, MadeUpLogin);
        var properties = IndexOf(job, MadeUpProperties);
        kept.AsSpan(login, MadeUpLogin.Length).ToArray().Should().Equal(new byte[MadeUpLogin.Length]);
        kept.AsSpan(properties, MadeUpProperties.Length).ToArray().Should().Equal(new byte[MadeUpProperties.Length]);

        // Only the two bodies and their checksums changed.
        var changed = Enumerable.Range(0, job.Length).Where(i => job[i] != kept[i]).ToList();
        changed.Should().OnlyContain(i => (i >= login && i < login + MadeUpLogin.Length + 2) || (i >= properties && i < properties + MadeUpProperties.Length + 2));
        IndexOf(kept, Encoding.ASCII.GetBytes("Made-up job")).Should().BeGreaterThan(0);
        IndexOf(kept, Encoding.ASCII.GetBytes("P1")).Should().BeGreaterThan(0);

        // Each emptied record holds its checksum again: a reader that sums them, as Trimble's may, finds no damage.
        foreach (var body in new[] { login, properties })
        {
            var length = body == login ? MadeUpLogin.Length : MadeUpProperties.Length;
            var start = body - 21 - 2;
            BinaryPrimitives.ReadUInt16LittleEndian(kept.AsSpan(body + length)).Should().Be(SurveyJobFile.Crc16(kept, start, body + length));
        }
        SurveyJobFile.Kept(kept).Should().Equal(kept);
    }

    [Fact]
    public void Keeps_a_job_of_the_version_of_2019_and_no_job_whose_records_it_cannot_find()
    {
        SurveyJobFile.Kept(MadeUpJob(version: (4, 5138, 10))).Should().NotBeNull();
        // Another version: where its login is, is not known.
        SurveyJobFile.Kept(MadeUpJob(version: (4, 20, 1))).Should().BeNull();
        // A record that fails its checksum was split in the wrong place, so the login may be in another record.
        SurveyJobFile.Kept(MadeUpJob(damaged: 2)).Should().BeNull();
        // The record of the job's state is rewritten afterwards without its checksum, as in every real job.
        SurveyJobFile.Kept(MadeUpJob(damaged: 4)).Should().NotBeNull();
        SurveyJobFile.Kept(Encoding.ASCII.GetBytes("Trimble Survey Controller 1.0")).Should().BeNull();
        SurveyJobFile.Kept(Encoding.ASCII.GetBytes("Point,X,Y,Z\nP1,1,2,3\n")).Should().BeNull();
        SurveyJobFile.IsJob(MadeUpJob()).Should().BeTrue();
        SurveyJobFile.IsJob(Encoding.ASCII.GetBytes("Trimble General")).Should().BeFalse();
    }
}
