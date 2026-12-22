import fs from "node:fs";
import path from "node:path";

// Whether the user may replace this copy of the app.  Otherwise, macOS asks for
// an administrator's password, and an AppImage cannot update itself.  Also
// false for an app that runs from a disk image.
export function is_app_writable({
    platform,
    executable_path,
    app_image_path,
}: {
    platform: NodeJS.Platform;
    executable_path: string;
    app_image_path: string | undefined;
}): boolean {
    if (platform === "darwin") {
        // The executable is in Zulip.app/Contents/MacOS.
        const bundle_path = path.resolve(executable_path, "../../..");
        return is_writable(bundle_path) && is_writable(path.dirname(bundle_path));
    }
    if (platform === "linux" && app_image_path !== undefined) {
        return is_writable(path.dirname(app_image_path));
    }
    // Node.js cannot tell on Windows, where the installer asks if it needs to.
    return true;
}

function is_writable(file_path: string): boolean {
    try {
        fs.accessSync(file_path, fs.constants.W_OK);
        return true;
    } catch {
        return false;
    }
}
