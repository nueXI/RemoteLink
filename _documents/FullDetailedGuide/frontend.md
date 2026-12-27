# RemoteLink — Frontend Reference

## Build & Dev Setup

### `vite.config.ts`

```ts
build: {
  outDir: "../BackendPublish/wwwroot",  // output goes directly into the deploy folder
  emptyOutDir: true,                    // clears stale files before each build
}
server: {
  port: 5173,
  proxy: {
    "/api":  "http://localhost:5120",   // REST calls proxied to backend in dev
    "/hubs": { target: "...", ws: true }, // chat (SignalR)
    "/ws":   { target: "...", ws: true }  // screen
  }
}
```

In **development** (`npm run dev`), the Vite dev server runs on `localhost:5173`. All `/api/*`, `/hubs/*` and `/ws/*` requests are proxied to the ASP.NET Core backend on `localhost:5120`. This avoids CORS issues and simulates the production single-origin setup.

In **production** (`npm run build`), the compiled output lands in `BackendPublish/wwwroot/`. Kestrel serves these static files directly — there is no separate frontend server.

### Build output

```
BackendPublish/wwwroot/
  index.html          ← entry point
  assets/
    index-[hash].js   ← all JS (React, SignalR, Axios, app code)
    index-[hash].css  ← all CSS
```

`INVALID_ANNOTATION` warnings from `@microsoft/signalr` are suppressed via the `onwarn` callback in `rollupOptions` — these come from the SignalR package itself and are harmless.

---

## Entry Point (`main.tsx`)

```tsx
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
```

Standard React 19 entry. Mounts `<App />` into the `<div id="root">` in `index.html`. `StrictMode` is enabled — components render twice in development to surface side effects.

---

## API Layer (`src/api/`)

All API modules are thin wrappers. They do not hold state and do not use React hooks.

### `auth.ts` — Authentication

The token is stored in **`sessionStorage`** under the key `rl_token`. Using `sessionStorage` (not `localStorage`) means the session clears when the browser tab or window is closed, requiring re-login — appropriate for a local network tool.

```ts
getToken()    → string | null        // read from sessionStorage
setToken(t)   → void                 // write to sessionStorage
clearToken()  → void                 // remove from sessionStorage
login(pw)     → Promise<'ok' | 'wrong-password' | 'unreachable'>
```

`login()` returns `'ok'`, `'wrong-password'` or `'unreachable'`. It uses plain `axios`, because this endpoint needs no token.

`App` listens for token changes with `onTokenChange`, so signing out, or a `401` from the server, returns to the login page.

### `client.ts` — Authenticated HTTP client

```ts
const client = axios.create();

client.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
```

An Axios instance with a request interceptor that automatically injects `Authorization: Bearer <token>` on every request. All API modules (except `auth.ts` for login) use this client.

### `files.ts` — File transfer

```ts
listFiles()                  → Promise<RemoteFile[]>   // GET /api/files
uploadFiles(files)           → Promise<string[]>        // POST /api/files/upload; the names they were saved under
downloadUrl(fileName)        → string                   // /api/files/download/{name}?token=...
renameFile(fileName, stem)   → Promise<{name} | {problem}> // PATCH /api/files/{name}; stem has no extension
deleteFile(fileName)         → Promise<void>            // DELETE /api/files/{name}
```

`downloadUrl` is a synchronous helper (not async) that builds a URL with the token in the query string. This is used in an `<a href="..." download>` element — browsers cannot set custom headers on navigation requests, so the token goes in the query string instead.

`uploadFiles` wraps the `FileList` into a `FormData` with all files appended under the key `"files"`, then POSTs it. The backend iterates `form.Files` to receive all of them.

### `previews.ts` — Previews

Addresses for thumbnails, media and PDF pages, and requests for text, zip contents and PDF page sizes.

### `chat.ts` — Chat and logs

```ts
createChatConnection()       → HubConnection             // SignalR connection to /hubs/chat
getChatDays()                → Promise<ChatDay[]>        // GET /api/chat/days
searchChat(filter, skip)     → Promise<ChatResults>      // GET /api/chat/search
getChatLog(date)             → Promise<ChatMessage[]>    // GET /api/chat/logs/{date}
deleteChatLog(date)          → Promise<void>             // DELETE /api/chat/logs/{date}
```

`createChatConnection()` builds a SignalR `HubConnection` that keeps reconnecting until it succeeds. The token is supplied through `accessTokenFactory`, which SignalR sends as `?access_token=...` on the WebSocket URL.

`today()` returns the local date, because the server files logs under the PC's local date.

---

## App shell (`App.tsx`)

