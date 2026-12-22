import assert from "node:assert/strict";
import path from "node:path";
import {type TestContext, test} from "node:test";

import {JsonFile} from "../../src/main/json_file.ts";
import {SettingsStore} from "../../src/main/settings_store.ts";
import {default_settings} from "../../src/shared/settings.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

function make_file(t: TestContext): JsonFile {
    return new JsonFile(path.join(make_temporary_directory(t), "settings.json"));
}

test("starts with the defaults", (t) => {
    assert.deepEqual(new SettingsStore(make_file(t), {}).current, default_settings);
});

test("saves an update and reports it", (t) => {
    const file = make_file(t);
    const settings = new SettingsStore(file, {});
    const changes: unknown[] = [];
    settings.on("change", (current, previous) => {
        changes.push([previous.quit_on_close, current.quit_on_close]);
    });

    settings.update({quit_on_close: true});
    assert.deepEqual(changes, [[false, true]]);
    assert.deepEqual(new SettingsStore(file, {}).current, {
        ...default_settings,
        quit_on_close: true,
    });
});

test("replaces only the invalid values in the file", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    file.write({start_hidden: "yes", quit_on_close: true, removed_setting: 1});
    assert.deepEqual(new SettingsStore(file, {}).current, {
        ...default_settings,
        quit_on_close: true,
    });
    assert.equal(log_error.mock.callCount(), 1);

    new SettingsStore(file, {}).update({quit_on_close: false});
    assert.equal(file.read()?.["removed_setting"], 1);
});

test("uses managed settings instead of the user's", (t) => {
    const file = make_file(t);
    file.write({start_hidden: false, quit_on_close: false});
    const settings = new SettingsStore(file, {quit_on_close: true});
    assert.deepEqual(settings.locked_names, ["quit_on_close"]);
    assert.equal(settings.current.quit_on_close, true);

    settings.update({start_hidden: true, quit_on_close: false});
    assert.deepEqual(settings.current, {
        ...default_settings,
        start_hidden: true,
        quit_on_close: true,
    });

    const settings_without_administrator = new SettingsStore(file, {});
    assert.equal(settings_without_administrator.current.quit_on_close, false);
});

test("changes nothing when saving fails", (t) => {
    const file = make_file(t);
    const settings = new SettingsStore(file, {});
    t.mock.method(file, "write", () => {
        throw new Error("The disk is full.");
    });
    assert.throws(() => {
        settings.update({quit_on_close: true});
    }, /disk is full/);
    assert.deepEqual(settings.current, default_settings);
});
