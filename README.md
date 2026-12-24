# Zulip desktop for Electron

A rewrite of the [Zulip desktop app](https://github.com/zulip/zulip-desktop).
It shows the web app of each of your Zulip organizations in one window, and
adds what a browser tab cannot do: native notifications, an unread badge, a
tray icon, and one place to switch between organizations.

The app is under development and is not ready for daily use.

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

## Documentation

- [Architecture](docs/architecture.md): how the parts of the app work together.
- [Managed installations](docs/managed-installations.md): choose organizations
  and settings for everybody who uses a computer.
- [Known limits](docs/known-limits.md): what the app can't do.
- [Testing](docs/testing.md): run the tests, and understand why one fails.
- [Packaging and releases](docs/releasing.md)

## Contributing

[AGENTS.md](AGENTS.md) explains the checks, the rules for the code and what a
commit should look like. They follow
[Zulip's contributor guide](https://zulip.readthedocs.io/en/latest/contributing/contributing.html).

For questions, there is the
[#desktop channel](https://chat.zulip.org/#narrow/channel/16-desktop) of the Zulip
community.

## License

Zulip is distributed under the [Apache 2.0 license](LICENSE).
