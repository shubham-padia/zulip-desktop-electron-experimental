import {ipcRenderer} from "electron/renderer";

import {WEB_APP_COMMAND_CHANNEL} from "../shared/organization_ipc.ts";

const listeners = new Map<string, (() => void)[]>();

ipcRenderer.on(WEB_APP_COMMAND_CHANNEL, (_event, command: string) => {
    const command_listeners = listeners.get(command) ?? [];
    for (const listener of command_listeners) {
        listener();
    }
});

export function on_event(event_name: string, listener: () => void): void {
    listeners.set(event_name, [...(listeners.get(event_name) ?? []), listener]);
}
