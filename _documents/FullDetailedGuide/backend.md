# RemoteLink — Backend Reference

## Project File (`RemoteLink.Api.csproj`)

```xml
<TargetFramework>net10.0-windows10.0.19041.0</TargetFramework>
<UseWindowsForms>true</UseWindowsForms>
<AllowUnsafeBlocks>true</AllowUnsafeBlocks>
```

- A Windows target is required because the app uses `System.Windows.Forms.Screen` (monitor enumeration), DXGI and GDI (screen capture) and `System.Drawing` (JPEG). These are Windows-only APIs. The `10.0.19041.0` part adds WinRT, which `PreviewService` uses. `FolderProfile.pubxml` must name the same framework.
- `UseWindowsForms>true` adds the WinForms SDK references needed to use `Screen`, `Bitmap`, `Graphics`, etc.
- `AllowUnsafeBlocks>true` is required by the capture and encoding code in `Screens/`, which works on raw picture memory.
- `Vortice.Direct3D11` and `Vortice.DXGI` are the managed bindings used for Desktop Duplication.
- `RunamiLogger` is a local NuGet package providing file-based structured logging, resolved via `nuget.config`.

### FFmpeg packages

```xml
<PackageReference Include="Sdcb.FFmpeg" Version="7.0.0" />
<PackageReference Include="Sdcb.FFmpeg.runtime.windows-x64" Version="7.1.0" />
```

`Sdcb.FFmpeg` provides managed bindings to FFmpeg 7.x via the `Sdcb.FFmpeg.Raw` namespace (PascalCase API). `Sdcb.FFmpeg.runtime.windows-x64` bundles the actual FFmpeg DLLs and auto-copies them to the build/publish output. No manual DLL copying is required.

---

## Configuration (`appsettings.json`)

```json
{
  "Kestrel": {
    "Endpoints": {
      "Http": { "Url": "http://0.0.0.0:5120" }
    }
  },
  "RemoteLink": {
    "Password": "changeme",
    "UploadPath": "Uploads",
    "ChatLogPath": "ChatLogs"
  },
  "FileLogger": {
    "FilePath": "logs",
    "MaxFileSizeBytes": 10485760,
    "MaxFileCount": 10,
    "MinimumLevel": "Information"
  }
}
```

- **`Kestrel.Endpoints.Http.Url`** — binds to all network interfaces on the given port. `0.0.0.0` means the API is reachable from any device on the LAN, not just localhost. Change the port here if `5120` is in use.
- **`RemoteLink.Password`** — the shared secret used for all authentication. The same string is both the login password and the Bearer token. Change before use.
- **`RemoteLink.UploadPath` / `ChatLogPath`** — relative paths are resolved from the process's working directory (the `BackendPublish/` folder in Task Scheduler setup). Can also be absolute paths.
- **`FileLogger`** — configuration consumed by RunamiLogger. `FilePath` is the log directory, `MaxFileSizeBytes` is the per-file size limit before rotation, `MaxFileCount` is how many rotated files are kept.

### Options class (`Options/RemoteLinkOptions.cs`)

```csharp
public sealed class RemoteLinkOptions
{
    public const string Section = "RemoteLink";
    public string Password   { get; set; } = "changeme";
    public string UploadPath { get; set; } = "Uploads";
    public string ChatLogPath { get; set; } = "ChatLogs";
}
```

Bound from the `"RemoteLink"` section via `builder.Services.Configure<RemoteLinkOptions>(...)`. Injected into controllers and services via `IOptions<RemoteLinkOptions>`.

---

## Startup (`Program.cs`)

### DPI mode — must be first

```csharp
Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
```

This must be called before anything else. It changes how `Screen.Bounds` reports display dimensions:

- Without this: `Screen.Bounds` returns **logical pixels** (e.g. a 4K display at 200% DPI reports as 1920×1080)
- With `PerMonitorV2`: `Screen.Bounds` returns **physical pixels** (e.g. the same display correctly reports as 3840×2160)

Without this, captures on scaled displays only capture the top-left quarter of the screen because the bitmap is sized for logical pixels but capture works in physical pixels.

### Service registration

