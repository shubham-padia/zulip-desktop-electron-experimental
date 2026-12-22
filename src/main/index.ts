import path from "node:path";

import {type WebContents, app} from "electron/main";

import type {ShellState} from "../shared/shell_ipc.ts";

import {JsonFile} from "./json_file.ts";
import {managed_configuration_path, read_managed_configuration} from "./managed_configuration.ts";
import {SettingsStore} from "./settings_store.ts";
import {handle_shell_requests, send_shell_state} from "./shell_ipc.ts";
import {register_shell_scheme, serve_shell} from "./shell_protocol.ts";
import {create_shell_window} from "./shell_window.ts";
import {hide_on_close, show_window} from "./window_visibility.ts";

// Starts the app without showing its window.
const HIDDEN_SWITCH = "hidden";

async function run_app(): Promise<void> {
    register_shell_scheme();
    await app.whenReady();
    serve_shell(path.join(import.meta.dirname, "../shell"));

    const managed_configuration = read_managed_configuration(
        managed_configuration_path(process.platform),
    );
    // zulip-desktop keeps its files in a folder named "config", which must stay
    // as it is for people who go back to it.
    const state_directory = path.join(app.getPath("userData"), "state");
    const settings = new SettingsStore(
        new JsonFile(path.join(state_directory, "settings.json")),
        managed_configuration.settings,
    );

    const window = create_shell_window();
    hide_on_close(window, settings);
    connect_shell(window.webContents, settings);
    if (!app.commandLine.hasSwitch(HIDDEN_SWITCH) && !settings.current.start_hidden) {
        window.once("ready-to-show", () => {
            window.show();
        });
    }
    app.on("second-instance", (_event, command_line) => {
        if (!command_line.includes(`--${HIDDEN_SWITCH}`)) {
            show_window(window);
        }
    });
    // macOS sends this when the user clicks the Dock icon.
    app.on("activate", () => {
        show_window(window);
    });
    app.on("window-all-closed", () => {
        app.quit();
    });
}

function connect_shell(shell: WebContents, settings: SettingsStore): void {
    function get_state(): ShellState {
        return {settings: settings.current, locked_settings: settings.locked_names};
    }

    handle_shell_requests(shell, {
        get_state,
        update_settings(changes) {
            settings.update(changes);
        },
    });
    settings.on("change", () => {
        send_shell_state(shell, get_state());
    });
}

async function main(): Promise<void> {
    // Two copies of the app would overwrite each other's files.
    if (!app.requestSingleInstanceLock()) {
        app.quit();
        return;
    }

    try {
        await run_app();
    } catch (error) {
        console.error(error);
        app.exit(1);
    }
}

// By default, Electron shows a dialog that blocks the app.
process.on("uncaughtException", (error) => {
    console.error(error);
});

// This cannot be awaited, because Electron is not ready until this module
// has been evaluated.
void main();
