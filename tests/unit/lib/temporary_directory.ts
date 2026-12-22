import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {TestContext} from "node:test";

export function make_temporary_directory(t: TestContext): string {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "zulip-desktop-test-"));
    t.after(() => {
        fs.rmSync(directory, {recursive: true, force: true});
    });
    return directory;
}
