import {EventEmitter} from "node:events";

import type {UpdateStatus} from "../shared/update.ts";

import {get_first_line} from "./first_line.ts";
import type {SettingsStore} from "./settings_store.ts";
import type {ShellRequestHandlers} from "./shell_ipc.ts";
import type {UpdateHistory} from "./update_history.ts";

export type UpdateSource = {
    // The app cannot install updates itself then.
    updated_by_package_manager: boolean;
    // Whether the app can replace itself without the user's help.
    can_replace_app: () => boolean;
    // Returns undefined if the app is up to date.
    find_update: (options: {
        include_beta_versions: boolean;
    }) => Promise<{version: string} | undefined>;
    // Downloads the update that was found last, and resolves once it can be
    // installed. The app then also installs it when it quits.
    download: () => Promise<void>;
    // Whether the installer can finish what it starts.
    has_enough_space: () => boolean;
    // Restarts the app, or throws if the update cannot be installed.
    install: () => Promise<void>;
    // Keeps the app from installing the download when it quits. Returns false
    // if it is too late for that.
    discard: () => boolean;
};

// People keep the app open for weeks, so checking at startup is not enough.
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

// Finds and downloads new versions of the app. Emits "change" when the status
// changes.
export class Updater extends EventEmitter<{change: []}> {
    readonly updated_by_package_manager: boolean;
    readonly #source: UpdateSource;
    readonly #settings: SettingsStore;
    readonly #history: UpdateHistory;
    #status: UpdateStatus = {status: "idle"};
    #current_check: Promise<void> | undefined;
    // Whether the user agreed to the download, whatever the settings say.
    #is_download_requested = false;
    #installation: Promise<boolean> | undefined;

    constructor(source: UpdateSource, settings: SettingsStore, history: UpdateHistory) {
        super();
        this.updated_by_package_manager = source.updated_by_package_manager;
        this.#source = source;
        this.#settings = settings;
        this.#history = history;
        settings.on("change", (current, previous) => {
            const is_newly_wanted =
                (current.auto_update && !previous.auto_update) ||
                (current.beta_updates && !previous.beta_updates);
            this.#discard_unwanted_download();
            if (is_newly_wanted) {
                this.#check_automatically();
            }
        });
        setInterval(() => {
            this.#check_automatically();
        }, CHECK_INTERVAL_MS).unref();
        this.#check_automatically();
    }

    get status(): UpdateStatus {
        return this.#status;
    }

