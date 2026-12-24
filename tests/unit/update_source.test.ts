import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import os from "node:os";
import {type Mock, type TestContext, test} from "node:test";
import {setImmediate} from "node:timers/promises";

import {make_update_source} from "../../src/main/update_source.ts";
import type {UpdateSource} from "../../src/main/updater.ts";

type Options = Parameters<typeof make_update_source>[0];

class FakeAutoUpdater extends EventEmitter {
    allowPrerelease = true;
    autoDownload = true;
    autoInstallOnAppQuit = false;
    forceDevUpdateConfig = false;
    logger: Options["auto_updater"]["logger"] = null;
    readonly update = Promise.withResolvers<{
        isUpdateAvailable: boolean;
        updateInfo: {version: string};
    }>();
    readonly update_file = Promise.withResolvers<string[]>();
    readonly close_connections: Mock<() => Promise<void>>;
    install_error: Error | undefined;
    readonly #steps: string[];

    constructor(t: TestContext, steps: string[]) {
        super();
        this.#steps = steps;
        // As in electron-updater.
        this.on("error", (error: Error) => {
            this.logger?.error(`Error: ${error.stack ?? error.message}`);
        });
        // Some tests only wait for one of them.
        void Promise.allSettled([this.update.promise, this.update_file.promise]);
        this.close_connections = t.mock.fn(async () => {
            const error = new Error("net::ERR_ABORTED");
            this.update.reject(error);
            this.update_file.reject(error);
        });
    }

    get netSession(): Options["auto_updater"]["netSession"] {
        return {closeAllConnections: this.close_connections};
    }

    async checkForUpdates(): ReturnType<Options["auto_updater"]["checkForUpdates"]> {
        return this.update.promise;
    }

    async downloadUpdate(): Promise<string[]> {
        return this.update_file.promise;
    }

    quitAndInstall(): void {
        this.#steps.push("install");
        if (this.install_error !== undefined) {
            this.emit("error", this.install_error);
        }
    }
}

function start(
    t: TestContext,
    options: Partial<Options> = {},
): {
    auto_updater: FakeAutoUpdater;
    squirrel: EventEmitter;
    source: UpdateSource;
    // What happened to the pages and the installer, in order.
    steps: string[];
} {
    const steps: string[] = [];
    const auto_updater = new FakeAutoUpdater(t, steps);
    const squirrel = new EventEmitter();
    const source = make_update_source({
        // The parts that the source uses.
        auto_updater,
        squirrel,
        pages: {
            async close_all() {
                await setImmediate();
                steps.push("close pages");
            },
            open_all() {
                steps.push("open pages");
            },
        },
        platform: "win32",
        environment: {},
        executable_path: String.raw`C:\Zulip\Zulip.exe`,
        get_free_space: () => undefined,
        ...options,
    });
    return {auto_updater, squirrel, source, steps};
}

test("only finds what the user wants, and downloads nothing by itself", async (t) => {
    const {auto_updater, source} = start(t);
    assert.equal(auto_updater.autoDownload, false);
    auto_updater.update.resolve({isUpdateAvailable: true, updateInfo: {version: "6.0.1"}});
    assert.equal((await source.find_update({include_beta_versions: false}))?.version, "6.0.1");
    assert.equal(auto_updater.allowPrerelease, false);
    await source.find_update({include_beta_versions: true});
    assert.equal(auto_updater.allowPrerelease, true);
});

test("finds nothing if the app is up to date", async (t) => {
    const {auto_updater, source} = start(t);
    auto_updater.update.resolve({isUpdateAvailable: false, updateInfo: {version: "6.0.0"}});
    assert.equal(await source.find_update({include_beta_versions: false}), undefined);
});