```csharp
builder.Services.AddControllers();
builder.Services.AddSignalR(o => o.MaximumReceiveMessageSize = 4 * 1024 * 1024);
builder.Services.Configure<RemoteLinkOptions>(...);
builder.Services.AddSingleton<AccessToken>();
builder.Services.AddSingleton<FileStore>();
builder.Services.AddSingleton<PreviewService>();
builder.Services.AddSingleton<ScreenSessions>();
builder.Services.AddSingleton<ScreenSocket>();
builder.Services.AddSingleton<H264Encoder>();
builder.Services.AddHostedService<ScreenStreamService>();
builder.Services.AddSingleton<AudioCaptureService>();   // also registered as a hosted service
builder.Services.AddSingleton<RemoteInputService>();
builder.Services.AddSingleton<ChatLogService>();
builder.Services.AddCors(...);
```

- SignalR's message limit is raised from 32 KB, which would drop the connection when someone pastes a long text into chat.
- `AccessToken` — compares tokens with the configured password in constant time.
- `FileStore` — the upload folder. Every file name from a client goes through it.
- `PreviewService` — thumbnails and PDF pages; singleton because it limits how many are made at once.
- `ScreenSessions` — singleton holding what viewers share: connections, selected display, quality.
- `H264Encoder` — singleton because opening the FFmpeg codec is expensive.
- `ScreenStreamService` — hosted service that owns the capture thread. It sleeps while nobody is watching.
- `RemoteInputService` — singleton; stateless, but singleton avoids unnecessary allocations.
- `ChatLogService` — singleton because it owns a `SemaphoreSlim` lock that must be shared across all concurrent requests.

### CORS

```csharp
policy.WithOrigins("http://localhost:5173")
      .AllowAnyHeader()
      .AllowAnyMethod()
      .AllowCredentials()
```

Only needed during development when the Vite dev server (`localhost:5173`) calls the API on a different port (`localhost:5120`). In production, the React build is served directly by Kestrel from `wwwroot/` — same origin, no CORS needed.

### Startup directory creation

```csharp
Directory.CreateDirectory(Path.GetFullPath(remoteLinkOptions.UploadPath));
Directory.CreateDirectory(Path.GetFullPath(remoteLinkOptions.ChatLogPath));
```

Creates `Uploads/` and `ChatLogs/` if they don't exist. `Path.GetFullPath` resolves relative paths against the process's current directory, ensuring they resolve correctly regardless of how the app was launched.

### Authentication middleware

Everything under `/api` (except `/api/auth/login`) and `/hubs` returns `401` without a valid token. The page and its static files are public.

The token is read from, in order:

1. `Authorization: Bearer <token>`
2. `?token=<token>` — for download links, which can't set headers
3. `?access_token=<token>` — what SignalR's WebSocket transport sends

`/ws/screen` isn't covered by the middleware, because browsers can't set headers on a WebSocket. It checks the token in its first message instead (see below).

### Route mapping

```csharp
app.MapControllers();
app.MapHub<ChatHub>("/hubs/chat");
app.Map("/ws/screen", (HttpContext context, ScreenSocket socket) => socket.HandleAsync(context));
app.MapFallbackToFile("index.html");
```

`MapFallbackToFile("index.html")` returns the page for any URL that doesn't match a route or a file. The client keeps the open tab in the URL hash (`#chat`, `#files`, `#screen`).

WebSocket keep-alives (every 10 s, 20 s timeout) notice phones that dropped off the Wi-Fi.

---

## Controllers

### `AuthController` — `POST /api/auth/login`

```
Request body:  { "password": "..." }
Response 200:  { "token": "..." }
Response 401:  (wrong password)
```

The token returned is simply the password itself — a shared secret approach. No JWT, no expiry. The client stores this in `sessionStorage` and attaches it as a Bearer token on all subsequent requests.

This endpoint is the only one excluded from the auth middleware, so it is always accessible without a token.

---

### `FilesController` — `GET|POST|PATCH|DELETE /api/files`

All endpoints require authentication.

#### `GET /api/files`

Returns an array of file metadata for everything in `UploadPath`:

```json
[
  { "name": "photo.jpg", "size": 204800, "modified": "2026-06-12T08:00:00Z" },
  ...
]
```

Files are returned ordered newest-first by `LastWriteTimeUtc`.

#### `POST /api/files/upload`

Accepts `multipart/form-data` and streams each file to `UploadPath`. `FileStore.Create` strips any folders from the name, and adds ` (2)`, ` (3)` and so on when the name is taken, so nothing is overwritten. A file that is cut off half-way is removed.

Returns the names the files were saved under: `{ "uploaded": ["photo (2).jpg"] }`.

#### `GET /api/files/download/{fileName}`

Returns the file as `application/octet-stream` with `Content-Disposition: attachment`. Supports ranges, so an interrupted download can resume. Returns 404 if the file doesn't exist.

