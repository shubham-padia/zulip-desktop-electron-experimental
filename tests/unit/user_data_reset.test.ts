import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import * as user_data_reset from "../../src/main/user_data_reset.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

test("deletes the files of the user only once, and only on request", (t) => {
    const parent_directory = make_temporary_directory(t);
    const outside_file = path.join(parent_directory, "outside.txt");
    fs.writeFileSync(outside_file, "");
    const directory = path.join(parent_directory, "Zulip");
    const write_files = (): void => {
        fs.mkdirSync(path.join(directory, "state"), {recursive: true});
        fs.writeFileSync(path.join(directory, "state/settings.json"), "{}");
        fs.writeFileSync(path.join(directory, "SingletonLock"), "");
    };
    write_files();
    fs.symlinkSync(parent_directory, path.join(directory, "link"), "junction");

    user_data_reset.reset_user_data_if_requested(directory);
    assert.deepEqual(fs.readdirSync(directory).length, 3);

    user_data_reset.request_user_data_reset(directory);
    assert.deepEqual(user_data_reset.reset_user_data_if_requested(directory), []);
    assert.deepEqual(fs.readdirSync(directory), ["SingletonLock"]);
    assert.ok(fs.existsSync(outside_file));

    write_files();
    user_data_reset.reset_user_data_if_requested(directory);
    assert.ok(fs.existsSync(path.join(directory, "state/settings.json")));
});

test("deletes the rest and says so when it cannot delete a file", (t) => {
    if (process.platform === "win32") {
        t.skip("Windows ignores the mode of a folder");
        return;
    }
    const directory = make_temporary_directory(t);
    const locked_directory = path.join(directory, "locked");
    fs.mkdirSync(locked_directory);
    fs.writeFileSync(path.join(locked_directory, "Cookies"), "");
    fs.writeFileSync(path.join(directory, "other"), "");
    user_data_reset.request_user_data_reset(directory);
    fs.chmodSync(locked_directory, 0o500);
    try {
        assert.equal(user_data_reset.reset_user_data_if_requested(directory).length, 1);
    } finally {
        fs.chmodSync(locked_directory, 0o700);
    }
    assert.deepEqual(fs.readdirSync(directory), ["locked"]);
});