test("waits for Squirrel on macOS only", async (t) => {
    for (const platform of ["darwin", "win32"] as const) {
        const {auto_updater, squirrel, source} = start(t, {platform});
        const is_ready = t.mock.fn();
        const download = (async () => {
            await source.download();
            is_ready();
        })();
        auto_updater.update_file.resolve([]);
        await setImmediate();
        assert.equal(is_ready.mock.callCount(), platform === "win32" ? 1 : 0);
        squirrel.emit("update-downloaded");
        await download;
    }
});

test("ends a request that gets no answer", async (t) => {
    t.mock.method(console, "error", () => undefined);
    t.mock.timers.enable({apis: ["setTimeout"]});
    const {auto_updater, source} = start(t);
    const check = source.find_update({include_beta_versions: false});
    t.mock.timers.tick(5 * 60 * 1000);
    await assert.rejects(check, /ERR_ABORTED/);
    assert.equal(auto_updater.listenerCount("download-progress"), 0);
});

test("leaves a slow download alone", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const {auto_updater, source} = start(t, {platform: "darwin"});
    const download = source.download();
    for (let minutes = 0; minutes < 60; minutes += 4) {
        t.mock.timers.tick(4 * 60 * 1000);
        auto_updater.emit("download-progress");
    }
    assert.equal(auto_updater.close_connections.mock.callCount(), 0);
    t.mock.method(console, "error", () => undefined);
    t.mock.timers.tick(5 * 60 * 1000);
    await assert.rejects(download, /ERR_ABORTED/);
});

test("does not expect progress on Windows", async (t) => {
    t.mock.method(console, "error", () => undefined);
    t.mock.timers.enable({apis: ["setTimeout"]});
    const {auto_updater, source} = start(t, {platform: "win32"});
    const download = source.download();
    t.mock.timers.tick(60 * 60 * 1000);
    assert.equal(auto_updater.close_connections.mock.callCount(), 0);
    t.mock.timers.tick(60 * 60 * 1000);
    await assert.rejects(download, /ERR_ABORTED/);
});

test("installs at the next quit, unless the download is discarded", async (t) => {
    const {auto_updater, source} = start(t);
    auto_updater.update_file.resolve([]);
    await source.download();
    assert.equal(auto_updater.autoInstallOnAppQuit, true);
    assert.equal(source.discard(), true);
    assert.equal(auto_updater.autoInstallOnAppQuit, false);
    await source.download();
    assert.equal(auto_updater.autoInstallOnAppQuit, true);

    // Squirrel has the update already.
    assert.equal(start(t, {platform: "darwin"}).source.discard(), false);
});

test("closes the pages before it starts the installer", async (t) => {
    const {source, steps} = start(t);
    await source.install();
    assert.deepEqual(steps, ["close pages", "install"]);
});

test("goes on if the installer does not start", async (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const {auto_updater, source, steps} = start(t);
    auto_updater.update_file.resolve([]);
    await source.download();
    auto_updater.install_error = new Error("EACCES");
    const listener_count = auto_updater.listenerCount("error");
    await assert.rejects(source.install(), /EACCES/);
    assert.equal(auto_updater.listenerCount("error"), listener_count);
    assert.deepEqual(steps, ["close pages", "install", "open pages"]);
    // Otherwise, it would try again when the app quits.
    assert.equal(auto_updater.autoInstallOnAppQuit, false);

    // The caller logs this error, but nobody waits for the next one.
    assert.equal(log_error.mock.callCount(), 0);
    auto_updater.emit("error", new Error("EPERM"));
    assert.equal(log_error.mock.callCount(), 1);
});

test("logs an error once, without the headers from the server", async (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const {auto_updater, source} = start(t);
    const error = new Error('404\n"method: GET"\nHeaders: {"set-cookie": "secret"}');
    const check = source.find_update({include_beta_versions: false});
    // The caller logs this one.
    auto_updater.emit("error", error);
    auto_updater.update.reject(error);
    await assert.rejects(check, error);
    assert.equal(log_error.mock.callCount(), 0);

    // Nobody waits while the app quits.
    auto_updater.emit("error", error);
    assert.deepEqual(
        log_error.mock.calls.map((call) => call.arguments),
        [["Error: Error: 404"]],
    );
});

