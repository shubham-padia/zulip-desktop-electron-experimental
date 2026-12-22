import path from "node:path";

import {BrowserWindow, type WebContents, session} from "electron/main";

import {SHELL_ORIGIN} from "./shell_protocol.ts";

const SHELL_URL = `${SHELL_ORIGIN}/index.html`;

export function create_shell_window(): BrowserWindow {
    deny_all_permissions();

    const window = new BrowserWindow({
        title: "Zulip",
        width: 1100,
        height: 720,
        minWidth: 500,
        minHeight: 400,
        show: false,
        webPreferences: {
            preload: path.join(import.meta.dirname, "../preload/shell.cjs"),
        },
    });
    stay_on_shell_page(window.webContents);
    recover_from_crashes(window.webContents);
    void window.loadURL(SHELL_URL);
    return window;
}

function deny_all_permissions(): void {
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => {
        callback(false);
    });
}

function recover_from_crashes(contents: WebContents): void {
    contents.on("render-process-gone", (_event, {reason}) => {
        if (reason === "clean-exit") {
            return;
        }
        console.error(`The shell stopped working (${reason}).`);
        // Wait, in case it crashes again at once.
        setTimeout(() => {
            if (!contents.isDestroyed()) {
                contents.reload();
            }
        }, 1000);
    });
}

function stay_on_shell_page(contents: WebContents): void {
    contents.on("will-navigate", (event) => {
        event.preventDefault();
    });
    contents.setWindowOpenHandler(() => ({action: "deny"}));
}
