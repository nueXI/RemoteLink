# RemoteLink — Project Overview

## What It Is

RemoteLink is a local-network tool that lets a phone (or any browser on the same Wi-Fi) interact with a Windows PC. It runs entirely on the PC and is accessed via a web browser — no app installation required on the phone.

**Features:**

| Feature | Description |
|---|---|
| **Chat** | Real-time messaging between PC and phone, with per-day logs. Line breaks are kept; tapping a message copies it. Files can be sent in chat, and every day can be searched and filtered |
| **Files** | Upload files from phone to PC, download files from PC to phone. Thumbnails, search, filters, and a viewer for pictures, video, music, PDF, text and zip files |
| **Screen** | Live stream of any connected display, up to 60 fps, with optional PC sound. H.264 on plain HTTP as well as HTTPS, with JPEG as fallback |
| **Remote Control** | Mouse, scrolling, dragging, typing and shortcuts, from touch or from a PC's own mouse and keyboard |

---

## Tech Stack

### Backend
| Layer | Technology |
|---|---|
| Runtime | .NET 10, Windows only (`net10.0-windows10.0.19041.0`) |
| Web framework | ASP.NET Core 10 (MVC + Kestrel) |
| Real-time | SignalR for chat, a plain WebSocket for the screen |
| Screen capture | DXGI Desktop Duplication (`Vortice.Direct3D11`, `Vortice.DXGI`), falling back to GDI |
| H.264 encoding | `Sdcb.FFmpeg 7.0.0` + `Sdcb.FFmpeg.runtime.windows-x64 7.1.0` (bundles FFmpeg 7.x DLLs via NuGet) |
| Previews | WIC, `Windows.Data.Pdf` and Explorer thumbnails (WinRT) |
| Input simulation | `user32.dll SendInput` via P/Invoke |
| Logging | RunamiLogger (local NuGet package) |
| Hosting | Task Scheduler — runs in user's interactive Windows session |

### Frontend
| Layer | Technology |
|---|---|
| Framework | React 19 + TypeScript |
| Build tool | Vite 8 + Rolldown |
| HTTP client | Axios |
| Real-time client | `@microsoft/signalr` (chat), browser `WebSocket` (screen) |
| H.264 playback | WebCodecs on HTTPS/localhost, Media Source Extensions on plain HTTP |
| Styling | Plain CSS custom properties (no CSS framework) |

---

## Architecture at a Glance

```
Browser (phone or PC)
   │  one port, served by Kestrel
   ├── GET  /              static files (wwwroot)
   ├── HTTP /api/*         AuthController, FilesController, PreviewsController, ChatController
   ├── WS   /hubs/chat     ChatHub ── ChatLogService
   └── WS   /ws/screen     ScreenSocket
                             │  commands in: display, quality, mouse, keys
                             │  packets out: video, audio, state, stats
                             ▼
                          ScreenSessions (who is watching, which display, what quality)
                             │
            ┌────────────────┼──────────────────────┐
            ▼                ▼                      ▼
   ScreenStreamService   AudioCaptureService   RemoteInputService
   ScreenGrabber         (WASAPI loopback)     (SendInput)
   (DXGI or GDI)
     → H264Encoder / JpegFrameEncoder
```

There is one capture pipeline. Changing the display or quality changes it for everyone who is watching.

---

## Request / Response Overview

All traffic goes through a single port (default `5120`). Kestrel handles:

- `GET /` → serves `wwwroot/index.html` (the React SPA)
- `GET /assets/*` → static JS/CSS bundles
- `POST /api/auth/login` → unauthenticated, returns token
- `GET|POST|PATCH|DELETE /api/*` → requires Bearer token
- `WS /hubs/chat` → SignalR chat hub, requires the token
- `WS /ws/screen` → screen video, sound and remote control; the first message must carry the token

---

## Directory Structure

