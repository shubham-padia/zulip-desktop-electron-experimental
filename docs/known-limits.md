# Known limits

What the app can't do, or does differently on some systems.
[Managed installations](managed-installations.md#network) has the limits of
proxies and certificates.

## Linux

- **The AppImage has no sandbox on Ubuntu 24.04 or later.** Ubuntu refuses the
  sandbox of Chromium to programs that aren't installed as a package. Use the
  `.deb` there.
- **The `.tar.xz` doesn't start on Ubuntu 24.04 or later**, for the same reason.
- **Saving can replace a file without a question.** If the app asks where to save
  a download, and you type the name of a file that exists, Electron replaces it.
- **Without a desktop portal, Enter and a double click don't choose a file.** To
  upload one, use the button of the window instead. This is
  [a mistake in Electron](https://github.com/electron/electron/issues/54670).
  Enter also does nothing in the window to save a file. Most desktops come with a
  portal.

## macOS

- **The View menu of macOS 26 has "Toggle full screen" twice**, because of
  [a mistake in Electron](https://github.com/electron/electron/issues/52821).
