# Architecture

The app is a window with a web app from each Zulip server in it, and a small
page of its own around them. This page explains how the parts work together.
Comments in the code explain the details.

## Processes

| Part                     | Code           | Runs in                     | Job                                                |
| ------------------------ | -------------- | --------------------------- | -------------------------------------------------- |
| Main process             | `src/main/`    | Node.js                     | Owns all state, the files and the operating system |
| Shell                    | `src/shell/`   | A sandboxed renderer        | Draws everything around the organization pages     |
| Organization page        | From a server  | A sandboxed renderer each   | The Zulip web app                                  |
| Preload scripts          | `src/preload/` | Next to the shell or a page | Turn function calls into messages                  |
| Types that several share | `src/shared/`  | Everywhere                  | Message formats, settings, translation             |

`src/shared` imports from none of the others.

Outside `src/`, `translations/` has a file for each language, `packaging/` has
what only the installers need, and `tools/` has scripts for developers and
releases.

An organization page is a view that lies on top of the shell. The shell leaves
an area free and reports its position, and `OrganizationPages` puts the page of
the active organization there. A video in full screen covers the whole window.
If a page does not load, its view goes away, and the shell explains the problem
in the same place.

On Linux, the app can miss that a page has crashed. This happens if
systemd-coredump collects crashes and Chromium's sandbox uses user namespaces,
because the process then doesn't end. The page stays on the screen and gets no
messages. About 15 seconds after a click on it, the shell says that it isn't
responding, and "Reload" ends the process and loads the page again. The `.deb` on
Ubuntu uses the other kind of sandbox, and doesn't have this problem.

## State

Each piece of state has one owner in the main process. The main ones are:

- **`OrganizationStore`**: the organizations, and which one is active.
- **`SettingsStore`**: the settings. An administrator can choose some of them.
- **`OrganizationPages`**: one `OrganizationPage` for each organization, with
  its connection and unread count.
- **`Updater`**: whether there is a new version, and what happens to it.
- **`ChangeSaver`**: the last change by the user that could not be saved.

An owner emits `change`, and the main process sends the whole `ShellState` to
the shell, which draws it. The shell never changes its copy. It asks the main
process instead, and gets the new state back. So the shell can load again at any
time, and cannot disagree with the menu or the tray icon.

## Shell

`src/shell/shell.ts` draws everything from the `ShellState` with lit-html, which
only changes the parts that are different. What only matters while the window is
open, such as which page of the settings the user reads, stays in the shell.
`PendingSettings` shows a new choice until the main process has answered.

The styles in `src/shell/design/` are the same as in the Tauri app.

## Messages

Only `src/shared/shell_ipc.ts` and `src/shared/organization_ipc.ts` define
messages. Each has a type. Messages to the main process also have a Zod schema.
The main process checks who sent a message, and then its content.

The shell and the organization pages have different preload scripts. An
organization page gets `window.electron_bridge` and nothing else, and only while
it shows the organization's own site. During a login with another service, the
same view shows that service, which must not reach the app.

The web app expects some answers at once, for example whether the user is idle.
The main process sends these to the preload script beforehand, as `PageState`.

## What we trust

- **A server is not trusted.** It chooses the organization's name, its icon, its
  links and the text of notifications. It must not learn about other
  organizations, or start a program.
- **A server can move.** If it reports another address, and Zulip answers there,
  the app uses the new address. It never moves from `https` to `http`, or because
  of an answer that came over `http` to an `https` organization. For an
  organization on plain `http`, anybody on the network can send such an answer,
  as they can change its pages. zulip-desktop has the same risk.
- **The page says who is logged in**, so that the app can tell two accounts on
  one server apart. The app saves the name and the email address with the
  organization. It never logs them, and no server learns about another account.
- **Links** go through `src/main/links.ts`, which decides whether they open in
  the app or in the browser. The app ignores a link if the user cannot have
  clicked it.
- **Permissions** are denied, unless `src/main/permissions.ts` allows them. Only
  the organization's own site can show notifications. Any site in a page can use
  the full screen, for videos.
- **Each organization has its own session**, with its cookies and storage. Only
  organizations from zulip-desktop share one, because their logins are in it.

## Files

Almost everything is in the `userData` folder of Electron:

- `state/`: the organizations, the settings, the position of the window and the
  logs. `JsonFile` replaces a file in one step and keeps a backup.
- `organization-icons/`: copies of the icons, for when a server is offline.
- `config/`: the files of zulip-desktop. The import only reads them, so that
  people can go back. A reset of the app deletes them too. Old versions had
  these files directly in `userData`.
- Most of the rest belongs to Chromium.

On Linux, the entry that starts the app at login is in `~/.config/autostart`.
Downloaded updates are in the cache folder of the system.

Administrators have their own file. See
[managed installations](managed-installations.md).

## People who come from zulip-desktop

This app takes the place of zulip-desktop, and uses the same `userData` folder.

- The first start copies the organizations, the settings and the position of the
  window. Later starts don't, whatever people do in zulip-desktop.
- Logins, drafts and the size of the text stay, because the session is the same.
  But Chromium drops the logins that version 5.10.5 or older saved, so these
  people log in again. The same happens when they update zulip-desktop itself.
- If zulip-desktop is still open, this app shows that window and ends.
- People can go back. zulip-desktop then has the organizations and settings from
  before. Version 5.12.2 and later keep the logins, and 5.11.1 loses them.
- If the app can't read an old file, it tells the user once.
