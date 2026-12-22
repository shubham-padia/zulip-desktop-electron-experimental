import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {type TestContext, test} from "node:test";

import {replace_file} from "../../src/main/replace_file.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

function make_files(t: TestContext): {source_path: string; target_path: string} {
    const directory = make_temporary_directory(t);
    const source_path = path.join(directory, "settings.json.new");
    const target_path = path.join(directory, "settings.json");
    fs.writeFileSync(source_path, "new");
    fs.writeFileSync(target_path, "old");
    return {source_path, target_path};
}

function fail_with(code: string): () => never {
    return () => {
        throw Object.assign(new Error(code), {code});
    };
}

test("waits on Windows until another program has closed the file", (t) => {
    const {source_path, target_path} = make_files(t);
    const rename = t.mock.method(fs, "renameSync");
    for (const [call, code] of ["EPERM", "EBUSY", "EACCES"].entries()) {
        rename.mock.mockImplementationOnce(fail_with(code), call);
    }
    replace_file(source_path, target_path, "win32");
    assert.equal(fs.readFileSync(target_path, "utf8"), "new");
    assert.equal(fs.existsSync(source_path), false);
});

test("gives up if the file stays locked", (t) => {
    const {source_path, target_path} = make_files(t);
    t.mock.method(fs, "renameSync", fail_with("EPERM"));
    assert.throws(
        () => {
            replace_file(source_path, target_path, "win32");
        },
        {code: "EPERM"},
    );
    assert.equal(fs.readFileSync(target_path, "utf8"), "old");
});

test("does not wait for anything else", (t) => {
    const {source_path, target_path} = make_files(t);
    const rename = t.mock.method(fs, "renameSync", fail_with("ENOSPC"));
    for (const [platform, code] of [
        ["win32", "ENOSPC"],
        ["linux", "EPERM"],
    ] as const) {
        rename.mock.resetCalls();
        rename.mock.mockImplementation(fail_with(code));
        assert.throws(
            () => {
                replace_file(source_path, target_path, platform);
            },
            {code},
        );
        assert.equal(rename.mock.callCount(), 1);
    }
});