    // Beta versions are a part of automatic updates.
    get #include_beta_versions(): boolean {
        const {auto_update, beta_updates} = this.#settings.current;
        return auto_update && beta_updates;
    }

    // Also starts to download the update, unless the user has to agree first.
    async check(): Promise<void> {
        if (this.#status.status === "ready") {
            // The user may have made room.
            this.#set_ready(this.#status.version);
            return;
        }
        if (this.#status.status === "downloading") {
            return;
        }
        this.#current_check ??= this.#check();
        try {
            await this.#current_check;
        } finally {
            this.#current_check = undefined;
        }
    }

    // For when the user has agreed.
    async download(): Promise<void> {
        await this.#current_check;
        const status = this.#status;
        if (this.updated_by_package_manager || !("version" in status)) {
            return;
        }
        this.#is_download_requested = true;
        if (status.status !== "downloading" && status.status !== "ready") {
            await this.#download(status.version);
        }
    }

    // Returns whether the app is about to quit and start again.
    async install(): Promise<boolean> {
        // A second click must not start a second installer.
        this.#installation ??= this.#install();
        try {
            return await this.#installation;
        } finally {
            this.#installation = undefined;
        }
    }

    // An update that is ready is installed when the app quits.
    prepare_quit(): void {
        if (this.#status.status !== "ready") {
            return;
        }
        if (!this.#source.has_enough_space() && this.#source.discard()) {
            console.error(`Could not install version ${this.#status.version}. The disk is full.`);
            return;
        }
        this.#history.record_attempt(this.#status.version);
    }

    // For when the computer is online again.
    retry_failed_check(): void {
        if (this.#status.status === "failed") {
            this.#check_automatically();
        }
    }

    async #install(): Promise<boolean> {
        const status = this.#status;
        if (status.status !== "ready") {
            return false;
        }
        if (!this.#source.has_enough_space()) {
            this.#set_ready(status.version);
            return false;
        }
        try {
            await this.#source.install();
            return true;
        } catch (error) {
            console.error(`Could not install version ${status.version}.`, get_first_line(error));
            this.#history.record_failure(status.version);
            this.#set_status({status: "install_failed", version: status.version});
            return false;
        }
    }

    #check_automatically(): void {
        if (this.#settings.current.auto_update) {
            void this.check();
        }
    }

    // Somebody can also publish a beta version without marking it as one.
    #is_wanted(version: string): boolean {
        return this.#include_beta_versions || !version.includes("-");
    }

    // Whether to download this version without asking. An update that keeps
    // failing, or that needs a password, would bother the user again and again.
    #may_download(version: string): boolean {
        return (
            this.#settings.current.auto_update &&
            !this.updated_by_package_manager &&
            this.#source.can_replace_app() &&
            !this.#history.has_failed(version)
        );
    }

    async #check(): Promise<void> {
        const version = await this.#find_version();
        if (version === undefined) {
            return;
        }
        if (this.#may_download(version)) {
            this.#is_download_requested = false;
            void this.#download(version);
        } else {
            this.#set_status({status: "available", version});
        }
    }

    // Returns undefined if there is no new version, or if the check failed.
    async #find_version(): Promise<string | undefined> {
        // What an earlier check found is still true until this one succeeds.
        const is_version_known = "version" in this.#status;
        if (!is_version_known) {
            this.#set_status({status: "checking"});
        }
        const include_beta_versions = this.#include_beta_versions;
        try {
            const update = await this.#source.find_update({include_beta_versions});
            if (include_beta_versions !== this.#include_beta_versions) {
                // The user has changed the setting in the meantime.
                return await this.#find_version();
            }
            if (update === undefined || !this.#is_wanted(update.version)) {
                this.#set_status({status: "up_to_date"});
                return undefined;
            }
            return update.version;
        } catch (error) {
            console.error("Could not check for updates.", get_first_line(error));
            if (!is_version_known) {
                this.#set_status({status: "failed", is_offline: is_network_error(error)});
            }
            return undefined;
        }
    }

    async #download(version: string): Promise<void> {
        this.#set_status({status: "downloading", version});
        try {
            await this.#source.download();
            this.#set_ready(version);
        } catch (error) {
            console.error(`Could not download version ${version}.`, get_first_line(error));
            this.#set_status({
                status: "download_failed",
                version,
                is_offline: is_network_error(error),
            });
        }
        // The settings may have changed during the download.
        this.#discard_unwanted_download();
    }

    #discard_unwanted_download(): void {
        const status = this.#status;
        if (status.status !== "ready" || this.#is_download_requested) {
            return;
        }
        const is_wanted = this.#settings.current.auto_update && this.#is_wanted(status.version);
        if (!is_wanted && this.#source.discard()) {
            this.#set_status(
                this.#is_wanted(status.version)
                    ? {status: "available", version: status.version}
                    : {status: "idle"},
            );
        }
    }

    #set_ready(version: string): void {
        const is_disk_full = !this.#source.has_enough_space();
        this.#set_status({status: "ready", version, is_disk_full});
    }

    #set_status(status: UpdateStatus): void {
        this.#status = status;
        this.emit("change");
    }
}

// Chromium names these errors, and electron-updater puts the name into the text
// of its own errors.
function is_network_error(error: unknown): boolean {
    return /net::ERR_|ECONN|ENOTFOUND|ETIMEDOUT/.test(String(error));
}

// A build from source has no updater.
export function make_update_request_handlers(
    updater: Updater | undefined,
): Pick<ShellRequestHandlers, "check_for_updates" | "download_update" | "install_update"> {
    return {
        check_for_updates() {
            void updater?.check();
        },
        download_update() {
            void updater?.download();
        },
        install_update() {
            void updater?.install();
        },
    };
}
