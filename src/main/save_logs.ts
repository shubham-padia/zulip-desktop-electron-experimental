import fs from "node:fs";
import path from "node:path";

import {shell} from "electron/common";
import {app} from "electron/main";

import {$t} from "../shared/i18n.ts";
import type {Settings} from "../shared/settings.ts";

import * as download_path from "./download_path.ts";
import * as downloads from "./downloads.ts";
import type {SettingsStore} from "./settings_store.ts";
import {show_system_notification} from "./system_notifications.ts";
import {make_zip} from "./zip.ts";

// Saves everything that helps to find a problem in one file, which the user can
// look at before sending it to anyone.  Returns its path, or null on failure.
export function save_logs(logs_directory: string, settings: SettingsStore): string | null {
    try {
        const log_names = fs.readdirSync(logs_directory);
        const zip = make_zip([
            {name: "about.txt", content: Buffer.from(describe_app())},
            {
                name: "settings.json",
                content: Buffer.from(JSON.stringify(remove_proxy(settings.current), null, 4)),
            },
            ...log_names.map((name) => ({
                name,
                content: fs.readFileSync(path.join(logs_directory, name)),
            })),
        ]);
        const date = new Date().toISOString().slice(0, "2000-01-01".length);
        const file_path = download_path.choose_download_path(
            downloads.get_download_directory(settings),
            `Zulip-logs-${date}.zip`,
            fs.existsSync,
        );
        fs.writeFileSync(file_path, zip, {flag: "wx"});
        return file_path;
    } catch (error) {
        console.error("Could not save the logs.", error);
        return null;
    }
}

// For the menu, which has no place for the result.
export function save_and_show_logs(logs_directory: string, settings: SettingsStore): void {
    const file_path = save_logs(logs_directory, settings);
    if (file_path === null) {
        show_system_notification({
            title: $t({defaultMessage: "Couldn't save the logs."}),
            body: $t({defaultMessage: "Check that your disk isn't full."}),
        });
    } else {
        shell.showItemInFolder(file_path);
    }
}

function describe_app(): string {
    const {electron, chrome} = process.versions;
    return [
        `Zulip ${app.getVersion()}`,
        `Electron ${electron}`,
        `Chromium ${chrome}`,
        `${process.platform} ${process.getSystemVersion()} (${process.arch})`,
        "",
    ].join("\n");
}

// These can name computers in the network of a company, or have a password.
function remove_proxy(settings: Settings): Partial<Settings> {
    const {
        proxy_pac_url: _pac_url,
        proxy_rules: _rules,
        proxy_bypass_rules: _bypass_rules,
        ...others
    } = settings;
    return others;
}
