import {type BrowserWindow, app, autoUpdater} from "electron/main";

import type {OrganizationPages} from "./organization_pages.ts";
import type {SettingsStore} from "./settings_store.ts";

export function show_window(window: BrowserWindow): void {
    if (window.isMinimized()) {
        window.restore();
    }
    window.show();
}

// Closing the window keeps the app running, so that notifications still
// arrive.  Quitting closes the pages first, because the end of what the user is
// typing would be lost otherwise.
export function handle_closing(
    window: BrowserWindow,
    pages: OrganizationPages,
    settings: SettingsStore,
): void {
    let state: "running" | "closing_pages" | "pages_closed" = "running";

    async function close_pages_and_quit(): Promise<void> {
        state = "closing_pages";
        try {
            await pages.close_all();
        } catch (error) {
            // The app must not stay without a window.
            console.error("Could not close the pages.", error);
        }
        state = "pages_closed";
        app.quit();
    }

    app.on("before-quit", (event) => {
        if (state === "pages_closed") {
            return;
        }
        event.preventDefault();
        if (state === "running") {
            void close_pages_and_quit();
        }
    });
    // To install an update, macOS closes the windows before it quits the app.
    // The pages are closed by then.
    autoUpdater.on("before-quit-for-update", () => {
        state = "pages_closed";
    });
    // For when the app did not quit after all.
    window.on("show", () => {
        if (state === "pages_closed") {
            state = "running";
            pages.open_all();
        }
    });

    window.on("close", (event) => {
        if (state === "pages_closed") {
            return;
        }
        event.preventDefault();
        if (state === "closing_pages") {
            return;
        }
        if (settings.current.quit_on_close) {
            app.quit();
            return;
        }
        if (process.platform === "darwin" && window.isFullScreen()) {
            // Hiding a full screen window would leave a black screen.
            window.once("leave-full-screen", () => {
                hide_window(window);
            });
            window.setFullScreen(false);
        } else {
            hide_window(window);
        }
    });
}

function hide_window(window: BrowserWindow): void {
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
