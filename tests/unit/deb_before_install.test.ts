import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {type TestContext, test} from "node:test";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

const SCRIPT_PATH = path.join(import.meta.dirname, "../../packaging/deb-before-install.sh");
const BINTRAY = "deb https://dl.bintray.com/zulip/debian/ stable main\n";

// Returns whether the script leaves the file that Zulip Server also uses.
function keeps_source_list(t: TestContext, content: string): boolean {
    const directory = make_temporary_directory(t);
    fs.mkdirSync(path.join(directory, "sources.list.d"));
    const list_path = path.join(directory, "sources.list.d", "zulip.list");
    fs.writeFileSync(list_path, content);
    const script = fs.readFileSync(SCRIPT_PATH, "utf8").replaceAll("/etc/apt", () => directory);
    execFileSync("sh", ["-e"], {input: script});
    return fs.existsSync(list_path);
}

test(
    "removes only the old repository of the app",
    {skip: process.platform === "win32" && "The package is for Debian"},
    (t) => {
        assert.equal(keeps_source_list(t, BINTRAY), false);
        assert.equal(keeps_source_list(t, BINTRAY.replace("stable", "beta")), false);
        const server = "deb http://ppa.launchpad.net/groonga/ppa/ubuntu bionic main\n";
        assert.equal(keeps_source_list(t, server), true);
        assert.equal(keeps_source_list(t, BINTRAY + server), true);
    },
);
