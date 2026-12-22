import * as z from "zod/mini";

import type {Settings} from "../shared/settings.ts";

// zulip-desktop checks these types too.  Ignoring a value could make the app go
// around a proxy, or turn updates on.
export const legacy_settings_schema = z.partial(
    z.looseObject({
        appLanguage: z.nullable(z.string()),
        autoHideMenubar: z.boolean(),
        autoUpdate: z.boolean(),
        badgeOption: z.boolean(),
        betaUpdate: z.boolean(),
        customCSS: z.nullable(z.union([z.string(), z.literal(false)])),
        dnd: z.boolean(),
        downloadsPath: z.string(),
        enableSpellchecker: z.boolean(),
        flashTaskbarOnMessage: z.boolean(),
        promptDownload: z.boolean(),
        proxyBypass: z.string(),
        proxyPAC: z.string(),
        proxyRules: z.string(),
        quitOnClose: z.boolean(),
        showNotification: z.boolean(),
        showSidebar: z.boolean(),
        silent: z.boolean(),
        spellcheckerLanguages: z.nullable(z.array(z.string())),
        startAtLogin: z.boolean(),
        startMinimized: z.boolean(),
        trayIcon: z.boolean(),
        useManualProxy: z.boolean(),
        useProxy: z.boolean(),
        useSystemProxy: z.boolean(),
    }),
);

// zulip-desktop used other names for its settings.  They are still in the
// configuration files that administrators deploy.
const NEW_NAMES: ReadonlyMap<string, keyof Settings> = new Map([
    ["autoHideMenubar", "auto_hide_menu_bar"],
    ["badgeOption", "show_badge"],
    ["dnd", "do_not_disturb"],
    ["downloadsPath", "download_directory"],
    ["promptDownload", "ask_where_to_save_downloads"],
    ["quitOnClose", "quit_on_close"],
    ["showNotification", "show_notifications"],
    ["startMinimized", "start_hidden"],
    ["autoUpdate", "auto_update"],
    ["betaUpdate", "beta_updates"],
    ["trayIcon", "show_tray_icon"],
]);

export function convert_legacy_settings(
    legacy_settings: Record<string, unknown>,
): Record<string, unknown> {
    // While Do Not Disturb was on, zulip-desktop turned other settings off, and
    // kept what the user had chosen here.
    const settings_before_dnd =
        legacy_settings["dnd"] === true &&
        typeof legacy_settings["dndPreviousSettings"] === "object"
            ? legacy_settings["dndPreviousSettings"]
            : {};
    const user_settings: Record<string, unknown> = {...legacy_settings, ...settings_before_dnd};
    const settings: Record<string, unknown> = {};
    if (typeof user_settings["silent"] === "boolean") {
        settings["play_notification_sounds"] = !user_settings["silent"];
    }
    for (const [name, value] of Object.entries(user_settings)) {
        const new_name = NEW_NAMES.get(name);
        if (new_name !== undefined) {
            settings[new_name] = value;
        }
    }
    return settings;
}
