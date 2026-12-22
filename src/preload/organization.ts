import {contextBridge, ipcRenderer} from "electron/renderer";

import {
    ORGANIZATION_ORIGIN_SWITCH,
    type PageMessageName,
    page_message_channel,
} from "../shared/organization_ipc.ts";

import type {ElectronBridge} from "./electron_bridge.ts";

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
    on_event() {
        // The app has no events for the web app yet.
    },
};

function send(name: PageMessageName, value?: unknown): void {
    ipcRenderer.send(page_message_channel(name), value);
}

// An organization's view can show another site while the user logs in.  That
// site must not reach the app.
const organization_origin = process.argv
    .find((arg) => arg.startsWith(ORGANIZATION_ORIGIN_SWITCH))
    ?.slice(ORGANIZATION_ORIGIN_SWITCH.length);
if (location.origin === organization_origin) {
    contextBridge.exposeInMainWorld("electron_bridge", electron_bridge);
}
