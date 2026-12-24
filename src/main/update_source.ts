import os from "node:os";
import path from "node:path";

import assert from "minimalistic-assert";

import {find_app_image} from "./app_image.ts";
import {get_first_line} from "./first_line.ts";
import {wait_for_squirrel} from "./squirrel_download.ts";
import type {UpdateSource} from "./updater.ts";
import {is_app_writable} from "./writable_app.ts";

// A slow download goes on as long as it makes progress.
const SILENCE_LIMIT_MS = 5 * 60 * 1000;
// On Windows, electron-updater does not report the progress of the largest file.
const WINDOWS_DOWNLOAD_LIMIT_MS = 2 * 60 * 60 * 1000;
// The installer for Windows unpacks the app into the folder for temporary files,
// and then copies it. This is more than twice the size of the app.
const MIN_WINDOWS_SPACE_BYTES = 1024 ** 3;
// The old AppImage takes up its space until the app has quit. This is about
// twice the size of the new one.
const MIN_APP_IMAGE_SPACE_BYTES = 300 * 1024 ** 2;
// More than twice the size of the app.
const MIN_MAC_SPACE_BYTES = 1024 ** 3;

type ListenerMethod = ((event: "download-progress", listener: () => void) => unknown) &
    ((event: "error", listener: (error: Error) => void) => unknown);

// The part of electron-updater that this app uses.
type AutoUpdater = {
    allowPrerelease: boolean;
    autoDownload: boolean;
    autoInstallOnAppQuit: boolean;
    forceDevUpdateConfig: boolean;
    logger: Record<"info" | "warn" | "error", (message: unknown) => void> | null;
    readonly netSession: {closeAllConnections: () => Promise<void>};
    checkForUpdates: () => Promise<{
        isUpdateAvailable: boolean;
        updateInfo: {version: string};
    } | null>;
    downloadUpdate: () => Promise<unknown>;
    quitAndInstall: () => void;
    on: ListenerMethod;
    off: ListenerMethod;
};

export function make_update_source({
    auto_updater,
    squirrel,
    pages,
    platform,
    environment,
    executable_path,
    get_free_space,
}: {
    auto_updater: AutoUpdater;
    // What installs updates on macOS.
    squirrel: NodeJS.EventEmitter;
    pages: {close_all: () => Promise<void>; open_all: () => void};
    platform: NodeJS.Platform;
    environment: NodeJS.ProcessEnv;
    executable_path: string;
    get_free_space: (folder: string) => number | undefined;
}): UpdateSource {
    // An update replaces this file.
    const app_image_path = find_app_image({environment, executable_path});
    const updated_by_package_manager = platform === "linux" && app_image_path === undefined;
    if (updated_by_package_manager) {
        // Otherwise, electron-updater would not even look for a new version in
        // some kinds of packages.
        auto_updater.forceDevUpdateConfig = true;
    }
    // The user may want to decide.
    auto_updater.autoDownload = false;

    // Whether the caller will get the error, and log it.
    let is_caller_waiting = false;
    auto_updater.logger = {
        info(message) {
            console.log(get_first_line(message));
        },
        warn(message) {
            console.warn(get_first_line(message));
        },
        error(message) {
            const line = get_first_line(message);
            // This is how electron-updater logs an "error" event.
            if (!(is_caller_waiting && line.startsWith("Error: "))) {
                console.error(line);
            }
        },
    };

    function can_replace_app(): boolean {
        return is_app_writable({platform, executable_path, app_image_path});
    }

    function has_space(folder: string, min_space: number): boolean {
        // The update can still find out what this cannot.
        return (get_free_space(folder) ?? Infinity) >= min_space;
    }

    // electron-updater has no time limit that works in Electron. It also
    // returns the same promise again until a request ends, so end the request.
    async function limit_silence<Result>(
        limit: number,
        action: () => Promise<Result>,
    ): Promise<Result> {
        let timer: NodeJS.Timeout | undefined;
        function restart_timer(): void {
            clearTimeout(timer);
            timer = setTimeout(() => {
                console.error("The server for updates does not answer.");
                void auto_updater.netSession.closeAllConnections();
            }, limit);
        }
        restart_timer();
        is_caller_waiting = true;
        auto_updater.on("download-progress", restart_timer);
        try {
            return await action();
        } finally {
            clearTimeout(timer);
            is_caller_waiting = false;
            auto_updater.off("download-progress", restart_timer);
        }
    }

    return {
        updated_by_package_manager,
        can_replace_app,
        async find_update({include_beta_versions}) {
            auto_updater.allowPrerelease = include_beta_versions;
            const result = await limit_silence(SILENCE_LIMIT_MS, async () =>
                auto_updater.checkForUpdates(),
            );
            return result?.isUpdateAvailable ? {version: result.updateInfo.version} : undefined;
        },
        async download() {
            if (platform === "linux" && !can_replace_app()) {
                assert(app_image_path !== undefined);
                throw new Error(`${path.dirname(app_image_path)} is read-only.`);
            }
            // If the app is on another disk than the temporary files, Squirrel moves
            // the old version away before it copies the new one. Nothing can stop
            // Squirrel once it has the update.
            if (
                platform === "darwin" &&
                !has_space(path.posix.resolve(executable_path, "../../../.."), MIN_MAC_SPACE_BYTES)
            ) {
                throw new Error("There is not enough space on the disk with the app.");
            }
            auto_updater.autoInstallOnAppQuit = true;
            const limit = platform === "win32" ? WINDOWS_DOWNLOAD_LIMIT_MS : SILENCE_LIMIT_MS;
            await limit_silence(limit, async () => {
                const download = auto_updater.downloadUpdate();
                await (platform === "darwin" ? wait_for_squirrel(squirrel, download) : download);
            });
        },
        // An update removes the old version first. If the disk is full, it then
        // leaves no app at all.
        has_enough_space() {
            const [min_space, ...folders] =
                platform === "win32"
                    ? [MIN_WINDOWS_SPACE_BYTES, path.dirname(executable_path), os.tmpdir()]
                    : [
                          MIN_APP_IMAGE_SPACE_BYTES,
                          ...(app_image_path ? [path.dirname(app_image_path)] : []),
                      ];
            return folders.every((folder) => has_space(folder, min_space));
        },
        async install() {
            // Some installers do not wait for the app after they have started.
            await pages.close_all();
            let failure: Error | undefined;
            function on_error(error: Error): void {
                failure = error;
            }
            // electron-updater does not throw.
            auto_updater.on("error", on_error);
            is_caller_waiting = true;
            auto_updater.quitAndInstall();
            is_caller_waiting = false;
            auto_updater.off("error", on_error);
            if (failure !== undefined) {
                // It would try again when the app quits, and fail silently.
                auto_updater.autoInstallOnAppQuit = false;
                pages.open_all();
                throw failure;
            }
        },
        discard() {
            // Squirrel already has the update.
            if (platform === "darwin") {
                return false;
            }
            auto_updater.autoInstallOnAppQuit = false;
            return true;
        },
    };
}
