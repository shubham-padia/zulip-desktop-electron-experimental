import {$t} from "../shared/i18n.ts";
import {may_notify} from "../shared/settings.ts";
import {DOWNLOAD_URL} from "../shared/update.ts";

import type {SettingsStore} from "./settings_store.ts";
import type {UpdateHistory} from "./update_history.ts";
import type {Updater} from "./updater.ts";

type Message = {title: string; body: string};

// Returns the position of the button that the user chose. Closing the dialog
// chooses the last one. Enter does the same, unless the dialog answers a click
// right away: somebody who is typing a message must not agree by accident.
export type ShowDialog = (options: {
    message: string;
    detail: string;
    buttons: [string, ...string[]];
    is_expected: boolean;
}) => Promise<number>;

// Tells the user what to do about a new version, and what a check from the menu
// found.
export class UpdateMessages {
    readonly #updater: Updater;
    readonly #settings: SettingsStore;
    readonly #history: UpdateHistory;
    readonly #app_version: string;
    readonly #show_notification: (message: Message) => void;
    readonly #show_dialog: ShowDialog;
    readonly #open_link: (url: string) => Promise<void>;
    readonly #wait_for_user: () => Promise<void>;
    #is_answering = false;
    #is_restart_offered = false;
    // Whether the user knows about the download, and so has to hear if it
    // fails.
    #is_result_awaited = false;

    constructor({
        updater,
        settings,
        history,
        app_version,
        show_notification,
        show_dialog,
        open_link,
        wait_for_user,
    }: {
        updater: Updater;
        settings: SettingsStore;
        history: UpdateHistory;
        app_version: string;
        show_notification: (message: Message) => void;
        show_dialog: ShowDialog;
        open_link: (url: string) => Promise<void>;
        // Resolves when the user looks at the window.
        wait_for_user: () => Promise<void>;
    }) {
        this.#updater = updater;
        this.#settings = settings;
        this.#history = history;
        this.#app_version = app_version;
        this.#show_notification = show_notification;
        this.#show_dialog = show_dialog;
        this.#open_link = open_link;
        this.#wait_for_user = wait_for_user;
        updater.on("change", () => {
            void this.#tell_news();
        });
    }

