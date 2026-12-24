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

const READY_TEXT = "A new version of Zulip is ready. Version 6.0.1 installs when Zulip restarts.";
const SIX_HOURS = 6 * 60 * 60 * 1000;

type Setup = {
    history: UpdateHistory;
    settings: SettingsStore;
    messages: UpdateMessages;
    // The text of each dialog.
    dialogs: string[];
    // Lets each dialog stay open until the returned function is called.
    keep_dialogs_open: () => () => void;
    // Whether Enter agrees, for each dialog.
    expected: boolean[];
    return_to_window: () => void;
    opened_links: string[];
    // The body of each notification.
    notifications: string[];
};

async function start(
    t: TestContext,
    source: Partial<UpdateSource>,
    saved_settings: SettingsChanges = {},
    // The buttons that the user will choose.
    choices: string[] = [],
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
            has_enough_space: () => true,
            install: async () => undefined,
            discard: () => true,
            ...source,
        },
        settings,
        history,
    );
    const notifications: string[] = [];

    const dialogs: string[] = [];
    const expected: boolean[] = [];
    let dialog_closed: Promise<unknown> = Promise.resolve();
    const opened_links: string[] = [];
    const user_returned = Promise.withResolvers<undefined>();
    const messages = new UpdateMessages({
        updater,
        settings,
        history,
        app_version: "6.0.0",
        async show_dialog({message, detail, buttons, is_expected}) {
            expected.push(is_expected);
            dialogs.push(`${message} ${detail}`);
            await dialog_closed;
            const choice = buttons.length === 1 ? buttons[0] : choices.shift()!;
            const index = buttons.indexOf(choice);
            assert.notEqual(index, -1, `${choice} is not a button`);
            return index;
        },
        async open_link(url) {
            opened_links.push(url);
        },
        wait_for_user: async () => user_returned.promise,
        show_notification({body}) {
            notifications.push(body);
        },
    });
    await setImmediate();
    return {
        history,
        settings,
        messages,
        dialogs,
        keep_dialogs_open() {
            const closed = Promise.withResolvers<undefined>();
            dialog_closed = closed.promise;
            return () => {
                closed.resolve(undefined);
            };
        },
        expected,
        return_to_window() {
            user_returned.resolve(undefined);
        },
        opened_links,
        notifications,
    };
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

test("says after a check from the menu that the app is up to date", async (t) => {
    const {messages, dialogs} = await start(t, {find_update: async () => undefined});
    assert.deepEqual(dialogs, []);
    await Promise.all([messages.check(), messages.check()]);
    assert.deepEqual(dialogs, ["Zulip is up to date. You have version 6.0.0."]);
});

test("asks before it downloads, and before it restarts", async (t) => {
    const download = t.mock.fn(async () => undefined);
    const install = t.mock.fn(async () => undefined);
    const {messages, dialogs, expected, return_to_window} = await start(
        t,
        {download, install},
        {auto_update: false},
        ["Not now", "Download", "Install later", "Install and relaunch"],
    );
    await messages.check();
    assert.deepEqual(dialogs, ["Zulip 6.0.1 is available. You have version 6.0.0."]);
    assert.equal(download.mock.callCount(), 0);

    await messages.check();
    await setImmediate();
    assert.equal(download.mock.callCount(), 1);
    assert.equal(dialogs.length, 2);
    // The user did something else during the download.
    return_to_window();
    await setImmediate();
    assert.equal(dialogs.at(-1), READY_TEXT);
    assert.equal(install.mock.callCount(), 0);

    await messages.check();
    assert.equal(install.mock.callCount(), 1);
    assert.deepEqual(expected, [true, true, false, true]);
});

test("offers the website when something fails", async (t) => {
    t.mock.method(console, "error", () => undefined);
    async function fail(message: string): Promise<never> {
        throw new Error(message);
    }
    const offline = await start(
        t,
        {find_update: async () => fail("net::ERR_INTERNET_DISCONNECTED")},
        {},
        ["Cancel"],
    );
    await offline.messages.check();
    assert.deepEqual(offline.dialogs, [
        "Couldn't check for updates. Check your internet connection, then try again.",
    ]);
    assert.deepEqual(offline.opened_links, []);

    t.mock.timers.reset();
    const wrong_signature = await start(
        t,
        {download: async () => fail("New version 6.0.1 is not signed by the application owner")},
        {},
        ["Download from website"],
    );
    await wrong_signature.messages.check();
    // The check downloads it again, and the user knows about that.
    assert.deepEqual(wrong_signature.dialogs, [
        "Downloading Zulip 6.0.1… You can go on using Zulip. It tells you when the new version is ready.",
    ]);
    wrong_signature.return_to_window();
    await setImmediate();
    assert.deepEqual(wrong_signature.dialogs.slice(1), [
        "Couldn't download Zulip 6.0.1. You can download the latest version from the website.",
    ]);
    assert.deepEqual(wrong_signature.opened_links, ["https://zulip.com/apps/"]);

    t.mock.timers.reset();
    const read_only = await start(
        t,
        {
            async install() {
                throw new Error("EACCES");
            },
        },
        {},
        ["Install and relaunch", "Cancel"],
    );
    read_only.return_to_window();
    await setImmediate();
    assert.deepEqual(read_only.dialogs, [
        READY_TEXT,
        "Couldn't install Zulip 6.0.1. You can download the latest version from the website.",
    ]);
});

