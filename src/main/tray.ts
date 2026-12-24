import path from "node:path";

import type {NativeImage} from "electron/common";
import {type BrowserWindow, Menu, type MenuItemConstructorOptions, Tray, app} from "electron/main";

import {$t} from "../shared/i18n.ts";

import type {SettingsStore} from "./settings_store.ts";
import * as shell_ipc from "./shell_ipc.ts";
import type {UnreadTotal} from "./unread_total.ts";
import * as window_visibility from "./window_visibility.ts";

const ICON_DIRECTORY = path.join(import.meta.dirname, "../../resources/tray");

// Shows an icon in the menu bar of macOS, or next to the clock on Linux and
// Windows.
export function show_tray_icon(
    window: BrowserWindow,
    unread_total: UnreadTotal,
    settings: SettingsStore,
): void {
    let tray: Tray | null = null;

    function show_unread_count(): void {
        tray?.setToolTip(get_tool_tip(unread_total.count));
        const icon = get_tray_icon(unread_total);
        if (icon !== null) {
            tray?.setImage(icon);
        }
    }

    function update(): void {
        if (settings.current.show_tray_icon) {
            tray ??= make_tray(window);
            // The language may have changed.
            tray.setContextMenu(Menu.buildFromTemplate(get_menu_items(window)));
            show_unread_count();
        } else {
            tray?.destroy();
            tray = null;
        }
    }

    update();
    settings.on("change", update);
    unread_total.on("change", show_unread_count);
}

function get_tool_tip(unread_count: number): string {
    return unread_count === 0
        ? $t({defaultMessage: "No unread messages"})
        : $t(
              {defaultMessage: "{count, plural, one {# unread message} other {# unread messages}}"},
              {count: unread_count},
          );
}

// Returns null while the picture of a new number is not ready.
function get_tray_icon({count, image}: UnreadTotal): NativeImage | string | null {
    if (process.platform === "darwin" || count === 0) {
        return get_icon_path(process.platform);
    }
    // A number would be too small to read on Windows, and the taskbar shows it.
    return process.platform === "win32" ? path.join(ICON_DIRECTORY, "windows-unread.ico") : image;
}

function make_tray(window: BrowserWindow): Tray {
    const tray = new Tray(get_icon_path(process.platform));
    // On macOS, a click opens the menu.
    if (process.platform !== "darwin") {
        tray.on("click", () => {
            if (window.isVisible() && !window.isMinimized()) {
                window.hide();
            } else {
                window_visibility.show_window(window);
            }
        });
    }
    return tray;
}

function get_menu_items(window: BrowserWindow): MenuItemConstructorOptions[] {
    return [
        {
            label: "Zulip",
            click() {
                window_visibility.show_window(window);
            },
        },
        {
            label: $t({defaultMessage: "Settings"}),
            click() {
                window_visibility.show_window(window);
                shell_ipc.send_shell_command(window.webContents, "open_settings");
            },
        },
        {type: "separator"},
        {
            label: $t({defaultMessage: "Quit"}),
            click() {
                app.quit();
            },
        },
    ];
}

function get_icon_path(platform: NodeJS.Platform): string {
    if (platform === "darwin") {
        // The end of this name tells macOS to match the color of the menu bar.
        return path.join(ICON_DIRECTORY, "macosTemplate.png");
    }
    return path.join(ICON_DIRECTORY, platform === "win32" ? "windows.ico" : "linux.png");
}
