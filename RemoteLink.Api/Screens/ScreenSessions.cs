using System.Collections.Concurrent;
using System.Windows.Forms;

namespace RemoteLink.Api.Screens;

/// <summary>
/// Everything viewers share: who is connected, which display is live and at what quality.
/// There is one capture pipeline, so changing the display or quality changes it for every viewer.
/// </summary>
public sealed class ScreenSessions(H264Encoder h264)
{
    private readonly ConcurrentDictionary<ScreenClient, byte> _clients = new();
    private volatile StreamQuality _quality = StreamQuality.Balanced;
    private volatile int _screenIndex = Math.Max(0, Array.FindIndex(Screen.AllScreens, s => s.Primary));

    /// <summary>Set while someone is watching, so the capture thread can sleep otherwise.</summary>
    public ManualResetEventSlim Watched { get; } = new(false);

    public ICollection<ScreenClient> Clients => _clients.Keys;
    public StreamQuality Quality     => _quality;
    public int           ScreenIndex => _screenIndex;

    public Screen CurrentScreen
    {
        get
        {
            var screens = Screen.AllScreens;
            return _screenIndex < screens.Length ? screens[_screenIndex] : Screen.PrimaryScreen!;
        }
    }

    public void Add(ScreenClient client)
    {
        _clients.TryAdd(client, 0);
        client.SendJson(State(client));
        UpdateWatched();
    }

    public void Remove(ScreenClient client)
    {
        _clients.TryRemove(client, out _);
        UpdateWatched();
    }

    public void SetMode(ScreenClient client, VideoMode mode)
    {
        client.Mode = mode;
        UpdateWatched();
    }

    public void SelectScreen(int index)
    {
        if (index < 0 || index >= Screen.AllScreens.Length) return;
        _screenIndex = index;
        BroadcastState();
    }

    public void SelectQuality(string? name)
    {
        if (StreamQuality.Find(name) is not { } quality) return;
        _quality = quality;
        BroadcastState();
    }

    public void BroadcastJson(object message)
    {
        foreach (var client in Clients) client.SendJson(message);
    }

    private void BroadcastState()
    {
        foreach (var client in Clients) client.SendJson(State(client));
    }

    private object State(ScreenClient client) => new
    {
        t             = "state",
        thisPc        = client.IsThisPc,
        screen        = _screenIndex,
        quality       = _quality.Name,
        h264Available = h264.IsAvailable,
        monitors      = Screen.AllScreens.Select((s, i) => new
        {
            index = i, width = s.Bounds.Width, height = s.Bounds.Height, primary = s.Primary
        })
    };

    private void UpdateWatched()
    {
        if (Clients.Any(c => c.Mode != VideoMode.None)) Watched.Set();
        else Watched.Reset();
    }
}
