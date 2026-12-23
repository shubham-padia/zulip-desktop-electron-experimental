import fs from "node:fs";
import path from "node:path";

// Returns whether another copy of the app has the lock of the folder.  Chromium
// also refuses the lock when it cannot write to the folder.
export function is_other_copy_running(
    user_data_directory: string,
    platform: NodeJS.Platform = process.platform,
): boolean {
    if (platform === "win32") {
        // Windows deletes this file when the copy that has it open ends.
        return fs.existsSync(path.join(user_data_directory, "lockfile"));
    }
    try {
        // The target is the name of the computer and the ID of the process, such
        // as "my-laptop-1234".  It stays after a crash.
        const owner = fs.readlinkSync(path.join(user_data_directory, "SingletonLock"));
        const process_id = Number(/-([1-9]\d*)$/.exec(owner)?.[1]);
        // This sends nothing, and throws an error if there is no such process.
        return process.kill(process_id, 0);
    } catch {
        return false;
    }
}
