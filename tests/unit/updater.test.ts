import assert from "node:assert/strict";
import path from "node:path";
import {type TestContext, test} from "node:test";
import {setImmediate} from "node:timers/promises";

import {JsonFile} from "../../src/main/json_file.ts";
import {SettingsStore} from "../../src/main/settings_store.ts";
import {UpdateHistory} from "../../src/main/update_history.ts";
import {type UpdateSource, Updater, make_update_request_handlers} from "../../src/main/updater.ts";
import type {UpdateStatus} from "../../src/shared/update.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

const UPDATE = {version: "6.0.1"};

type Setup = {
    settings: SettingsStore;
    history: UpdateHistory;
    updater: Updater;
    // Each status that the updater has had since its first check.
    statuses: UpdateStatus[];
    // Whether each check included beta versions.
    checks: boolean[];
    install_count: () => number;
};

async function start_updater(
    t: TestContext,
    {
        find_update = async () => undefined,
        download = async () => undefined,
        updated_by_package_manager = false,
        can_replace_app = () => true,
        discard = () => true,
        has_enough_space = () => true,
        install = async () => undefined,
        managed_settings = {},
    }: Partial<UpdateSource> & {managed_settings?: Record<string, unknown>},
): Promise<Setup> {
    t.mock.timers.enable({apis: ["setInterval"]});
    const directory = make_temporary_directory(t);
    const settings = new SettingsStore(
        new JsonFile(path.join(directory, "settings.json")),
        managed_settings,
    );
    const history = new UpdateHistory(new JsonFile(path.join(directory, "update.json")));
    const checks: boolean[] = [];
    let install_count = 0;
    const source: UpdateSource = {
        updated_by_package_manager,
        can_replace_app,
        async find_update(options) {
            checks.push(options.include_beta_versions);
            return find_update(options);
        },
        download,
        has_enough_space,
        async install() {
            install_count += 1;
            await install();
        },
        discard,
    };
    const updater = new Updater(source, settings, history);
    const statuses: UpdateStatus[] = [];
    updater.on("change", () => {
        statuses.push(updater.status);
    });
    await setImmediate();
    return {settings, history, updater, statuses, checks, install_count: () => install_count};
}

test("downloads an update and installs it on request", async (t) => {
    const download = Promise.withResolvers<undefined>();
    const {updater, statuses, checks, install_count} = await start_updater(t, {
        find_update: async () => UPDATE,
        download: async () => download.promise,
    });
    // Nothing asks the user about it.
    assert.deepEqual(statuses, [{status: "downloading", ...UPDATE}]);
    assert.equal(await updater.install(), false);
    assert.equal(install_count(), 0);

    download.resolve(undefined);
    await setImmediate();
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: false});
    // Another check would hide that the update is ready.
    await updater.check();
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: false});
    assert.equal(checks.length, 1);

    // The user may click twice.
    assert.deepEqual(await Promise.all([updater.install(), updater.install()]), [true, true]);
    assert.equal(install_count(), 1);
});

test("asks first if the user turned off automatic updates", async (t) => {
    const download = t.mock.fn(async () => undefined);
    const {updater, checks} = await start_updater(t, {
        find_update: async () => UPDATE,
        download,
        managed_settings: {auto_update: false},
    });
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    assert.equal(checks.length, 0);
    await updater.download();
    assert.equal(download.mock.callCount(), 0);

    await updater.check();
    assert.deepEqual(updater.status, {status: "available", ...UPDATE});
    assert.equal(download.mock.callCount(), 0);

    await updater.download();
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: false});
    assert.equal(download.mock.callCount(), 1);
});

test("leaves the update to the package manager", async (t) => {
    const download = t.mock.fn(async () => undefined);
    const {updater} = await start_updater(t, {
        find_update: async () => UPDATE,
        download,
        updated_by_package_manager: true,
    });
    await updater.download();
    assert.deepEqual(updater.status, {status: "available", ...UPDATE});
    assert.equal(download.mock.callCount(), 0);
});

