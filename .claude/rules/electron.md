---
paths:
  - "src/**"
  - "electron.vite.config.*"
---

# Electron

## Security

Follow [Electron's security checklist](https://www.electronjs.org/docs/latest/tutorial/security).
For this app that means:

- Keep Electron's defaults for every renderer: `sandbox`,
  `contextIsolation` and `webSecurity` are on, and `nodeIntegration` is
  off. Don't use `@electron/remote`.
- Show each organization in a `WebContentsView` with its own
  `session` partition. Don't use the `<webview>` tag. Only organizations
  from zulip-desktop share one, because their logins are in it.
- Load the app's own pages from a custom protocol with a strict
  Content-Security-Policy, not from `file://`.
- Set a permission request handler and a permission check handler on
  every session. Deny by default, and decide by origin.
- Deny navigation away from the organization's origin
  (`will-navigate`), and handle every new window with
  `setWindowOpenHandler`.
- Parse a URL with `new URL()` and compare `origin`. Never match a URL
  with a string prefix or regular expression.
- Pass only `https:`, `http:` and `mailto:` URLs to
  `shell.openExternal`. Any other scheme can run a program, so
  `open_in_browser` sends it through a local page in the browser.
- Never log an address, a link, a message or a password. People attach
  the log to public bug reports. An error can quote its input too.
- Turn off unused fuses, such as `runAsNode` and `nodeCliInspect`.
- Keep Electron on a supported release.

## Processes and IPC

- `main` owns windows, sessions, settings and the operating system.
  Renderers draw. `shared` imports from neither.
- Declare every channel once, in `src/shared/shell_ipc.ts` or
  `src/shared/organization_ipc.ts`. The main process listens on the `ipc`
  of one `webContents`, never on `ipcMain`, which hears every page. Only
  the preload scripts use `ipcRenderer`.
- Each handler checks who sent the message (`event.senderFrame`) and
  parses its arguments with Zod. A type annotation checks nothing at run
  time.
- Expose one narrow function per action through `contextBridge`. Never
  expose `ipcRenderer`, or a function that takes a channel name.
- The app's own UI and organization pages use different preload scripts.
  Organization pages get `electron_bridge` and nothing else.
- Use `invoke`, never `sendSync`, which freezes the page. If a bridge
  method must answer at once, push its state to the preload beforehand.

## Lifecycle

- Remove listeners when the thing that owns them goes away, and close
  the `webContents` of a removed organization.
- Handle a crashed or hung page (`render-process-gone`, `unresponsive`)
  for that organization alone.
- Write settings atomically, and survive a missing or corrupt file.
