using Microsoft.Extensions.Options;
using RemoteLink.Api.Options;

namespace RemoteLink.Api.Services;

public enum RenameResult { Done, Invalid, Taken }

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

    /// <summary>
    /// Gives a file a new name but never a new extension: that would only make Windows open it with the wrong
    /// program. Throws <see cref="IOException"/> when the file is in use.
    /// </summary>
    public (RenameResult Result, FileInfo? File) Rename(FileInfo file, string newStem)
    {
        var stem = newStem.Trim();
        if (file.Extension.Length > 0 && stem.EndsWith(file.Extension, StringComparison.OrdinalIgnoreCase))
            stem = stem[..^file.Extension.Length].TrimEnd(); // typed out of habit
        var name = stem + file.Extension;
        if (stem.Length == 0 || name.Length > 200 || name != Clean(name) || name.EndsWith('.')
            || IsReserved(name) || Path.GetExtension(name) != file.Extension)
            return (RenameResult.Invalid, null);

        var target = new FileInfo(Path.Combine(Root, name));
        bool onlyCaseChanged = name.Equals(file.Name, StringComparison.OrdinalIgnoreCase);
        if (target.Exists && !onlyCaseChanged) return (RenameResult.Taken, null);
        File.Move(file.FullName, target.FullName);
        target.Refresh();
        return (RenameResult.Done, target);
    }

    /// <summary>Names like CON and COM1 mean devices to Windows, whatever extension follows.</summary>
    private static bool IsReserved(string name)
    {
        var word = name.Split('.')[0].TrimEnd().ToUpperInvariant();
        return word is "CON" or "PRN" or "AUX" or "NUL"
            || (word.Length == 4 && word[..3] is "COM" or "LPT" && char.IsDigit(word[^1]));
    }

    private static string? Clean(string name)
    {
        var safeName = Path.GetFileName(name.Replace('/', '\\')).TrimEnd(); // Windows drops trailing spaces itself
        return safeName is "" or "." or ".." || safeName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ? null : safeName;
    }
}
