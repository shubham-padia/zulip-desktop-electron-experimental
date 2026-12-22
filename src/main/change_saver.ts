import {EventEmitter} from "node:events";
import path from "node:path";

import type {SaveFailure} from "../shared/save_failure.ts";

const NOT_ALLOWED_CODES = new Set(["EACCES", "EPERM", "EROFS"]);

// Runs the changes that a person makes, and remembers the last one that could
// not be saved.  The stores write to the disk before anything else changes, so
// a failed change has no effect.  Emits "change" when `failure` changes.
export class ChangeSaver extends EventEmitter<{change: []}> {
    failure: SaveFailure | null = null;
    #failed_change: (() => void) | undefined;

    save(change: () => void): void {
        try {
            change();
        } catch (error) {
            console.error("Could not save a change.", error);
            this.#set_failure(describe_failure(error), change);
            return;
        }
        this.dismiss();
    }

    retry(): void {
        if (this.#failed_change !== undefined) {
            this.save(this.#failed_change);
        }
    }

    dismiss(): void {
        if (this.failure !== null) {
            this.#set_failure(null, undefined);
        }
    }

    #set_failure(failure: SaveFailure | null, failed_change: (() => void) | undefined): void {
        this.failure = failure;
        this.#failed_change = failed_change;
        this.emit("change");
    }
}

export function describe_failure(error: unknown): SaveFailure {
    if (
        error instanceof Error &&
        "code" in error &&
        typeof error.code === "string" &&
        NOT_ALLOWED_CODES.has(error.code) &&
        "path" in error &&
        typeof error.path === "string"
    ) {
        return {reason: "not_allowed", folder: path.dirname(error.path)};
    }
    return {reason: "failed"};
}
