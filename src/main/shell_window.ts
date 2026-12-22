import path from "node:path";

import {BrowserWindow, type WebContents, session} from "electron/main";

import {set_permission_policy} from "./permissions.ts";
import {SHELL_ORIGIN} from "./shell_protocol.ts";

const SHELL_URL = `${SHELL_ORIGIN}/index.html`;
const LINUX_ICON_PATH = path.join(import.meta.dirname, "../../resources/icon-linux.png");

export function create_shell_window(): BrowserWindow {
    set_permission_policy(session.defaultSession, () => false);

    const window = new BrowserWindow({
        title: "Zulip",
        // Windows and macOS take the icon from the app itself.
        ...(process.platform === "linux" && {icon: LINUX_ICON_PATH}),
        width: 1100,
        height: 720,
        minWidth: 500,
        minHeight: 400,
        show: false,
        webPreferences: {
            preload: path.join(import.meta.dirname, "../preload/shell.cjs"),
            // A download can end before the user has clicked in the shell.
            autoplayPolicy: "no-user-gesture-required",
        },
    });
    stay_on_shell_page(window.webContents);
    recover_from_crashes(window.webContents);
    void window.loadURL(SHELL_URL);
    return window;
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