Since this is a download link (`<a href="..." download>`), it cannot send a Bearer header. Authentication is handled via `?token=<password>` in the URL instead.

#### `PATCH /api/files/{fileName}`

Renames a file. The body is `{ "name": "new name" }`, **without** the extension: `FileStore.Rename` always keeps the one the file has, and drops it if it was typed anyway.

| Answer | Meaning |
|---|---|
| `200` `{ "name": "new name.jpg" }` | Renamed |
| `400` `invalid` | Empty, too long, or a name Windows doesn't allow (`a/b`, `CON`) |
| `404` | No such file |
| `409` `taken` | Another file has that name |
| `409` `in-use` | Open in another program |

Chat messages refer to files by name, so `ChatLogService.RenameFileAsync` updates the logs, and `FileRenamed` tells open pages.

#### `DELETE /api/files/{fileName}`

Deletes the named file from `UploadPath`. Returns `204 No Content` on success, `404` if not found, `409` if it is open in another program. Its cached previews are removed too.

---

### `PreviewsController` — `GET /api/previews`

Everything the file viewer shows. These addresses are used by `<img>`, `<video>` and `<audio>`, so the token goes in `?token=`. Adding `v=<date>` lets the browser keep the picture for 30 days.

| Endpoint | Returns |
|---|---|
| `thumb/{name}?size=` | JPEG up to 320, 960 or 2400 px. 404 when the file has no picture |
| `media/{name}` | The file itself, with seeking. Only pictures, video and audio, otherwise 415 |
| `pdf/{name}` | Size of every page. 422 when damaged or password-protected |
| `pdf/{name}/{page}?width=` | One page as a JPEG, 800, 1400 or 2400 px wide. Pages count from 0 |
| `text/{name}` | `{ text, truncated }`, at most 512 KB. 415 when it isn't text |
| `archive/{name}` | `{ count, size, entries }` of a zip, at most 2000 entries |

`media` sends a `sandbox` content policy, because an uploaded SVG opened by itself could otherwise run scripts on this site.

---

### `ChatController` — `/api/chat`

All endpoints require authentication.

#### `GET /api/chat/days`

One line per saved day, newest first: `{ date, count, files, links, preview }`.

#### `GET /api/chat/search`

| Parameter | Meaning |
|---|---|
| `q` | Words that must all appear in the message or its file name. `"Quoted words"` stay together |
| `sender` | `Phone` or `PC` |
| `from`, `to` | Dates, both included |
| `type` | `links`, `files` or `long` (more than one line) |
| `skip`, `take` | Paging, at most 200 at a time |

Returns `{ total, days, hits }`, newest first. Each hit has its `date` and `index`, its position in that day's log.

#### `GET /api/chat/logs`

Returns `string[]` of available log dates in `yyyy-MM-dd` format, newest first:

```json
["2026-06-12", "2026-06-11", "2026-06-10"]
```

Delegates to `ChatLogService.GetDates()`.

#### `GET /api/chat/logs/{date}`

Returns the full message array for a given date:

```json
[
  { "sender": "Phone", "message": "Hello", "timestamp": "2026-06-12T08:00:00Z" },
  { "sender": "PC", "message": "Hi", "timestamp": "2026-06-12T08:00:05Z" }
]
```

Date must be in `yyyy-MM-dd` format — validated with `DateOnly.TryParseExact`. Returns `400` for invalid format, `200` with an empty array if no log exists for that date.

#### `DELETE /api/chat/logs/{date}`

Deletes the JSON file for the given date. Returns `204` on success, `404` if no log exists for that date.

---

## SignalR Hub

### `ChatHub` — `/hubs/chat`

```csharp
public class ChatHub(ChatLogService logService, FileStore files) : Hub
{
    public Task SendMessage(string sender, string message)
    public Task SendFile(string sender, string fileName, string message)
}
```

**Connection:** No connect/disconnect overrides. SignalR manages connection lifecycle automatically.

**`SendMessage(sender, message)`**

1. Captures `DateTime.UtcNow` as the timestamp.
2. Broadcasts `"ReceiveMessage"` to **all connected clients** (including the sender) with `sender`, `message`, `timestamp` and `file`.
3. Appends the message to the daily log file via `ChatLogService.AppendAsync`.

**`SendFile(sender, fileName, message)`** does the same for a file that has already been uploaded. `message` is the caption and may be empty.

Broadcasting back to the sender (instead of all-except-sender) is intentional: the client does not optimistically add its own message to the UI — it only shows messages received from the hub. This keeps the server as the single source of truth and ensures the logged timestamp matches what the UI displays.

