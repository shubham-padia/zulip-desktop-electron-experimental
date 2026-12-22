import {execFileSync} from "node:child_process";
import path from "node:path";

// Unpacks a file with a program of the system, to check that others can read it.
export function unpack_zip(zip_path: string, directory: string): void {
    if (process.platform === "win32") {
        // Windows has no unzip, but its tar can read zip files.  The tar of Git
        // Bash cannot, and it comes first there.
        const tar = path.join(process.env["SystemRoot"]!, "System32/tar.exe");
        execFileSync(tar, ["-xf", zip_path, "-C", directory]);
    } else {
        execFileSync("unzip", ["-q", zip_path, "-d", directory]);
    }
}
