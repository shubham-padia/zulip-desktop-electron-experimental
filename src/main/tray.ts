import path from "node:path";

import {type BrowserWindow, Menu, Tray, app} from "electron/main";

import {$t} from "../shared/i18n.ts";

import type {SettingsStore} from "./settings_store.ts";
import {show_window} from "./window_visibility.ts";

const ICON_DIRECTORY = path.join(import.meta.dirname, "../../resources/tray");

// Shows an icon in the menu bar of macOS, or next to the clock on Linux and
// Windows.
export function show_tray_icon(window: BrowserWindow, settings: SettingsStore): void {
    let tray: Tray | null = null;

    function update(): void {
        if (settings.current.show_tray_icon) {
            tray ??= make_tray(window);
        } else {
            tray?.destroy();
            tray = null;
        }
    }

    update();
    settings.on("change", update);
}

function make_tray(window: BrowserWindow): Tray {
    const tray = new Tray(path.join(ICON_DIRECTORY, icon_name(process.platform)));
    tray.setToolTip("Zulip");
    tray.setContextMenu(
        Menu.buildFromTemplate([
            {
                label: "Zulip",
                click() {
                    show_window(window);
                },
            },
            {type: "separator"},
            {
                label: $t({defaultMessage: "Quit"}),
                click() {
                    app.quit();
                },
            },
        ]),
    );
    // On macOS, a click opens the menu.
    if (process.platform !== "darwin") {
        tray.on("click", () => {
            if (window.isVisible() && !window.isMinimized()) {
                window.hide();
            } else {
                show_window(window);
            }
        });
    }
    return tray;
}

function icon_name(platform: NodeJS.Platform): string {
    if (platform === "darwin") {
        // The end of this name tells macOS to match the color of the menu bar.
        return "macosTemplate.png";
    }
    return platform === "win32" ? "windows.ico" : "linux.png";
}
