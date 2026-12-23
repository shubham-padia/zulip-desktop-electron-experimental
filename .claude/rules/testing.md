---
paths:
  - "tests/**"
---

# Tests

- Test through interfaces that are meant to stay stable: what the user
  does, `window.electron_bridge`, IPC messages, the settings file. Avoid
  tests of small internal functions that break on every refactor.
- Assert the resulting state, not only that a call succeeded.
- Cover failures: bad input, no network, a server that errors or is
  slow, a corrupt settings file.
- Share setup between the success and failure cases, so that a failure
  test can't pass for the wrong reason.
- Check that each new test fails when the change is reverted.
- An end-to-end test fails if the app logs an error. If the error belongs to
  the test, name it with `app_errors.expect()`.
- A unit test fails if the app logs an error, or if nothing calls a
  function that the test replaced with `t.mock.method()`. A test that
  expects an error replaces `console.error()`.
- The unit tests run every line of `src/main/` and `src/shared/`, except in
  the files that `tests/unit/lib/coverage_reporter.ts` lists. Check it with
  `node --run test-coverage`. Remove a file from the list when you can.
- Tests never touch the internet, and fail if they try. Run a fake Zulip
  server on localhost.
- Tests never use the developer's profile, keychain or running app.
- Never wait for a fixed time. Wait for a condition, or use a fake clock.
  A flaky test is a priority bug: fix it, don't retry or skip it.
- Name IDs, times and other values so that the reader can see which ones
  matter to the test.
