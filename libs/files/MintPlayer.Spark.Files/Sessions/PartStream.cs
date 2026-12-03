using System.Buffers;

namespace MintPlayer.Spark.Files.Sessions;

/// <summary>
/// A part's bytes in its multipart section: exactly its declared size. A section that ends early throws
/// <see cref="InvalidDataException"/> on the read that finds it; <see cref="FinishAsync"/> reads what the handler left
/// and checks that nothing follows.
/// </summary>
internal sealed class PartStream(Stream section, long size) : Stream
{
    private long position;

    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => size;

    public override long Position
    {
        get => position;
        set => throw new NotSupportedException();
    }

    public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

    public override int Read(Span<byte> buffer)
    {
        if (position == size || buffer.Length == 0) return 0;
        var read = section.Read(buffer[..(int)Math.Min(buffer.Length, size - position)]);
        return Advance(read);
    }

    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
        => ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        if (position == size || buffer.Length == 0) return 0;
        var read = await section.ReadAsync(buffer[..(int)Math.Min(buffer.Length, size - position)], cancellationToken);
        return Advance(read);
    }

    /// <summary>Reads the rest of the part, then checks the section ends with it.</summary>
    public async Task FinishAsync(CancellationToken cancellationToken)
    {
        var scratch = ArrayPool<byte>.Shared.Rent(64 * 1024);
        try
        {
            while (await ReadAsync(scratch, cancellationToken) > 0)
            {
            }
            if (await section.ReadAsync(scratch.AsMemory(0, 1), cancellationToken) != 0)
                throw new InvalidDataException("A part is longer than its declared size.");
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(scratch);
        }
    }

    private int Advance(int read)
    {
        if (read == 0) throw new InvalidDataException("A part is shorter than its declared size.");
        position += read;
        return read;
    }

    public override void Flush()
    {
    }

    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}
