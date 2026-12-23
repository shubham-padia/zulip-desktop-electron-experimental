import assert from "node:assert/strict";
import {EventEmitter, once} from "node:events";
import fs from "node:fs";
import fs_promises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {type TestContext, test} from "node:test";
import {setImmediate} from "node:timers/promises";

import {handle_missing_css} from "../../src/main/custom_css.ts";
import {JsonFile} from "../../src/main/json_file.ts";
import {SettingsStore} from "../../src/main/settings_store.ts";
import {isolate} from "../../src/shared/i18n.ts";

class FakePages extends EventEmitter<{custom_css_missing: []}> {
    update_count = 0;

    update_custom_css(): void {
        this.update_count += 1;
    }
}

class FakeWindow extends EventEmitter {
    isFocused(): boolean {
        return true;
    }
}

// Starts with the window in front, and a CSS file that does not exist.
function start(
    t: TestContext,
    {is_managed = false}: {is_managed?: boolean} = {},
): {
    pages: FakePages;
    settings: SettingsStore;
    css_path: string;
    dialogs: (string | undefined)[];
} {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "zulip-custom-css-test-"));
    t.after(() => {
        fs.rmSync(directory, {recursive: true});
    });
    const css_path = path.join(directory, "missing.css");
    const settings = new SettingsStore(
        new JsonFile(path.join(directory, "settings.json")),
        is_managed ? {custom_css_path: css_path} : {},
    );
    settings.update({custom_css_path: css_path});
    const pages = new FakePages();
    const dialogs: (string | undefined)[] = [];
    handle_missing_css(pages, settings, new FakeWindow(), async ({detail}) => {
        dialogs.push(detail);
    });
    return {pages, settings, css_path, dialogs};
}

// Returns a function that lets each check of the file finish that has started.
function follow_checks(t: TestContext): () => Promise<void> {
    const access = t.mock.method(fs_promises, "access");
    return async () => {
        assert.notEqual(access.mock.callCount(), 0);
        await Promise.allSettled(access.mock.calls.map(async ({result}) => result));
        await setImmediate();
    };
}

test("shows one dialog when several pages miss the file at the same time", async (t) => {
    const {pages, settings, css_path, dialogs} = start(t);
    const finish_checks = follow_checks(t);
    const changed = once(settings, "change");
    for (let count = 0; count < 5; count += 1) {
        pages.emit("custom_css_missing");
        // Lets the last report start its own check.
        await Promise.resolve();
        await Promise.resolve();
    }
    await changed;
    await finish_checks();
    assert.equal(settings.current.custom_css_path, null);
    assert.deepEqual(dialogs, [`Zulip stopped using ${isolate(css_path)}.`]);
});

test("keeps a file that the user chooses during the check", async (t) => {
    const {pages, settings, css_path, dialogs} = start(t);
    const finish_checks = follow_checks(t);
    pages.emit("custom_css_missing");
    await Promise.resolve();
    const new_path = `${css_path}.new`;
    settings.update({custom_css_path: new_path});
    await finish_checks();
    assert.equal(settings.current.custom_css_path, new_path);
    assert.deepEqual(dialogs, []);
});

test("uses the file again if it is back when the user is there", async (t) => {
    const {pages, settings, css_path, dialogs} = start(t);
    const finish_checks = follow_checks(t);
    fs.writeFileSync(css_path, "");
    for (const update_count of [1, 2]) {
        pages.emit("custom_css_missing");
        await Promise.resolve();
        await finish_checks();
        assert.equal(pages.update_count, update_count);
    }
    assert.equal(settings.current.custom_css_path, css_path);
    assert.deepEqual(dialogs, []);
});

test("keeps the file that an administrator chose", async (t) => {
    const {pages, settings, css_path, dialogs} = start(t, {is_managed: true});
    const finish_checks = follow_checks(t);
    pages.emit("custom_css_missing");
    await Promise.resolve();
    await finish_checks();
    assert.equal(settings.current.custom_css_path, css_path);
    assert.deepEqual(dialogs, []);
});

test("does not say that it stopped using the file if it could not save that", async (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const {pages, settings, dialogs} = start(t);
    const finish_checks = follow_checks(t);
    t.mock.method(settings, "update", () => {
        throw new Error("The disk is full.");
    });
    pages.emit("custom_css_missing");
    await Promise.resolve();
    await finish_checks();
    assert.equal(log_error.mock.callCount(), 1);
    assert.deepEqual(dialogs, []);
});

test("does nothing if the user removes the file during the wait", async (t) => {
    const {pages, settings, dialogs} = start(t);
    pages.emit("custom_css_missing");
    settings.update({custom_css_path: null});
    // Another page reports the same file while the app waits.
    pages.emit("custom_css_missing");
    await setImmediate();
    assert.equal(pages.update_count, 0);
    assert.deepEqual(dialogs, []);
});
