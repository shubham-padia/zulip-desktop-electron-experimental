import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import {ChangeSaver} from "../../src/main/change_saver.ts";
import {JsonFile} from "../../src/main/json_file.ts";
import {SettingsStore} from "../../src/main/settings_store.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

test("undoes a change that cannot be saved, and can try it again", (t) => {
    t.mock.method(console, "error", () => undefined);
    const directory = path.join(make_temporary_directory(t), "state");
    const settings = new SettingsStore(new JsonFile(path.join(directory, "settings.json")), {});
    const saver = new ChangeSaver();
    // A file in place of the directory makes every write fail.
    fs.writeFileSync(directory, "");

    saver.save(() => {
        settings.update({quit_on_close: true});
    });
    assert.deepEqual(saver.failure, {reason: "failed"});
    assert.equal(settings.current.quit_on_close, false);

    fs.rmSync(directory);
    saver.retry();
    assert.equal(saver.failure, null);
    assert.equal(settings.current.quit_on_close, true);
});

test("an error after saving does not look like a failure to save", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const file = new JsonFile(path.join(make_temporary_directory(t), "settings.json"));
    const settings = new SettingsStore(file, {});
    settings.on("change", () => {
        throw new Error("This listener is broken.");
    });
    const other_listener = t.mock.fn();
    settings.on("change", other_listener);
    const saver = new ChangeSaver();
    saver.save(() => {
        settings.update({quit_on_close: true});
    });
    assert.equal(saver.failure, null);
    assert.equal(log_error.mock.callCount(), 1);
    assert.equal(other_listener.mock.callCount(), 1);
});

test("forgets a failure that the user dismisses", (t) => {
    t.mock.method(console, "error", () => undefined);
    const saver = new ChangeSaver();
    let attempts = 0;
    saver.save(() => {
        attempts += 1;
        throw new Error("No space");
    });
    saver.dismiss();
    saver.retry();
    assert.equal(saver.failure, null);
    assert.equal(attempts, 1);
});

test("says which folder the app may not write to", (t) => {
    t.mock.method(console, "error", () => undefined);
    const folder = path.join("home", "state");
    const saver = new ChangeSaver();
    saver.save(() => {
        throw Object.assign(new Error("Not allowed"), {
            code: "EACCES",
            path: path.join(folder, "settings.json.new"),
        });
    });
    assert.deepEqual(saver.failure, {reason: "not_allowed", folder});
});

test("asks again before it tries some changes again", (t) => {
    t.mock.method(console, "error", () => undefined);
    const saver = new ChangeSaver();
    const events: string[] = [];
    saver.save(
        () => {
            events.push("change");
            throw new Error("No space");
        },
        () => {
            events.push("question");
        },
    );
    saver.retry();
    assert.deepEqual(events, ["change", "question"]);
});
