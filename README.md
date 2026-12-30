# Zulip desktop, built on Electron

[![Build status](https://github.com/shubham-padia/zulip-desktop-electron-experimental/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/shubham-padia/zulip-desktop-electron-experimental/actions/workflows/ci.yml?query=branch%3Amain)
[![Zulip community chat](https://img.shields.io/badge/zulip-join_chat-brightgreen.svg)](https://chat.zulip.org/#narrow/channel/16-desktop)

An experimental rewrite of the
[Zulip desktop app](https://github.com/zulip/zulip-desktop) for macOS, Windows and
Linux. Like that app, it is built on [Electron](https://www.electronjs.org) and
shows the web app of each of your [Zulip](https://zulip.com) organizations.
[zulip-desktop-tauri](https://github.com/shubham-padia/zulip-desktop-tauri)
is the same app, built on Tauri.

This app is under development and is not ready for daily use. Until it is, use
the released app. Zulip's
[installation guide](https://zulip.com/help/desktop-app-install-guide) explains how
to get it.

The app has the name Zulip Electron, and you can install it next to the released
app. It [copies your organizations and settings](docs/architecture.md#people-who-come-from-zulip-desktop)
from there, and you log in again.

## Features

- Several organizations in one window, and several accounts on the same server
- Desktop notifications
- Unread counts in the tray, dock and taskbar
- Spell checker for several languages
- Automatic updates
- Settings that an [administrator](docs/managed-installations.md) can choose for
  everybody who uses a computer

[Known limits](docs/known-limits.md) lists what the app can't do.

## Run the app from source

You need [Node.js](https://nodejs.org/) 24 or later and
[pnpm](https://pnpm.io/installation). The check of commit messages also needs
[uv](https://docs.astral.sh/uv/).

```bash
git clone https://github.com/shubham-padia/zulip-desktop-electron-experimental
cd zulip-desktop-electron-experimental
pnpm install
node --run start
```

Connect to an organization that you use, or to `localhost:9991`, a
[development server](https://zulip.readthedocs.io/en/latest/development/overview.html)
of Zulip.

The app keeps its data apart from an installed copy of Zulip. On Ubuntu, it does
not start until you [allow the sandbox](docs/testing.md#the-sandbox-on-ubuntu).

## Reporting issues

Most of what you see in the app is the Zulip web app. If a problem also happens in
a browser, report it in the
[Zulip server and web app project](https://github.com/zulip/zulip/issues/new/choose).
Report other problems [in this project](https://github.com/shubham-padia/zulip-desktop-electron-experimental/issues/new/choose).

## Contributing

Start with the [contributing guide](CONTRIBUTING.md). For questions, there is the
[#desktop channel](https://chat.zulip.org/#narrow/channel/16-desktop) of the
[Zulip community](https://zulip.com/development-community/).

These pages explain more:

- [Architecture](docs/architecture.md): how the parts of the app work together.
- [Managed installations](docs/managed-installations.md): choose organizations
  and settings for everybody who uses a computer.
- [Testing](docs/testing.md): run the tests, and understand why one fails.
- [Packaging and releases](docs/releasing.md): make installers and a release.

## License

Released under the [Apache 2.0 license](LICENSE).
