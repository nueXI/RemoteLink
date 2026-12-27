# RemoteLink

A local-network web tool for PC↔phone file transfer, real-time messaging, and remote screen viewing. Access your PC from your phone browser — no internet required, no third-party services.

## Features

- **File transfer** — upload from phone to PC, download from PC to phone, with search, sorting, filters by kind and renaming (the extension stays as it is)
- **Previews** — thumbnails, and a full-window viewer for pictures, video, music, PDF, text, code, CSV and zip contents
- **Real-time chat** — bidirectional messaging via SignalR with persistent daily chat logs; keeps line breaks, tap a message to copy it, attach, paste or drop files
- **Chat search** — find in today's chat, or search every day by words, sender, date, links, files or multi-line messages
- **Screen viewing & control** — live H.264 stream of any connected display, with touch, mouse and keyboard control and optional PC sound
- **Any screen size** — phone (upright and sideways), tablet and desktop layouts
- **Options** — light, dark or automatic theme, and click sounds on or off, for each device (the gear button)
- **Simple auth** — single password configured in `appsettings.json`
- **Auto-start** — runs via Windows Task Scheduler on login

## Touch Controls (Mobile)

Turn on **Control** in the bar under the picture. Until then the picture can only be zoomed and moved, so nothing on the PC is touched by accident.

| Gesture | Trackpad (default) | Touchscreen |
|---|---|---|
| Slide one finger | Move the pointer | Scroll (pans when zoomed in) |
| Tap | Click at the pointer | Click where you tapped |
| Hold, then release | Right-click | Right-click |
| Hold, then slide | Drag | Drag |
| Tap, then tap and slide | Drag | Drag |
| Two-finger tap | Right-click | Right-click |
| Slide two fingers | Scroll | Scroll |
| Pinch | Zoom the view | Zoom the view |

The bar also has a right-click-next button, the phone keyboard (with Ctrl, Alt, Shift, Win and other special keys), PC sound, full screen, and **Screen settings**: display, picture quality, video format, trackpad or touchscreen, and scroll direction.

On another PC, click the picture and use your mouse and keyboard as usual.

A browser on the PC being shown is view only: Control and PC sound are turned off there, because they would act on the same pointer and record their own sound.

In chat, Enter sends on a PC and Shift+Enter starts a new line. On a phone, Enter starts a new line and the send button sends.

## Search and previews

- Several words must all appear, in any order. Put words in quotes to keep them together: `"cabin invoice"`.
- In chat search, Enter goes to the older match and Shift+Enter to the newer one.
- In the viewer, use the left and right arrow keys, or swipe pictures, to go to the next file. Pinch, scroll or double-tap to zoom.
- Uploading a file whose name is taken keeps both: the new one becomes `name (2).ext`.
- HEIC photos and some video formats need the matching codec from the Microsoft Store on the PC. Without it the file can still be downloaded.

## Tech Stack

| Layer | Technology |
|---|---|
| Backend | ASP.NET Core 10 + SignalR (Kestrel) |
| Frontend | React + TypeScript + Vite |
| Screen capture | DXGI Desktop Duplication (Vortice), falling back to GDI |
| Screen video | FFmpeg H.264 (Sdcb.FFmpeg) over a WebSocket; JPEG as fallback |
| Previews | Windows' own picture, PDF and thumbnail engines (WinRT) |
| Logging | RunamiLogger (local NuGet package) |
| Hosting | Windows Task Scheduler (user session) |

> **Why Task Scheduler and not IIS?** Screen capture requires access to the interactive desktop (Session 1). IIS runs in Session 0 and cannot access it. Task Scheduler with "Run only when user is logged on" starts the process in the correct session.

## Project Structure

```
RemoteLink/
  RemoteLink.slnx
  nuget.config                  ← local NuGet feed for RunamiLogger
  RemoteLink.Api/               ← backend (ASP.NET Core 10)
  RemoteLink.Client/            ← frontend (React + Vite)
  BackendPublish/               ← publish output / Task Scheduler target (not committed)
  _documents/                   ← deployment and setup docs
```

## Development

**Prerequisites:** .NET 10 SDK, Node.js 23.x

### Backend
```bash
cd RemoteLink.Api
dotnet run
# runs on http://localhost:5120
```

### Frontend
```bash
cd RemoteLink.Client
npm install
npm run dev
# runs on http://localhost:5173, proxies /api, /hubs and /ws to :5120
```

## Deployment

See [`_documents/deploy-2026-06-18.md`](_documents/deploy-2026-06-18.md) for the full guide covering:

- Task Scheduler setup (first time)
- Building the frontend and publishing the backend
- Firewall rule
- Re-deployment checklist
- Troubleshooting

## Configuration

Edit `BackendPublish/appsettings.json` after each publish:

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
    "MinimumLevel": "Information"
  }
}
```

Relative paths (`Uploads`, `ChatLogs`, `logs`) resolve from the exe directory automatically.

## Access

On the same local network, open `http://<your-pc-ip>:5120` from any browser.  
Find your PC IP with `ipconfig` (look for IPv4 under Wi-Fi adapter).
