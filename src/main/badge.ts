import {type BrowserWindow, app} from "electron/main";

import {$t} from "../shared/i18n.ts";

import type {SettingsStore} from "./settings_store.ts";
import type {UnreadTotal} from "./unread_total.ts";

// Shows the number of unread messages on the app's icon in the Dock or taskbar.
export function show_unread_badge(
    window: BrowserWindow,
    unread_total: UnreadTotal,
    settings: SettingsStore,
): void {
    function update(): void {
        const count = settings.current.show_badge ? unread_total.count : 0;
        if (process.platform !== "win32") {
            app.setBadgeCount(count);
        } else if (count === 0) {
            window.setOverlayIcon(null, "");
        } else if (unread_total.image !== null) {
            window.setOverlayIcon(
                unread_total.image,
                $t(
                    {
                        defaultMessage:
                            "{count, plural, one {# unread message} other {# unread messages}}",
                    },
                    {count},
                ),
            );
        }
    }

    unread_total.on("change", update);
    settings.on("change", update);
    // Windows forgets the picture when the button leaves the taskbar.
    window.on("show", update);
}
