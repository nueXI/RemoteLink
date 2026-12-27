using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using RemoteLink.Api.Services;

namespace RemoteLink.Api.Screens;

/// <summary>
/// The /ws/screen endpoint. Viewers send small JSON commands ({"t": "move", ...}); the server sends JSON
/// state plus the binary packets described in <see cref="FramePacket"/>. The first command must be "auth".
/// </summary>
public sealed class ScreenSocket(
    AccessToken accessToken,
    ScreenSessions sessions,
    AudioCaptureService audio,
    RemoteInputService input,
    ILogger<ScreenSocket> logger)
{
    private const int MaxMessageBytes = 1024 * 1024;
    private const int MaxReports = 30, MaxReportLength = 400;
    private static readonly TimeSpan AuthTimeout = TimeSpan.FromSeconds(10);

    private int _lastViewer;

    public async Task HandleAsync(HttpContext context)
    {
        if (!context.WebSockets.IsWebSocketRequest)
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }

        using var socket = await context.WebSockets.AcceptWebSocketAsync();
        using var cts    = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
        try
        {
            if (!await AuthenticateAsync(socket, cts.Token))
            {
                await socket.CloseAsync(WebSocketCloseStatus.PolicyViolation, "unauthorized", cts.Token);
                return;
            }
            await ServeAsync(socket, cts, IsThisPc(context.Connection), Clean(context.Request.Headers.UserAgent.ToString()));
        }
        catch (Exception ex) when (ex is WebSocketException or OperationCanceledException)
        {
            // The viewer went away.
        }
    }

    private async Task<bool> AuthenticateAsync(WebSocket socket, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(AuthTimeout);
        using var message = await ReceiveAsync(socket, timeout.Token);
        return message?.RootElement is { ValueKind: JsonValueKind.Object } root
            && Text(root, "t") == "auth"
            && accessToken.IsValid(Text(root, "token"));
    }

    private async Task ServeAsync(WebSocket socket, CancellationTokenSource cts, bool isThisPc, string browser)
    {
        int  id      = Interlocked.Increment(ref _lastViewer), reports = 0;
        long started = Environment.TickCount64;
        logger.LogInformation("Viewer {Id} connected: {Browser}", id, browser);
        var client      = new ScreenClient(socket, isThisPc);
        var heldButtons = new HashSet<int>();
        sessions.Add(client);
        var sender = client.RunSenderAsync(cts.Token);
        try
        {
            while (await ReceiveAsync(socket, cts.Token) is { } message)
            {
                using (message)
                {
                    if (Text(message.RootElement, "t") == "report")
                    {
                        // Phones have no console to look at, so what they say goes in the log here.
                        if (reports++ < MaxReports)
                            logger.LogInformation("Viewer {Id}: {Report}", id, Clean(Text(message.RootElement, "text")));
                        continue;
                    }
                    try { Execute(client, message.RootElement, heldButtons); }
                    catch (Exception ex) when (ex is InvalidOperationException or KeyNotFoundException or FormatException)
                    {
                        logger.LogDebug("Ignored malformed screen command: {Message}", ex.Message);
                    }
                }
            }
        }
        finally
        {
            sessions.Remove(client);
            logger.LogInformation("Viewer {Id} left after {Seconds} s", id, (Environment.TickCount64 - started) / 1000);
            audio.UpdateDemand();
            // Never leave the PC mid-drag because a phone lost its connection.
            foreach (var button in heldButtons) input.MouseButton(button, false);
            await cts.CancelAsync();
            try { await sender; }
            catch (Exception ex) when (ex is WebSocketException or OperationCanceledException) { }
        }
    }

    private void Execute(ScreenClient client, JsonElement m, HashSet<int> heldButtons)
    {
        var type = Text(m, "t");
        if (client.IsThisPc && type is "audio" or "move" or "button" or "click" or "wheel" or "text" or "key") return;
        switch (type)
        {
            case "mode":
                sessions.SetMode(client, Text(m, "mode") switch
                {
                    "h264" => VideoMode.H264,
                    "jpeg" => VideoMode.Jpeg,
                    _      => VideoMode.None
                });
                break;
            case "keyframe": client.RequestKeyFrame(); break;
            case "screen":   sessions.SelectScreen(m.GetProperty("index").GetInt32()); break;
            case "quality":  sessions.SelectQuality(Text(m, "quality")); break;
            case "audio":
                client.WantsAudio = m.GetProperty("on").GetBoolean();
                audio.UpdateDemand();
                break;
            case "ping": client.SendJson(new { t = "pong", id = m.GetProperty("id").GetDouble() }); break;

            case "move":
                Move(m);
                break;
            case "button":
            {
                int  button = m.GetProperty("button").GetInt32();
                bool down   = m.GetProperty("down").GetBoolean();
                if (down) heldButtons.Add(button); else heldButtons.Remove(button);
                input.MouseButton(button, down);
                break;
            }
            case "click":
            {
                int button = m.GetProperty("button").GetInt32();
                if (m.TryGetProperty("x", out _)) Move(m);
                input.MouseButton(button, true);
                input.MouseButton(button, false);
                break;
            }
            case "wheel":
                input.MouseScroll(m.GetProperty("dx").GetInt32(), m.GetProperty("dy").GetInt32());
                break;
            case "text": input.TypeText(Text(m, "text") ?? ""); break;
            case "key":
                input.KeyPress(m.GetProperty("vk").GetUInt16(),
                    m.TryGetProperty("mods", out var mods)
                        ? mods.EnumerateArray().Select(k => k.GetUInt16()).ToArray()
                        : []);
                break;
        }
    }

    private void Move(JsonElement m) =>
        input.MoveMouse(m.GetProperty("x").GetDouble(), m.GetProperty("y").GetDouble(), sessions.CurrentScreen.Bounds);

    /// <summary>True for a browser on this PC, whether it used localhost or one of the PC's own addresses.</summary>
    private static bool IsThisPc(ConnectionInfo connection) =>
        connection.RemoteIpAddress is { } remote && (IPAddress.IsLoopback(remote) || remote.Equals(connection.LocalIpAddress));

    /// <summary>Makes text from a viewer safe to put on one line of the log.</summary>
    private static string Clean(string? text) =>
        new((text ?? "").Take(MaxReportLength).Select(c => char.IsControl(c) ? ' ' : c).ToArray());

    private static string? Text(JsonElement m, string name) =>
        m.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    /// <summary>Reads one text message. Returns null when the viewer closes, sends junk, or sends too much.</summary>
    private static async Task<JsonDocument?> ReceiveAsync(WebSocket socket, CancellationToken ct)
    {
        var buffer = new byte[4096];
        using var message = new MemoryStream();
        while (true)
        {
            var result = await socket.ReceiveAsync(buffer.AsMemory(), ct);
            if (result.MessageType != WebSocketMessageType.Text) return null;
            message.Write(buffer, 0, result.Count);
            if (message.Length > MaxMessageBytes) return null;
            if (!result.EndOfMessage) continue;
            try { return JsonDocument.Parse(Encoding.UTF8.GetString(message.GetBuffer(), 0, (int)message.Length)); }
            catch (JsonException) { return null; }
        }
    }
}