test("says that the disk is full, once or after a click", async (t) => {
    const full_text =
        "Couldn't install Zulip 6.0.1. There isn't enough space on your disk. Make room, then try again.";
    const {messages, dialogs, return_to_window} = await start(t, {
        has_enough_space: () => false,
    });
    return_to_window();
    await setImmediate();
    assert.deepEqual(dialogs, [full_text]);
    t.mock.timers.tick(SIX_HOURS);
    await setImmediate();
    assert.equal(dialogs.length, 1);
    await messages.check();
    assert.deepEqual(dialogs.slice(1), [full_text]);

    // The disk fills up while the dialog is open.
    t.mock.timers.reset();
    const answers = [true];
    const late = await start(t, {has_enough_space: () => answers.pop() ?? false}, {}, [
        "Install and relaunch",
    ]);
    late.return_to_window();
    await setImmediate();
    assert.deepEqual(late.dialogs, [READY_TEXT, full_text]);
});

test("says so when the download fails that the user has asked for", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const {messages, dialogs, return_to_window} = await start(
        t,
        {
            async download() {
                throw new Error("net::ERR_INTERNET_DISCONNECTED");
            },
        },
        {auto_update: false},
        ["Download", "Cancel"],
    );
    return_to_window();
    await messages.check();
    await setImmediate();
    assert.deepEqual(dialogs, [
        "Zulip 6.0.1 is available. You have version 6.0.0.",
        "Couldn't download Zulip 6.0.1. Check your internet connection, then try again.",
    ]);
});

test("does not ask after the user turns off automatic updates", async (t) => {
    const {settings, dialogs, return_to_window} = await start(t, {}, {}, ["Not now"]);
    settings.update({auto_update: false});
    return_to_window();
    await setImmediate();
    assert.deepEqual(dialogs, []);
});

test("stays quiet when an automatic download fails", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const {dialogs, return_to_window} = await start(t, {
        async download() {
            throw new Error("net::ERR_INTERNET_DISCONNECTED");
        },
    });
    return_to_window();
    await setImmediate();
    assert.deepEqual(dialogs, []);
});

test("answers a check from the menu with a dialog if there is a package", async (t) => {
    const {messages, dialogs, notifications} = await start(t, {updated_by_package_manager: true});
    assert.equal(notifications.length, 1);
    const answer = "Zulip update Version 6.0.1 is available. Update it with your package manager.";
    await messages.check();
    assert.deepEqual(dialogs, [answer]);
    await messages.check();
    assert.deepEqual(dialogs, [answer, answer]);
    assert.equal(notifications.length, 1);
});

test("offers an automatic update once, when the user is back", async (t) => {
    const {dialogs, expected, return_to_window} = await start(t, {}, {}, ["Install later"]);
    assert.deepEqual(dialogs, []);
    return_to_window();
    await setImmediate();
    assert.deepEqual(dialogs, [READY_TEXT]);
    assert.deepEqual(expected, [false]);
    t.mock.timers.tick(SIX_HOURS);
    await setImmediate();
    assert.equal(dialogs.length, 1);
});

test("does not offer an update again after a check from the menu", async (t) => {
    const {messages, dialogs, return_to_window} = await start(t, {}, {}, ["Install later"]);
    await messages.check();
    return_to_window();
    await setImmediate();
    assert.deepEqual(dialogs, [READY_TEXT]);
});

test("answers a check at once, and offers to restart after the download", async (t) => {
    const download = Promise.withResolvers<undefined>();
    const {messages, dialogs, expected, return_to_window, keep_dialogs_open} = await start(
        t,
        {download: async () => download.promise},
        {},
        ["Install later", "Install later"],
    );
    return_to_window();
    const close_dialog = keep_dialogs_open();
    const checks = [messages.check(), messages.check()];
    await setImmediate();
    assert.deepEqual(dialogs, [
        "Downloading Zulip 6.0.1… You can go on using Zulip. It tells you when the new version is ready.",
    ]);
    download.resolve(undefined);
    await setImmediate();
    assert.equal(dialogs.length, 1);

    close_dialog();
    await Promise.all(checks);
    await setImmediate();
    await messages.check();
    assert.deepEqual(dialogs.slice(1), [READY_TEXT, READY_TEXT]);
    assert.deepEqual(expected, [true, false, true]);
});

test("asks once about an update that the app cannot install by itself", async (t) => {
    const {history, dialogs, expected, return_to_window} = await start(
        t,
        {can_replace_app: () => false},
        {},
        ["Not now"],
    );
    assert.equal(history.was_announced("6.0.1"), false);
    return_to_window();
    await setImmediate();
    assert.deepEqual(dialogs, ["Zulip 6.0.1 is available. You have version 6.0.0."]);
    assert.deepEqual(expected, [false]);
    // Not even after a restart.
    assert.equal(history.was_announced("6.0.1"), true);
    t.mock.timers.tick(SIX_HOURS);
    await setImmediate();
    assert.equal(dialogs.length, 1);
});

test("asks only once even if it cannot remember that on the disk", async (t) => {
    t.mock.method(console, "error", () => undefined);
    t.mock.method(JsonFile.prototype, "write", function (this: JsonFile) {
        if (path.basename(this.file_path) === "update.json") {
            throw new Error("ENOSPC");
        }
    });
    const {dialogs, return_to_window} = await start(t, {can_replace_app: () => false}, {}, [
        "Not now",
    ]);
    return_to_window();
    await setImmediate();
    await setImmediate();
    assert.equal(dialogs.length, 1);
});
