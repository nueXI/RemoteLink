using System.Net.WebSockets;
using System.Text.Json;
using System.Threading.Channels;

namespace RemoteLink.Api.Screens;

public enum VideoMode { None, H264, Jpeg }

/// <summary>One connected viewer: its preferences and its private send queue.</summary>
public sealed class ScreenClient(WebSocket socket, bool isThisPc)
{
    /// <summary>
    /// The viewer runs on the PC being shown. It may look, but controlling would fight over the one real pointer,
    /// and playing the PC's sound would record itself.
    /// </summary>
    public bool IsThisPc { get; } = isThisPc;

    // About a third of a second at 30 fps. Beyond this the viewer is falling behind, not jittering.
    private const int MaxQueuedVideo = 10;

    private readonly Channel<(ReadOnlyMemory<byte> Data, WebSocketMessageType Type, bool IsVideo)> _queue =
        Channel.CreateUnbounded<(ReadOnlyMemory<byte>, WebSocketMessageType, bool)>(new() { SingleReader = true });

    private int _queuedVideo;
    private volatile bool _needsKeyFrame = true;
    private volatile bool _needsJpeg = true;
    private volatile VideoMode _mode;

    public volatile bool WantsAudio;

    public VideoMode Mode
    {
        get => _mode;
        set { _needsKeyFrame = _needsJpeg = true; _mode = value; }
    }

    /// <summary>Waiting for an entry point, and drained enough to take one.</summary>
    public bool WantsKeyFrame => _mode == VideoMode.H264 && _needsKeyFrame && Volatile.Read(ref _queuedVideo) <= 1;

    /// <summary>Missed the latest picture, and is now ready for it.</summary>
    public bool WantsJpeg => _mode == VideoMode.Jpeg && _needsJpeg && Volatile.Read(ref _queuedVideo) <= 1;

    public void RequestKeyFrame() => _needsKeyFrame = true;

    public void SendH264(ReadOnlyMemory<byte> message, bool isKeyFrame)
    {
        if (_mode != VideoMode.H264) return;
        if (Volatile.Read(ref _queuedVideo) >= MaxQueuedVideo) _needsKeyFrame = true;
        if (_needsKeyFrame)
        {
            // Deltas are useless without the frames before them, so skip straight to the next entry point.
            if (!isKeyFrame || Volatile.Read(ref _queuedVideo) > 1) return;
            _needsKeyFrame = false;
        }
        Enqueue(message, WebSocketMessageType.Binary, isVideo: true);
    }

    public void SendJpeg(ReadOnlyMemory<byte> message)
    {
        if (_mode != VideoMode.Jpeg) return;
        if (Volatile.Read(ref _queuedVideo) > 1) { _needsJpeg = true; return; }
        _needsJpeg = false;
        Enqueue(message, WebSocketMessageType.Binary, isVideo: true);
    }

    public void SendAudio(ReadOnlyMemory<byte> message)
    {
        if (WantsAudio) Enqueue(message, WebSocketMessageType.Binary, isVideo: false);
    }

    public void SendJson(object message) =>
        Enqueue(JsonSerializer.SerializeToUtf8Bytes(message, JsonSerializerOptions.Web), WebSocketMessageType.Text, isVideo: false);

    private void Enqueue(ReadOnlyMemory<byte> data, WebSocketMessageType type, bool isVideo)
    {
        if (isVideo) Interlocked.Increment(ref _queuedVideo);
        _queue.Writer.TryWrite((data, type, isVideo));
    }

    public async Task RunSenderAsync(CancellationToken ct)
    {
        await foreach (var (data, type, isVideo) in _queue.Reader.ReadAllAsync(ct))
        {
            await socket.SendAsync(data, type, endOfMessage: true, ct);
            if (isVideo) Interlocked.Decrement(ref _queuedVideo);
        }
    }
}
