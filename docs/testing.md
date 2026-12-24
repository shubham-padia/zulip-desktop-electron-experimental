# Testing

Zulip's [testing philosophy](https://zulip.readthedocs.io/en/latest/testing/philosophy.html)
also applies here. [The rules for tests](../.claude/rules/testing.md) say how
to write one.

## Two kinds of tests

- `tests/unit/` runs in Node.js. A module that imports `electron/main` cannot
  load there, so keep decisions in modules that do not.
- `tests/e2e/` starts the built app with Playwright and a fake Zulip server. The
  window stays hidden, so that the tests can run while you work.
  `wayland.spec.ts` shows it, on a screen that nobody sees.

[AGENTS.md](../AGENTS.md) lists the commands that run them all.

Playwright reaches the main process through a debugger, which could interrupt the
app in the middle of a function. `tests/e2e/lib/between_events.ts` makes the code
in `app.evaluate()` wait for the app, like a click of a user.

## The sandbox on Ubuntu

On Ubuntu 24.04 or later, Electron from `node_modules` can't use the sandbox of
Chromium, so the app doesn't start. This allows it until the next restart, for
every program:

```bash
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
```

## Ubuntu without a screen

A server or a container doesn't have everything that the app needs. Install it,
and give the tests a screen that nobody sees. Don't run them as `root`, because
the sandbox refuses that user.

```bash
sudo apt install libasound2t64 libgbm1 libgtk-3-0t64 libnss3 unzip xvfb
xvfb-run --auto-servernum --server-args="-screen 0 1280x1024x24 -noreset" node --run test-e2e
```

## Run only a part

```bash
# One file, or the tests in it whose names match
node --import ./tests/unit/lib/strict.ts --test tests/unit/json_file.test.ts
node --import ./tests/unit/lib/strict.ts --test --test-name-pattern="damaged" tests/unit/json_file.test.ts

# The same for end-to-end tests. Build again after each change in src/.
node --run build
pnpm exec playwright test --project=source login
pnpm exec playwright test --project=source login -g "clipboard"
```

Before you add an end-to-end test, run it many times. One that fails once in a
hundred times fails almost every day on GitHub.

```bash
pnpm exec playwright test --project=source login -g "clipboard" --repeat-each=100
```

## When a test fails for no clear reason

- **The app logged an error.** Any error that a test doesn't expect makes it
  fail, because a user would have had that problem too. Correct the app first.
  Only if the error belongs to the test, name it: with `app_errors.expect()`
  in an end-to-end test, or by replacing `console.error()` in a unit test.
- **Nothing called a replaced function.** The test replaces something that the
  code no longer uses. Remove the replacement, or find out why it isn't used.
- **The app asked a server on the internet.** Give the test a fake Zulip server.
- **A line has no unit test.** `node --run test-coverage` names the lines.
- **It fails only on GitHub.** The run keeps pictures of what the app showed, as
  "test-results" at the end of its summary. On your computer, they are in
  `test-results/`.

## Check that a test works

Take out the code that the test is about, and see it fail. This finds a test that
would pass without the app doing anything.
