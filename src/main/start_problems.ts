import {type BrowserWindow, dialog} from "electron/main";

import {$t} from "../shared/i18n.ts";
import {DOWNLOAD_URL} from "../shared/update.ts";

import type {JsonFile} from "./json_file.ts";
import * as message_dialog from "./message_dialog.ts";
import type {OrganizationStore} from "./organization_store.ts";
import type {SandboxReport} from "./sandbox_report.ts";
import type {SettingsStore} from "./settings_store.ts";
import * as zulip_desktop_import from "./zulip_desktop_import.ts";

type StartProblem = {message: string; detail: string};

// What the app found out while it read its files.
type StartResults = {
    is_managed_configuration_damaged: boolean;
    settings: SettingsStore;
    settings_damage: JsonFile["damage"];
    // Whether the settings of zulip-desktop could not be imported.
    are_old_settings_damaged: boolean;
    organizations: OrganizationStore;
    // Whether some organizations of zulip-desktop could not be imported.
    is_something_missing: boolean;
    import_file: JsonFile;
    // Whether the system does not let this AppImage use the sandbox of Chromium.
    is_sandbox_missing: boolean;
    sandbox_report: SandboxReport;
    state_directory: string;
    zulip_desktop_directory: string;
};

// Tells the user what went wrong at the start, one after the other, when the
// window opens.
export function show_start_problems(window: BrowserWindow, start_results: StartResults): void {
    const problems = find_start_problems(start_results);
    window.once("show", () => {
        void (async () => {
            for (const problem of problems) {
                await dialog.showMessageBox(window, {type: "warning", ...problem()});
            }
        })();
    });
}

// The user may never open the window during this run. So each function runs just
// before its dialog appears, and only then makes sure that the next start does not
// tell the user again.
function find_start_problems({
    is_managed_configuration_damaged,
    settings,
    settings_damage,
    are_old_settings_damaged,
    organizations,
    is_something_missing,
    import_file,
    is_sandbox_missing,
    sandbox_report,
    state_directory,
    zulip_desktop_directory,
}: StartResults): (() => StartProblem)[] {
    const problems: (() => StartProblem)[] = [];
    if (is_managed_configuration_damaged) {
        problems.push(get_managed_configuration_problem);
    }
    if (settings_damage !== "none") {
        problems.push(() => {
            replace_damaged_file(() => {
                settings.update({});
            });
            return get_damaged_settings_problem(settings_damage, state_directory);
        });
    }
    if (are_old_settings_damaged) {
        problems.push(() => {
            replace_damaged_file(() => {
                settings.update({});
            });
            return get_damaged_settings_problem("lost", zulip_desktop_directory);
        });
    }
    if (organizations.is_incomplete) {
        problems.push(() => {
            replace_damaged_file(() => {
                organizations.forget_unreadable();
            });
            return get_lost_list_problem(state_directory);
        });
    }
    if (is_something_missing) {
        problems.push(() => {
            zulip_desktop_import.record_import_report(import_file);
            return get_import_problem(zulip_desktop_directory);
        });
    }
    if (is_sandbox_missing && !sandbox_report.was_shown()) {
        problems.push(() => {
            sandbox_report.record();
            return get_missing_sandbox_problem();
        });
    }
    return problems;
}

function get_managed_configuration_problem(): StartProblem {
    return {
        message: $t({defaultMessage: "Error loading global_config"}),
        detail: $t({
            defaultMessage:
                "We encountered an error while reading global_config.json, please make sure the file contains valid JSON and valid values. Zulip won't connect to any server until this is fixed.",
        }),
    };
}

function replace_damaged_file(save: () => void): void {
    try {
        save();
    } catch (error) {
        console.error("Could not replace a damaged file.", error);
    }
}

function get_damaged_settings_problem(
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
                {directory: message_dialog.isolate_in_dialog(directory)},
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
            {directory: message_dialog.isolate_in_dialog(directory)},
        ),
    };
}

function get_lost_list_problem(directory: string): StartProblem {
    return {
        message: $t({defaultMessage: "Some of your organizations are missing"}),
        detail: $t(
            {
                defaultMessage:
                    "The list of your organizations is damaged. You may have to add your previous organizations again. The damaged list is still in {directory}.",
            },
            {directory: message_dialog.isolate_in_dialog(directory)},
        ),
    };
}

function get_import_problem(zulip_desktop_directory: string): StartProblem {
    return {
        message: $t({defaultMessage: "Some of your organizations are missing"}),
        detail: $t(
            {
                defaultMessage:
                    "Zulip couldn't import everything from its previous version. You can add the missing organizations again. The old list is still in {directory}.",
            },
            {directory: message_dialog.isolate_in_dialog(zulip_desktop_directory)},
        ),
    };
}

function get_missing_sandbox_problem(): StartProblem {
    return {
        message: $t({defaultMessage: "Zulip is running without a sandbox"}),
        detail: $t(
            {
                defaultMessage:
                    "The sandbox protects your files if a server attacks the app, but this computer doesn't let an AppImage use it. On Ubuntu or Debian, install the .deb file from {url} instead. You will keep your organizations and settings.",
            },
            {url: message_dialog.isolate_in_dialog(DOWNLOAD_URL)},
        ),
    };
}
