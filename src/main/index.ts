import path from "node:path";

import {app} from "electron/main";

import {register_shell_scheme, serve_shell} from "./shell_protocol.ts";
import {create_shell_window} from "./shell_window.ts";

// Starts the app without showing its window.
const HIDDEN_SWITCH = "hidden";

async function run_app(): Promise<void> {
    register_shell_scheme();
    await app.whenReady();
    serve_shell(path.join(import.meta.dirname, "../shell"));

    const window = create_shell_window();
    if (!app.commandLine.hasSwitch(HIDDEN_SWITCH)) {
        window.once("ready-to-show", () => {
            window.show();
        });
    }
    app.on("second-instance", (_event, command_line) => {
        if (!command_line.includes(`--${HIDDEN_SWITCH}`)) {
            window.show();
        }
    });
    app.on("window-all-closed", () => {
        app.quit();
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
