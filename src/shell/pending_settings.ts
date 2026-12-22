import type {Settings, SettingsChanges} from "../shared/settings.ts";

// The changes that the main process has not answered yet.  Without them, a
// control would show the old value again when the state changes meanwhile.
export class PendingSettings {
    readonly #pending = new Set<SettingsChanges>();

    apply(settings: Settings): Settings {
        const result = structuredClone(settings);
        for (const changes of this.#pending) {
            Object.assign(result, changes);
        }
        return result;
    }

    async wait_for(changes: SettingsChanges, request: Promise<unknown>): Promise<void> {
        this.#pending.add(changes);
        try {
            await request;
        } finally {
            this.#pending.delete(changes);
        }
    }
}
