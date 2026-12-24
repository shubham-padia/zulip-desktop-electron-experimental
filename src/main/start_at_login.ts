import fs from "node:fs/promises";
import path from "node:path";

import {app} from "electron/main";

import * as autostart_entry from "./autostart_entry.ts";
import type {SettingsStore} from "./settings_store.ts";

// Starts the app when the user logs in to the computer, if they want that.
export function start_at_login(settings: SettingsStore): void {
    // A development build would start without the code that it runs.
    if (!app.isPackaged) {
        return;
    }
    // People can also turn this off in the settings of their computer.  Leave it
    // as it is there, unless the administrator has decided.
    if (settings.locked_names.includes("start_at_login")) {
        void set_start_at_login(settings.current.start_at_login);
    } else if (settings.current.start_at_login && process.platform === "linux") {
        void change_start_at_login(() => {
            autostart_entry.update_autostart_entry(get_autostart_file_path(), get_this_program());
        });
    }
    settings.on("change", (current, previous) => {
        if (current.start_at_login !== previous.start_at_login) {
            void set_start_at_login(current.start_at_login);
        }
    });
}

export async function do_not_start_at_login(): Promise<void> {
    if (app.isPackaged) {
        await set_start_at_login(false);
    }
}

// Call this while an update gives the file of the AppImage a new name.  If it
// happens as the app quits, nothing starts the app afterwards, so the next login
// needs the new name.
export function follow_renamed_app_image(settings: SettingsStore, app_image_path: string): void {
    if (!settings.current.start_at_login) {
        return;
    }
    const {environment, executable_path} = get_this_program();
    try {
        autostart_entry.update_autostart_entry(get_autostart_file_path(), {
            environment: {...environment, APPIMAGE: app_image_path},
            executable_path,
        });
    } catch (error) {
        // This must not stop the update.
        console.error("Could not change what starts at login.", error);
    }
}

let last_change = Promise.resolve();

async function set_start_at_login(is_enabled: boolean): Promise<void> {
    await change_start_at_login(async () => {
        if (process.platform !== "linux") {
            app.setLoginItemSettings({openAtLogin: is_enabled});
        } else if (is_enabled) {
            await autostart_entry.write_autostart_entry(
                get_autostart_file_path(),
                get_this_program(),
            );
        } else {
            await fs.rm(get_autostart_file_path(), {force: true});
        }
    });
}

// Makes one change at a time, so that the last choice wins.
async function change_start_at_login(change: () => void | Promise<void>): Promise<void> {
    const previous_change = last_change;
    last_change = (async () => {
        await previous_change;
        try {
            await change();
        } catch (error) {
            console.error("Could not change whether the app starts at login.", error);
        }
    })();
    await last_change;
}

// zulip-desktop used the same name, so the app takes over its file.  It is the name
// of the program, in lower case.
function get_autostart_file_path(): string {
    return path.join(app.getPath("appData"), "autostart", "zulip.desktop");
}

function get_this_program(): {environment: NodeJS.ProcessEnv; executable_path: string} {
    return {environment: process.env, executable_path: process.execPath};
}