- Shows `Login` until there is a token, then the main menu.
- The open page is kept in the URL hash (`#menu`, `#chat`, `#files`, `#screen`, `#days`), so Back and reload work. History has more to it: `#days?q=words` is a search and `#days/2026-12-26/3` is a day opened at a message.
- Chat and Files stay mounted while hidden, so drafts, new messages and uploads survive switching pages. Screen is unmounted, which stops the stream.
- Messages that arrive while another page is open are counted in a badge on Chat.
- The sender name is `Phone` or `PC`, from the user agent.

### Main menu (`MainMenu.tsx`, `Emblem.tsx`)

An even grid of tiles: Chat, Files, Screen, Send files, History, Sign out. The selected tile is highlighted and explained in the bar at the bottom. Send files opens the file picker straight away, which only works if it happens inside the tap, so `Files` hands `App` a function for it (`pickRef`).

`lib/arrowKeys.ts` moves the selection with the arrow keys, here and in the file and day lists. It looks for elements marked `data-stop`.

### Options (`PreferencesDialog.tsx`, `lib/preferences.ts`)

The gear button sets the theme (automatic, light, dark) and sounds, kept per device in `localStorage` under `rl_preferences`.

### Sounds (`lib/sounds.ts`)

| Sound | File in `assets/` | Plays |
|---|---|---|
| `click` | `button.wav` | On every press, from one listener on the document. Buttons, links, fields and `role="option"` are included by themselves; add `data-clicks` to other elements that react to a press. Presses on the PC's picture are silent |
| `select` | `select.mp3` | When the mouse or the arrow keys move to another tile of the main menu |
| `saved` | `saved.mp3` | After something was uploaded, sent, renamed or deleted, or a setting changed. Call `playSound('saved')` once it has succeeded |
| `signIn` | `sign-in.mp3` | After signing in with the password |

A new sound takes over from a click or select that is still playing. Browsers allow no sound before the first press after loading a page, so hovering is silent until then. Silence at the start of a recording is skipped, and `volume` evens out how loud they are.

### Popups (`Popup.tsx`, `Select.tsx`, `DateRange.tsx`)

