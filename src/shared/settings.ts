import * as z from "zod/mini";

export const settings_schema = z.object({
    start_hidden: z.boolean(),
    quit_on_close: z.boolean(),
});

export type Settings = z.infer<typeof settings_schema>;

export const default_settings: Settings = {
    start_hidden: false,
    quit_on_close: false,
};
