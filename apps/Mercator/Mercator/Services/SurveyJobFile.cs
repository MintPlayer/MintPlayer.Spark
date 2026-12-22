using System.Buffers.Binary;

namespace Mercator.Services;

/// <summary>
/// A Trimble <c>.job</c> as a drawing keeps it (field scans PRD D32): every record as it came, but the bodies of the login of a
/// correction service (<c>0x97</c>) and of the job's properties (<c>0x80</c>), which are emptied in place: every byte of them 0, and
/// their checksums made again. Nothing else moves, so the job keeps its length and every record stands where it stood. The server does
/// this itself: no browser is trusted to have done it.
/// </summary>
/// <remarks>
/// The records are found as the browser's reader finds them (<c>libs/mercator/formats/src/job-frames.ts</c>, <c>readJobFrames</c>):
/// a record begins at a 0x2a that has the bytes of a record's start around it and a time that can be a record's; its body ends 6
/// bytes before the next one begins, with a CRC-16 (ARC) of the record. A job of a version that was not checked, or whose records do
/// not hold their checksums as the reader requires, is not kept: then it is not known where the login is. On the 59 jobs of a whole
/// controller and 436 more, the reader sees the emptied job record for record as the job (S15, PRD §8).
/// </remarks>
public static class SurveyJobFile
{
    /// <summary>How a kept job is served: a file to download, never a page.</summary>
    public const string ContentType = "application/octet-stream";

    /// <summary>The largest job kept. The 59 jobs of a whole controller are 3 kB to 670 kB.</summary>
    public const long MostBytes = 64L * 1024 * 1024;

    private const int Header = 50;
    private const int Login = 0x97;
    private const int Properties = 0x80;

    private static ReadOnlySpan<byte> Magic => "Trimble General Survey Journal"u8;

    /// <summary>Format, software and database version of the jobs the reader was checked against (job-frames.ts, KNOWN_VERSIONS).</summary>
    private static readonly (int Format, int Software, int Database)[] KnownVersions = [(4, 19, 7), (4, 5138, 10)];

    /// <summary>Whether the bytes begin as a Trimble job, whatever its version.</summary>
    public static bool IsJob(ReadOnlySpan<byte> head) => head.Length >= Header && head.StartsWith(Magic);

    /// <summary>
    /// The job with the bodies of its login and its properties emptied, or null when it is not a job whose records can be found: another
    /// version, a broken start, or a record that fails its checksum.
    /// </summary>
    public static byte[]? Kept(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length < Header + 2 || !bytes.StartsWith(Magic)) return null;
        var version = ((int)BinaryPrimitives.ReadUInt16LittleEndian(bytes[43..]), (int)BinaryPrimitives.ReadUInt16LittleEndian(bytes[45..]), (int)bytes[47]);
        if (!KnownVersions.Contains(version)) return null;
        if (bytes[Header] != 0 || bytes[Header + 1] != 0) return null;

        var starts = new List<int>();
        for (var i = Header + 4; i + 21 <= bytes.Length; i++)
        {
            if (bytes[i] != 0x2a || bytes[i - 1] < 0x30 || bytes[i - 1] > 0x3f || bytes[i - 2] > 3 || bytes[i - 3] != 0 || bytes[i - 4] != 0) continue;
            var time = BinaryPrimitives.ReadDoubleLittleEndian(bytes[(i + 11)..]);
            if (time is > 1.0e9 and < 2.4e9) starts.Add(i);
        }
        if (starts.Count == 0 || starts[0] != Header + 4) return null;

        var kept = bytes.ToArray();
        for (var k = 0; k < starts.Count; k++)
        {
            var at = starts[k];
            // The two records are below 0xcb, where the versions number records alike.
            var type = BinaryPrimitives.ReadUInt16LittleEndian(bytes[(at + 5)..]);
            var seq = BinaryPrimitives.ReadUInt16LittleEndian(bytes[(at + 7)..]);
            var end = k + 1 < starts.Count ? starts[k + 1] - 6 : bytes.Length;
            if (type is Login or Properties)
            {
                if (end - 2 <= at + 21) continue;
                kept.AsSpan((at + 21)..(end - 2)).Clear();
                BinaryPrimitives.WriteUInt16LittleEndian(kept.AsSpan(end - 2), Crc16(kept, at - 2, end - 2));
                continue;
            }
            // The record of the job's own state is rewritten by the software afterwards, without its checksum (job-frames.ts).
            if (seq == 16 && type is 0x33 or 0x55) continue;
            if (end < at + 23 || Crc16(kept, at - 2, end - 2) != BinaryPrimitives.ReadUInt16LittleEndian(kept.AsSpan(end - 2))) return null;
        }
        return kept;
    }

    private static readonly ushort[] CrcTable = MakeCrcTable();

    private static ushort[] MakeCrcTable()
    {
        var table = new ushort[256];
        for (var n = 0; n < 256; n++)
        {
            var c = n;
            for (var k = 0; k < 8; k++) c = (c & 1) != 0 ? (c >> 1) ^ 0xa001 : c >> 1;
            table[n] = (ushort)c;
        }
        return table;
    }

    /// <summary>The CRC-16 "ARC" (polynomial 0x8005, reflected, starting at 0) of <c>bytes[from..to]</c>.</summary>
    internal static ushort Crc16(ReadOnlySpan<byte> bytes, int from, int to)
    {
        var c = 0;
        for (var i = from; i < to; i++) c = (c >> 8) ^ CrcTable[(c ^ bytes[i]) & 0xff];
        return (ushort)c;
    }
}
