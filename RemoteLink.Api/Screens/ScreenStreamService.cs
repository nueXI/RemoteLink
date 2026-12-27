using System.Diagnostics;
using System.Runtime.InteropServices;

namespace RemoteLink.Api.Screens;

/// <summary>
/// Captures, encodes and hands frames to viewers from one dedicated thread.
/// H.264 runs at a constant rate even when nothing changes (repeats are a few bytes), because browsers'
/// video buffers stall on gaps. JPEG frames are only produced when the picture actually changed.
/// </summary>
public sealed class ScreenStreamService(
    ScreenSessions sessions,
    H264Encoder h264,
    ILogger<ScreenStreamService> logger) : BackgroundService
{
    private const int MaxJpegFps = 30;

    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        Task.Factory.StartNew(() => Run(stoppingToken), CancellationToken.None,
            TaskCreationOptions.LongRunning, TaskScheduler.Default);

    private void Run(CancellationToken ct)
    {
        using var jpeg = new JpegFrameEncoder();
        bool errorLogged = false;

        while (!ct.IsCancellationRequested)
        {
            try
            {
                sessions.Watched.Wait(ct);
                timeBeginPeriod(1); // the default 15 ms sleep granularity cannot pace 60 fps
                try { Stream(jpeg, () => errorLogged = false, ct); }
                finally { timeEndPeriod(1); }
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex)
            {
                if (!errorLogged) logger.LogWarning(ex, "Screen capture failed, retrying");
                errorLogged = true;
                ct.WaitHandle.WaitOne(1_000); // e.g. the lock screen; keep trying until the desktop is back
            }
        }
    }

    /// <summary>Streams until nobody is watching.</summary>
    private void Stream(JpegFrameEncoder jpeg, Action onHealthy, CancellationToken ct)
    {
        ScreenGrabber? grabber = null;
        var clock = Stopwatch.StartNew();
        var stats = new Stats();
        double nextTick = 0, nextJpeg = 0, nextScreenCheck = 0, nextStats = 1000;
        int screenIndex = -1;
        bool h264Stale = true, jpegStale = true; // the encoder has not seen the latest picture

        try
        {
            while (!ct.IsCancellationRequested && sessions.Watched.IsSet)
            {
                double start   = clock.Elapsed.TotalMilliseconds;
                var    quality = sessions.Quality;

                if (screenIndex != sessions.ScreenIndex || start >= nextScreenCheck)
                {
                    screenIndex     = sessions.ScreenIndex;
                    nextScreenCheck = start + 1000;
                    var screen = sessions.CurrentScreen;
                    if (grabber is null || grabber.DeviceName != screen.DeviceName || grabber.Bounds != screen.Bounds)
                    {
                        grabber?.Dispose();
                        grabber = null;
                        grabber = new ScreenGrabber(screen.DeviceName, screen.Bounds, logger);
                    }
                }

                if (grabber!.Grab()) h264Stale = jpegStale = true;
                double grabbed = clock.Elapsed.TotalMilliseconds;
                uint   time    = (uint)(Environment.TickCount64 & uint.MaxValue);

                bool anyH264 = false, needKey = false, anyJpeg = false, needJpeg = false;
                foreach (var client in sessions.Clients)
                {
                    anyH264  |= client.Mode == VideoMode.H264;
                    anyJpeg  |= client.Mode == VideoMode.Jpeg;
                    needKey  |= client.WantsKeyFrame;
                    needJpeg |= client.WantsJpeg;
                }

                if (anyH264)
                {
                    var (width, height) = quality.Fit(grabber.Bounds.Width, grabber.Bounds.Height);
                    if (h264.Configure(grabber.Bounds.Width, grabber.Bounds.Height, width, height, quality.Fps, quality.BitRate))
                    {
                        if (h264Stale || !h264.HasPicture) h264.Load(grabber.Frame);
                        h264Stale = false;

                        if (h264.Encode(needKey) is { } frame)
                        {
                            var packet = FramePacket.Video(false, frame.Data, frame.IsKeyFrame, width, height, grabber, time);
                            foreach (var client in sessions.Clients) client.SendH264(packet, frame.IsKeyFrame);
                        }
                    }
                }

                if (anyJpeg && (jpegStale || needJpeg) && start >= nextJpeg)
                {
                    var data   = jpeg.Encode(grabber.Frame, quality, out int width, out int height);
                    var packet = FramePacket.Video(true, data, true, width, height, grabber, time);
                    foreach (var client in sessions.Clients) client.SendJpeg(packet);
                    jpegStale = false;
                    nextJpeg    = start + 1000.0 / MaxJpegFps - 2;
                }

                onHealthy();
                double end = clock.Elapsed.TotalMilliseconds;
                stats.Add(grabbed - start, end - grabbed);
                if (end >= nextStats)
                {
                    nextStats = end + 1000;
                    sessions.BroadcastJson(stats.Flush(grabber.Method, anyH264 ? h264.CodecName : null));
                }

                nextTick = Math.Max(nextTick + 1000.0 / quality.Fps, end - 1000.0 / quality.Fps);
                int wait = (int)(nextTick - end);
                if (wait > 0) Thread.Sleep(wait);
            }
        }
        finally
        {
            grabber?.Dispose();
            h264.Close();
        }
    }

    private sealed class Stats
    {
        private double _capture, _encode;
        private int _count;

        public void Add(double capture, double encode) { _capture += capture; _encode += encode; _count++; }

        public object Flush(string method, string? encoder)
        {
            var message = new
            {
                t = "stats", method, encoder,
                captureMs = Math.Round(_capture / Math.Max(1, _count), 1),
                encodeMs  = Math.Round(_encode / Math.Max(1, _count), 1)
            };
            _capture = _encode = _count = 0;
            return message;
        }
    }

    [DllImport("winmm.dll")] private static extern uint timeBeginPeriod(uint ms);
    [DllImport("winmm.dll")] private static extern uint timeEndPeriod(uint ms);
}