```
RemoteLink/
├── RemoteLink.sln
├── nuget.config                      ← local NuGet feed for RunamiLogger
├── _documents/                       ← changelogs, guides, this file
│   └── FullDetailedGuide/
├── BackendPublish/                   ← dotnet publish output, Task Scheduler points here
│   ├── RemoteLink.Api.exe
│   ├── appsettings.json              ← EDIT PASSWORD HERE
│   ├── wwwroot/                      ← npm run build output (auto-generated)
│   ├── Uploads/                      ← file storage (auto-created at startup)
│   ├── ChatLogs/                     ← chat log JSON files (auto-created at startup)
│   └── logs/                         ← app log files (auto-created by RunamiLogger)
├── RemoteLink.Api/                   ← backend source
│   ├── Controllers/
│   │   ├── AuthController.cs
│   │   ├── FilesController.cs
│   │   ├── PreviewsController.cs     ← thumbnails, media, PDF pages, text, zip contents
│   │   └── ChatController.cs
│   ├── Hubs/
│   │   └── ChatHub.cs
│   ├── Screens/                      ← everything behind /ws/screen
│   │   ├── ScreenSocket.cs           ← protocol: auth, commands
│   │   ├── ScreenSessions.cs         ← shared state
│   │   ├── ScreenClient.cs           ← one viewer's send queue
│   │   ├── ScreenStreamService.cs    ← capture thread
│   │   ├── ScreenGrabber.cs          ← DXGI, or GDI when DXGI can't
│   │   ├── DesktopDuplicator.cs
│   │   ├── Gdi.cs
│   │   ├── H264Encoder.cs
│   │   ├── LowDelaySps.cs
│   │   ├── JpegFrameEncoder.cs
│   │   ├── StreamQuality.cs
│   │   └── FramePacket.cs            ← binary packet layout
│   ├── Services/
│   │   ├── AccessToken.cs
│   │   ├── AudioCaptureService.cs
│   │   ├── ChatLogService.cs         ← also search
│   │   ├── FileStore.cs              ← the upload folder
│   │   ├── PreviewService.cs
│   │   └── RemoteInputService.cs
│   ├── Options/
│   │   └── RemoteLinkOptions.cs
│   ├── Program.cs
│   ├── appsettings.json
│   └── RemoteLink.Api.csproj
└── RemoteLink.Client/                ← frontend source
    ├── src/
    │   ├── api/                      ← auth, client, chat, files, previews
    │   ├── components/               ← Login, MainMenu, Chat, ChatHistory, MessageList, Files,
    │   │                               Viewer, ImageView, DocumentViews, Thumb, Screen, ScreenSettings,
    │   │                               ScreenKeyboard, Option, SearchBox, Highlight, Icon, Emblem, ConfirmButton,
    │   │                               Popup, Select, DateRange, RenameForm, PreferencesDialog
    │   ├── lib/                      ← arrowKeys, clickSound, clipboard, device, fileKinds, highlight, preferences, table,
    │   │                               useAppHeight, useChat
    │   ├── assets/                   ← button.wav, the click sound
    │   ├── screen/                   ← session, connection, renderers, h264, audio, view, gestures, keys
    │   ├── App.tsx
    │   ├── main.tsx
    │   └── index.css
    ├── vite.config.ts
    └── package.json
```

---

## Why Task Scheduler (not IIS)

Screen capture requires access to the interactive Windows desktop (Session 1). IIS worker processes (`w3wp.exe`) run in **Session 0** — a headless, isolated session with no access to the display. Attempting to capture in Session 0 throws `"The handle is invalid"`.

Task Scheduler with **"Run only when user is logged on"** starts the process directly in the user's interactive session (Session 1+), giving it full desktop access. **"Run with highest privileges"** must NOT be checked — elevated processes are also restricted from GDI desktop surfaces.

> If the screen capture and remote control features are not needed, the app works fine under IIS for Chat and Files only.

---

## How the picture reaches the browser

Phones open RemoteLink as `http://<pc-ip>:5120`. Browsers treat that as an insecure page and hide some features from it, including WebCodecs (`VideoDecoder`) and `navigator.clipboard`. The client picks the best method that works:

| Method | Where it works | Notes |
|---|---|---|
| WebCodecs | HTTPS or localhost | Lowest delay |
| Media Source (`<video>`) | Plain HTTP too | How phones on the LAN normally get H.264 |
| JPEG | Everywhere | Uses the most bandwidth |

If a method fails, or shows nothing within 5 seconds, the client moves to the next one. **Screen settings → Video format → JPEG** forces JPEG. The bottom of Screen settings shows which method is in use, and whether the PC captures with DXGI or GDI.

H.264 needs the FFmpeg DLLs, which `Sdcb.FFmpeg.runtime.windows-x64` adds to the publish output, and one working encoder (NVENC, AMF, QSV or libx264). Without them the server reports `h264Available: false` and viewers get JPEG.
