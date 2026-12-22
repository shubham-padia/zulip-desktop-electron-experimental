import * as z from "zod/mini";

export const settings_schema = z.object({
    start_hidden: z.boolean(),
    quit_on_close: z.boolean(),
});

export const settings_changes_schema = z.partial(settings_schema);

export const setting_name_schema = z.keyof(settings_schema);

export type Settings = z.infer<typeof settings_schema>;

export type SettingsChanges = z.infer<typeof settings_changes_schema>;

export type SettingName = z.infer<typeof setting_name_schema>;

export const default_settings: Settings = {
    start_hidden: false,
    quit_on_close: false,
};
