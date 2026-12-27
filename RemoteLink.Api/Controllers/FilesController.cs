using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Primitives;
using Microsoft.Net.Http.Headers;
using RemoteLink.Api.Filters;
using RemoteLink.Api.Hubs;
using RemoteLink.Api.Services;

namespace RemoteLink.Api.Controllers;

[ApiController]
[Route("api/files")]
public sealed class FilesController(
    FileStore store, PreviewService previews, ChatLogService chatLogs, IHubContext<ChatHub> chat) : ControllerBase
{
    [HttpGet]
    public IActionResult List()
    {
        var files = Directory.GetFiles(store.Root)
            .Select(f => new FileInfo(f))
            .Select(f => new { f.Name, Size = f.Length, Modified = f.LastWriteTimeUtc })
            .OrderByDescending(f => f.Modified);

        return Ok(files);
    }

    [HttpPost("upload")]
    [DisableRequestSizeLimit]
    [DisableFormValueModelBinding]
    public async Task<IActionResult> Upload(CancellationToken cancellationToken)
    {
        if (!MediaTypeHeaderValue.TryParse(Request.ContentType, out var contentType)
            || !contentType.MediaType.Equals("multipart/form-data", StringComparison.OrdinalIgnoreCase))
            return BadRequest("Expected multipart/form-data");

        var boundary = HeaderUtilities.RemoveQuotes(contentType.Boundary).Value;
        if (string.IsNullOrEmpty(boundary))
            return BadRequest("Missing multipart boundary");

        var reader = new MultipartReader(boundary, Request.Body) { BodyLengthLimit = null };
        var uploaded = new List<string>();

        MultipartSection? section;
        while ((section = await reader.ReadNextSectionAsync(cancellationToken)) != null)
        {
            if (!ContentDispositionHeaderValue.TryParse(section.ContentDisposition, out var cd)
                || !cd.DispositionType.Equals("form-data")
                || (StringSegment.IsNullOrEmpty(cd.FileName) && StringSegment.IsNullOrEmpty(cd.FileNameStar)))
                continue;

            var rawName = cd.FileNameStar.Value ?? cd.FileName.Value ?? string.Empty;
            await using var fileStream = store.Create(rawName);
            if (fileStream is null) continue;
            try { await section.Body.CopyToAsync(fileStream, cancellationToken); }
            catch
            {
                // The phone went away half-way. Half a file is worse than none.
                await fileStream.DisposeAsync();
                System.IO.File.Delete(fileStream.Name);
                throw;
            }
            uploaded.Add(Path.GetFileName(fileStream.Name));
        }

        return Ok(new { uploaded });
    }

    [HttpGet("open-folder")]
    public IActionResult OpenFolder()
    {
        System.Diagnostics.Process.Start("explorer.exe", store.Root);
        return NoContent();
    }

    [HttpGet("download/{fileName}")]
    public IActionResult Download(string fileName)
    {
        if (store.Find(fileName) is not { } file) return NotFound();
        return PhysicalFile(file.FullName, "application/octet-stream", file.Name, enableRangeProcessing: true);
    }

    /// <param name="Name">The new name without its extension, which stays as it is.</param>
    public sealed record RenameRequest(string Name);

    [HttpPatch("{fileName}")]
    public async Task<IActionResult> Rename(string fileName, RenameRequest request)
    {
        if (store.Find(fileName) is not { } found) return NotFound();
        // Windows ignores case when it looks a file up, so the address may not spell it the way the folder does.
        var file    = new FileInfo(Directory.GetFiles(store.Root, found.Name).FirstOrDefault() ?? found.FullName);
        var oldName = file.Name;

        RenameResult result;
        FileInfo? renamed;
        try { (result, renamed) = store.Rename(file, request.Name); }
        catch (IOException) { return Conflict("in-use"); }
        catch (UnauthorizedAccessException) { return Conflict("in-use"); }
        if (result == RenameResult.Invalid) return BadRequest("invalid");
        if (result == RenameResult.Taken) return Conflict("taken");

        previews.Forget(file);
        // Messages point at files by name, so they have to follow.
        await chatLogs.RenameFileAsync(oldName, renamed!.Name);
        await chat.Clients.All.SendAsync("FileRenamed", oldName, renamed.Name);
        return Ok(new { renamed.Name });
    }

    [HttpDelete("{fileName}")]
    public IActionResult Delete(string fileName)
    {
        if (store.Find(fileName) is not { } file) return NotFound();
        try
        {
            file.Delete();
            previews.Forget(file);
            return NoContent();
        }
        catch (IOException)
        {
            return Conflict("File is in use by another process.");
        }
    }
}
