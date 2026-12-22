import fs from "node:fs";

import {pause} from "./pause.ts";

// What Windows answers while another program has one of the files open.
const LOCKED_CODES = new Set(["EACCES", "EBUSY", "EPERM"]);
// Together 630 milliseconds.
const PAUSES_MILLISECONDS = [10, 20, 40, 80, 160, 320];

// Gives a file the name of another one, which it replaces.  On Windows, virus
// scanners and search tools open a file for a moment when it changes, and
// nobody can rename or replace it until they are done.
export function replace_file(
    source_path: string,
    target_path: string,
    platform: NodeJS.Platform = process.platform,
): void {
    const pauses = platform === "win32" ? PAUSES_MILLISECONDS : [];
    for (const milliseconds of pauses) {
        try {
            fs.renameSync(source_path, target_path);
            return;
        } catch (error) {
            if (!is_locked(error)) {
                throw error;
            }
        }
        pause(milliseconds);
    }
    fs.renameSync(source_path, target_path);
}

function is_locked(error: unknown): boolean {
    return (
        error instanceof Error &&
        "code" in error &&
        typeof error.code === "string" &&
        LOCKED_CODES.has(error.code)
    );
}
