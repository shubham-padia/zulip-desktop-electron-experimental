import {type BrowserWindow, app, dialog} from "electron/main";

import {$t} from "../shared/i18n.ts";

import * as message_dialog from "./message_dialog.ts";
import {restart_app} from "./restart_app.ts";
import type {SettingsStore} from "./settings_store.ts";
import {do_not_start_at_login} from "./start_at_login.ts";
import type {Updater} from "./updater.ts";
import * as user_data_reset from "./user_data_reset.ts";
import * as window_switches from "./window_switches.ts";

export async function confirm_reset(
    window: BrowserWindow,
    {is_managed}: {is_managed: boolean},
): Promise<boolean> {
    const answer = await message_dialog.ask_user(
        async (options) => dialog.showMessageBox(window, options),
        {
            type: "warning",
            message: $t({defaultMessage: "Reset the app?"}),
            detail: is_managed
                ? $t({
                      defaultMessage:
                          "This logs you out of every organization and removes all app settings from this computer. You can't undo it. Your administrator's organizations and settings will come back.",
                  })
                : $t({
                      defaultMessage:
                          "This logs you out of every organization and removes all app settings from this computer. You can't undo it.",
                  }),
            buttons: [$t({defaultMessage: "Reset app"}), $t({defaultMessage: "Cancel"})],
            default_button: 1,
        },
    );
    return answer === 0;
}

// Restarts the app as if it had just been installed.  This deletes every login
// and draft on this computer, so ask the user first.  Throws if the app may not
// write to its folder.
export function reset_app(settings: SettingsStore, updater: Updater | undefined): void {
    user_data_reset.request_user_data_reset(app.getPath("userData"));
    void restart_after_reset(settings, updater);
}

async function restart_after_reset(
    settings: SettingsStore,
    updater: Updater | undefined,
): Promise<void> {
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
        arguments_: window_switches.add_shown_switch(process.argv.slice(1)),
    });
}
