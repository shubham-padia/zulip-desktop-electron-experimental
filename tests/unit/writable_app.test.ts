import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import {is_app_writable} from "../../src/main/writable_app.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

// Windows ignores the mode of a folder, and "root" may write to all of them.
const skip = process.platform === "win32" || process.getuid?.() === 0;

test("knows whether the user may replace the app", {skip}, (t) => {
    const directory = make_temporary_directory(t);
    const mac_app = {
        platform: "darwin",
        executable_path: path.join(directory, "Zulip.app/Contents/MacOS/Zulip"),
        app_image_path: undefined,
    } as const;
    const app_image = {
        platform: "linux",
        executable_path: "/tmp/.mount_ZulipAbc/zulip",
        app_image_path: path.join(directory, "Zulip.AppImage"),
    } as const;
    fs.mkdirSync(path.dirname(mac_app.executable_path), {recursive: true});
    assert.equal(is_app_writable(mac_app), true);
    assert.equal(is_app_writable(app_image), true);

    // Like /Applications for a user who is not an administrator.
    fs.chmodSync(directory, 0o500);
    try {
        assert.equal(is_app_writable(mac_app), false);
        assert.equal(is_app_writable(app_image), false);
    } finally {
        fs.chmodSync(directory, 0o700);
    }
});

test("leaves the question to the installer where it cannot know", () => {
    const executable_path = "/missing/zulip";
    for (const platform of ["win32", "linux"] as const) {
        assert.equal(is_app_writable({platform, executable_path, app_image_path: undefined}), true);
    }
});
