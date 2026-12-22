import type {BrowserWindow} from "electron/main";

import type {OrganizationPages} from "./organization_pages.ts";
import type {SettingsStore} from "./settings_store.ts";

// Makes the button in the taskbar of Windows flash when a message arrives while
// the user is doing something else.
export function flash_taskbar(
    window: BrowserWindow,
    pages: OrganizationPages,
    settings: SettingsStore,
): void {
    if (process.platform !== "win32") {
        return;
    }
    pages.on("new_messages", () => {
        const is_wanted = settings.current.flash_taskbar && !settings.current.do_not_disturb;
        if (is_wanted && !window.isFocused()) {
            window.flashFrame(true);
        }
    });
    window.on("focus", () => {
        window.flashFrame(false);
    });
}
