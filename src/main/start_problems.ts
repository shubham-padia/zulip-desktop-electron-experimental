import {type BrowserWindow, dialog} from "electron/main";

import {$t, isolate} from "../shared/i18n.ts";

type StartProblem = {message: string; detail: string};

// Tells the user about these one after the other, when the window opens.  Each
// function runs just before its dialog appears.
export function show_start_problems(window: BrowserWindow, problems: (() => StartProblem)[]): void {
    window.once("show", () => {
        void (async () => {
            for (const problem of problems) {
                await dialog.showMessageBox(window, {type: "warning", ...problem()});
            }
        })();
    });
}

export function managed_configuration_problem(): StartProblem {
    return {
        message: $t({defaultMessage: "Error loading global_config"}),
        detail: $t({
            defaultMessage:
                "We encountered an error while reading global_config.json, please make sure the file contains valid JSON and valid values. Zulip won't connect to any server until this is fixed.",
        }),
    };
}

// Otherwise, each start would tell the user about it again.
export function replace_damaged_file(save: () => void): void {
    try {
        save();
    } catch (error) {
        console.error("Could not replace a damaged file.", error);
    }
}

export function damaged_settings_problem(
    damage: "restored" | "lost",
    directory: string,
): StartProblem {
    if (damage === "restored") {
        // Somebody may have changed the file by hand since the app saved it.
        return {
            message: $t({defaultMessage: "Check your settings"}),
            detail: $t(
                {
                    defaultMessage:
                        "Your settings are damaged, so Zulip uses the last ones that it saved. Check them, above all the proxy. The damaged settings are still in {directory}.",
                },
                {directory: isolate(directory)},
            ),
        };
    }
    return {
        message: $t({defaultMessage: "Some of your settings are lost"}),
        detail: $t(
            {
                defaultMessage:
                    "Your settings are damaged, so Zulip uses the default for those that it can't read. Check them, above all the proxy. The damaged settings are still in {directory}.",
            },
            {directory: isolate(directory)},
        ),
    };
}

export function lost_list_problem(directory: string): StartProblem {
    return {
        message: $t({defaultMessage: "Some of your organizations are missing"}),
        detail: $t(
            {
                defaultMessage:
                    "The list of your organizations is damaged. You may have to add your previous organizations again. The damaged list is still in {directory}.",
            },
            {directory: isolate(directory)},
        ),
    };
}

export function import_problem(zulip_desktop_directory: string): StartProblem {
    return {
        message: $t({defaultMessage: "Some of your organizations are missing"}),
        detail: $t(
            {
                defaultMessage:
                    "Zulip couldn't import everything from its previous version. You can add the missing organizations again. The old list is still in {directory}.",
            },
            {directory: isolate(zulip_desktop_directory)},
        ),
    };
}