**Client event to listen for:** `"ReceiveMessage"` — `(sender: string, message: string, timestamp: string, file: string | null)`

`FilesController` also sends `"FileRenamed"` — `(oldName: string, newName: string)` through the same hub.

---

## Screen socket — `/ws/screen` (`Screens/`)

A plain WebSocket. Viewers send small JSON commands. The server sends JSON text messages, and video and sound as binary messages. SignalR isn't used here because it would add base64 overhead and offers no control over a slow viewer's queue.

### Commands from the viewer (`ScreenSocket`)

The first message must be `{"t":"auth","token":"..."}` and arrive within 10 seconds, otherwise the socket is closed.

| `t` | Fields | Effect |
|---|---|---|
| `mode` | `mode`: `h264`, `jpeg`, `none` | Which video this viewer wants. `none` pauses it, e.g. for a hidden tab |
| `keyframe` | | Asks for a picture that decoding can start from |
| `report` | `text` | Writes a line to the log, e.g. why a phone can't play the video. Shortened, and limited to 30 per connection |
| `screen` | `index` | Changes the display, for everyone |
| `quality` | `quality`: `smooth`, `balanced`, `sharp` | Changes the quality, for everyone |
| `audio` | `on` | PC sound on or off |
| `ping` | `id` | Answered with `pong`, to measure network delay |
| `move` | `x`, `y` (0–1 across the display) | Moves the pointer |
| `button` | `button` (0 left, 1 right, 2 middle), `down` | Presses or releases a button |
| `click` | `button`, optional `x`, `y` | Press and release, moving first if a position is given |
| `wheel` | `dx`, `dy` (120 = one notch) | Scrolls |
| `text` | `text` | Types text |
| `key` | `vk`, `mods` | Presses a key with modifiers held, e.g. Ctrl+C |

Buttons still held when a viewer disconnects are released, so a lost connection can't leave the PC mid-drag.

A viewer whose address is this PC (`ScreenClient.IsThisPc`) may only watch: `audio` and every command from `move` down are ignored.

### Messages from the server

- `{"t":"state", ...}` — displays, selected display, quality, `h264Available`, and `thisPc` for a viewer on the PC itself. Sent on connect and after every change.
- Capture method, encoder and timings, once a second.
- Binary packets: a 16-byte header, then the data. The layout is documented in `FramePacket.cs` and mirrored in the client's `screen/connection.ts`; change both together.

### Capture (`ScreenStreamService`, `ScreenGrabber`)

One dedicated thread captures, encodes and queues frames while someone is watching.

- `ScreenGrabber` uses **DXGI Desktop Duplication** (`DesktopDuplicator`) and switches to **GDI** (`Gdi.cs`) when duplication isn't possible for a display.
- H.264 is sent at a constant rate even when nothing changes, because browser video buffers stall on gaps. An unchanged picture costs only a few bytes.
- JPEG is sent only when the picture changed, at most 30 times a second.
- When capture fails (lock screen, for example), it retries every second.

### Quality (`StreamQuality`)

| Name | Longest side | Frame rate | H.264 bit rate |
|---|---|---|---|
| `smooth` | 1280 | 60 | 6 Mbps |
| `balanced` | 1920 | 30 | 8 Mbps |
| `sharp` | 2560 | 30 | 16 Mbps |

### Encoding (`H264Encoder`, `LowDelaySps`, `JpegFrameEncoder`)

- `H264Encoder` uses the first encoder that opens: NVENC, AMF, QSV or libx264. It reopens when the size, frame rate or bit rate changes.
- `LowDelaySps` marks the stream as having no reordered frames. Without that, browsers hold several frames back before showing any.

### Slow viewers (`ScreenClient`)

Each viewer has its own send queue. A viewer that can't keep up skips frames and resumes from a new keyframe, so it doesn't fall further behind or slow others down.

---

## Services

### `ChatLogService`

Manages persistent chat history stored as JSON files: one file per day, named `{yyyy-MM-dd}.json`.

#### Log record

```csharp
public record ChatLogEntry(string Sender, string Message, DateTime Timestamp, string? File = null);
```

#### Thread safety

A `SemaphoreSlim(1, 1)` guards appending and reading a day's file. Appending reads, changes and rewrites the whole file, so two at once would lose a message, and a read in the middle would see half a file.

A damaged log is skipped by `GetDaysAsync` and `SearchAsync`, so it can't hide the others.

