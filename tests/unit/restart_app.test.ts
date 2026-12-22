import assert from "node:assert/strict";
import {test} from "node:test";

import {restart_app} from "../../src/main/restart_app.ts";

async function restart(updater: {install: () => Promise<boolean>} | undefined): Promise<unknown[]> {
    const calls: unknown[] = [];
    await restart_app({
        app: {
            relaunch(options) {
                calls.push(options);
            },
            quit() {
                calls.push("quit");
            },
        },
        updater,
        program: {
            environment: {APPIMAGE: "/home/me/Zulip.AppImage", APPDIR: "/tmp/.mount_Zulip"},
            executable_path: "/tmp/.mount_Zulip/zulip",
        },
        arguments_: ["--switch"],
    });
    return calls;
}

test("starts the app again, from outside the temporary folder", async () => {
    const expected = [{execPath: "/home/me/Zulip.AppImage", args: ["--switch"]}, "quit"];
    assert.deepEqual(await restart(undefined), expected);
    assert.deepEqual(await restart({install: async () => false}), expected);
});

test("leaves the restart to the installer of an update", async () => {
    assert.deepEqual(await restart({install: async () => true}), []);
});
