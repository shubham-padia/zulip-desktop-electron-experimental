import fs from "node:fs";

import {describe_read_error, is_file_missing} from "./json_file.ts";
import {convert_legacy_settings, legacy_settings_schema} from "./legacy_settings.ts";

// Settings that the administrator of the computer has chosen.  The user cannot
// change them.
type ManagedConfiguration = {
    settings: Record<string, unknown>;
    // Whether there is a file that the app cannot use.
    is_damaged: boolean;
};

const EMPTY_CONFIGURATION: ManagedConfiguration = {settings: {}, is_damaged: false};

export function managed_configuration_path(platform: NodeJS.Platform): string {
    return platform === "win32"
        ? String.raw`C:\Program Files\Zulip-Desktop-Config\global_config.json`
        : "/etc/zulip-desktop-config/global_config.json";
}

export function read_managed_configuration(file_path: string): ManagedConfiguration {
    try {
        const configuration = legacy_settings_schema.parse(
            JSON.parse(fs.readFileSync(file_path, "utf8")),
        );
        return {settings: convert_legacy_settings(configuration), is_damaged: false};
    } catch (error) {
        if (is_file_missing(error)) {
            return EMPTY_CONFIGURATION;
        }
        console.error(`Could not read ${file_path}.`, describe_read_error(error));
        return {...EMPTY_CONFIGURATION, is_damaged: true};
    }
}
