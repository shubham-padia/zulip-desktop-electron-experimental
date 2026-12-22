import {EventEmitter} from "node:events";

import {type Settings, default_settings, settings_schema} from "../shared/settings.ts";

import type {JsonFile} from "./json_file.ts";

// Owns the user's settings.  Emits "change" after each update, so that every
// feature can follow the settings while the app runs.
export class SettingsStore extends EventEmitter<{change: [current: Settings, previous: Settings]}> {
    readonly #file: JsonFile;
    #current: Settings;
    // Settings of a newer version of the app.  They stay in the file.
    readonly #unknown_settings: Record<string, unknown>;

    constructor(file: JsonFile) {
        super();
        this.#file = file;
        const stored_settings = file.read() ?? {};
        this.#current = settings_schema.parse({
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
        return this.#current;
    }

    update(changes: Partial<Settings>): void {
        const previous = this.#current;
        const current = settings_schema.parse({...previous, ...changes});
        // If this fails, the app goes on with what is in the file.
        this.#file.write({...this.#unknown_settings, ...current});
        this.#current = current;
        this.emit("change", this.#current, previous);
    }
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
