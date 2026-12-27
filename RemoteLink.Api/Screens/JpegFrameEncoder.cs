using System.Drawing;
using System.Drawing.Imaging;

namespace RemoteLink.Api.Screens;

/// <summary>Fallback encoder for browsers that cannot play the H.264 stream.</summary>
public sealed unsafe class JpegFrameEncoder : IDisposable
{
    private static readonly ImageCodecInfo Codec =
        ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);

    private DibBuffer? _scaled;

    public byte[] Encode(DibBuffer source, StreamQuality quality, out int width, out int height)
    {
        (width, height) = quality.Fit(source.Width, source.Height);
        var picture = source;
        if (width != source.Width || height != source.Height)
        {
            if (_scaled is null || _scaled.Width != width || _scaled.Height != height)
            {
                _scaled?.Dispose();
                _scaled = new DibBuffer(width, height);
            }
            _scaled.ScaleFrom(source);
            picture = _scaled;
        }

        using var bitmap     = new Bitmap(width, height, picture.Stride, PixelFormat.Format32bppRgb, (IntPtr)picture.Bits);
        using var parameters = new EncoderParameters(1);
        parameters.Param[0]  = new EncoderParameter(Encoder.Quality, quality.JpegQuality);
        using var output     = new MemoryStream();
        bitmap.Save(output, Codec, parameters);
        return output.ToArray();
    }

    public void Dispose() => _scaled?.Dispose();
}
