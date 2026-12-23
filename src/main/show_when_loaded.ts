import type {BrowserWindow} from "electron/main";

// Shows the window as soon as it has something to show.
export function show_when_loaded(window: BrowserWindow): void {
    let is_shown = false;

    function show(): void {
        if (!is_shown) {
            is_shown = true;
            window.show();
        }
    }

    window.once("ready-to-show", show);
    if (process.platform === "linux") {
        // Chromium may never draw a hidden window under Wayland, and Electron
        // then doesn't send "ready-to-show".
        window.webContents.once("did-stop-loading", show);
    }
}
