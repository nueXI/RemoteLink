using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Windows.Data.Pdf;
using Windows.Graphics.Imaging;
using Windows.Storage;
using Windows.Storage.FileProperties;
using Windows.Storage.Streams;
using WicDecoder = Windows.Graphics.Imaging.BitmapDecoder;

namespace RemoteLink.Api.Services;

public sealed record PdfPageSize(double Width, double Height);

/// <summary>
/// Turns files into JPEGs with the engines built into Windows: WIC for pictures (including HEIC and WebP where
/// Windows can read them), its PDF renderer, and Explorer's thumbnails for video, album art and Office files.
/// Results are kept in the temp folder, because a phone asks for the same thumbnails again and again.
/// </summary>
public sealed class PreviewService(ILogger<PreviewService> logger)
{
    private static readonly TimeSpan KeepFor = TimeSpan.FromDays(30);
    private static readonly ImageCodecInfo Jpeg = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);

    private readonly string _cache = CreateCache();
    // A folder full of large photos should not take over the PC.
    private readonly SemaphoreSlim _slots = new(Math.Clamp(Environment.ProcessorCount / 4, 2, 4));

    /// <summary>Path of a JPEG at most this large on its longest side, or null when the file has no picture to show.</summary>
    public Task<string?> ThumbnailAsync(FileInfo file, int size) =>
        CachedAsync(file, $"t{size}", async () =>
        {
            if (IsPdf(file)) return await PdfPageAsync(file, 0, page => size / Math.Max(1, Math.Max(page.Width, page.Height)));
            return await PictureAsync(file, size) ?? await ExplorerThumbnailAsync(file, size);
        });

    public Task<string?> PdfPageAsync(FileInfo file, int page, int width) =>
        CachedAsync(file, $"p{page}w{width}", () => PdfPageAsync(file, page, size => width / Math.Max(1, size.Width)));

    public async Task<IReadOnlyList<PdfPageSize>> PdfPagesAsync(FileInfo file)
    {
        using var stream = Open(file);
        var pdf   = await PdfDocument.LoadFromStreamAsync(stream);
        var sizes = new PdfPageSize[pdf.PageCount];
        for (uint i = 0; i < pdf.PageCount; i++)
        {
            using var page = pdf.GetPage(i);
            sizes[i] = new PdfPageSize(page.Size.Width, page.Size.Height);
        }
        return sizes;
    }

    /// <summary>Forgets everything made from a file, for when it is deleted.</summary>
    public void Forget(FileInfo file)
    {
        foreach (var path in Directory.EnumerateFiles(_cache, $"{Hash(file.FullName)}-*"))
        {
            try { File.Delete(path); }
            catch (IOException) { /* being sent right now; the monthly clean-up gets it */ }
        }
    }

    public static bool IsPdf(FileInfo file) => file.Extension.Equals(".pdf", StringComparison.OrdinalIgnoreCase);

    // ── Making pictures ───────────────────────────────────────────────────────

    private static async Task<byte[]?> PictureAsync(FileInfo file, int size)
    {
        using var stream = Open(file);
        try { return await ScaleAsync(await WicDecoder.CreateAsync(stream), size); }
        catch (COMException) { return null; } // not a picture, or one Windows has no codec for
    }

    private static async Task<byte[]?> ExplorerThumbnailAsync(FileInfo file, int size)
    {
        var item = await StorageFile.GetFileFromPathAsync(file.FullName);
        using var thumbnail = await item.GetThumbnailAsync(ThumbnailMode.SingleItem, (uint)size, ThumbnailOptions.UseCurrentScale);
        // Files without a picture get a generic icon here. The client draws nicer ones itself.
        if (thumbnail is null || thumbnail.Type != ThumbnailType.Image) return null;
        return await ScaleAsync(await WicDecoder.CreateAsync(thumbnail), size);
    }

    private static async Task<byte[]?> PdfPageAsync(FileInfo file, int index, Func<Windows.Foundation.Size, double> scaleFor)
    {
        using var stream = Open(file);
        var pdf = await PdfDocument.LoadFromStreamAsync(stream);
        if (index < 0 || index >= pdf.PageCount) return null;
        using var page   = pdf.GetPage((uint)index);
        using var output = new InMemoryRandomAccessStream();
        double scale = scaleFor(page.Size);
        await page.RenderToStreamAsync(output, new PdfPageRenderOptions
        {
            DestinationWidth  = (uint)Math.Max(1, page.Size.Width * scale),
            DestinationHeight = (uint)Math.Max(1, page.Size.Height * scale),
        });
        output.Seek(0);
        // Windows multiplies the size asked for by the display's scaling (150% and so on), so bring it back.
        int longest = (int)Math.Ceiling(Math.Max(page.Size.Width, page.Size.Height) * scale);
        return await ScaleAsync(await WicDecoder.CreateAsync(output), longest);
    }

    /// <summary>Shrinks to fit, turns photos the right way up and puts anything transparent on white.</summary>
    private static async Task<byte[]> ScaleAsync(WicDecoder source, int size)
    {
        double scale = Math.Min(1.0, (double)size / Math.Max(source.PixelWidth, source.PixelHeight));
        var transform = new BitmapTransform
        {
            ScaledWidth       = (uint)Math.Max(1, Math.Round(source.PixelWidth * scale)),
            ScaledHeight      = (uint)Math.Max(1, Math.Round(source.PixelHeight * scale)),
            InterpolationMode = BitmapInterpolationMode.Fant
        };
        var data = await source.GetPixelDataAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Straight, transform,
            ExifOrientationMode.RespectExifOrientation, ColorManagementMode.ColorManageToSRgb);
        var pixels = data.DetachPixelData();

        bool turned = source.OrientedPixelWidth != source.PixelWidth;
        int width  = (int)(turned ? transform.ScaledHeight : transform.ScaledWidth);
        int height = (int)(turned ? transform.ScaledWidth : transform.ScaledHeight);
        for (int i = 0; i < pixels.Length; i += 4)
        {
            int alpha = pixels[i + 3];
            if (alpha == 255) continue;
            for (int c = 0; c < 3; c++) pixels[i + c] = (byte)(255 + (pixels[i + c] - 255) * alpha / 255);
        }

        using var bitmap = new Bitmap(width, height, PixelFormat.Format32bppRgb);
        var bits = bitmap.LockBits(new Rectangle(0, 0, width, height), ImageLockMode.WriteOnly, bitmap.PixelFormat);
        for (int y = 0; y < height; y++) Marshal.Copy(pixels, y * width * 4, bits.Scan0 + y * bits.Stride, width * 4);
        bitmap.UnlockBits(bits);

        using var quality = new EncoderParameters(1) { Param = { [0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 84L) } };
        using var output  = new MemoryStream();
        bitmap.Save(output, Jpeg, quality);
        return output.ToArray();
    }

    /// <summary>Doesn't lock the file, so it can still be deleted while a preview is being made.</summary>
    private static IRandomAccessStream Open(FileInfo file) =>
        new FileStream(file.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete).AsRandomAccessStream();

    // ── Cache ─────────────────────────────────────────────────────────────────

    private async Task<string?> CachedAsync(FileInfo file, string variant, Func<Task<byte[]?>> make)
    {
        var path = Path.Combine(_cache, $"{Hash(file.FullName)}-{Hash($"{file.Length}|{file.LastWriteTimeUtc.Ticks}|{variant}")}.jpg");
        if (File.Exists(path)) return path;

        await _slots.WaitAsync();
        try
        {
            if (File.Exists(path)) return path;
            if (await make() is not { } data) return null;
            var partial = $"{path}.{Guid.NewGuid():N}";
            await File.WriteAllBytesAsync(partial, data);
            File.Move(partial, path, overwrite: true); // nobody ever sees half a picture
            return path;
        }
        catch (Exception ex)
        {
            // Damaged and password-protected files are normal here, not a fault of the app.
            logger.LogDebug(ex, "No preview for {File}", file.Name);
            return null;
        }
        finally { _slots.Release(); }
    }

    private static string Hash(string text) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text.ToLowerInvariant())), 0, 10);

    private static string CreateCache()
    {
        var folder = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "RemoteLink", "previews"));
        foreach (var file in folder.EnumerateFiles().Where(f => f.LastWriteTimeUtc < DateTime.UtcNow - KeepFor))
        {
            try { file.Delete(); }
            catch (IOException) { }
        }
        return folder.FullName;
    }
}
