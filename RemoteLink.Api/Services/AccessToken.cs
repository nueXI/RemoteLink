using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using RemoteLink.Api.Options;

namespace RemoteLink.Api.Services;

/// <summary>Single place that decides whether a caller-supplied token is the configured password.</summary>
public sealed class AccessToken(IOptions<RemoteLinkOptions> options)
{
    private readonly byte[] _expected = Encoding.UTF8.GetBytes(options.Value.Password);

    public bool IsValid(string? candidate) =>
        candidate is not null
        && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(candidate), _expected);

    public bool IsValid(HttpRequest request)
    {
        var header = request.Headers.Authorization.FirstOrDefault();
        if (header is not null && header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
            return IsValid(header["Bearer ".Length..]);

        // "token" is used by plain download links, "access_token" by SignalR's WebSocket transport.
        return IsValid(request.Query["token"].FirstOrDefault() ?? request.Query["access_token"].FirstOrDefault());
    }
}
