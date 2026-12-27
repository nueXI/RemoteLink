using System.Buffers.Binary;

namespace RemoteLink.Api.Screens;

/// <summary>
/// Binary messages sent to viewers. Little-endian, 16-byte header, then the payload.
/// Mirrored in RemoteLink.Client/src/screen/connection.ts.
/// <code>
///  video: 0 kind | 1 flags (1 = keyframe, 2 = pointer on this screen) | 2 width | 4 height
///         6 pointer x | 8 pointer y (0..65535 across the screen) | 12 capture time, ms
///  audio: 0 kind | 1 channels | 4 sample rate — payload is interleaved 16-bit PCM
/// </code>
/// </summary>
public static class FramePacket
{
    public const int HeaderSize = 16;
    private const byte H264 = 1, Jpeg = 2, AudioPcm = 3;

    public static byte[] Video(bool jpeg, byte[] payload, bool keyFrame, int width, int height, ScreenGrabber source, uint timeMs)
    {
        var packet = new byte[HeaderSize + payload.Length];
        var span   = packet.AsSpan();
        var cursor = source.Cursor;
        span[0] = jpeg ? Jpeg : H264;
        span[1] = (byte)((keyFrame ? 1 : 0) | (cursor.Visible ? 2 : 0));
        BinaryPrimitives.WriteUInt16LittleEndian(span[2..], (ushort)width);
        BinaryPrimitives.WriteUInt16LittleEndian(span[4..], (ushort)height);
        BinaryPrimitives.WriteUInt16LittleEndian(span[6..], (ushort)(cursor.X * 65535L / source.Bounds.Width));
        BinaryPrimitives.WriteUInt16LittleEndian(span[8..], (ushort)(cursor.Y * 65535L / source.Bounds.Height));
        BinaryPrimitives.WriteUInt32LittleEndian(span[12..], timeMs);
        payload.CopyTo(span[HeaderSize..]);
        return packet;
    }

    public static byte[] Audio(ReadOnlySpan<byte> pcm, int sampleRate, int channels)
    {
        var packet = new byte[HeaderSize + pcm.Length];
        var span   = packet.AsSpan();
        span[0] = AudioPcm;
        span[1] = (byte)channels;
        BinaryPrimitives.WriteUInt32LittleEndian(span[4..], (uint)sampleRate);
        pcm.CopyTo(span[HeaderSize..]);
        return packet;
    }
}
