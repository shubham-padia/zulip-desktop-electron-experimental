import * as z from "zod/mini";

import {
    type SettingName,
    type Settings,
    type SettingsChanges,
    settings_changes_schema,
} from "./settings.ts";

// Everything that the shell displays.  The main process sends all of it again
// after each change, so that the shell never has to keep its own copy in step.
export type ShellState = {
    settings: Settings;
    // The settings that the user cannot change.
    locked_settings: readonly SettingName[];
};

// What the shell can ask of the main process.
export type ShellRequests = {
    get_state: {params: undefined; result: ShellState};
    update_settings: {params: SettingsChanges; result: undefined};
};

export type ShellRequestName = keyof ShellRequests;

export const shell_request_schemas: {
    [Name in ShellRequestName]: z.ZodMiniType<ShellRequests[Name]["params"]>;
} = {
    get_state: z.undefined(),
    update_settings: settings_changes_schema,
};

export function shell_request_channel(name: ShellRequestName): string {
    return `shell-request:${name}`;
}

export const SHELL_STATE_CHANNEL = "shell-state";

// The type of window.desktop_app in the shell.
export type DesktopApp = {
    [Name in ShellRequestName]: ShellRequests[Name]["params"] extends undefined
        ? () => Promise<ShellRequests[Name]["result"]>
        : (params: ShellRequests[Name]["params"]) => Promise<ShellRequests[Name]["result"]>;
} & {
    on_state: (listener: (state: ShellState) => void) => void;
};
