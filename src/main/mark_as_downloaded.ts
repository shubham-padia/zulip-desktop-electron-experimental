import {execFile} from "node:child_process";
import {randomUUID} from "node:crypto";
import {promisify} from "node:util";

// Makes macOS check a downloaded program before it runs for the first time, as
// it does for downloads from a browser.  Electron does not do this.
export async function mark_as_downloaded(file_path: string, app_name: string): Promise<void> {
    if (process.platform !== "darwin") {
        return;
    }
    // The flags mean that a web page chose the file, and that the user has not
    // approved it yet.
    const flags = "0081";
    const time = Math.floor(Date.now() / 1000).toString(16);
    const value = [flags, time, app_name, randomUUID()].join(";");
    await promisify(execFile)("/usr/bin/xattr", ["-w", "com.apple.quarantine", value, file_path]);
}
