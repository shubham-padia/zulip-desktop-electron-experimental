import assert from "node:assert/strict";
import path from "node:path";
import {type TestContext, test} from "node:test";
import {setImmediate} from "node:timers/promises";

import {JsonFile} from "../../src/main/json_file.ts";
import {SettingsStore} from "../../src/main/settings_store.ts";
import {UpdateHistory} from "../../src/main/update_history.ts";
import {UpdateMessages} from "../../src/main/update_messages.ts";
import {type UpdateSource, Updater} from "../../src/main/updater.ts";
import type {SettingsChanges} from "../../src/shared/settings.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

const SIX_HOURS = 6 * 60 * 60 * 1000;

type Setup = {
    history: UpdateHistory;
    settings: SettingsStore;
    // The body of each notification.
    notifications: string[];
};

async function start(
    t: TestContext,
    source: Partial<UpdateSource>,
    saved_settings: SettingsChanges = {},
): Promise<Setup> {
    t.mock.timers.enable({apis: ["setInterval"]});
    const directory = make_temporary_directory(t);
    const settings = new SettingsStore(new JsonFile(path.join(directory, "settings.json")), {});
    const history = new UpdateHistory(new JsonFile(path.join(directory, "update.json")));
    settings.update(saved_settings);
    const updater = new Updater(
        {
            updated_by_package_manager: false,
            can_replace_app: () => true,
            find_update: async () => ({version: "6.0.1"}),
            download: async () => undefined,
            install: async () => undefined,
            discard: () => true,
            ...source,
        },
        settings,
        history,
    );
    const notifications: string[] = [];
    new UpdateMessages({
        updater,
        settings,
        history,
        show_notification({body}) {
            notifications.push(body);
        },
    });
    await setImmediate();
    return {history, settings, notifications};
}

test("announces each version once if a package manager installs it", async (t) => {
    let version = "6.0.1";
    const {history, notifications} = await start(t, {
        updated_by_package_manager: true,
        find_update: async () => ({version}),
    });
    const announcement = "Version 6.0.1 is available. Update it with your package manager.";
    assert.deepEqual(notifications, [announcement]);
    t.mock.timers.tick(SIX_HOURS);
    await setImmediate();
    assert.equal(notifications.length, 1);

    version = "6.0.2";
    t.mock.timers.tick(SIX_HOURS);
    await setImmediate();
    assert.equal(notifications.length, 2);
    // Not again at the next start either.
    assert.equal(history.was_announced(version), true);
});

test("waits with the announcement while the user wants no notifications", async (t) => {
    const {settings, notifications} = await start(
        t,
        {updated_by_package_manager: true},
        {do_not_disturb: true},
    );
    assert.deepEqual(notifications, []);
    settings.update({do_not_disturb: false});
    t.mock.timers.tick(SIX_HOURS);
    await setImmediate();
    assert.equal(notifications.length, 1);
});

test("does not announce what the app installs itself", async (t) => {
    const {notifications} = await start(t, {});
    assert.deepEqual(notifications, []);
});
