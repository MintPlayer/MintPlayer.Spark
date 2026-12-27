using System.Buffers.Binary;

namespace Mintbeats.Services;

/// <summary>What an Ogg Opus file says about itself.</summary>
public sealed record OggOpusInfo(int Channels, double Seconds);

/// <summary>
/// Reads the structure of an Ogg file with one Opus stream (RFC 3533, RFC 7845), the only thing the server takes as a recording
/// (docs/mintbeats_PRD.md D58). The sound is not decoded; every page has to follow from the one before, to the very last byte, so
/// nothing else can hide in the file.
/// </summary>
public static class OggOpus
{
    private const int PageHeader = 27;
    private const int Rate = 48_000;

    /// <summary>Null when it is anything else.</summary>
    public static OggOpusInfo? Read(Stream file)
    {
        Span<byte> header = stackalloc byte[PageHeader];
        Span<byte> lacing = stackalloc byte[255];
        var body = new byte[255 * 255];
        uint serial = 0;
        int channels = 0, preSkip = 0;
        long granule = 0;

        for (uint sequence = 0; ; sequence++)
        {
            if (file.ReadAtLeast(header, PageHeader, throwOnEndOfStream: false) < PageHeader || !header.StartsWith("OggS"u8) || header[4] != 0)
                return null;
            var flags = header[5];
            var position = BinaryPrimitives.ReadInt64LittleEndian(header[6..]);
            var stream = BinaryPrimitives.ReadUInt32LittleEndian(header[14..]);
            if (sequence == 0)
                serial = stream;
            // The first page begins the stream, and no other one does.
            if (stream != serial || BinaryPrimitives.ReadUInt32LittleEndian(header[18..]) != sequence || (flags & 2) != 0 != (sequence == 0))
                return null;

            var segments = lacing[..header[26]];
            if (file.ReadAtLeast(segments, segments.Length, throwOnEndOfStream: false) < segments.Length)
                return null;
            var length = 0;
            foreach (var segment in segments)
                length += segment;
            var content = body.AsSpan(0, length);
            if (file.ReadAtLeast(content, length, throwOnEndOfStream: false) < length)
                return null;

            if (sequence == 0)
            {
                // Mapping family 0 is mono or stereo.
                if (length < 19 || !content.StartsWith("OpusHead"u8) || content[8] > 15 || content[9] is not (1 or 2) || content[18] != 0)
                    return null;
                channels = content[9];
                preSkip = BinaryPrimitives.ReadUInt16LittleEndian(content[10..]);
            }
            else if (sequence == 1)
            {
                if (!content.StartsWith("OpusTags"u8))
                    return null;
            }
            // -1: no packet ends on this page.
            else if (position != -1)
            {
                if (position < granule)
                    return null;
                granule = position;
            }

            if ((flags & 4) == 0)
                continue;
            var frames = granule - preSkip;
            return sequence >= 2 && frames > 0 && file.ReadByte() == -1 ? new(channels, (double)frames / Rate) : null;
        }
    }
}
