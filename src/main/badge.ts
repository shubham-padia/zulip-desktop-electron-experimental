import {app} from "electron/main";

import type {SettingsStore} from "./settings_store.ts";
import type {UnreadTotal} from "./unread_total.ts";

// Shows the number of unread messages on the app's icon in the Dock.
export function show_unread_badge(unread_total: UnreadTotal, settings: SettingsStore): void {
    function update(): void {
        app.setBadgeCount(settings.current.show_badge ? unread_total.count : 0);
    }

    unread_total.on("change", update);
    settings.on("change", update);
}
