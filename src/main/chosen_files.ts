import fs from "node:fs/promises";

import {app} from "electron/main";

import type {ChosenFiles} from "../shared/shell_ipc.ts";

import * as folder_test from "./folder_test.ts";
import type {SettingsStore} from "./settings_store.ts";

// The user can delete or move these at any time, or disconnect the disk.  A
// network disk can take long to answer, so nothing else waits for this.
export async function check_chosen_files({
    current: {download_directory, custom_css_path},
}: SettingsStore): Promise<ChosenFiles> {
    const [can_save_downloads, can_read_custom_css] = await Promise.all([
        download_directory === null ||
            does_succeed(async () => write_test_file(download_directory)),
        custom_css_path === null || does_succeed(async () => fs.readFile(custom_css_path)),
    ]);
    return {
        system_download_directory: app.getPath("downloads"),
        can_save_downloads,
        can_read_custom_css,
    };
}

async function does_succeed(action: () => Promise<unknown>): Promise<boolean> {
    try {
        await action();
        return true;
    } catch {
        return false;
    }
}

async function write_test_file(directory: string): Promise<void> {
    const test_path = folder_test.get_folder_test_path(directory);
    await fs.writeFile(test_path, "", {flag: "wx"});
    await fs.rm(test_path, {force: true});
}
