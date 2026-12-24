import fs from "node:fs";

// Returns undefined if the system does not tell.
export function get_free_space(folder: string): number | undefined {
    try {
        const {bavail, bsize} = fs.statfsSync(folder);
        return bavail * bsize;
    } catch {
        return undefined;
    }
}
