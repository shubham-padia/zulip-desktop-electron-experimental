import {ipcRenderer} from "electron/renderer";

import {type PageMessageName, get_page_message_channel} from "../shared/organization_ipc.ts";

// The main process checks the value.
export function send_page_message(name: PageMessageName, value?: unknown): void {
    ipcRenderer.send(get_page_message_channel(name), value);
}
