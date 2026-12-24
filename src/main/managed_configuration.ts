import fs from "node:fs";

import * as z from "zod/mini";

import {describe_read_error, is_file_missing} from "./json_file.ts";
import {convert_legacy_settings, legacy_settings_schema} from "./legacy_settings.ts";

// What the administrator of the computer has chosen.  The user cannot change
// the settings, or remove the organizations.
type ManagedConfiguration = {
    settings: Record<string, unknown>;
    organization_addresses: string[];
    // Whether there is a file that the app cannot use.
    is_damaged: boolean;
};

const EMPTY_CONFIGURATION: ManagedConfiguration = {
    settings: {},
    organization_addresses: [],
    is_damaged: false,
};

// The file may have named a proxy that the user must not go around, or turned
// updates off.  A manual proxy without an address blocks all traffic.
const DAMAGED_CONFIGURATION: ManagedConfiguration = {
    settings: {proxy_mode: "manual", proxy_pac_url: "", proxy_rules: "", auto_update: false},
    organization_addresses: [],
    is_damaged: true,
};

const BYTE_ORDER_MARK = "\u{FEFF}";

const file_schema = z.extend(legacy_settings_schema, {
    presetOrganizations: z.optional(z.array(z.string())),
});

function complete_proxy(settings: Record<string, unknown>): Record<string, unknown> {
    const {proxy_mode, proxy_pac_url, proxy_rules} = settings;
    if (proxy_mode !== "manual") {
        return settings;
    }
    if (proxy_pac_url === "" && proxy_rules === "") {
        // zulip-desktop connects directly then.
        return {...settings, proxy_mode: "direct"};
    }
    const has_address = [proxy_pac_url, proxy_rules].some(
        (address) => address !== undefined && address !== "",
    );
    // Without this, the user's own script or exceptions would lead around the
    // proxy of the administrator.
    return has_address
        ? {proxy_pac_url: "", proxy_rules: "", proxy_bypass_rules: "", ...settings}
        : settings;
}

export function get_managed_configuration_path(platform: NodeJS.Platform): string {
    return platform === "win32"
        ? String.raw`C:\Program Files\Zulip-Desktop-Config\global_config.json`
        : "/etc/zulip-desktop-config/global_config.json";
}

export function read_managed_configuration(file_path: string): ManagedConfiguration {
    try {
        // Administrators deploy the same file for zulip-desktop.  Some editors
        // on Windows put a byte order mark at the start.
        const content = fs.readFileSync(file_path, "utf8").replace(BYTE_ORDER_MARK, "");
        const {presetOrganizations: addresses = [], ...legacy_settings} = file_schema.parse(
            JSON.parse(content),
        );
        return {
            settings: complete_proxy(convert_legacy_settings(legacy_settings)),
            organization_addresses: addresses,
            is_damaged: false,
        };
    } catch (error) {
        if (is_file_missing(error)) {
            return EMPTY_CONFIGURATION;
        }
        console.error(`Could not read ${file_path}.`, describe_read_error(error));
        return DAMAGED_CONFIGURATION;
    }
}
