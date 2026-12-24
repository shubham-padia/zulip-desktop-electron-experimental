# Zulip desktop (Electron)

Guidance for AI agents and people working on this repository. Claude
Code also loads `.claude/rules/` (by file path) and `.claude/skills/`
(on demand). With another agent, read the files there that match your
task.

## What this app is

A desktop shell for the Zulip web app, built on Electron. Each organization's
Zulip server sends its own web app, which does all the messaging. This
app adds what a browser tab can't: several organizations in one window,
native notifications, a tray icon and unread badges, downloads,
auto-update and settings.

Don't rebuild a web app feature here. If the web app needs something new
from the desktop, extend `window.electron_bridge` in both repositories.

A sibling repository, `zulip-desktop-tauri`, builds the same app on
Tauri. The two share one design and one set of behaviors. Say so when a
change should be made in both.

## Standards

**Make the code easy to understand and hard to make dangerous mistakes
in.** This is Zulip's engineering philosophy, and it outranks speed.

- No detail is too small. If something is broken in any state, size,
  theme, language or platform, fix it before it merges.
- What isn't tested probably doesn't work.
- Understand before you code: what exists and why, what is really being
  asked, and how you will know that it works.
- Raise a design or product question instead of deciding it silently.
- Don't claim how something behaves without checking. Say how you know.

## Contracts with Zulip servers

Old and new servers both have to work, so treat these as public APIs.
The source of truth is the zulip/zulip repository.

- **`window.electron_bridge`**, typed in `web/src/electron_bridge.ts`. The
  web app checks for it to detect the desktop app. Most
  methods are optional there because older apps lack them. Never change
  what an existing one means.
- **User agent**: `ZulipElectron/<version>`. Servers use it to choose the
  desktop login flow and to reject old apps: below 5.4.3 is locked out,
  and below 5.9.3 gets a warning (`DESKTOP_MINIMUM_VERSION` and
  `DESKTOP_WARNING_VERSION` in `version.py`, as of December 2026).
  So the version of this app starts at 6.0.0.
- **Login flow**: single sign-on finishes in the system browser and
  returns an encrypted token through the clipboard
  (`decrypt_clipboard`, `web/src/portico/desktop-login.ts`).

## Architecture rules

[docs/architecture.md](docs/architecture.md) explains how the parts work
together.

- Web content from a server is untrusted. So is everything it sends:
  names, icons, URLs, notification text, bridge arguments.
- Parse untrusted data once, where it enters, into a precise type. Code
  after that point relies on the type.
- Give each organization a permanent ID. Never identify one by its
  position in a list, which can change, or by its URL. Name variables
  `organization_id`, never a bare `id`.
- Keep each piece of state in one place, and derive the rest.
- Organizations are isolated: one must never read another's session,
  storage or notifications.
- One organization failing to load must not affect the others.

See `.claude/rules/electron.md` for the process and security rules.

## Commands

```bash
pnpm install            # set up
tools/setup-git-repo    # install the commit message hook (needs uv)
node --run start        # build and run the app
node --run lint         # types, lint and formatting
node --run lint-fix     # fix lint and formatting; run this before each commit
node --run test         # unit tests
node --run test-coverage # unit tests; on Linux, fails if they miss a line
node --run test-e2e     # end-to-end tests of the built app
node --run test-wayland # start the app on a hidden Wayland screen; needs weston
node --run test-keyboard # a real key reaches a page; takes the focus
node --run package      # make an unsigned app in dist/
node --run test-package # package the app and check that it starts; needs a screen
```

To run one test, or to find out why one fails, read
[docs/testing.md](docs/testing.md).

A local build keeps its data apart from an installed Zulip. To use a
throwaway profile, run `pnpm exec electron . --user-data-dir=<folder>`
after a build. Add `--hidden` to start without showing the window, so that
you don't interrupt whoever is using the computer.

## Workflow

Understand, propose, implement, verify.

1. Read the code you will change, its history (`git log -p -- <path>`),
   and the discussion behind it. The `read-czo` skill searches
   chat.zulip.org.
2. For anything not fully specified, explain your approach first.
3. Implement as a series of small commits.
4. Run `self-review`, then get an independent review.

For a bug, reproduce it first and find the cause. Add a test that fails
without the fix, then look for the same mistake elsewhere.

## Commits

Each commit is a **minimal coherent idea**:

- It passes lint, type checks and tests by itself, and includes its own
  tests, error handling and security checks.
- It never leaves the app worse, or shows the user something unfinished.
- Moving code, refactoring, and changing behavior are separate commits.
  Preparation comes before the feature.
- It never fixes, moves or removes something from earlier in the same
  series. Change the original commit instead (`git-rebase` skill).
- It has no debugging code, commented-out code or unrelated edits.
- It is usually under 100 changed lines, without generated files.

Messages look like `tray: Fix unread badge at fractional scaling.` Use the
`commit-message` skill for every one. Don't use Conventional Commits.

Before asking for a review, run
`tools/check-commits <base> 'node --run lint && node --run test'`.

## Code style

- Match the surrounding code. Fix bad style in its own commit.
- Use clear names that are easy to grep for.
- Prefer code that needs no comment. A comment explains a non-obvious
  "why" on a line of its own, and never describes the change being made.
- Don't cite line numbers; name the symbol.
- Avoid duplicated logic, above all where security is involved.
- Add a dependency only if it is well maintained, compatible with
  Apache-2.0 and worth its cost. Pin it in the lockfile.

## Stop and ask when

- a change touches login, sessions, permissions, updates or signing
- web content would gain a new privilege
- stored settings or a server contract would change shape
- a platform limit forces a visible compromise
- existing tests fail for reasons you can't explain

Don't weaken a security setting, skip a test, disable a lint rule or
hide a UI element to get past a problem.

## Learn more

- [Commit discipline](https://zulip.readthedocs.io/en/latest/contributing/commit-discipline.html)
- [Reviewing code](https://zulip.readthedocs.io/en/latest/contributing/code-reviewing.html)
- [Testing philosophy](https://zulip.readthedocs.io/en/latest/testing/philosophy.html)
- [AI use policy](https://zulip.readthedocs.io/en/latest/contributing/contributing.html#ai-use-policy-and-guidelines):
  a person must understand and test what they submit.
