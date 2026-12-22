import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import {mark_as_downloaded} from "../../src/main/mark_as_downloaded.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

test("macOS checks a file that is marked", {skip: process.platform !== "darwin"}, async (t) => {
    const file_path = path.join(make_temporary_directory(t), "program");
    fs.writeFileSync(file_path, "");
    await mark_as_downloaded(file_path, "Zulip");
    const mark = execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", file_path], {
        encoding: "utf8",
    });
    assert.match(mark, /^0081;[\da-f]+;Zulip;/);
});
