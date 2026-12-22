# Managed installations

An administrator can choose organizations and settings for everybody who
uses a computer. Put them in a file named `global_config.json`, which only
administrators can change:

| System       | Folder                                  |
| ------------ | --------------------------------------- |
| macOS, Linux | `/etc/zulip-desktop-config`             |
| Windows      | `C:\Program Files\Zulip-Desktop-Config` |

For example:

```json
{
  "presetOrganizations": ["https://chat.zulip.org"],
  "autoUpdate": false
}
```

The app reads the file when it starts. If it cannot use the file, for example
because a comma is missing or because of `"true"` in place of `true`, it says so.
It then does not connect to any server or look for updates until the file works
again.

- **`presetOrganizations`**: The app adds these organizations for each user.
  Users can add others, but cannot remove these. A user with several accounts on
  such a server has to keep one of them. If a server does not answer, the app
  shows the organization anyway, and says what is wrong. If a server moves to
  another address, the app follows it, and users still cannot remove it. An
  organization that you take out of the file stays in the app until the user
  removes it.
- Any other name chooses a setting, which users then cannot change:

| Name                    | With `true`, the app                                                           | Default |
| ----------------------- | ------------------------------------------------------------------------------ | ------- |
| `autoHideMenubar`       | hides the menu bar until the user presses Alt (Windows and Linux)              | `false` |
| `autoUpdate`            | looks for updates, and installs them when it quits                             | `true`  |
| `badgeOption`           | shows the number of unread messages on its icon (on Linux, only some desktops) | `true`  |
| `betaUpdate`            | also installs beta versions, if `autoUpdate` is on                             | `false` |
| `dnd`                   | shows no notifications and plays no sounds                                     | `false` |
| `enableSpellchecker`    | checks spelling                                                                | `true`  |
| `flashTaskbarOnMessage` | flashes its taskbar button for new messages (Windows)                          | `true`  |
| `promptDownload`        | asks where to save each download                                               | `false` |
| `quitOnClose`           | quits when the user closes the window                                          | `false` |
| `showNotification`      | shows notifications                                                            | `true`  |
| `showSidebar`           | shows the list of organizations                                                | `true`  |
| `silent`                | plays no notification sounds                                                   | `false` |
| `startAtLogin`          | starts when the user logs in to the computer                                   | `false` |
| `startMinimized`        | starts without showing its window                                              | `false` |
| `trayIcon`              | shows an icon in the system tray                                               | `true`  |

Some settings have other values:

| Name                    | Value                                                | Example            |
| ----------------------- | ---------------------------------------------------- | ------------------ |
| `appLanguage`           | The language of the app                              | `"de"`             |
| `customCSS`             | A CSS file that changes how organizations look       | `"/etc/zulip.css"` |
| `downloadsPath`         | The folder for downloads                             | `"/srv/downloads"` |
| `spellcheckerLanguages` | The languages for checking spelling, except on macOS | `["de", "en-US"]`  |

To choose how the app connects to the internet, set `useSystemProxy` to `true`
for the proxy of the computer, or `useManualProxy` to `true` for the proxy in
these settings:

| Name          | Value                                              | Example                      |
| ------------- | -------------------------------------------------- | ---------------------------- |
| `proxyPAC`    | The address of a PAC script                        | `"http://example.com/p.pac"` |
| `proxyRules`  | The proxy servers, if there is no PAC script       | `"http://example.com:3128"`  |
| `proxyBypass` | The addresses that the app reaches without a proxy | `"*.example.com"`            |

With both set to `false`, the app uses no proxy. With `useManualProxy` and no
address, users can enter one, and the app uses no proxy until then. If the app
cannot use the address, it connects to nothing.

The names are those of zulip-desktop, so the same file works for both apps. The
app ignores a name that it does not know, and a language that it does not have.
The theme has no name there, so users always choose it themselves.

With `autoUpdate` set to `false`, users can still look for an update themselves
and install it.
