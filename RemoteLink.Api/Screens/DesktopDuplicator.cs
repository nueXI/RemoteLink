using Vortice.Direct3D;
using Vortice.Direct3D11;
using Vortice.DXGI;

namespace RemoteLink.Api.Screens;

/// <summary>
/// Reads one display through DXGI Desktop Duplication. Unlike GDI it reports whether anything changed,
/// so an idle desktop costs almost nothing. Any failure surfaces as an exception and the caller falls back to GDI.
/// </summary>
internal sealed unsafe class DesktopDuplicator : IDisposable
{
    private readonly ID3D11Device _device;
    private readonly ID3D11DeviceContext _context;
    private readonly IDXGIOutputDuplication _duplication;
    private readonly ID3D11Texture2D _staging;

    /// <summary>False until the compositor has presented once; the first duplicated image can be blank.</summary>
    public bool HasImage { get; private set; }

    public DesktopDuplicator(string deviceName, int width, int height)
    {
        using var factory = DXGI.CreateDXGIFactory1<IDXGIFactory1>();
        var (adapter, output) = FindOutput(factory, deviceName);
        using (adapter)
        using (output)
        {
            // Duplicated images are always in the panel's native orientation; GDI handles rotated displays.
            if (output.Description.Rotation is not (ModeRotation.Identity or ModeRotation.Unspecified))
                throw new NotSupportedException("display is rotated");

            D3D11.D3D11CreateDevice(adapter, DriverType.Unknown, DeviceCreationFlags.BgraSupport, null!,
                out ID3D11Device? device).CheckError();
            _device  = device!;
            _context = _device.ImmediateContext;
            try
            {
                using var output1 = output.QueryInterface<IDXGIOutput1>();
                _duplication = output1.DuplicateOutput(_device);

                var mode = _duplication.Description.ModeDescription;
                if (mode.Width != width || mode.Height != height)
                    throw new NotSupportedException($"duplicated size {mode.Width}x{mode.Height} does not match {width}x{height}");

                _staging = _device.CreateTexture2D(new Texture2DDescription
                {
                    Width = (uint)width, Height = (uint)height, MipLevels = 1, ArraySize = 1,
                    Format = Format.B8G8R8A8_UNorm, SampleDescription = new SampleDescription(1, 0),
                    Usage = ResourceUsage.Staging, CPUAccessFlags = CpuAccessFlags.Read
                });
            }
            catch
            {
                _duplication?.Dispose();
                _context.Dispose();
                _device.Dispose();
                throw;
            }
        }
    }

    private static (IDXGIAdapter1, IDXGIOutput) FindOutput(IDXGIFactory1 factory, string deviceName)
    {
        for (uint a = 0; factory.EnumAdapters1(a, out var adapter).Success; a++)
        {
            for (uint o = 0; adapter.EnumOutputs(o, out var output).Success; o++)
            {
                if (output.Description.DeviceName == deviceName) return (adapter, output);
                output.Dispose();
            }
            adapter.Dispose();
        }
        throw new NotSupportedException($"no DXGI output named {deviceName}");
    }

    /// <summary>Picks up the newest desktop image if there is one. Returns whether the picture changed.</summary>
    public bool Update()
    {
        var result = _duplication.AcquireNextFrame(0, out var info, out var resource);
        if (result == Vortice.DXGI.ResultCode.WaitTimeout) return false;
        result.CheckError();

        try
        {
            if (info.LastPresentTime == 0) return false; // pointer-only update
            using var texture = resource!.QueryInterface<ID3D11Texture2D>();
            _context.CopyResource(_staging, texture);
            HasImage = true;
            return true;
        }
        finally
        {
            resource?.Dispose();
            _duplication.ReleaseFrame();
        }
    }

    public void CopyTo(DibBuffer target)
    {
        var map = _context.Map(_staging, 0, MapMode.Read);
        try
        {
            var source = (byte*)map.DataPointer;
            for (int y = 0; y < target.Height; y++)
                Buffer.MemoryCopy(source + (long)y * map.RowPitch, target.Bits + (long)y * target.Stride, target.Stride, target.Stride);
        }
        finally { _context.Unmap(_staging, 0); }
    }

    public void Dispose()
    {
        _staging.Dispose();
        _duplication.Dispose();
        _context.Dispose();
        _device.Dispose();
    }
}