test("keeps reporting a version until a check succeeds", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const results = [
        async () => UPDATE,
        async () => {
            throw new Error("offline");
        },
        async () => undefined,
    ];
    const {updater, statuses} = await start_updater(t, {
        find_update: async () => results.shift()!(),
        updated_by_package_manager: true,
    });
    statuses.length = 0;
    await updater.check();
    assert.deepEqual(updater.status, {status: "available", ...UPDATE});
    assert.deepEqual(statuses, []);

    await updater.check();
    assert.deepEqual(statuses, [{status: "up_to_date"}]);
});

test("waits for the current check instead of starting a second one", async (t) => {
    const answer = Promise.withResolvers<undefined>();
    const {updater, checks} = await start_updater(t, {
        find_update: async () => answer.promise,
    });
    const second_check = updater.check();
    answer.resolve(undefined);
    await second_check;
    assert.deepEqual(updater.status, {status: "up_to_date"});
    assert.equal(checks.length, 1);
});

test("keeps checking while the app runs, also after a failure", async (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    let is_online = false;
    const {updater, statuses, checks} = await start_updater(t, {
        async find_update() {
            if (!is_online) {
                throw new Error('404 \nHeaders: {"set-cookie": "secret"}');
            }
            return undefined;
        },
    });
    assert.deepEqual(updater.status, {status: "failed", is_offline: false});
    assert.deepEqual(
        log_error.mock.calls.map((call) => call.arguments),
        [["Could not check for updates.", "Error: 404"]],
    );

    is_online = true;
    statuses.length = 0;
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    await setImmediate();
    assert.deepEqual(statuses, [{status: "checking"}, {status: "up_to_date"}]);
    assert.equal(checks.length, 2);
});

test("the user can repeat a download that failed", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const download = t.mock.fn(async () => undefined);
    download.mock.mockImplementationOnce(async () => {
        throw new Error("wrong checksum");
    });
    const {updater, checks} = await start_updater(t, {find_update: async () => UPDATE, download});
    assert.deepEqual(updater.status, {status: "download_failed", ...UPDATE, is_offline: false});
    await updater.download();
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: false});
    assert.equal(checks.length, 1);
});

test("checks when the user turns on automatic updates or beta versions", async (t) => {
    const {settings, checks} = await start_updater(t, {});
    settings.update({beta_updates: true});
    await setImmediate();
    settings.update({beta_updates: false});
    settings.update({start_hidden: true});
    settings.update({auto_update: false});
    assert.deepEqual(checks, [false, true]);
    settings.update({auto_update: true});
    assert.deepEqual(checks, [false, true, false]);
});

test("looks for beta versions if the user turns them on during a check", async (t) => {
    const first_answer = Promise.withResolvers<undefined>();
    const {settings, updater, checks} = await start_updater(t, {
        async find_update({include_beta_versions}) {
            await first_answer.promise;
            return include_beta_versions ? {version: "6.1.0-beta.1"} : undefined;
        },
    });
    settings.update({beta_updates: true});
    first_answer.resolve(undefined);
    await setImmediate();
    assert.deepEqual(checks, [false, true]);
    assert.deepEqual(updater.status, {
        status: "ready",
        version: "6.1.0-beta.1",
        is_disk_full: false,
    });
});

test("the shell can ask for each step", async (t) => {
    const {updater, install_count} = await start_updater(t, {
        find_update: async () => UPDATE,
        managed_settings: {auto_update: false},
    });
    const handlers = make_update_request_handlers(updater);
    void handlers.check_for_updates(undefined);
    await setImmediate();
    assert.deepEqual(updater.status, {status: "available", ...UPDATE});
    void handlers.download_update(undefined);
    await setImmediate();
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: false});
    void handlers.install_update(undefined);
    assert.equal(install_count(), 1);
});

