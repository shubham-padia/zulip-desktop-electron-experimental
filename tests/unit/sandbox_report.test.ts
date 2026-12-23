import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import {JsonFile} from "../../src/main/json_file.ts";
import {SandboxReport} from "../../src/main/sandbox_report.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

test("remembers that the user knows about the sandbox", (t) => {
    const file = new JsonFile(path.join(make_temporary_directory(t), "sandbox.json"));
    assert.equal(new SandboxReport(file).was_shown(), false);
    new SandboxReport(file).record();
    assert.equal(new SandboxReport(file).was_shown(), true);
});

test("goes on if the file cannot be used", (t) => {
    const log = t.mock.method(console, "error", () => undefined);
    // Nobody can use a folder like a file.
    const file_path = path.join(make_temporary_directory(t), "sandbox.json");
    fs.mkdirSync(file_path);
    const report = new SandboxReport(new JsonFile(file_path));
    assert.equal(report.was_shown(), false);
    report.record();
    assert.equal(log.mock.callCount(), 2);
});
