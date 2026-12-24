import fs from "node:fs/promises";

import type {MessageBoxOptions, WebContents} from "electron/main";

import {$t} from "../shared/i18n.ts";

import * as json_file from "./json_file.ts";
import * as message_dialog from "./message_dialog.ts";
import type {SettingsStore} from "./settings_store.ts";

// Changes how a page looks with the CSS file that the user chose.  Returns a
// function that reads the file again.
export function apply_custom_css(
    contents: WebContents,
    settings: SettingsStore,
    report_missing_file: () => void,
): () => void {
    let inserted_css_key: string | null = null;
    let last_change = Promise.resolve();

    async function insert_css(): Promise<void> {
        const {custom_css_path} = settings.current;
        if (custom_css_path === null) {
            return;
        }
        let css: string;
        try {
            css = await fs.readFile(custom_css_path, "utf8");
        } catch (error) {
            console.error(`Could not use the custom CSS in ${custom_css_path}.`, error);
            if (json_file.is_file_missing(error)) {
                report_missing_file();
            }
            return;
        }
        try {
            inserted_css_key = await contents.insertCSS(css);
        } catch {
            // The page has changed, and the next one gets the CSS when it is ready.
        }
    }

    async function replace_css(): Promise<void> {
        if (contents.isDestroyed()) {
            return;
        }
        if (inserted_css_key !== null) {
            const css_key = inserted_css_key;
            inserted_css_key = null;
            try {
                await contents.removeInsertedCSS(css_key);
            } catch {
                // It is already gone if the page has changed.
            }
        }
        await insert_css();
    }

    // Finishes one change before the next, so that the last choice wins and
    // nothing of the others stays.
    function queue_change(): void {
        const previous_change = last_change;
        last_change = (async () => {
            await previous_change;
            await replace_css();
        })();
    }

    // A new page has none of the CSS of the last one.  In a new process, the old
    // key can belong to CSS of the preload script.
    contents.on("did-navigate", () => {
        inserted_css_key = null;
    });
    contents.on("dom-ready", queue_change);
    function follow_setting(
        current: {custom_css_path: string | null},
        previous: {custom_css_path: string | null},
    ): void {
        if (current.custom_css_path !== previous.custom_css_path) {
            queue_change();
        }
    }
    settings.on("change", follow_setting);
    contents.once("destroyed", () => {
        settings.off("change", follow_setting);
    });
    return queue_change;
}

type Pages = {
    on: (event: "custom_css_missing", listener: () => void) => unknown;
    update_custom_css: () => void;
};

// Removes the setting of a file that is gone and tells the user, because nothing
// else would explain why the organizations look different.
export function handle_missing_css(
    pages: Pages,
    settings: SettingsStore,
    window: Parameters<typeof message_dialog.wait_for_focus>[0],
    show_dialog: (options: MessageBoxOptions) => Promise<unknown>,
): void {
    async function stop_using_file(css_path: string): Promise<void> {
        try {
            settings.update({custom_css_path: null});
        } catch (error) {
            console.error("Could not stop using the custom CSS.", error);
            return;
        }
        await show_dialog({
            type: "warning",
            message: $t({defaultMessage: "Custom CSS file not found."}),
            detail: $t(
                {defaultMessage: "Zulip stopped using {path}."},
                {path: message_dialog.isolate_in_dialog(css_path)},
            ),
            buttons: [$t({defaultMessage: "OK"})],
        });
    }

    async function check_again(): Promise<void> {
        const {custom_css_path} = settings.current;
        if (custom_css_path === null) {
            return;
        }
        const is_still_missing = await is_missing(custom_css_path);
        if (settings.current.custom_css_path !== custom_css_path) {
            // Another page reported the same file, or the user chose a new one.
            return;
        }
        if (is_still_missing) {
            if (!settings.locked_names.includes("custom_css_path")) {
                await stop_using_file(custom_css_path);
            }
        } else {
            pages.update_custom_css();
        }
    }

    // The page of every organization reports the same file.
    let is_waiting = false;
    pages.on("custom_css_missing", () => {
        if (is_waiting) {
            return;
        }
        is_waiting = true;
        void (async () => {
            // Until the user is there, the disk with the file may still connect,
            // and the app may quit before anyone could read the dialog.
            await message_dialog.wait_for_focus(window);
            is_waiting = false;
            await check_again();
        })();
    });
}

async function is_missing(file_path: string): Promise<boolean> {
    try {
        await fs.access(file_path);
        return false;
    } catch (error) {
        return json_file.is_file_missing(error);
    }
}
