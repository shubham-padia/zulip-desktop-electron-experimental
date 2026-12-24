import path from "node:path";

import {BrowserWindow, type WebContents, app, nativeTheme, session} from "electron/main";

import {get_background_color} from "./background_color.ts";
import {open_in_browser} from "./external_browser.ts";
import * as permissions from "./permissions.ts";
import type {SettingsStore} from "./settings_store.ts";
import {SHELL_ORIGIN} from "./shell_protocol.ts";

const SHELL_URL = `${SHELL_ORIGIN}/index.html`;
const LINUX_ICON_PATH = path.join(import.meta.dirname, "../../resources/icon-linux.png");

export function create_shell_window(settings: SettingsStore): BrowserWindow {
    permissions.set_permission_policy(session.defaultSession, () => false);

    const window = new BrowserWindow({
        title: "Zulip",
        // Windows and macOS take the icon from the app itself.
        ...(process.platform === "linux" && {icon: LINUX_ICON_PATH}),
        width: 1100,
        height: 720,
        minWidth: 500,
        minHeight: 400,
        show: false,
        backgroundColor: get_background_color("window", settings.current),
        webPreferences: {
            preload: path.join(import.meta.dirname, "../preload/shell.cjs"),
            // An organization's page can cover all of the shell.  Chromium would
            // then stop its layout, and the page would keep its size forever.
            backgroundThrottling: false,
            // A download can end before the user has clicked in the shell.
            autoplayPolicy: "no-user-gesture-required",
        },
    });
    follow_theme(window, settings);
    stay_on_shell_page(window.webContents);
    recover_from_crashes(window.webContents);
    if (app.commandLine.getSwitchValue("ozone-platform") === "wayland") {
        repeat_size_when_shown(window);
    }
    void window.loadURL(SHELL_URL);
    return window;
}

function follow_theme(window: BrowserWindow, settings: SettingsStore): void {
    const update = (): void => {
        window.setBackgroundColor(get_background_color("window", settings.current));
    };
    settings.on("change", update);
    nativeTheme.on("updated", update);
}

// GNOME forgets the size of a hidden window that comes back, and takes it for one
// pixel: https://github.com/electron/electron/issues/56224
function repeat_size_when_shown(window: BrowserWindow): void {
    window.on("show", () => {
        const {width, height} = window.getBounds();
        // Electron does nothing if the size stays the same.
        window.setSize(width, height + 1);
        window.setSize(width, height);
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
    contents.setWindowOpenHandler(({url}) => {
        void open_in_browser(url);
        return {action: "deny"};
    });
}
