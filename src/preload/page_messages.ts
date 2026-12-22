import {ipcRenderer} from "electron/renderer";

import {type PageMessageName, page_message_channel} from "../shared/organization_ipc.ts";

// The main process checks the value.
export function send(name: PageMessageName, value?: unknown): void {
    ipcRenderer.send(page_message_channel(name), value);
}