test("logs what electron-updater does, without the headers from the server", (t) => {
    const log = t.mock.method(console, "log", () => undefined);
    const warn = t.mock.method(console, "warn", () => undefined);
    const {logger} = start(t).auto_updater;
    logger!.info('Found version 6.0.1\nHeaders: {"set-cookie": "secret"}');
    logger!.warn('No checksum\nHeaders: {"set-cookie": "secret"}');
    assert.deepEqual(log.mock.calls[0]!.arguments, ["Found version 6.0.1"]);
    assert.deepEqual(warn.mock.calls[0]!.arguments, ["No checksum"]);
});

test("leaves Linux packages to the package manager, but not an AppImage", async (t) => {
    const executable_path = "/tmp/.mount_ZulipAbc/zulip";
    const {auto_updater, source} = start(t, {platform: "linux", executable_path});
    assert.equal(source.updated_by_package_manager, true);
    assert.equal(auto_updater.forceDevUpdateConfig, true);

    const app_image = start(t, {
        platform: "linux",
        executable_path,
        environment: {APPIMAGE: "/missing/Zulip.AppImage", APPDIR: "/tmp/.mount_ZulipAbc"},
    });
    assert.equal(app_image.source.updated_by_package_manager, false);
    assert.equal(app_image.auto_updater.forceDevUpdateConfig, false);
    assert.equal(app_image.source.can_replace_app(), false);
    await assert.rejects(app_image.source.download(), /read-only/);
});

test("needs space to replace the app", (t) => {
    function has_enough_space(options: Partial<Options>): boolean {
        return start(t, options).source.has_enough_space();
    }
    const enough = 1024 ** 3;
    assert.equal(has_enough_space({get_free_space: () => enough}), true);
    assert.equal(has_enough_space({get_free_space: () => enough - 1}), false);
    assert.equal(has_enough_space({get_free_space: () => undefined}), true);
    // Either disk can be full.
    for (const free_space of [
        (folder: string) => (folder === os.tmpdir() ? 0 : enough),
        (folder: string) => (folder === os.tmpdir() ? enough : 0),
    ]) {
        assert.equal(has_enough_space({get_free_space: free_space}), false);
    }

    // Squirrel already has the update, and nothing can stop it anymore.
    assert.equal(has_enough_space({platform: "darwin", get_free_space: () => 0}), true);

    const app_image: Partial<Options> = {
        platform: "linux",
        environment: {APPIMAGE: "/apps/Zulip.AppImage", APPDIR: "/tmp/.mount_Zulip"},
        executable_path: "/tmp/.mount_Zulip/zulip",
    };
    for (const [free_space, expected] of [
        [300 * 1024 ** 2, true],
        [299 * 1024 ** 2, false],
    ] as const) {
        assert.equal(
            has_enough_space({
                ...app_image,
                get_free_space: (folder) => (folder === "/apps" ? free_space : 0),
            }),
            expected,
        );
    }
});

test("gives Squirrel no update that could leave no app", async (t) => {
    const executable_path = "/Volumes/Apps/Zulip.app/Contents/MacOS/Zulip";
    let free_space = 1024 ** 3 - 1;
    const {auto_updater, squirrel, source} = start(t, {
        platform: "darwin",
        executable_path,
        get_free_space: (folder) => (folder === "/Volumes/Apps" ? free_space : 0),
    });
    await assert.rejects(source.download(), /not enough space/);
    assert.equal(auto_updater.autoInstallOnAppQuit, false);

    free_space += 1;
    const download = source.download();
    auto_updater.update_file.resolve([]);
    await setImmediate();
    squirrel.emit("update-downloaded");
    await download;
    assert.equal(auto_updater.autoInstallOnAppQuit, true);
});
