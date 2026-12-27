using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using RemoteLink.Api.Options;

namespace RemoteLink.Api.Services;

/// <param name="File">Name of an uploaded file the message is about, if any.</param>
public record ChatLogEntry(string Sender, string Message, DateTime Timestamp, string? File = null);

public record ChatDay(string Date, int Count, int Files, int Links, string Preview);

/// <summary>What to look for. Anything left out matches everything.</summary>
public record ChatQuery(string? Text, string? Sender, DateOnly? From, DateOnly? To, string? Type);

public record ChatHit(string Date, int Index, ChatLogEntry Entry);

public sealed partial class ChatLogService(IOptions<RemoteLinkOptions> options, ILogger<ChatLogService> logger)
{
    private readonly string _logPath = Path.GetFullPath(options.Value.ChatLogPath);
    private readonly SemaphoreSlim _lock = new(1, 1);

    private static readonly JsonSerializerOptions WriteOptions =
        new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };
    private static readonly JsonSerializerOptions ReadOptions =
        new() { PropertyNameCaseInsensitive = true };

    public async Task AppendAsync(ChatLogEntry entry)
    {
        Directory.CreateDirectory(_logPath);
        var filePath = FilePath(DateOnly.FromDateTime(DateTime.Now));

        await _lock.WaitAsync();
        try
        {
            var entries = await ReadFileAsync(filePath);
            entries.Add(entry);
            await File.WriteAllTextAsync(filePath, JsonSerializer.Serialize(entries, WriteOptions));
        }
        finally
        {
            _lock.Release();
        }
    }

    /// <summary>Points every message about a file at its new name.</summary>
    public async Task RenameFileAsync(string oldName, string newName)
    {
        foreach (var date in GetDates().ToList())
        {
            var path = FilePath(date);
            await _lock.WaitAsync();
            try
            {
                var entries = await ReadFileAsync(path);
                if (!entries.Any(IsAboutFile)) continue;
                var updated = entries.Select(e => IsAboutFile(e) ? e with { File = newName } : e).ToList();
                // Older days are only ever read otherwise, so never leave one half written.
                await File.WriteAllTextAsync($"{path}.new", JsonSerializer.Serialize(updated, WriteOptions));
                File.Move($"{path}.new", path, overwrite: true);
            }
            catch (Exception ex) when (ex is JsonException or IOException)
            {
                logger.LogWarning(ex, "Couldn't update the file name in the chat of {Date}", date);
            }
            finally { _lock.Release(); }
        }

        bool IsAboutFile(ChatLogEntry entry) => oldName.Equals(entry.File, StringComparison.OrdinalIgnoreCase);
    }

    public IEnumerable<string> GetDates()
    {
        if (!Directory.Exists(_logPath)) return [];
        return Directory.GetFiles(_logPath, "????-??-??.json")
            .Select(f => Path.GetFileNameWithoutExtension(f))
            .Order()
            .Reverse();
    }

    public async Task<List<ChatLogEntry>> GetEntriesAsync(string date)
    {
        await _lock.WaitAsync(); // a message may be being added right now
        try { return await ReadFileAsync(FilePath(date)); }
        finally { _lock.Release(); }
    }

    /// <summary>One line about each saved day, newest first.</summary>
    public async Task<List<ChatDay>> GetDaysAsync()
    {
        var days = new List<ChatDay>();
        foreach (var date in GetDates())
        {
            var entries = await TryGetEntriesAsync(date);
            var last    = entries.LastOrDefault();
            days.Add(new ChatDay(date, entries.Count, entries.Count(e => e.File != null), entries.Count(HasLink),
                last is null ? "" : Shorten(last.Message.Length > 0 ? last.Message : last.File ?? "")));
        }
        return days;
    }

    /// <summary>Every matching message, newest first.</summary>
    public async Task<List<ChatHit>> SearchAsync(ChatQuery query)
    {
        var terms = Terms(query.Text);
        var hits  = new List<ChatHit>();
        foreach (var date in GetDates())
        {
            if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", out var day) || day < query.From || day > query.To) continue;
            var entries = await TryGetEntriesAsync(date);
            for (int i = entries.Count - 1; i >= 0; i--)
                if (Matches(entries[i], query, terms)) hits.Add(new ChatHit(date, i, entries[i]));
        }
        return hits;
    }

    private static bool Matches(ChatLogEntry entry, ChatQuery query, List<string> terms) =>
        (string.IsNullOrEmpty(query.Sender) || entry.Sender.Equals(query.Sender, StringComparison.OrdinalIgnoreCase))
        && query.Type switch
        {
            "links" => HasLink(entry),
            "files" => entry.File != null,
            "long"  => entry.Message.Contains('\n'),
            _       => true
        }
        && terms.All(t => entry.Message.Contains(t, StringComparison.CurrentCultureIgnoreCase)
                       || entry.File?.Contains(t, StringComparison.CurrentCultureIgnoreCase) == true);

    /// <summary>Words that must all appear. "Quoted words" stay together. Mirrored in the client's lib/highlight.ts.</summary>
    private static List<string> Terms(string? text) =>
        TermPattern().Matches(text ?? "")
            .Select(m => m.Groups[1].Success ? m.Groups[1].Value : m.Value)
            .Where(t => t.Length > 0).ToList();

    [GeneratedRegex("\"([^\"]+)\"|[^\\s\"]+")]
    private static partial Regex TermPattern();

    private static bool HasLink(ChatLogEntry entry) => LinkPattern().IsMatch(entry.Message);

    [GeneratedRegex(@"https?://\S", RegexOptions.IgnoreCase)]
    private static partial Regex LinkPattern();

    private static string Shorten(string text)
    {
        text = string.Join(' ', text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return text.Length <= 120 ? text : text[..119] + "…";
    }

    /// <summary>One damaged log shouldn't hide all the others.</summary>
    private async Task<List<ChatLogEntry>> TryGetEntriesAsync(string date)
    {
        try { return await GetEntriesAsync(date); }
        catch (JsonException) { return []; }
    }

    public bool Delete(string date)
    {
        var path = FilePath(date);
        if (!File.Exists(path)) return false;
        File.Delete(path);
        return true;
    }

    private string FilePath(DateOnly date) => FilePath(date.ToString("yyyy-MM-dd"));
    private string FilePath(string date) => Path.Combine(_logPath, $"{date}.json");

    private async Task<List<ChatLogEntry>> ReadFileAsync(string path)
    {
        if (!File.Exists(path)) return [];
        var json = await File.ReadAllTextAsync(path);
        return JsonSerializer.Deserialize<List<ChatLogEntry>>(json, ReadOptions) ?? [];
    }
}
