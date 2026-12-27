using Microsoft.AspNetCore.Mvc;
using RemoteLink.Api.Services;

namespace RemoteLink.Api.Controllers;

[ApiController]
[Route("api/chat")]
public sealed class ChatController(ChatLogService logService) : ControllerBase
{
    [HttpGet("logs")]
    public IActionResult GetDates() => Ok(logService.GetDates());

    [HttpGet("days")]
    public async Task<IActionResult> GetDays() => Ok(await logService.GetDaysAsync());

    [HttpGet("search")]
    public async Task<IActionResult> Search(string? q, string? sender, DateOnly? from, DateOnly? to, string? type, int skip = 0, int take = 50)
    {
        var hits = await logService.SearchAsync(new ChatQuery(q, sender, from, to, type));
        return Ok(new
        {
            total = hits.Count,
            days  = hits.Select(h => h.Date).Distinct().Count(),
            hits  = hits.Skip(Math.Max(0, skip)).Take(Math.Clamp(take, 1, 200)).Select(h => new
            {
                h.Date, h.Index, h.Entry.Sender, h.Entry.Message, h.Entry.Timestamp, h.Entry.File
            })
        });
    }

    [HttpGet("logs/{date}")]
    public async Task<IActionResult> GetLog(string date)
    {
        if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", out _))
            return BadRequest("Invalid date format");
        return Ok(await logService.GetEntriesAsync(date));
    }

    [HttpDelete("logs/{date}")]
    public IActionResult DeleteLog(string date)
    {
        if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", out _))
            return BadRequest("Invalid date format");
        return logService.Delete(date) ? NoContent() : NotFound();
    }
}
