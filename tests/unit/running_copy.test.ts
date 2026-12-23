import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import {is_other_copy_running} from "../../src/main/running_copy.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

test("finds the copy that has the lock", (t) => {
    if (process.platform === "win32") {
        t.skip("Making a link needs more rights on Windows");
        return;
    }
    const directory = make_temporary_directory(t);
    const lock_path = path.join(directory, "SingletonLock");
    assert.equal(is_other_copy_running(directory), false);

    fs.symlinkSync(`my-laptop-${process.pid}`, lock_path);
    assert.equal(is_other_copy_running(directory), true);

    // A copy that crashed leaves its lock.
    const {pid} = spawnSync(process.execPath, ["--version"]);
    for (const owner of [`my-laptop-${pid}`, "my-laptop-0", "my-laptop"]) {
        fs.rmSync(lock_path);
        fs.symlinkSync(owner, lock_path);
        assert.equal(is_other_copy_running(directory), false, owner);
    }
});

test("finds the copy that has the lock on Windows", (t) => {
    const directory = make_temporary_directory(t);
    assert.equal(is_other_copy_running(directory, "win32"), false);
    fs.writeFileSync(path.join(directory, "lockfile"), "");
    assert.equal(is_other_copy_running(directory, "win32"), true);
});
