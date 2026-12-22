import {$t} from "../shared/i18n.ts";
import {may_notify} from "../shared/settings.ts";

import type {SettingsStore} from "./settings_store.ts";
import type {UpdateHistory} from "./update_history.ts";
import type {Updater} from "./updater.ts";

type Message = {title: string; body: string};

// Tells the user about new versions that the app cannot install itself.
export class UpdateMessages {
    readonly #updater: Updater;
    readonly #settings: SettingsStore;
    readonly #history: UpdateHistory;
    readonly #show_notification: (message: Message) => void;

    constructor({
        updater,
        settings,
        history,
        show_notification,
    }: {
        updater: Updater;
        settings: SettingsStore;
        history: UpdateHistory;
        show_notification: (message: Message) => void;
    }) {
        this.#updater = updater;
        this.#settings = settings;
        this.#history = history;
        this.#show_notification = show_notification;
        if (updater.updated_by_package_manager) {
            updater.on("change", () => {
                this.#announce_version();
            });
        }
    }

    #announce_version(): void {
        const {status} = this.#updater;
        if (
            status.status === "available" &&
            !this.#history.was_announced(status.version) &&
            may_notify(this.#settings.current)
        ) {
            this.#history.record_announcement(status.version);
            this.#show_notification(make_package_message(status.version));
        }
    }
}

function make_package_message(version: string): Message {
    return {
        title: $t({defaultMessage: "Zulip update"}),
        body: $t(
            {
                defaultMessage:
                    "Version {version} is available. Update it with your package manager.",
            },
            {version},
        ),
    };
}
