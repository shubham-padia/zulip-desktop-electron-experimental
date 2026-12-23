# Managed installations

An administrator can choose organizations and settings for everybody who uses a
computer. Put them in a file named `global_config.json`, which only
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
because a comma is missing or because of `"true"` in place of `true`, it says
so. It then does not connect to any server or look for updates until the file
works again.

- **`presetOrganizations`**: The app adds these organizations for each user.
  Users can add others, but cannot remove these. A user with several accounts on
  such a server has to keep one of them. If a server does not answer, the app
  shows the organization anyway, and says what is wrong. If a server moves to
  another address, the app follows it, and users still cannot remove it. An
  organization that you take out of the file stays in the app until the user
  removes it. The app leaves out an address that is not valid, and says so in
  its log.
- Any other name chooses a setting, which users then cannot change. When you
  take it out of the file, the user's own choice applies again:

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

If you name a proxy, a field that you leave out is empty, and users cannot fill
it in. With both set to `false`, the app uses no proxy. With `useManualProxy`
and no address, users can enter one, and the app uses no proxy until then. If
the app cannot use the address, it connects to nothing.

Write the whole path of a file or a folder, which is the same for all users. The
app does not understand `~` or `%USERPROFILE%`. If it cannot save to the folder,
it uses the user's own folder for downloads.

If you take out `"startAtLogin": true`, the app goes on starting at login for
the users who had it. To stop that, set it to `false`.

The names are those of zulip-desktop, so the same file works for both apps. The
app ignores a name that it does not know, and a language that it does not have.
The theme has no name there, so users always choose it themselves.

With `autoUpdate` set to `false`, users can still look for an update themselves
and install it.

## Install the app for everybody

These commands ask no questions:

- **Debian and Ubuntu**: `apt-get install --yes ./Zulip-6.0.0-amd64.deb`. This
  also sets up Zulip's APT repository, so the app is updated together with the
  system. If you delete `/etc/apt/sources.list.d/zulip-desktop.sources`, it does
  not come back.
- **Windows**: `msiexec /i Zulip-6.0.0-x64.msi /qn ALLUSERS=1`. Without the last
  part, only you get the app. Also set `autoUpdate` to `false`, because the
  app's own updates come with the other installer. Update the app with the next
  `.msi`.
- **macOS**: `installer -pkg Zulip-6.0.0-arm64.pkg -target /`

People who have the app open can go on working while the `.deb` is updated. They
get the new version when they start the app again.

## Network

- **Proxies**: The app cannot log in to a proxy. It needs one that accepts the
  computer without a password.
- **Certificates of your own authority**: Add the certificate where the system
  keeps them on Windows and macOS. Chromium does not look there on Linux. Each
  user has to run this, with the package `libnss3-tools`:

  ```bash
  mkdir -p ~/.pki/nssdb
  certutil -d sql:$HOME/.pki/nssdb -A -t C,, -n "Example authority" -i authority.crt
  ```

  An app that is open has to start again to see a new certificate.

- **Other servers**: Besides your organizations, the app connects to
  `github.com` for updates. On Windows and Linux, it also gets the dictionaries
  for checking spelling from `redirector.gvt1.com`. Turn these off with
  `autoUpdate` and `enableSpellchecker`.

## Remove the app

Removing a package leaves the data of the users, with their logins. On Linux, it
is in `~/.config/Zulip`, and `~/.config/autostart/zulip.desktop` starts the app
at login. **Reset app** in the app's settings removes both.
