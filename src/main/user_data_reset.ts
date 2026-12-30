import fs from "node:fs";
import path from "node:path";

const MARKER_NAME = "reset-requested";
// Stays, because the next start would otherwise import everything from
// zulip-desktop again.
const DONE_NAME = "reset-done";

// Chromium has these open to notice a second copy of the app.
const LOCK_NAMES: ReadonlySet<string> = new Set([
    "SingletonCookie",
    "SingletonLock",
    "SingletonSocket",
    "lockfile",
]);

// Chromium keeps writing into the folder while the app runs, so nothing is
// deleted before the next start.
export function request_user_data_reset(user_data_directory: string): void {
    fs.writeFileSync(path.join(user_data_directory, MARKER_NAME), "");
}

// Call this before anything reads or writes files in the folder. Returns the
// problems with everything that it could not delete.
export function reset_user_data_if_requested(user_data_directory: string): unknown[] {
    const marker_path = path.join(user_data_directory, MARKER_NAME);
    if (!fs.existsSync(marker_path)) {
        return [];
    }
    const errors: unknown[] = [];
    function remove(file_path: string): void {
        try {
            // On Windows, the old copy of the app can hold its files for a
            // moment after the new one has started.
            fs.rmSync(file_path, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
        } catch (error) {
            // Deleting the rest is better than not starting.
            errors.push(error);
        }
    }
    for (const name of fs.readdirSync(user_data_directory)) {
        if (name !== MARKER_NAME && !LOCK_NAMES.has(name)) {
            remove(path.join(user_data_directory, name));
        }
    }
    try {
        fs.writeFileSync(path.join(user_data_directory, DONE_NAME), "");
    } catch (error) {
        errors.push(error);
    }
    // This comes last, so that a crash does not leave half of the files.
    remove(marker_path);
    return errors;
}

export function was_reset(user_data_directory: string): boolean {
    return fs.existsSync(path.join(user_data_directory, DONE_NAME));
}
