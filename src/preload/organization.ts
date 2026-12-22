import {contextBridge} from "electron/renderer";

import {ORGANIZATION_ORIGIN_SWITCH} from "../shared/organization_ipc.ts";

import {decrypt_clipboard} from "./clipboard_decrypter.ts";
import type {ElectronBridge} from "./electron_bridge.ts";
import {silence_notification_sounds} from "./notification_sounds.ts";
import {new_notification} from "./notifications.ts";
import {send} from "./page_messages.ts";
import {page_state} from "./page_state.ts";
import {report_user} from "./user.ts";
import {on_event} from "./web_app_commands.ts";
import {hide_website_frame} from "./website_frame.ts";

// Unlike the main process, this file runs next to the web app, so it only
// translates between electron_bridge and messages.  The main process checks
// the messages.

const electron_bridge: ElectronBridge = {
    // The web app also sends events that mean nothing to this app.
    send_event(event_name, ...args) {
        switch (event_name) {
            case "total_unread_count":
                send("unread_count", args[0]);
                break;
            case "realm_name":
            case "realm_icon_url":
                send("organization_changed");
                break;
        }
        return true;
    },
    on_event,
    new_notification,
    get_idle_on_system: () => page_state.is_idle,
    get_last_active_on_system: () => page_state.last_active_at,
    decrypt_clipboard,
};

// An organization's view can show another site while the user logs in.  That
// site must not reach the app.
const organization_origin = process.argv
    .find((arg) => arg.startsWith(ORGANIZATION_ORIGIN_SWITCH))
    ?.slice(ORGANIZATION_ORIGIN_SWITCH.length);
if (location.origin === organization_origin) {
    hide_website_frame();
    // The web app has more urgent questions for the server while it loads.
    window.addEventListener("load", () => {
        void report_user();
    });
    contextBridge.exposeInMainWorld("electron_bridge", electron_bridge);
    contextBridge.executeInMainWorld({
        func: silence_notification_sounds,
        args: [() => page_state.may_play_notification_sounds],
    });
}
