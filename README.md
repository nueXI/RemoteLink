# RemoteLink

**Your PC in your phone's browser.** Send files and messages both ways, and watch or control the PC's screen. Everything stays on your own network: no accounts, no cloud, nothing to install on the phone.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="_documents/screenshots/menu-dark.webp">
    <img src="_documents/screenshots/menu-light.webp" width="860" alt="The main menu, with tiles for Chat, Files, Screen, Send files, History and Sign out">
  </picture>
</p>

<p align="center">
  <a href="_documents/ui-tour.md"><b>See every page in the UI tour</b></a>
  · <a href="#getting-started">Getting started</a>
  · <a href="#touch-controls-mobile">Touch controls</a>
</p>

## On your phone

![The menu, a chat, the file list in dark mode and the PC's screen on a phone](_documents/screenshots/phones.webp)

## What it does

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="_documents/screenshots/files-list.webp" alt="The Files page with a picture selected">
      <h3>Files</h3>
      Upload from the phone, download from the PC. Thumbnails, search, sorting, filters by kind, and renaming that keeps the extension safe.
    </td>
    <td width="50%" valign="top">
      <img src="_documents/screenshots/viewer-pdf.webp" alt="A PDF open in the viewer">
      <h3>Previews</h3>
      Open pictures, video, music, PDF, text, code, CSV and the contents of zip files without downloading them first.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="_documents/screenshots/chat.webp" alt="A chat with a link, a reply and a photo">
      <h3>Chat</h3>
      Messages arrive instantly and keep their line breaks. Tap one to copy it. Attach, paste or drop files straight into the conversation.
    </td>
    <td valign="top">
      <img src="_documents/screenshots/history-search.webp" alt="Search results for the word cabin across several days">
      <h3>History</h3>
      Every day is saved. Search all of them by words, sender, date, links, files or multi-line messages.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="_documents/screenshots/screen.webp" alt="The PC's screen in the browser">
      <h3>Screen</h3>
      Live H.264 video of any connected display, with touch, mouse and keyboard control and optional PC sound.
    </td>
    <td valign="top">
      <img src="_documents/screenshots/files-grid.webp" alt="The Files page as a grid in dark mode">
      <h3>Light and dark</h3>
      Follows the device, or pick one yourself. Layouts for phones held either way, tablets and desktops, with optional sounds.
    </td>
  </tr>
</table>

Sign-in is a single password that you set on the PC, and RemoteLink can start by itself when you log in to Windows.

<sub>All screenshots use made-up sample data. The desktop in the Screen pictures is a drawing, not a real PC.</sub>

## Getting started

RemoteLink runs on a Windows PC. You need the .NET 10 SDK and Node.js 23 or newer to build it.

1. Build the web page and publish the server:

   ```powershell
   cd RemoteLink.Client
   npm install
   npm run build
   cd ../RemoteLink.Api
   dotnet publish -c Release -o ../BackendPublish
   ```

2. Copy the contents of `RemoteLink.Client/dist` into a `wwwroot` folder inside `BackendPublish`.
3. Set your own password in `BackendPublish/appsettings.json` (see [Configuration](#configuration)). The one it comes with is public.
4. Start `BackendPublish/RemoteLink.Api.exe`, then open `http://<your-pc-ip>:5120` on your phone. `ipconfig` shows the PC's IPv4 address.

The [deployment guide](_documents/deploy-2026-06-18.md) covers the firewall rule, starting automatically, updating and troubleshooting.

> **Use it on a network you trust.** The connection is plain HTTP, and anyone with the password can control the PC. Don't open the port to the internet.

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
  _documents/                   ← UI tour, deployment and technical docs
```

## Development

**Prerequisites:** .NET 10 SDK, Node.js 23 or newer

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

## Configuration

Edit `BackendPublish/appsettings.json`. Publishing again overwrites this file, so check your password afterwards:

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

## More documentation

- [UI tour](_documents/ui-tour.md): every page, with pictures
- [Deployment guide](_documents/deploy-2026-06-18.md): Task Scheduler, firewall, updating, troubleshooting
- [Overview](_documents/FullDetailedGuide/overview.md), [backend](_documents/FullDetailedGuide/backend.md) and [frontend](_documents/FullDetailedGuide/frontend.md): how it works inside
