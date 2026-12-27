using Microsoft.Extensions.Options;
using RemoteLink.Api.Hubs;
using RemoteLink.Api.Options;
using RemoteLink.Api.Screens;
using RemoteLink.Api.Services;
using RunamiLogger;
using System.Windows.Forms;

// Must be set before any display calls so Screen.Bounds returns physical pixels on scaled/4K monitors.
Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);

var builder = WebApplication.CreateBuilder(args);

builder.WebHost.ConfigureKestrel(k =>
{
    k.Limits.MaxRequestBodySize = null;
    k.Limits.MinRequestBodyDataRate = null;
    k.Limits.MinResponseDataRate = null;
});

builder.Services.Configure<Microsoft.AspNetCore.Http.Features.FormOptions>(o =>
{
    o.ValueLengthLimit             = int.MaxValue;
    o.MultipartBodyLengthLimit     = long.MaxValue;
    o.MultipartHeadersLengthLimit  = int.MaxValue;
});

builder.Logging.AddFileLogger(builder.Configuration);

// Resolve FileLogger path against exe directory (same as RemoteLinkOptions below)
builder.Services.PostConfigure<FileLoggerOptions>(opts =>
{
    if (!Path.IsPathRooted(opts.FilePath))
        opts.FilePath = Path.Combine(AppContext.BaseDirectory, opts.FilePath);
});

builder.Services.AddControllers();
// The 32 KB default would drop the connection when someone pastes a long text.
builder.Services.AddSignalR(o => o.MaximumReceiveMessageSize = 4 * 1024 * 1024);
builder.Services.Configure<RemoteLinkOptions>(
    builder.Configuration.GetSection(RemoteLinkOptions.Section));

// Resolve relative paths against the exe directory so they work regardless of working directory
var baseDir = AppContext.BaseDirectory;
builder.Services.PostConfigure<RemoteLinkOptions>(opts =>
{
    if (!Path.IsPathRooted(opts.UploadPath))
        opts.UploadPath = Path.Combine(baseDir, opts.UploadPath);
    if (!Path.IsPathRooted(opts.ChatLogPath))
        opts.ChatLogPath = Path.Combine(baseDir, opts.ChatLogPath);
});
builder.Services.AddSingleton<AccessToken>();
builder.Services.AddSingleton<FileStore>();
builder.Services.AddSingleton<PreviewService>();
builder.Services.AddSingleton<ScreenSessions>();
builder.Services.AddSingleton<ScreenSocket>();
builder.Services.AddSingleton<H264Encoder>();
builder.Services.AddHostedService<ScreenStreamService>();
builder.Services.AddSingleton<AudioCaptureService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<AudioCaptureService>());
builder.Services.AddSingleton<RemoteInputService>();
builder.Services.AddSingleton<ChatLogService>();
builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy =>
        policy.WithOrigins("http://localhost:5173")
              .AllowAnyHeader()
              .AllowAnyMethod()
              .AllowCredentials());
});

var app = builder.Build();

// Ensure uploads directory exists at startup
var remoteLinkOptions = app.Services.GetRequiredService<IOptions<RemoteLinkOptions>>().Value;
Directory.CreateDirectory(Path.GetFullPath(remoteLinkOptions.UploadPath));
Directory.CreateDirectory(Path.GetFullPath(remoteLinkOptions.ChatLogPath));

app.Use(async (context, next) =>
{
    try { await next(); }
    catch (Exception ex)
    {
        var logger = context.RequestServices.GetRequiredService<ILogger<Program>>();
        logger.LogError(ex, "Unhandled exception: {Method} {Path}", context.Request.Method, context.Request.Path);
        throw;
    }
});

app.UseCors();
app.UseDefaultFiles();
app.UseStaticFiles();

// The page itself is public; everything it talks to needs the token.
// /ws/screen checks it in its first message instead, since browsers can't set headers on a WebSocket.
app.Use(async (context, next) =>
{
    var path = context.Request.Path;
    bool requiresAuth = path.StartsWithSegments("/hubs")
        || (path.StartsWithSegments("/api") && !path.StartsWithSegments("/api/auth/login"));
    if (requiresAuth && !context.RequestServices.GetRequiredService<AccessToken>().IsValid(context.Request))
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        return;
    }
    await next();
});

app.UseWebSockets(new WebSocketOptions
{
    KeepAliveInterval = TimeSpan.FromSeconds(10),
    KeepAliveTimeout  = TimeSpan.FromSeconds(20) // notices phones that dropped off the Wi-Fi
});

app.MapControllers();
app.MapHub<ChatHub>("/hubs/chat");
app.Map("/ws/screen", (HttpContext context, ScreenSocket socket) => socket.HandleAsync(context));
app.MapFallbackToFile("index.html");

app.Run();