test("does not download by itself what it cannot install by itself", async (t) => {
    const download = t.mock.fn(async () => undefined);
    const {updater} = await start_updater(t, {
        find_update: async () => UPDATE,
        download,
        can_replace_app: () => false,
    });
    assert.deepEqual(updater.status, {status: "available", ...UPDATE});
    assert.equal(download.mock.callCount(), 0);
    await updater.download();
    assert.equal(updater.status.status, "ready");
});

test("stops downloading a version that it could not install", async (t) => {
    let version = UPDATE.version;
    const {settings, history, updater} = await start_updater(t, {
        find_update: async () => ({version}),
    });
    assert.equal(updater.status.status, "ready");
    updater.prepare_quit();
    updater.prepare_quit();
    assert.equal(history.has_failed(UPDATE.version), true);

    const download = t.mock.fn(async () => undefined);
    const next_updater = new Updater(
        {
            updated_by_package_manager: false,
            can_replace_app: () => true,
            find_update: async () => ({version}),
            download,
            has_enough_space: () => true,
            install: async () => undefined,
            discard: () => true,
        },
        settings,
        history,
    );
    await setImmediate();
    assert.deepEqual(next_updater.status, {status: "available", ...UPDATE});
    assert.equal(download.mock.callCount(), 0);
    next_updater.prepare_quit();

    version = "6.0.2";
    await next_updater.check();
    assert.deepEqual(next_updater.status, {status: "ready", version, is_disk_full: false});
});

test("installs nothing while the disk is full, and tries again later", async (t) => {
    const log = t.mock.method(console, "error", () => undefined);
    const discard = t.mock.fn(() => true);
    let has_enough_space = false;
    const {history, updater, install_count} = await start_updater(t, {
        find_update: async () => UPDATE,
        has_enough_space: () => has_enough_space,
        discard,
    });
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: true});
    assert.equal(await updater.install(), false);
    updater.prepare_quit();
    updater.prepare_quit();
    assert.equal(discard.mock.callCount(), 2);
    assert.deepEqual(log.mock.calls[0]?.arguments, [
        "Could not install version 6.0.1. The disk is full.",
    ]);
    assert.equal(history.has_failed(UPDATE.version), false);

    has_enough_space = true;
    await updater.check();
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: false});
    // The disk can also fill up after the download.
    has_enough_space = false;
    assert.equal(await updater.install(), false);
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: true});
    assert.equal(install_count(), 0);

    has_enough_space = true;
    assert.equal(await updater.install(), true);
});

test("a quit without an update that is ready is no failed attempt", async (t) => {
    const {history, updater} = await start_updater(t, {
        find_update: async () => UPDATE,
        managed_settings: {auto_update: false},
    });
    await updater.check();
    assert.deepEqual(updater.status, {status: "available", ...UPDATE});
    updater.prepare_quit();
    updater.prepare_quit();
    assert.equal(history.has_failed(UPDATE.version), false);
});

test("offers beta versions only to people who want them", async (t) => {
    const {settings, updater} = await start_updater(t, {
        find_update: async () => ({version: "6.1.0-beta.1"}),
        managed_settings: {auto_update: true},
    });
    // Somebody forgot to mark it as a beta version.
    assert.deepEqual(updater.status, {status: "up_to_date"});
    settings.update({beta_updates: true});
    await setImmediate();
    assert.deepEqual(updater.status, {
        status: "ready",
        version: "6.1.0-beta.1",
        is_disk_full: false,
    });
});

test("offers no beta versions while automatic updates are off", async (t) => {
    const {updater, checks} = await start_updater(t, {
        managed_settings: {auto_update: false, beta_updates: true},
    });
    await updater.check();
    assert.deepEqual(checks, [false]);
});

test("waits for the current check before it downloads", async (t) => {
    const update = Promise.withResolvers<{version: string}>();
    const {updater} = await start_updater(t, {
        find_update: async () => update.promise,
        managed_settings: {auto_update: false},
    });
    void updater.check();
    const download = updater.download();
    update.resolve(UPDATE);
    await download;
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: false});
});

