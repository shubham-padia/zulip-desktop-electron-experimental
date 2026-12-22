import {EventEmitter} from "node:events";

import {powerMonitor} from "electron/main";

import type {IdleState} from "../shared/organization_ipc.ts";

// The Zulip web app uses the same limit when it runs in a browser.
const IDLE_THRESHOLD_SECONDS = 5 * 60;

const CHECK_INTERVAL_MILLISECONDS = 15_000;

// Follows whether somebody is using the computer, in any app.  Emits "change"
// after each check.
export class IdleMonitor extends EventEmitter<{change: []}> {
    #is_locked = false;
    #state: IdleState = {is_idle: false, last_active_at: Date.now()};

    constructor() {
        super();
        this.#check();
        setInterval(() => {
            this.#check();
        }, CHECK_INTERVAL_MILLISECONDS);
        powerMonitor.on("lock-screen", () => {
            this.#is_locked = true;
            this.#check();
        });
        powerMonitor.on("unlock-screen", () => {
            this.#is_locked = false;
            this.#check();
        });
    }

    get state(): IdleState {
        return this.#state;
    }

    #check(): void {
        const idle_seconds = powerMonitor.getSystemIdleTime();
        this.#state = {
            is_idle: this.#is_locked || idle_seconds >= IDLE_THRESHOLD_SECONDS,
            last_active_at: Date.now() - idle_seconds * 1000,
        };
        this.emit("change");
    }
}
