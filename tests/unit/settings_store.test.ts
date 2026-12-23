import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {type TestContext, test} from "node:test";
import {setImmediate} from "node:timers/promises";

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

test("does not warn about a leak when many features follow the settings", async (t) => {
    const on_warning = t.mock.fn();
    process.on("warning", on_warning);
    t.after(() => {
        process.off("warning", on_warning);
    });
    const settings = new SettingsStore(make_file(t), {});
    for (let count = 0; count < 20; count += 1) {
        settings.on("change", () => undefined);
    }
    // Node.js warns a moment later.
    await setImmediate();
    assert.equal(on_warning.mock.callCount(), 0);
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

test("does not drop an invalid proxy in silence", (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    const damaged_settings = {proxy_mode: "manul", proxy_rules: "proxy.example.com:8080"};
    fs.mkdirSync(path.dirname(file.file_path), {recursive: true});
    fs.writeFileSync(file.file_path, JSON.stringify(damaged_settings));
    assert.deepEqual(new SettingsStore(file, {}).current, default_settings);
    // The app tells the user about this.
    assert.equal(file.damage, "lost");

    new SettingsStore(file, {}).update({...damaged_settings, proxy_mode: "manual"});
    fs.writeFileSync(file.file_path, JSON.stringify(damaged_settings));
    assert.equal(new SettingsStore(file, {}).current.proxy_mode, "manual");
    assert.equal(file.damage, "restored");
});

test("treats a file with any damaged part of the proxy as damaged", (t) => {
    t.mock.method(console, "error", () => undefined);
    for (const damaged_setting of [
        {proxy_pac_url: 1},
        {proxy_rules: ["proxy.example.com:8080"]},
        {proxy_bypass_rules: null},
    ]) {
        const file = make_file(t);
        fs.writeFileSync(
            file.file_path,
            JSON.stringify({proxy_mode: "manual", ...damaged_setting}),
        );
        assert.deepEqual(new SettingsStore(file, {}).current, default_settings);
        assert.equal(file.damage, "lost", JSON.stringify(damaged_setting));
    }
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

test("needs an address for the manual proxy of an administrator", (t) => {
    const file = make_file(t);
    const managed_settings = {proxy_mode: "manual"};
    const settings = new SettingsStore(file, managed_settings);
    assert.equal(settings.current.proxy_mode, "direct");
    assert.deepEqual(settings.locked_names, ["proxy_mode"]);
    const without_script = {...managed_settings, proxy_pac_url: ""};
    assert.equal(new SettingsStore(file, without_script).current.proxy_mode, "direct");

    for (const address of [{proxy_rules: "a b"}, {proxy_pac_url: "http://example.com/p.pac"}]) {
        assert.equal(
            new SettingsStore(file, {...managed_settings, ...address}).current.proxy_mode,
            "manual",
        );
        file.write(address);
        assert.equal(new SettingsStore(file, managed_settings).current.proxy_mode, "manual");
    }

    // The app uses these for a file that it cannot read.
    const blocking_settings = {...managed_settings, proxy_pac_url: "", proxy_rules: ""};
    assert.equal(new SettingsStore(file, blocking_settings).current.proxy_mode, "manual");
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
