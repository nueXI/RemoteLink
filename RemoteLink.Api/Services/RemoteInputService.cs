using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace RemoteLink.Api.Services;

public sealed class RemoteInputService
{
    public void MoveMouse(double ratioX, double ratioY, Rectangle bounds)
    {
        int physX = bounds.X + (int)Math.Round(Math.Clamp(ratioX, 0, 1) * (bounds.Width  - 1));
        int physY = bounds.Y + (int)Math.Round(Math.Clamp(ratioY, 0, 1) * (bounds.Height - 1));

        // SendInput wants 0–65535 across the whole virtual desktop. Aim at the pixel's centre so rounding can't miss it.
        var desktop = SystemInformation.VirtualScreen;
        int nx = (int)((physX - desktop.X + 0.5) * 65536.0 / desktop.Width);
        int ny = (int)((physY - desktop.Y + 0.5) * 65536.0 / desktop.Height);

        Send([Mouse(nx, ny, 0, MOVE | ABSOLUTE | VIRTUALDESK)]);
    }

    public void MouseButton(int button, bool down)
    {
        uint flag = (button, down) switch
        {
            (0, true)  => LEFTDOWN,
            (0, false) => LEFTUP,
            (1, true)  => RIGHTDOWN,
            (1, false) => RIGHTUP,
            (2, true)  => MIDDLEDOWN,
            (2, false) => MIDDLEUP,
            _ => 0
        };
        if (flag != 0) Send([Mouse(0, 0, 0, flag)]);
    }

    public void MouseScroll(int deltaX, int deltaY)
    {
        if (deltaY != 0) Send([Mouse(0, 0, (uint)deltaY, WHEEL)]);
        if (deltaX != 0) Send([Mouse(0, 0, (uint)deltaX, HWHEEL)]);
    }

    public void TypeText(string text)
    {
        // Line breaks and tabs have to be real key presses; most apps ignore them as Unicode input.
        foreach (var chunk in text.Replace("\r\n", "\n").Chunk(64))
        {
            var inputs = new List<INPUT>(chunk.Length * 2);
            foreach (char c in chunk)
            {
                ushort vk = c switch { '\n' or '\r' => VK_RETURN, '\t' => VK_TAB, _ => 0 };
                if (vk != 0) inputs.AddRange([VirtualKey(vk, true), VirtualKey(vk, false)]);
                else         inputs.AddRange([Key(0, c, UNICODE), Key(0, c, UNICODE | KEYUP)]);
            }
            Send([.. inputs]);
            if (text.Length > 64) Thread.Sleep(10); // let slower apps drain their input queue
        }
    }

    /// <summary>Presses a key while holding the given modifier keys, e.g. Ctrl+C.</summary>
    public void KeyPress(ushort vk, params ushort[] modifiers) =>
        Send([
            .. modifiers.Select(m => VirtualKey(m, true)),
            VirtualKey(vk, true),
            VirtualKey(vk, false),
            .. modifiers.Reverse().Select(m => VirtualKey(m, false))
        ]);

    // ── Helpers ─────────────────────────────────────────────────────────────

    private static void Send(INPUT[] inputs)
        => SendInput((uint)inputs.Length, inputs, Marshal.SizeOf<INPUT>());

    private static INPUT Mouse(int dx, int dy, uint data, uint flags) => new()
    {
        type = INPUT_MOUSE,
        U    = new() { mi = new MOUSEINPUT { dx = dx, dy = dy, mouseData = data, dwFlags = flags } }
    };

    private static INPUT Key(ushort vk, ushort scan, uint flags) => new()
    {
        type = INPUT_KEYBOARD,
        U    = new() { ki = new KEYBDINPUT { wVk = vk, wScan = scan, dwFlags = flags } }
    };

    private static INPUT VirtualKey(ushort vk, bool down) =>
        Key(vk, (ushort)MapVirtualKey(vk, 0), (down ? 0 : KEYUP) | (IsExtended(vk) ? EXTENDED : 0));

    // Without this flag Windows treats arrows, Home, Delete etc. as numpad keys, which breaks Shift+arrow selection.
    private static bool IsExtended(ushort vk) => vk is >= 0x21 and <= 0x28 or 0x2D or 0x2E or 0x5B or 0x5C or 0x5D;

    // ── P/Invoke ─────────────────────────────────────────────────────────────

    [DllImport("user32.dll")] private static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] private static extern uint MapVirtualKey(uint code, uint mapType);

    private const uint INPUT_MOUSE    = 0;
    private const uint INPUT_KEYBOARD = 1;

    private const uint MOVE        = 0x0001;
    private const uint LEFTDOWN    = 0x0002;
    private const uint LEFTUP      = 0x0004;
    private const uint RIGHTDOWN   = 0x0008;
    private const uint RIGHTUP     = 0x0010;
    private const uint MIDDLEDOWN  = 0x0020;
    private const uint MIDDLEUP    = 0x0040;
    private const uint WHEEL       = 0x0800;
    private const uint HWHEEL      = 0x1000;
    private const uint ABSOLUTE    = 0x8000;
    private const uint VIRTUALDESK = 0x4000;

    private const ushort VK_TAB    = 0x09;
    private const ushort VK_RETURN = 0x0D;

    private const uint EXTENDED = 0x0001;
    private const uint KEYUP    = 0x0002;
    private const uint UNICODE  = 0x0004;

    [StructLayout(LayoutKind.Sequential)] private struct INPUT     { public uint type; public InputUnion U; }
    [StructLayout(LayoutKind.Explicit)]   private struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] private struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] private struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
}
