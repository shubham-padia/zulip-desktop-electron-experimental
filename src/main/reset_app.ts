import {app} from "electron/main";

import {restart_app} from "./restart_app.ts";
import type {SettingsStore} from "./settings_store.ts";
import {do_not_start_at_login} from "./start_at_login.ts";
import type {Updater} from "./updater.ts";
import {request_user_data_reset} from "./user_data_reset.ts";
import {with_shown_window} from "./window_switches.ts";

// Restarts the app as if it had just been installed.  This deletes every login
// and draft on this computer, so the shell must ask the user first.  Throws if
// the app may not write to its folder.
export function reset_app(settings: SettingsStore, updater: Updater | undefined): void {
    request_user_data_reset(app.getPath("userData"));
    void restart(settings, updater);
}

async function restart(settings: SettingsStore, updater: Updater | undefined): Promise<void> {
    // This is the only setting that also exists outside the app's own files.
    // It does not save the setting, because that may be what is broken.
    if (!settings.locked_names.includes("start_at_login")) {
        await do_not_start_at_login();
    }
    await restart_this_app(updater);
}

// Call this for a user who is looking at the app.
export async function restart_this_app(updater: Updater | undefined): Promise<void> {
    await restart_app({
        app,
        updater,
        program: {environment: process.env, executable_path: process.execPath},
        arguments_: with_shown_window(process.argv.slice(1)),
    });
}
