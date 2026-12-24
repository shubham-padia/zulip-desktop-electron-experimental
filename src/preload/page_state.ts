import {ipcRenderer} from "electron/renderer";

import {PAGE_STATE_CHANNEL, type PageState} from "../shared/organization_ipc.ts";

import {send_page_message} from "./page_messages.ts";

// The latest state from the main process.
export const page_state: PageState = {
    may_play_notification_sounds: false,
    account_name: null,
    is_idle: false,
    last_active_at: Date.now(),
};

ipcRenderer.on(PAGE_STATE_CHANNEL, (_event, new_state: PageState) => {
    Object.assign(page_state, new_state);
});
send_page_message("preload_started");
