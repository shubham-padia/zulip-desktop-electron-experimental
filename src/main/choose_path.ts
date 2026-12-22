import {type BrowserWindow, type OpenDialogOptions, dialog} from "electron/main";

import {$t} from "../shared/i18n.ts";

// These return null if the user closes the dialog without choosing.

export async function choose_download_directory(window: BrowserWindow): Promise<string | null> {
    return choose_path(window, {
        title: $t({defaultMessage: "Select download location"}),
        properties: ["openDirectory", "createDirectory"],
    });
}

export async function choose_custom_css(window: BrowserWindow): Promise<string | null> {
    return choose_path(window, {
        title: $t({defaultMessage: "Select file"}),
        properties: ["openFile"],
        filters: [{name: $t({defaultMessage: "CSS file"}), extensions: ["css"]}],
    });
}

async function choose_path(
    window: BrowserWindow,
    options: OpenDialogOptions,
): Promise<string | null> {
    const {canceled: is_canceled, filePaths: file_paths} = await dialog.showOpenDialog(
        window,
        options,
    );
    return is_canceled ? null : (file_paths[0] ?? null);
}
