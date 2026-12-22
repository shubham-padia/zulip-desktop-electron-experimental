import fs from "node:fs";
import path from "node:path";

import {app, autoUpdater as squirrel} from "electron/main";
import {autoUpdater} from "electron-updater";

import {JsonFile} from "./json_file.ts";
import type {OrganizationPages} from "./organization_pages.ts";
import type {SettingsStore} from "./settings_store.ts";
import {show_system_notification} from "./system_notifications.ts";
import {UpdateHistory} from "./update_history.ts";
import {UpdateMessages} from "./update_messages.ts";
import {make_update_source} from "./update_source.ts";
import {Updater} from "./updater.ts";

// Returns undefined if this copy of the app does not know where its updates
// come from, such as a build from source.
export function start_updates({
    pages,
    settings,
    state_directory,
}: {
    pages: OrganizationPages;
    settings: SettingsStore;
    state_directory: string;
}): Updater | undefined {
    if (!fs.existsSync(path.join(process.resourcesPath, "app-update.yml"))) {
        return undefined;
    }
    const source = make_update_source({
        auto_updater: autoUpdater,
        squirrel,
        pages,
        platform: process.platform,
        environment: process.env,
        executable_path: process.execPath,
    });
    const history = new UpdateHistory(new JsonFile(path.join(state_directory, "update.json")));
    const updater = new Updater(source, settings, history);
    app.on("will-quit", () => {
        updater.record_quit();
    });
    new UpdateMessages({
        updater,
        settings,
        history,
        show_notification: show_system_notification,
    });
    return updater;
}
