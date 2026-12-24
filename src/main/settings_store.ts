import {EventEmitter} from "node:events";

import * as z from "zod/mini";

import {
    type SettingName,
    type Settings,
    type SettingsChanges,
    default_settings,
    setting_name_schema,
    settings_schema,
} from "../shared/settings.ts";

import type {JsonFile} from "./json_file.ts";
import {report_change} from "./report_change.ts";

// Each feature that follows the settings adds one listener, and so does the page of
// each organization.  Node.js warns about a leak from the eleventh one on, unless it
// knows a higher limit.
const MAX_LISTENERS = 200;

const proxy_settings_schema = z.partial(
    z.pick(settings_schema, {
        proxy_mode: true,
        proxy_pac_url: true,
        proxy_rules: true,
        proxy_bypass_rules: true,
    }),
);

// Owns the user's settings.  Emits "change" after each update, so that every
// feature can follow the settings while the app runs.
export class SettingsStore extends EventEmitter<{change: [current: Settings, previous: Settings]}> {
    readonly locked_names: readonly SettingName[];
    readonly #file: JsonFile;
    readonly #managed_settings: Record<string, unknown>;
    // What the user chose.  It is kept even where the administrator overrides
    // it, so that it applies again if the administrator stops doing so.
    #user_settings: Settings;
    // Settings of a newer version of the app.  They stay in the file.
    readonly #unknown_settings: Record<string, unknown>;

    constructor(
        file: JsonFile,
        managed_settings: Record<string, unknown>,
        // What to use if there is no file.
        unsaved_settings: Record<string, unknown> = {},
    ) {
        super();
        this.setMaxListeners(MAX_LISTENERS);
        this.#file = file;
        this.#managed_settings = valid_stored_settings(managed_settings);
        this.locked_names = z.array(setting_name_schema).parse(Object.keys(this.#managed_settings));
        const stored_settings = file.read(has_valid_proxy) ?? unsaved_settings;
        this.#user_settings = settings_schema.parse({
            ...default_settings,
            ...valid_stored_settings(stored_settings),
        });
        this.#unknown_settings = Object.fromEntries(
            Object.entries(stored_settings).filter(
                ([name]) => !Object.hasOwn(default_settings, name),
            ),
        );
    }

    get current(): Settings {
        const settings = settings_schema.parse({
            ...this.#user_settings,
            ...this.#managed_settings,
        });
        // Like zulip-desktop, connect directly until the user enters an address.
        return this.is_proxy_left_to_user &&
            settings.proxy_pac_url === "" &&
            settings.proxy_rules === ""
            ? {...settings, proxy_mode: "direct"}
            : settings;
    }

    // An administrator can choose a manual proxy and leave its address to the
    // user.
    get is_proxy_left_to_user(): boolean {
        const {proxy_mode, proxy_pac_url, proxy_rules} = this.#managed_settings;
        return (
            proxy_mode === "manual" &&
            [proxy_pac_url, proxy_rules].includes(undefined) &&
            [proxy_pac_url, proxy_rules].every((address) => address === undefined || address === "")
        );
    }

    update(changes: SettingsChanges): void {
        const previous = this.current;
        const allowed_changes = Object.entries(changes).filter(
            ([name]) => !Object.hasOwn(this.#managed_settings, name),
        );
        const user_settings = settings_schema.parse({
            ...this.#user_settings,
            ...Object.fromEntries(allowed_changes),
        });
        // If this fails, the app goes on with what is in the file.
        this.#file.write({...this.#unknown_settings, ...user_settings});
        this.#user_settings = user_settings;
        report_change(this.rawListeners("change"), this.current, previous);
    }
}

// Dropping one of these would connect the user without their proxy, so the file
// counts as damaged instead.
function has_valid_proxy(stored: Record<string, unknown>): boolean {
    return proxy_settings_schema.safeParse(stored).success;
}

// Returns the settings in a file that any version of the app may have written,
// or that someone has edited by hand.  An invalid value is dropped on its own,
// so that the user keeps the other settings.
function valid_stored_settings(stored: Record<string, unknown>): Record<string, unknown> {
    const values = new Map(
        Object.entries(stored).filter(([name]) => Object.hasOwn(default_settings, name)),
    );
    const {error} = settings_schema.safeParse({
        ...default_settings,
        ...Object.fromEntries(values),
    });
    if (error) {
        for (const issue of error.issues) {
            const name = String(issue.path[0]);
            console.error(`Ignoring an invalid value for the setting ${name}.`);
            values.delete(name);
        }
    }
    return Object.fromEntries(values);
}
