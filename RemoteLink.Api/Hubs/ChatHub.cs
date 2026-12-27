using Microsoft.AspNetCore.SignalR;
using RemoteLink.Api.Services;

namespace RemoteLink.Api.Hubs;

public class ChatHub(ChatLogService logService, FileStore files) : Hub
{
    public Task SendMessage(string sender, string message) => PublishAsync(new ChatLogEntry(sender, message, DateTime.UtcNow));

    /// <summary>A message about a file that has already been uploaded.</summary>
    public Task SendFile(string sender, string fileName, string message)
    {
        var file = files.Find(fileName) ?? throw new HubException("That file isn't on the PC.");
        return PublishAsync(new ChatLogEntry(sender, message, DateTime.UtcNow, file.Name));
    }

    private async Task PublishAsync(ChatLogEntry entry)
    {
        await Clients.All.SendAsync("ReceiveMessage", entry.Sender, entry.Message, entry.Timestamp, entry.File);
        await logService.AppendAsync(entry);
    }
}

