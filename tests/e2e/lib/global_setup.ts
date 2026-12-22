import {execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {FAILED_START_VARIABLE} from "./failed_start.ts";

const ELECTRON_DIRECTORY = path.join(import.meta.dirname, "../../../node_modules/electron");

// Runs once, before the tests start the app.  macOS shows an alert each time
// that an incomplete copy of Electron starts, so find that out without
// starting it.
export default function global_setup(): () => void {
    // Otherwise each worker would unpack Electron at its first test, and could
    // start a copy that another worker is still writing.
    execFileSync(process.execPath, [path.join(ELECTRON_DIRECTORY, "install.js")], {
        stdio: "inherit",
    });
    if (process.platform === "darwin") {
        check_signatures(path.join(ELECTRON_DIRECTORY, "dist/Electron.app/Contents"));
    }

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "zulip-desktop-test-run-"));
    process.env[FAILED_START_VARIABLE] = path.join(directory, "failed-start");
    return () => {
        fs.rmSync(directory, {recursive: true, force: true});
    };
}

function check_signatures(contents_directory: string): void {
    const framework_directory = path.join(
        contents_directory,
        "Frameworks/Electron Framework.framework",
    );
    const files = [
        path.join(contents_directory, "MacOS/Electron"),
        path.join(framework_directory, "Electron Framework"),
        path.join(framework_directory, "Libraries/libffmpeg.dylib"),
    ];
    try {
        // Fails if a file is missing or was cut off.
        execFileSync("codesign", ["--verify", "--ignore-resources", ...files], {
            stdio: "pipe",
        });
    } catch (error) {
        throw new Error(
            `The copy of Electron in ${ELECTRON_DIRECTORY} is damaged.  ` +
                'Delete its "dist" folder, then run "pnpm exec install-electron".',
            {cause: error},
        );
    }
}
