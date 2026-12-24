import {randomUUID} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Throws an error if the app cannot write to a folder.
export function check_folder(directory: string): void {
    const test_path = get_folder_test_path(directory);
    try {
        // A full disk can still have room for an empty file.
        fs.writeFileSync(test_path, "test", {flag: "wx"});
    } finally {
        fs.rmSync(test_path, {force: true});
    }
}

// Returns where to write a file that shows whether the app can use a folder,
// because Windows only tells whether this is allowed when someone tries.
export function get_folder_test_path(directory: string): string {
    // Any other path would depend on where the app was started from.
    if (!path.isAbsolute(directory)) {
        throw new Error("The path of a folder must be absolute.");
    }
    return path.join(directory, `.zulip-${randomUUID()}.tmp`);
}
