using System.Drawing;

namespace RemoteLink.Api.Screens;

/// <summary>
/// Keeps an up-to-date picture of one display, pointer included. Uses desktop duplication when the display
/// allows it and GDI otherwise, switching back and forth as displays come, go, or change mode.
/// </summary>
public sealed class ScreenGrabber : IDisposable
{
    private const int RetryDuplicationMs = 3_000;

    private readonly ILogger _logger;
    private DesktopDuplicator? _duplicator;
    private long _retryAt;
    private bool _duplicationUnsupported;
    private CursorState _cursor;
    private byte[]? _previous;
    private bool _first = true;

    public string      DeviceName { get; }
    public Rectangle   Bounds     { get; }
    public DibBuffer   Frame      { get; }
    public CursorState Cursor     => _cursor;
    public string      Method     => _duplicator is null ? "GDI" : "DXGI";

    public ScreenGrabber(string deviceName, Rectangle bounds, ILogger logger)
    {
        DeviceName = deviceName;
        Bounds     = bounds;
        _logger    = logger;
        Frame      = new DibBuffer(bounds.Width, bounds.Height);
        TryStartDuplication();
    }

    /// <summary>Refreshes <see cref="Frame"/>. Returns true when it differs from the last call.</summary>
    public bool Grab()
    {
        if (_duplicator is null && !_duplicationUnsupported && Environment.TickCount64 >= _retryAt)
            TryStartDuplication();

        var cursor        = CursorState.Read(Bounds);
        bool cursorMoved  = cursor != _cursor;
        _cursor           = cursor;

        if (_duplicator is not null)
        {
            try
            {
                bool changed = _duplicator.Update() || cursorMoved || _first;
                if (!changed) return false;

                if (_duplicator.HasImage) _duplicator.CopyTo(Frame);
                else Frame.CopyFromScreen(Bounds);
                cursor.Draw(Frame);
                _first = false;
                return true;
            }
            catch (SharpGen.Runtime.SharpGenException ex)
            {
                // Access is lost on mode changes, UAC prompts and the lock screen. GDI covers the gap.
                _logger.LogDebug("Desktop duplication lost on {Device}: {Message}", DeviceName, ex.Message);
                StopDuplication();
            }
        }

        Frame.CopyFromScreen(Bounds);
        cursor.Draw(Frame);
        return DiffersFromPrevious();
    }

    private bool DiffersFromPrevious()
    {
        var pixels = Frame.Pixels;
        bool changed = _previous is null || _first || !pixels.SequenceEqual(_previous);
        if (changed)
        {
            _previous ??= new byte[pixels.Length];
            pixels.CopyTo(_previous);
        }
        _first = false;
        return changed;
    }

    private void TryStartDuplication()
    {
        try
        {
            _duplicator = new DesktopDuplicator(DeviceName, Bounds.Width, Bounds.Height);
            _first      = true;
            _previous   = null;
        }
        catch (NotSupportedException ex)
        {
            _duplicationUnsupported = true;
            _logger.LogInformation("Using GDI capture for {Device}: {Reason}", DeviceName, ex.Message);
        }
        catch (SharpGen.Runtime.SharpGenException ex)
        {
            _retryAt = Environment.TickCount64 + RetryDuplicationMs;
            _logger.LogDebug("Desktop duplication unavailable on {Device}: {Message}", DeviceName, ex.Message);
        }
    }

    private void StopDuplication()
    {
        _duplicator?.Dispose();
        _duplicator = null;
        _retryAt    = Environment.TickCount64 + RetryDuplicationMs;
        _first      = true;
    }

    public void Dispose()
    {
        _duplicator?.Dispose();
        Frame.Dispose();
    }
}
