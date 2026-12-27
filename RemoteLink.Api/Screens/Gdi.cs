using System.ComponentModel;
using System.Drawing;
using System.Runtime.InteropServices;

namespace RemoteLink.Api.Screens;

/// <summary>A top-down 32-bit BGRX image that GDI can draw into and the encoder can read directly.</summary>
public sealed unsafe class DibBuffer : IDisposable
{
    private readonly IntPtr _bitmap;
    private readonly IntPtr _previous;

    public int    Width  { get; }
    public int    Height { get; }
    public int    Stride => Width * 4;
    public byte*  Bits   { get; }
    public IntPtr Dc     { get; }

    public DibBuffer(int width, int height)
    {
        Width  = width;
        Height = height;
        Dc     = Gdi.CreateCompatibleDC(IntPtr.Zero);

        var info = new Gdi.BitmapInfoHeader
        {
            Size = sizeof(Gdi.BitmapInfoHeader), Width = width, Height = -height, Planes = 1, BitCount = 32
        };
        _bitmap = Gdi.CreateDIBSection(Dc, ref info, 0, out var bits, IntPtr.Zero, 0);
        if (_bitmap == IntPtr.Zero)
        {
            Gdi.DeleteDC(Dc);
            throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateDIBSection failed");
        }
        Bits      = (byte*)bits;
        _previous = Gdi.SelectObject(Dc, _bitmap);
    }

    public ReadOnlySpan<byte> Pixels => new(Bits, Stride * Height);

    public void CopyFromScreen(Rectangle bounds)
    {
        var screen = Gdi.GetDC(IntPtr.Zero);
        try
        {
            if (!Gdi.BitBlt(Dc, 0, 0, Width, Height, screen, bounds.X, bounds.Y, Gdi.SrcCopy))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "BitBlt from screen failed");
            Gdi.GdiFlush();
        }
        finally { Gdi.ReleaseDC(IntPtr.Zero, screen); }
    }

    public void ScaleFrom(DibBuffer source)
    {
        Gdi.SetStretchBltMode(Dc, Gdi.Halftone);
        Gdi.StretchBlt(Dc, 0, 0, Width, Height, source.Dc, 0, 0, source.Width, source.Height, Gdi.SrcCopy);
        Gdi.GdiFlush();
    }

    public void Dispose()
    {
        Gdi.SelectObject(Dc, _previous);
        Gdi.DeleteObject(_bitmap);
        Gdi.DeleteDC(Dc);
    }
}

/// <summary>Where the pointer is and what it looks like, relative to one screen.</summary>
public readonly record struct CursorState(bool Visible, int X, int Y, IntPtr Handle)
{
    public static CursorState Read(Rectangle bounds)
    {
        var info = new Gdi.CursorInfo { Size = Marshal.SizeOf<Gdi.CursorInfo>() };
        if (!Gdi.GetCursorInfo(ref info)) return default;
        int x = info.X - bounds.X, y = info.Y - bounds.Y;
        bool here = x >= 0 && y >= 0 && x < bounds.Width && y < bounds.Height;
        return here ? new CursorState((info.Flags & 1) != 0, x, y, info.Cursor) : default;
    }

    public void Draw(DibBuffer target)
    {
        if (!Visible || !Gdi.GetIconInfo(Handle, out var icon)) return;
        try
        {
            // The hotspot, not the image corner, is what sits at the pointer position.
            Gdi.DrawIconEx(target.Dc, X - icon.HotspotX, Y - icon.HotspotY, Handle, 0, 0, 0, IntPtr.Zero, 3);
            Gdi.GdiFlush();
        }
        finally
        {
            if (icon.Mask  != IntPtr.Zero) Gdi.DeleteObject(icon.Mask);
            if (icon.Color != IntPtr.Zero) Gdi.DeleteObject(icon.Color);
        }
    }
}

internal static class Gdi
{
    public const uint SrcCopy  = 0x00CC0020;
    public const int  Halftone = 4;

    [DllImport("gdi32.dll", SetLastError = true)] public static extern IntPtr CreateCompatibleDC(IntPtr hdc);
    [DllImport("gdi32.dll", SetLastError = true)] public static extern IntPtr CreateDIBSection(IntPtr hdc, ref BitmapInfoHeader info, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr hdc, IntPtr obj);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr hdc);
    [DllImport("gdi32.dll")] public static extern bool GdiFlush();
    [DllImport("gdi32.dll")] public static extern int  SetStretchBltMode(IntPtr hdc, int mode);
    [DllImport("gdi32.dll", SetLastError = true)] public static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);
    [DllImport("gdi32.dll")] public static extern bool StretchBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, int sw, int sh, uint rop);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern int  ReleaseDC(IntPtr hwnd, IntPtr hdc);
    [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CursorInfo info);
    [DllImport("user32.dll")] public static extern bool GetIconInfo(IntPtr icon, out IconInfo info);
    [DllImport("user32.dll")] public static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr icon, int cx, int cy, int step, IntPtr brush, int flags);

    [StructLayout(LayoutKind.Sequential)]
    public struct BitmapInfoHeader
    {
        public int Size, Width, Height;
        public short Planes, BitCount;
        public int Compression, SizeImage, XPelsPerMeter, YPelsPerMeter, ClrUsed, ClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct CursorInfo { public int Size, Flags; public IntPtr Cursor; public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct IconInfo { public bool IsIcon; public int HotspotX, HotspotY; public IntPtr Mask, Color; }
}
