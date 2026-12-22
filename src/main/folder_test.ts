import {randomUUID} from "node:crypto";
import path from "node:path";

// Returns where to write a file that shows whether the app can use a folder,
// because Windows only tells whether this is allowed when someone tries.
export function folder_test_path(directory: string): string {
    // Any other path would depend on where the app was started from.
    if (!path.isAbsolute(directory)) {
        throw new Error("The path of a folder must be absolute.");
    }
    return path.join(directory, `.zulip-${randomUUID()}.tmp`);
}
