import fs from "node:fs";
import path from "node:path";

import {type BrowserWindow, app, dialog, autoUpdater as squirrel} from "electron/main";
import {autoUpdater} from "electron-updater";

import {open_in_browser} from "./external_browser.ts";
import {get_free_space} from "./free_space.ts";
import {JsonFile} from "./json_file.ts";
import * as message_dialog from "./message_dialog.ts";
import type {OrganizationPages} from "./organization_pages.ts";
import type {SettingsStore} from "./settings_store.ts";
import {follow_renamed_app_image} from "./start_at_login.ts";
import {show_system_notification} from "./system_notifications.ts";
import {UpdateHistory} from "./update_history.ts";
import {UpdateMessages} from "./update_messages.ts";
import {make_update_source} from "./update_source.ts";
import {Updater} from "./updater.ts";

// Returns undefined if this copy of the app does not know where its updates
// come from, such as a build from source.
export function start_updates({
    window,
    pages,
    settings,
    state_directory,
}: {
    window: BrowserWindow;
    pages: OrganizationPages;
    settings: SettingsStore;
    state_directory: string;
}): {updater: Updater; messages: UpdateMessages} | undefined {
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
        get_free_space,
    });
    autoUpdater.on("appimage-filename-updated", (app_image_path) => {
        follow_renamed_app_image(settings, app_image_path);
    });
    const history = new UpdateHistory(new JsonFile(path.join(state_directory, "update.json")));
    const updater = new Updater(source, settings, history);
    app.on("will-quit", () => {
        updater.prepare_quit();
    });
    const messages = new UpdateMessages({
        updater,
        settings,
        history,
        app_version: app.getVersion(),
        show_notification: show_system_notification,
        show_dialog: message_dialog.make_message_dialog(window, dialog),
        open_link: open_in_browser,
        wait_for_user: async () => message_dialog.wait_for_focus(window),
    });
    return {updater, messages};
}