test("tries a failed check again when the computer is online", async (t) => {
    t.mock.method(console, "error", () => undefined);
    let is_online = false;
    const {updater, checks} = await start_updater(t, {
        async find_update() {
            if (!is_online) {
                throw new Error("net::ERR_INTERNET_DISCONNECTED");
            }
            return undefined;
        },
    });
    assert.deepEqual(updater.status, {status: "failed", is_offline: true});
    is_online = true;
    updater.retry_failed_check();
    await setImmediate();
    assert.deepEqual(updater.status, {status: "up_to_date"});
    updater.retry_failed_check();
    assert.equal(checks.length, 2);
});

test("says that an update could not be installed, and does not try it again", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const {updater, history} = await start_updater(t, {
        find_update: async () => UPDATE,
        async install() {
            throw new Error("EACCES");
        },
    });
    assert.equal(await updater.install(), false);
    assert.deepEqual(updater.status, {status: "install_failed", ...UPDATE});
    assert.equal(history.has_failed(UPDATE.version), true);
    await updater.check();
    assert.deepEqual(updater.status, {status: "available", ...UPDATE});
});

test("drops a download that the user no longer wants", async (t) => {
    const discard = t.mock.fn(() => true);
    const beta = {version: "6.1.0-beta.1"};
    const {settings, updater} = await start_updater(t, {
        find_update: async ({include_beta_versions}) => (include_beta_versions ? beta : undefined),
        discard,
    });
    settings.update({beta_updates: true});
    await setImmediate();
    assert.deepEqual(updater.status, {status: "ready", ...beta, is_disk_full: false});
    settings.update({start_hidden: true});
    assert.equal(discard.mock.callCount(), 0);
    settings.update({beta_updates: false});
    assert.deepEqual(updater.status, {status: "idle"});
    assert.equal(discard.mock.callCount(), 1);
});

test("asks again after the user turns off automatic updates", async (t) => {
    const download = t.mock.fn(async () => undefined);
    const {settings, updater} = await start_updater(t, {find_update: async () => UPDATE, download});
    settings.update({auto_update: false});
    assert.deepEqual(updater.status, {status: "available", ...UPDATE});
    // The user agrees to this one.
    await updater.download();
    // A second click has nothing to do.
    await updater.download();
    assert.equal(download.mock.callCount(), 2);
    settings.update({start_hidden: true});
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: false});
});

test("drops a download that the user stopped wanting before it was ready", async (t) => {
    const download = Promise.withResolvers<undefined>();
    const {settings, updater} = await start_updater(t, {
        find_update: async () => UPDATE,
        download: async () => download.promise,
    });
    settings.update({auto_update: false});
    download.resolve(undefined);
    await setImmediate();
    assert.deepEqual(updater.status, {status: "available", ...UPDATE});
});

test("an answer about one version does not count for the next", async (t) => {
    t.mock.method(console, "error", () => undefined);
    let version = UPDATE.version;
    const {settings, updater} = await start_updater(t, {
        find_update: async () => ({version}),
        async install() {
            throw new Error("EACCES");
        },
    });
    settings.update({auto_update: false});
    await updater.download();
    await updater.install();

    version = "6.0.2";
    settings.update({auto_update: true});
    await setImmediate();
    assert.deepEqual(updater.status, {status: "ready", version, is_disk_full: false});
    settings.update({auto_update: false});
    assert.deepEqual(updater.status, {status: "available", version});
});

test("keeps a download that it cannot take back", async (t) => {
    const {settings, updater} = await start_updater(t, {
        find_update: async () => UPDATE,
        discard: () => false,
    });
    settings.update({auto_update: false});
    assert.deepEqual(updater.status, {status: "ready", ...UPDATE, is_disk_full: false});
});
