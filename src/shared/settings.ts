import * as z from "zod/mini";

// "automatic" follows the operating system.
const theme_schema = z.enum(["automatic", "light", "dark"]);

export type Theme = z.infer<typeof theme_schema>;

export const settings_schema = z.object({
    // Null means the language of the computer.
    language: z.nullable(z.string()),
    start_at_login: z.boolean(),
    // How the app itself looks.  Each organization has its own setting.
    theme: theme_schema,
    show_organization_list: z.boolean(),
    start_hidden: z.boolean(),
    quit_on_close: z.boolean(),
    show_notifications: z.boolean(),
    play_notification_sounds: z.boolean(),
    do_not_disturb: z.boolean(),
    auto_update: z.boolean(),
    beta_updates: z.boolean(),
    // Null means the Downloads folder of the computer.
    download_directory: z.nullable(z.string()),
    ask_where_to_save_downloads: z.boolean(),
    show_badge: z.boolean(),
    // Only does something on Windows.
    flash_taskbar: z.boolean(),
    show_tray_icon: z.boolean(),
    // Does nothing on macOS, where the menu is not in the window.
    auto_hide_menu_bar: z.boolean(),
    // A file that changes how organizations look.
    custom_css_path: z.nullable(z.string()),
    check_spelling: z.boolean(),
    // Null means the languages of the computer.  macOS ignores this, and
    // detects the language.
    spelling_languages: z.nullable(z.array(z.string())),
    proxy_mode: z.enum(["direct", "system", "manual"]),
    // These three only apply to the "manual" mode, in the formats that
    // https://www.electronjs.org/docs/latest/api/structures/proxy-config
    // describes.  The rules do nothing if there is a PAC script.
    proxy_pac_url: z.string(),
    proxy_rules: z.string(),
    proxy_bypass_rules: z.string(),
});

export const settings_changes_schema = z.partial(settings_schema);

export const setting_name_schema = z.keyof(settings_schema);

export type Settings = z.infer<typeof settings_schema>;

export type SettingsChanges = z.infer<typeof settings_changes_schema>;

export type SettingName = z.infer<typeof setting_name_schema>;

export const default_settings: Settings = {
    language: null,
    start_at_login: false,
    theme: "automatic",
    show_organization_list: true,
    start_hidden: false,
    quit_on_close: false,
    show_notifications: true,
    play_notification_sounds: true,
    do_not_disturb: false,
    auto_update: true,
    beta_updates: false,
    download_directory: null,
    ask_where_to_save_downloads: false,
    show_badge: true,
    flash_taskbar: true,
    show_tray_icon: true,
    auto_hide_menu_bar: false,
    custom_css_path: null,
    check_spelling: true,
    spelling_languages: null,
    proxy_mode: "direct",
    proxy_pac_url: "",
    proxy_rules: "",
    proxy_bypass_rules: "",
};

// Do Not Disturb does not change the other settings, so there is nothing to
// restore when it ends.
export function may_notify(settings: Settings): boolean {
    return settings.show_notifications && !settings.do_not_disturb;
}

export function may_play_notification_sounds(settings: Settings): boolean {
    return settings.play_notification_sounds && !settings.do_not_disturb;
}
