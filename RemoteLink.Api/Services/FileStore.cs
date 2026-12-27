using Microsoft.Extensions.Options;
using RemoteLink.Api.Options;

namespace RemoteLink.Api.Services;

/// <summary>The upload folder. Every file name from a client goes through here, so none can point outside it.</summary>
public sealed class FileStore(IOptions<RemoteLinkOptions> options)
{
    public string Root { get; } = Path.GetFullPath(options.Value.UploadPath);

    /// <summary>The file with this name, or null when there is none.</summary>
    public FileInfo? Find(string name)
    {
        if (Clean(name) is not { } safeName) return null;
        var file = new FileInfo(Path.Combine(Root, safeName));
        return file.Exists ? file : null;
    }

    /// <summary>Opens a new file, adding " (2)" and so on rather than replacing one that is already there.</summary>
    public FileStream? Create(string name)
    {
        if (Clean(name) is not { } safeName) return null;
        var stem      = Path.GetFileNameWithoutExtension(safeName);
        var extension = Path.GetExtension(safeName);
        for (int copy = 1; ; copy++)
        {
            var path = Path.Combine(Root, copy == 1 ? safeName : $"{stem} ({copy}){extension}");
            try { return new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1 << 20, useAsync: true); }
            catch (IOException) when (File.Exists(path)) { }
        }
    }

    private static string? Clean(string name)
    {
        var safeName = Path.GetFileName(name.Replace('/', '\\')).TrimEnd(); // Windows drops trailing spaces itself
        return safeName is "" or "." or ".." || safeName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ? null : safeName;
    }
}
