namespace Jellyfin.Plugin.HeimstattPdfReader;

/// <summary>
/// Holds back what is written up to a limit. Once the limit is exceeded, everything is passed on to the
/// target stream as it is, so a response of any size needs no more memory than the limit.
/// </summary>
public sealed class LimitedBufferStream : Stream
{
    private readonly Stream _target;
    private readonly int _limit;
    private readonly MemoryStream _buffer = new();

    public LimitedBufferStream(Stream target, int limit)
    {
        _target = target;
        _limit = limit;
    }

    /// <summary>Gets a value indicating whether the limit was exceeded and the data was passed on.</summary>
    public bool PassedThrough { get; private set; }

    public override bool CanRead => false;

    public override bool CanSeek => false;

    public override bool CanWrite => true;

    public override long Length => throw new NotSupportedException();

    public override long Position
    {
        get => throw new NotSupportedException();
        set => throw new NotSupportedException();
    }

    public byte[] GetBufferedData() => _buffer.ToArray();

    public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
    {
        if (!PassedThrough)
        {
            if (_buffer.Length + buffer.Length <= _limit)
            {
                _buffer.Write(buffer.Span);
                return;
            }

            PassedThrough = true;
            await _target.WriteAsync(_buffer.GetBuffer().AsMemory(0, (int)_buffer.Length), cancellationToken).ConfigureAwait(false);
            _buffer.SetLength(0);
        }

        await _target.WriteAsync(buffer, cancellationToken).ConfigureAwait(false);
    }

    public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
        => WriteAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

    // the server does not allow synchronous writes to the response either
    public override void Write(byte[] buffer, int offset, int count)
        => WriteAsync(buffer.AsMemory(offset, count)).AsTask().GetAwaiter().GetResult();

    // what is held back cannot be flushed yet
    public override Task FlushAsync(CancellationToken cancellationToken)
        => PassedThrough ? _target.FlushAsync(cancellationToken) : Task.CompletedTask;

    public override void Flush()
    {
        if (PassedThrough)
        {
            _target.Flush();
        }
    }

    public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();

    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

    public override void SetLength(long value) => throw new NotSupportedException();

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _buffer.Dispose();
        }

        base.Dispose(disposing);
    }
}
