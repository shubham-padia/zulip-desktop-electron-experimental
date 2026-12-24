import type {SettingsChanges} from "../shared/settings.ts";
import type {ShellState} from "../shared/shell_ipc.ts";

import {PendingSettings} from "./pending_settings.ts";
import {redraw} from "./redraw.ts";

const pending_settings = new PendingSettings();

// Sends a request whose answer does not matter here.  The main process logs why
// a request failed.
export function run_in_background(request: Promise<unknown>): void {
    void log_failure(request);
}

async function log_failure(request: Promise<unknown>): Promise<void> {
    try {
        await request;
    } catch (error) {
        console.error(error);
        // A control that the user changed has to show the old value again.
        redraw();
    }
}

export function change_settings(changes: SettingsChanges): void {
    run_in_background(save_settings(changes));
}

async function save_settings(changes: SettingsChanges): Promise<void> {
    const request = pending_settings.wait_for(changes, desktop_app.update_settings(changes));
    redraw();
    await request;
    redraw();
}

export function apply_unsaved_settings(state: ShellState): ShellState {
    return {...state, settings: pending_settings.apply(state.settings)};
}
