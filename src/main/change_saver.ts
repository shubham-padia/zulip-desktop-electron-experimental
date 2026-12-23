import {EventEmitter} from "node:events";
import path from "node:path";

import type {SaveFailure} from "../shared/save_failure.ts";

import {get_error_code} from "./error_code.ts";

const NOT_ALLOWED_CODES = new Set(["EACCES", "EPERM", "EROFS"]);

// Runs the changes that a person makes, and remembers the last one that could
// not be saved.  The stores write to the disk before anything else changes, so
// a failed change has no effect.  Emits "change" when `failure` changes.
export class ChangeSaver extends EventEmitter<{change: []}> {
    failure: SaveFailure | null = null;
    #retry: (() => void) | undefined;

    // A change that needs a question also needs another way to try it again.
    save(
        change: () => void,
        retry = (): void => {
            this.save(change);
        },
    ): void {
        try {
            change();
        } catch (error) {
            console.error("Could not save a change.", error);
            this.#set_failure(describe_failure(error), retry);
            return;
        }
        this.dismiss();
    }

    retry(): void {
        this.#retry?.();
    }

    dismiss(): void {
        if (this.failure !== null) {
            this.#set_failure(null, undefined);
        }
    }

    #set_failure(failure: SaveFailure | null, retry: (() => void) | undefined): void {
        this.failure = failure;
        this.#retry = retry;
        this.emit("change");
    }
}

export function describe_failure(error: unknown): SaveFailure {
    const code = get_error_code(error);
    if (
        code !== undefined &&
        NOT_ALLOWED_CODES.has(code) &&
        error instanceof Error &&
        "path" in error &&
        typeof error.path === "string"
    ) {
        return {reason: "not_allowed", folder: path.dirname(error.path)};
    }
    return {reason: "failed"};
}
