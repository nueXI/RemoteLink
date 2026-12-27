using Microsoft.AspNetCore.Mvc;
using RemoteLink.Api.Services;

namespace RemoteLink.Api.Controllers;

[ApiController]
[Route("api/auth")]
public sealed class AuthController(AccessToken accessToken) : ControllerBase
{
    [HttpPost("login")]
    public IActionResult Login([FromBody] LoginRequest req)
    {
        if (!accessToken.IsValid(req.Password))
            return Unauthorized();

        return Ok(new { token = req.Password });
    }
}

public record LoginRequest(string Password);