#### `AppendAsync(entry)`

```
acquire lock
  read existing file → List<ChatLogEntry>
  append new entry
  serialize entire list → write file
release lock
```

The file date uses `DateTime.Now` (local time / MYT) for the filename, but the `Timestamp` field in the entry is `DateTime.UtcNow` (captured in `ChatHub`). This means the file is created on the correct local calendar date while timestamps inside the file are UTC (the frontend formats them with `toLocaleTimeString()`).

#### `GetDates()`

Scans the log directory for files matching `????-??-??.json`, extracts the date from the filename, and returns them newest-first. Returns an empty array if the directory doesn't exist yet.

#### `RenameFileAsync(oldName, newName)`

Points messages about a file at its new name. Only days that mention it are rewritten, through a temporary file, and a damaged day is skipped.

#### JSON serialization

- **Writing**: `JsonNamingPolicy.CamelCase` so the JSON keys match JavaScript conventions (`sender`, `message`, `timestamp`).
- **Reading**: `PropertyNameCaseInsensitive = true` so it tolerates both `Sender`/`sender` when deserializing.

---

### `PreviewService`

Makes JPEGs with what Windows already has:

| File | Made by |
|---|---|
| Pictures | WIC, turned upright, with anything transparent on white |
| PDF | `Windows.Data.Pdf` |
| Video, album art, Office files | Explorer's own thumbnails |

Results are kept in `%TEMP%\RemoteLink\previews`, under a name made from the file's path, size and date, so a changed file gets a new picture. Pictures older than 30 days are removed at startup. Only two to four are made at a time, so a folder full of photos doesn't slow the PC down.

### `RemoteInputService`

Wraps `user32.dll!SendInput` to simulate mouse and keyboard events. Stateless — all methods are pure operations with no stored state.

#### Mouse movement (`MoveMouse`)

```
physX = screen.Bounds.X + (ratioX * screen.Bounds.Width)
physY = screen.Bounds.Y + (ratioY * screen.Bounds.Height)

normX = (physX - SM_XVIRTUALSCREEN) * 65535 / SM_CXVIRTUALSCREEN
normY = (physY - SM_YVIRTUALSCREEN) * 65535 / SM_CYVIRTUALSCREEN

SendInput(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, normX, normY)
```

`MOUSEEVENTF_VIRTUALDESK` is essential for multi-monitor setups. Without it, absolute coordinates are interpreted relative to the primary monitor only (0–65535 maps to the primary monitor's resolution). With it, they map to the entire virtual desktop.

`SM_XVIRTUALSCREEN` / `SM_YVIRTUALSCREEN` give the top-left corner of the virtual desktop (can be negative if a monitor is positioned to the left of or above the primary). `SM_CXVIRTUALSCREEN` / `SM_CYVIRTUALSCREEN` give the total virtual desktop size.

#### Mouse buttons (`MouseButton`)

Sends `MOUSEEVENTF_LEFTDOWN/UP`, `RIGHTDOWN/UP`, or `MIDDLEDOWN/UP` based on the button index (0/1/2) and whether it's a press or release.

#### Mouse scroll (`MouseScroll`)

Sends `MOUSEEVENTF_WHEEL` for vertical and `MOUSEEVENTF_HWHEEL` for horizontal scrolling. Windows uses 120 as one notch (`WHEEL_DELTA`).

#### Text typing (`TypeText`)

Sends each character with `KEYEVENTF_UNICODE`, which bypasses the keyboard layout and works for any language. Line breaks and tabs are sent as real Enter and Tab presses, because many programs ignore them as Unicode input.

#### Key press (`KeyPress`)

Holds the given modifiers, presses and releases the key, then releases the modifiers. Scan codes are included, and keys such as the arrows and Delete carry the extended-key flag.

#### P/Invoke structures

```csharp
[StructLayout(Sequential)] struct INPUT     { uint type; InputUnion U; }
[StructLayout(Explicit)]   struct InputUnion { MOUSEINPUT mi; KEYBDINPUT ki; }  // overlapping at offset 0
[StructLayout(Sequential)] struct MOUSEINPUT { int dx, dy; uint mouseData, dwFlags, time; IntPtr dwExtraInfo; }
[StructLayout(Sequential)] struct KEYBDINPUT { ushort wVk, wScan; uint dwFlags, time; IntPtr dwExtraInfo; }
```

`InputUnion` uses `[FieldOffset(0)]` on both fields — they occupy the same memory, which is the correct representation of the C union inside `INPUT`.
