import type {SettingsChanges} from "../shared/settings.ts";
import type {ShellState} from "../shared/shell_ipc.ts";

import {PendingSettings} from "./pending_settings.ts";
import {redraw} from "./redraw.ts";

const pending_settings = new PendingSettings();

// Sends a request whose answer does not matter here.  The main process logs why
// a request failed.
export function run(request: Promise<unknown>): void {
    void ignore_failure(request);
}

async function ignore_failure(request: Promise<unknown>): Promise<void> {
    try {
        await request;
    } catch (error) {
        console.error(error);
        // A control that the user changed has to show the old value again.
        redraw();
    }
}

export function change_settings(changes: SettingsChanges): void {
    run(change_and_redraw(changes));
}

async function change_and_redraw(changes: SettingsChanges): Promise<void> {
    const request = pending_settings.wait_for(changes, desktop_app.update_settings(changes));
    redraw();
    await request;
    redraw();
}

export function with_pending_settings(state: ShellState): ShellState {
    return {...state, settings: pending_settings.apply(state.settings)};
}
