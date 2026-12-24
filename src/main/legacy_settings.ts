import {isDeepStrictEqual} from "node:util";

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
    ["appLanguage", "language"],
    ["autoHideMenubar", "auto_hide_menu_bar"],
    ["badgeOption", "show_badge"],
    ["customCSS", "custom_css_path"],
    ["dnd", "do_not_disturb"],
    ["downloadsPath", "download_directory"],
    ["enableSpellchecker", "check_spelling"],
    ["flashTaskbarOnMessage", "flash_taskbar"],
    ["promptDownload", "ask_where_to_save_downloads"],
    ["proxyBypass", "proxy_bypass_rules"],
    ["proxyPAC", "proxy_pac_url"],
    ["proxyRules", "proxy_rules"],
    ["quitOnClose", "quit_on_close"],
    ["showNotification", "show_notifications"],
    ["showSidebar", "show_organization_list"],
    ["spellcheckerLanguages", "spelling_languages"],
    ["startAtLogin", "start_at_login"],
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
    const language = user_settings["appLanguage"];
    if (typeof language === "string") {
        user_settings["appLanguage"] = language === "no" ? "nb" : language.replace("_", "-");
    }
    if (user_settings["customCSS"] === false || user_settings["customCSS"] === "") {
        user_settings["customCSS"] = null;
    }
    for (const name of ["proxyPAC", "proxyRules", "proxyBypass"]) {
        const text = user_settings[name];
        if (typeof text === "string") {
            user_settings[name] = text.trim();
        }
    }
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
    const proxy_mode = convert_proxy_mode(user_settings);
    return proxy_mode === undefined ? settings : {...settings, proxy_mode};
}

// Converts the settings that zulip-desktop saved for a user.  It wrote some
// defaults into the file, and those do not say what the user wants.
export function convert_legacy_user_settings(
    legacy_settings: Record<string, unknown>,
): Record<string, unknown> {
    // Version 4.0.0 saved null for a setting without a value.
    const chosen_settings = Object.fromEntries(
        Object.entries(legacy_settings).filter(([_name, value]) => value !== null),
    );
    if (isDeepStrictEqual(chosen_settings["spellcheckerLanguages"], ["en-US"])) {
        delete chosen_settings["spellcheckerLanguages"];
    }
    if (chosen_settings["appLanguage"] === "en") {
        delete chosen_settings["appLanguage"];
    }
    const settings = convert_legacy_settings(chosen_settings);
    return settings["proxy_mode"] === "manual" && is_proxy_unused(chosen_settings)
        ? {...settings, proxy_mode: "direct"}
        : settings;
}

// zulip-desktop connects directly if a manual proxy has no address, or one for
// its script that Chromium does not understand.  Its switch for a manual proxy
// saves at once, before the user has filled in an address.
function is_proxy_unused({
    proxyPAC: pac_url = "",
    proxyRules: rules = "",
}: Record<string, unknown>): boolean {
    if (typeof pac_url !== "string" || typeof rules !== "string") {
        return false;
    }
    return pac_url === ""
        ? rules.trim() === ""
        : // Chromium does not look at the rules then.
          !URL.canParse(pac_url);
}

function convert_proxy_mode(legacy_settings: Record<string, unknown>): string | undefined {
    const {
        useSystemProxy: use_system_proxy,
        useManualProxy: use_manual_proxy,
        // Older versions had this instead of the other two.
        useProxy: use_proxy,
    } = legacy_settings;
    if (use_system_proxy === true) {
        return "system";
    }
    if (use_manual_proxy === true || use_proxy === true) {
        return "manual";
    }
    const is_configured = [use_system_proxy, use_manual_proxy, use_proxy].includes(false);
    return is_configured ? "direct" : undefined;
}
