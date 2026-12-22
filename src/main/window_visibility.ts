import {type BrowserWindow, app} from "electron/main";

import type {SettingsStore} from "./settings_store.ts";

export function show_window(window: BrowserWindow): void {
    if (window.isMinimized()) {
        window.restore();
    }
    window.show();
}

// Closing the window keeps the app running, so that notifications still
// arrive.
export function hide_on_close(window: BrowserWindow, settings: SettingsStore): void {
    let is_quitting = false;
    app.on("before-quit", () => {
        is_quitting = true;
    });

    // For when the app did not quit after all.
    window.on("show", () => {
        is_quitting = false;
    });

    window.on("close", (event) => {
        if (is_quitting || settings.current.quit_on_close) {
            return;
        }
        event.preventDefault();
        if (process.platform === "darwin" && window.isFullScreen()) {
            // Hiding a full screen window would leave a black screen.
            window.once("leave-full-screen", () => {
                hide(window);
            });
            window.setFullScreen(false);
        } else {
            hide(window);
        }
    });
}

function hide(window: BrowserWindow): void {
    if (process.platform === "darwin") {
        // This gives the focus to the previous app.  macOS shows the window
        // again when the user switches back with the keyboard.
        app.hide();
    } else {
        // Otherwise, Windows leaves the keyboard with the hidden window, and what
        // the user types next is lost.
        if (process.platform === "win32" && window.isFocused()) {
            window.blur();
        }
        window.hide();
    }
}
