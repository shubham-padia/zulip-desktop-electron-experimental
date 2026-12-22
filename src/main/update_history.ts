import * as z from "zod/mini";

import type {JsonFile} from "./json_file.ts";

const history_schema = z.object({
    version: z.string(),
    // How often the app has quit to install this version.
    attempt_count: z.number(),
    // Whether the user has heard about a version that the app does not download
    // by itself.
    was_announced: z.boolean(),
});

type History = z.infer<typeof history_schema>;

// The first attempt can also fail because the computer shut down.
const MAXIMUM_ATTEMPT_COUNT = 2;

// Remembers what happened to an update when the app quit, because nothing
// tells the app that an installer failed.
export class UpdateHistory {
    readonly #file: JsonFile;
    // The disk may be full, and the user must not hear the same thing again and
    // again.
    #latest: History | undefined;

    constructor(file: JsonFile) {
        this.#file = file;
    }

    // Only makes sense for a version that is newer than the app.
    has_failed(version: string): boolean {
        return this.#read(version).attempt_count >= MAXIMUM_ATTEMPT_COUNT;
    }

    was_announced(version: string): boolean {
        return this.#read(version).was_announced;
    }

    record_attempt(version: string): void {
        const history = this.#read(version);
        this.#write({...history, attempt_count: history.attempt_count + 1});
    }

    // For an attempt that failed before the app could quit.
    record_failure(version: string): void {
        this.#write({version, attempt_count: MAXIMUM_ATTEMPT_COUNT, was_announced: true});
    }

    record_announcement(version: string): void {
        this.#write({...this.#read(version), was_announced: true});
    }

    #read(version: string): History {
        if (this.#latest?.version === version) {
            return this.#latest;
        }
        const nothing = {version, attempt_count: 0, was_announced: false};
        try {
            const {data} = history_schema.safeParse(this.#file.read());
            return data?.version === version ? data : nothing;
        } catch (error) {
            console.error("Could not read what happened to earlier updates.", error);
            return nothing;
        }
    }

    #write(history: History): void {
        this.#latest = history;
        try {
            this.#file.write(history);
        } catch (error) {
            console.error("Could not save what happened to an update.", error);
        }
    }
}