    // For a check from the menu, which always gets an answer.
    async check(): Promise<void> {
        await this.#run_alone(async () => {
            await this.#updater.check();
            await this.#answer({is_expected: true});
        });
    }

    // Without a click from the user.
    async #tell_news(): Promise<void> {
        if (this.#is_answering || !this.#has_news()) {
            return;
        }
        if (this.#updater.updated_by_package_manager) {
            await this.#answer({is_expected: false});
            return;
        }
        // A dialog must not interrupt what the user does in another app.
        await this.#wait_for_user();
        await this.#run_alone(async () => {
            // The user may have used the menu in the meantime.
            if (this.#has_news()) {
                await this.#answer({is_expected: false});
            }
        });
    }

    #has_news(): boolean {
        const {status} = this.#updater;
        switch (status.status) {
            case "available": {
                // The app only stops here if somebody has to do something.
                const wants_news = this.#updater.updated_by_package_manager
                    ? may_notify(this.#settings.current)
                    : this.#settings.current.auto_update;
                return wants_news && !this.#history.was_announced(status.version);
            }
            case "ready":
                return (
                    !this.#is_restart_offered || (status.is_disk_full && this.#is_result_awaited)
                );
            case "download_failed":
            case "install_failed":
                return this.#is_result_awaited;
            case "unavailable":
            case "idle":
            case "checking":
            case "up_to_date":
            case "failed":
            case "downloading":
                return false;
        }
    }

    // A second click must not lead to a second dialog.
    async #run_alone(action: () => Promise<void>): Promise<void> {
        if (this.#is_answering) {
            return;
        }
        this.#is_answering = true;
        try {
            await action();
        } finally {
            this.#is_answering = false;
        }
        // The update may have become ready behind the dialog.
        void this.#tell_news();
    }

    async #answer({is_expected}: {is_expected: boolean}): Promise<void> {
        const {status} = this.#updater;
        switch (status.status) {
            case "up_to_date":
                await this.#show_dialog({
                    message: $t({defaultMessage: "Zulip is up to date."}),
                    detail: this.#current_version_text(),
                    buttons: [$t({defaultMessage: "OK"})],
                    is_expected,
                });
                break;
            case "available":
                this.#history.record_announcement(status.version);
                await (this.#updater.updated_by_package_manager
                    ? this.#explain_package(status.version, is_expected)
                    : this.#offer_download(status.version, is_expected));
                break;
            case "downloading":
                this.#is_result_awaited = true;
                await this.#show_dialog({
                    message: $t(
                        {defaultMessage: "Downloading Zulip {version}…"},
                        {version: status.version},
                    ),
                    detail: $t({
                        defaultMessage:
                            "You can go on using Zulip. It tells you when the new version is ready.",
                    }),
                    buttons: [$t({defaultMessage: "OK"})],
                    is_expected,
                });
                break;
            case "ready":
                this.#is_restart_offered = true;
                this.#is_result_awaited = false;
                await (status.is_disk_full
                    ? this.#explain_full_disk(status.version, is_expected)
                    : this.#offer_restart(status.version, is_expected));
                break;
            case "failed":
                await this.#explain_failure(
                    $t({defaultMessage: "Couldn't check for updates."}),
                    status.is_offline,
                    is_expected,
                );
                break;
            case "download_failed":
                await this.#explain_failure(
                    $t(
                        {defaultMessage: "Couldn't download Zulip {version}."},
                        {version: status.version},
                    ),
                    status.is_offline,
                    is_expected,
                );
                break;
            case "install_failed":
                await this.#explain_failure(
                    $t(
                        {defaultMessage: "Couldn't install Zulip {version}."},
                        {version: status.version},
                    ),
                    false,
                    is_expected,
                );
                break;
            case "unavailable":
            case "idle":
            case "checking":
                // A check always ends in one of the other cases.
                break;
        }
    }

    async #offer_download(version: string, is_expected: boolean): Promise<void> {
        const choice = await this.#show_dialog({
            message: $t({defaultMessage: "Zulip {version} is available."}, {version}),
            detail: this.#current_version_text(),
            buttons: [$t({defaultMessage: "Download"}), $t({defaultMessage: "Not now"})],
            is_expected,
        });
        if (choice === 0) {
            this.#is_result_awaited = true;
            void this.#updater.download();
        }
    }

    async #offer_restart(version: string, is_expected: boolean): Promise<void> {
        const choice = await this.#show_dialog({
            message: $t({defaultMessage: "A new version of Zulip is ready."}),
            detail: $t(
                {defaultMessage: "Version {version} installs when Zulip restarts."},
                {version},
            ),
            buttons: [
                $t({defaultMessage: "Install and relaunch"}),
                $t({defaultMessage: "Install later"}),
            ],
            is_expected,
        });
        if (choice === 0) {
            this.#is_result_awaited = true;
            await this.#updater.install();
        }
    }

    async #explain_full_disk(version: string, is_expected: boolean): Promise<void> {
        await this.#show_dialog({
            message: $t({defaultMessage: "Couldn't install Zulip {version}."}, {version}),
            detail: $t({
                defaultMessage: "There isn't enough space on your disk. Make room, then try again.",
            }),
            buttons: [$t({defaultMessage: "OK"})],
            is_expected,
        });
    }

    async #explain_failure(
        message: string,
        is_offline: boolean,
        is_expected: boolean,
    ): Promise<void> {
        this.#is_result_awaited = false;
        const offline_advice = $t({
            defaultMessage: "Check your internet connection, then try again.",
        });
        const other_advice = $t({
            defaultMessage: "You can download the latest version from the website.",
        });
        const choice = await this.#show_dialog({
            message,
            detail: is_offline ? offline_advice : other_advice,
            buttons: [
                $t({defaultMessage: "Download from website"}),
                $t({defaultMessage: "Cancel"}),
            ],
            is_expected,
        });
        if (choice === 0) {
            await this.#open_link(DOWNLOAD_URL);
        }
    }

    async #explain_package(version: string, is_expected: boolean): Promise<void> {
        const title = $t({defaultMessage: "Zulip update"});
        const body = $t(
            {
                defaultMessage:
                    "Version {version} is available. Update it with your package manager.",
            },
            {version},
        );
        if (!is_expected) {
            this.#show_notification({title, body});
            return;
        }
        // The system may hide a notification, and a click needs an answer.
        await this.#show_dialog({
            message: title,
            detail: body,
            buttons: [$t({defaultMessage: "OK"})],
            is_expected,
        });
    }

    #current_version_text(): string {
        return $t({defaultMessage: "You have version {version}."}, {version: this.#app_version});
    }
}