`Popup` is a panel attached to a button, built on the browser's popover API, so it sits above dialogs and full screen. `Select` is the app's dropdown (arrows, Home, End, typing to jump, Enter, Escape). `DateRange` picks a first and last day in one calendar, made with [react-day-picker](https://daypicker.dev); days with messages have a dot. Its `.rdp-*` styles are our own.

---

## Chat

| File | Role |
|---|---|
| `lib/useChat.ts` | Connection and today's messages. Reloads today's log after a reconnect, so nothing sent in between is missed |
| `components/Chat.tsx` | Page, search in today's chat, message box with attachments |
| `components/MessageList.tsx` | Bubbles, links, files, copying |
| `components/ChatHistory.tsx` | Every day: search, filters, view, download, delete |
| `lib/highlight.ts` | Splits a search into words and marks them. Must match `Terms()` in `ChatLogService` |

- Line breaks and indentation are shown as sent (`white-space: pre-wrap`), and long unbroken text wraps.
- Enter sends on a PC and Shift+Enter starts a new line. On touch devices Enter starts a new line, because phone keyboards have no Shift+Enter.
- Tapping a bubble, or its Copy button, copies the whole message.
- Files can be attached, pasted or dropped. They are uploaded first and then announced with `SendFile`; the text goes with the first one. If something fails, whatever wasn't sent stays in the box, and a retry doesn't upload it again.
- The history list stays mounted while a day is open, so going back finds the same results at the same place.

### Copying (`lib/clipboard.ts`)

`navigator.clipboard` doesn't exist on `http://<pc-ip>`. `copyText()` falls back to the browser's older copy command, which works there as long as it runs directly inside the tap.

---

## Files (`Files.tsx`)

A list or grid on one side and the selected file on the other, with its full name, size, date, Open, Rename, Download and Delete. On a phone the selected file is shown below the list. Double-clicking a file, pressing Enter on it, or tapping the selected one again opens the viewer.

Above the list are search, sorting and a button for each kind of file there is. `lib/fileKinds.ts` decides the kind, and how a file can be previewed.

Deleting takes two taps (`ConfirmButton`): the first turns the button into "Delete?". Files can also be dropped onto the page.

The pencil or F2 turns the file's row or tile into a box for its name (`RenameForm.tsx`). It wraps, so long names can be read in full. The extension is shown after the name and can't be changed. Selecting another file cancels.

### Thumbnails (`Thumb.tsx`)

The file's icon, covered by a small picture once it has loaded. Pictures load only when they scroll into view.

### Viewer (`Viewer.tsx`)

A full-window `<dialog>` used by Files and by chat. It adds a browser history entry, so the phone's Back button closes it.

| Kind | Shown with |
|---|---|
| Pictures | `ImageView.tsx`, which zooms with the same `View` class as the screen page. The PC's converted copy is used for formats the browser can't read and for files over 15 MB |
| Video, music | The browser's own player |
| PDF | Pages as pictures from the PC, because phone browsers can't show a PDF inside a page |
| Text, code | Plain text. CSV and TSV as a table (`lib/table.ts`) |
| Zip | List of its files |
| Anything else | Name, size and a Download button |

---

## Screen

`components/Screen.tsx` draws the page. Everything that runs per frame or per touch lives outside React, in `src/screen/`:

| File | Role |
|---|---|
| `session.ts` | Owns one viewing session and connects the parts below. React reads it with `useSyncExternalStore` |
| `connection.ts` | The `/ws/screen` socket. Reconnects forever and unpacks binary packets |
| `renderers.ts` | The three ways to show video |
| `h264.ts` | Wraps the server's H.264 as MP4 fragments for `<video>` |
| `audio.ts` | Plays PC sound |
| `view.ts` | Zoom, pan, rotation, and converting touch positions to display positions |
| `gestures.ts` | Turns touch, pen and mouse into remote input |
| `keys.ts` | Key codes, and working out what a phone keyboard changed |

### Renderers

In order of preference: `webcodecs` (HTTPS or localhost), `mse` (H.264 in a `<video>`, works on plain HTTP), `jpeg`. A renderer that shows nothing within 6 seconds of receiving data, or keeps failing after it worked, is skipped for the rest of the session. Choosing a video format or picture quality in Screen settings tries them all again.

- **Delay:** `mse` starts 0.1 s behind the newest frame. Each time playback runs dry it stays a little further behind, up to 0.6 s, because phone decoders often hold several frames back. It catches up by playing slightly faster, and jumps only to a new keyframe.
- **Tap to start:** some phones refuse to start video by themselves, for example in battery saver. The app then asks for a tap instead of switching to JPEG.
- **No blanking:** the last picture stays up during a reconnect or a change of renderer, until the new one has something to show.
- **Diagnosis:** the renderer in use, and the reason another one gave up, go to the PC's log as `Viewer <n>: …`. Screen settings shows the reason too.

### Control

- **Trackpad** (default): one finger moves the pointer wherever it is on the picture. **Touchscreen**: actions happen where you touch. The README lists the gestures.
- The pointer is also drawn locally while it moves, because the one in the video lags by a round trip.
- Pointer moves are sent at most once per displayed frame.
- Zooming and panning only change the local view.
- When the server says the viewer is on the PC itself (`thisPc`), Control and PC sound are disabled. The server ignores them as well.

### Keyboard

- On a PC, keys go to the remote PC while the picture has focus.
- `ScreenKeyboard` opens the phone's keyboard. Phone keyboards rewrite whole words (autocorrect, swipe, voice), so it compares the text before and after each change and sends the difference as backspaces and text.
- Ctrl, Alt, Shift and Win stay on for the next key.

### Full screen

Uses the browser's full screen and landscape lock where available. iPhones offer neither for a page, so there the app fills the window and turns the picture sideways itself.

### Settings

Trackpad or touchscreen, scroll direction and video format are kept in `localStorage` under `rl_screen_settings`. Display and quality live on the server and are shared by all viewers.

---

## Styling (`index.css`)

Plain CSS with custom properties, styled after the menus of Pokémon Sword and Shield. All shapes and icons are our own; no game artwork is used. The sounds in `assets/` do come from the games.

- **Colour:** each page has its own (`--pop`, `--ground`, `--band`, set by `data-page` on `.app`). Text and highlights use `--ink` and `--paper`.
- **Selection:** whatever is selected swaps ink and paper, so it is always the strongest thing on the page.
- **Slants:** title plates, page tabs and name plates are cut with `clip-path`. Backgrounds use slanted gradient bands.
- Light and dark follow the device, or `data-theme` on `<html>` when Options says otherwise. Colours are `light-dark()` pairs. Only change `color-scheme` in the stylesheet: the build rewrites the pairs for older browsers and doesn't see one set from code.
- Text boxes have a little more padding below than above, because letters sit low in their line. The controls next to the PC's picture stay black in both.

| Window | Page tabs |
|---|---|
| Wider than 760 px | Bar at the top |
| Up to 760 px | Bar at the bottom |
| Phone held sideways (500 px high or less) | Narrow rail at the side |

`useAppHeight` keeps `--app-height` equal to the visible part of the page. iOS slides the page behind its keyboard instead of resizing it, which would otherwise hide the message box.
