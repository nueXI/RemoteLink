using System.Globalization;
using System.IO.Compression;
using System.Text;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.StaticFiles;
using RemoteLink.Api.Services;

namespace RemoteLink.Api.Controllers;

/// <summary>Everything the file viewer shows. Downloads stay in <see cref="FilesController"/>.</summary>
[ApiController]
[Route("api/previews")]
public sealed class PreviewsController(FileStore store, PreviewService previews) : ControllerBase
{
    private const int MaxTextBytes      = 512 * 1024;
    private const int MaxArchiveEntries = 2000;

    private static readonly FileExtensionContentTypeProvider Types = new()
    {
        Mappings =
        {
            [".mkv"]  = "video/x-matroska",
            [".mov"]  = "video/mp4", // same container; browsers refuse to try "video/quicktime"
            [".m4v"]  = "video/mp4",
            [".flac"] = "audio/flac",
            [".opus"] = "audio/ogg",
            [".m4a"]  = "audio/mp4",
            [".avif"] = "image/avif",
            [".heic"] = "image/heic"
        }
    };

    static PreviewsController() => Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

    [HttpGet("thumb/{name}")]
    public async Task<IActionResult> Thumbnail(string name, int size = 320)
    {
        if (store.Find(name) is not { } file) return NotFound();
        // Only a few sizes, so the cache isn't filled with near-duplicates.
        int step = size <= 320 ? 320 : size <= 960 ? 960 : 2400;
        return await previews.ThumbnailAsync(file, step) is { } path ? Picture(path) : NotFound();
    }

    /// <summary>The file itself, for img, video and audio elements. Supports seeking.</summary>
    [HttpGet("media/{name}")]
    public IActionResult Media(string name)
    {
        if (store.Find(name) is not { } file) return NotFound();
        if (!Types.TryGetContentType(file.Name, out var type) || !(type.StartsWith("image/") || type.StartsWith("video/") || type.StartsWith("audio/")))
            return StatusCode(StatusCodes.Status415UnsupportedMediaType);
        Response.Headers.XContentTypeOptions = "nosniff";
        // An SVG can contain scripts, and opened by itself it would run them with access to this site.
        Response.Headers.ContentSecurityPolicy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'; sandbox";
        CacheForever();
        return PhysicalFile(file.FullName, type, enableRangeProcessing: true);
    }

    [HttpGet("pdf/{name}")]
    public async Task<IActionResult> Pdf(string name)
    {
        if (store.Find(name) is not { } file || !PreviewService.IsPdf(file)) return NotFound();
        try { return Ok(await previews.PdfPagesAsync(file)); }
        catch (Exception) { return UnprocessableEntity("Damaged or password-protected"); }
    }

    [HttpGet("pdf/{name}/{page:int}")]
    public async Task<IActionResult> PdfPage(string name, int page, int width = 1200)
    {
        if (store.Find(name) is not { } file || !PreviewService.IsPdf(file)) return NotFound();
        int step = width <= 800 ? 800 : width <= 1400 ? 1400 : 2400;
        return await previews.PdfPageAsync(file, page, step) is { } path ? Picture(path) : NotFound();
    }

    [HttpGet("text/{name}")]
    public async Task<IActionResult> Text(string name, CancellationToken ct)
    {
        if (store.Find(name) is not { } file) return NotFound();
        await using var stream = new FileStream(file.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var buffer = new byte[(int)Math.Min(MaxTextBytes, file.Length)];
        int length = await stream.ReadAtLeastAsync(buffer, buffer.Length, throwOnEndOfStream: false, ct);
        return Decode(buffer.AsSpan(0, length)) is { } text
            ? Ok(new { text, truncated = file.Length > length })
            : StatusCode(StatusCodes.Status415UnsupportedMediaType);
    }

    [HttpGet("archive/{name}")]
    public IActionResult Archive(string name)
    {
        if (store.Find(name) is not { } file) return NotFound();
        try
        {
            using var stream = new FileStream(file.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var zip    = new ZipArchive(stream, ZipArchiveMode.Read);
            var files = zip.Entries.Where(e => !e.FullName.EndsWith('/')).ToList();
            return Ok(new
            {
                count   = files.Count,
                size    = files.Sum(e => e.Length),
                entries = files.Take(MaxArchiveEntries).Select(e => new { name = e.FullName, size = e.Length })
            });
        }
        catch (InvalidDataException) { return UnprocessableEntity("Not a zip file"); }
    }

    private PhysicalFileResult Picture(string path)
    {
        CacheForever();
        return PhysicalFile(path, "image/jpeg");
    }

    /// <summary>The client adds the file's date to the address, so a changed file gets a new address.</summary>
    private void CacheForever() => Response.Headers.CacheControl =
        Request.Query.ContainsKey("v") ? "private, max-age=2592000, immutable" : "private, no-cache";

    /// <summary>Null when it isn't text. A cut-off character at the end is fine.</summary>
    private static string? Decode(ReadOnlySpan<byte> bytes)
    {
        if (bytes.StartsWith(Encoding.UTF8.Preamble)) return Encoding.UTF8.GetString(bytes[3..]);
        if (bytes.StartsWith(Encoding.Unicode.Preamble)) return Encoding.Unicode.GetString(bytes[2..]);
        if (bytes.StartsWith(Encoding.BigEndianUnicode.Preamble)) return Encoding.BigEndianUnicode.GetString(bytes[2..]);
        if (bytes.Contains((byte)0)) return null;

        var utf8 = new UTF8Encoding(false, throwOnInvalidBytes: true);
        for (int cut = 0; cut <= Math.Min(3, bytes.Length); cut++)
        {
            try { return utf8.GetString(bytes[..^cut]); }
            catch (DecoderFallbackException) { }
        }
        // Older Windows programs save in the PC's own code page.
        return Encoding.GetEncoding(CultureInfo.CurrentCulture.TextInfo.ANSICodePage is var page and not 0 ? page : 1252).GetString(bytes);
    }
}
