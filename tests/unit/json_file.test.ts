import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {type TestContext, test} from "node:test";

import {JsonFile} from "../../src/main/json_file.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

function make_file(t: TestContext): JsonFile {
    return new JsonFile(path.join(make_temporary_directory(t), "config", "test.json"));
}

test("reads what was written", (t) => {
    const file = make_file(t);
    assert.equal(file.read(), undefined);
    file.write({name: "Zulip"});
    assert.deepEqual(file.read(), {name: "Zulip"});
});

test("writes a file that another program on Windows has open for a moment", (t) => {
    const {platform} = process;
    Object.defineProperty(process, "platform", {value: "win32"});
    t.after(() => {
        Object.defineProperty(process, "platform", {value: platform});
    });
    t.mock.method(fs, "renameSync").mock.mockImplementationOnce(() => {
        throw Object.assign(new Error("The file is in use."), {code: "EPERM"});
    });
    const file = make_file(t);
    file.write({name: "Zulip"});
    assert.deepEqual(file.read(), {name: "Zulip"});
});

test("writes later, but never over something newer", async (t) => {
    const file = make_file(t);
    file.write({number: 1});
    const writes = [2, 3].map(async (number) => file.write_later({number}));
    assert.deepEqual(file.read(), {number: 1});
    assert.deepEqual(await Promise.all(writes), [false, true]);
    assert.deepEqual(file.read(), {number: 3});

    // This one is already on its way to the disk.
    const write = file.write_later({number: 4});
    file.write({number: 5});
    assert.equal(await write, false);
    assert.deepEqual(file.read(), {number: 5});
    assert.equal(fs.existsSync(`${file.file_path}.later`), false);
});

test("writes later after a write that failed", async (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    file.write({number: 1});
    t.mock.method(fs, "renameSync").mock.mockImplementationOnce(() => {
        throw new Error("The disk is full.");
    });
    assert.equal(await file.write_later({number: 2}), false);
    assert.equal(log_error.mock.callCount(), 1);
    assert.deepEqual(file.read(), {number: 1});
    assert.equal(fs.existsSync(`${file.file_path}.later`), false);

    assert.equal(await file.write_later({number: 3}), true);
    assert.deepEqual(file.read(), {number: 3});

    t.mock.method(fs.promises, "rm", async () => {
        throw new Error("The file is in use.");
    });
    const write = file.write_later({number: 4});
    file.write({number: 5});
    assert.equal(await write, false);
    assert.deepEqual(file.read(), {number: 5});
});

test("recovers from a damaged file, and keeps it", (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    file.write({name: "old"});
    file.write({name: "Zulip"});

    // A power cut can leave a file full of zeros.
    for (const damaged_content of ["\0".repeat(20), "null", "[]"]) {
        fs.writeFileSync(file.file_path, damaged_content);
        assert.deepEqual(file.read(), {name: "Zulip"});
        assert.equal(file.damage, "restored");
        assert.equal(fs.readFileSync(`${file.file_path}.damaged`, "utf8"), damaged_content);
    }
});

test("reads nothing from a damaged file without a backup", (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    file.write({});
    fs.writeFileSync(file.file_path, "{");
    fs.rmSync(`${file.file_path}.backup`);
    assert.equal(file.read(), undefined);
    assert.equal(file.damage, "lost");
    file.write({name: "Zulip"});
    assert.equal(file.damage, "none");
    assert.deepEqual(file.read(), {name: "Zulip"});
    assert.equal(file.damage, "none");
});

test("replaces a damaged file only once there is a copy of it", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    file.write({name: "Zulip"});
    file.read();
    fs.writeFileSync(file.file_path, "{");
    const copy_file = t.mock.method(fs, "copyFileSync", () => {
        throw new Error("The disk is full.");
    });
    assert.deepEqual(file.read(), {name: "Zulip"});
    assert.throws(() => {
        file.write({name: "new"});
    }, /disk is full/);
    assert.equal(await file.write_later({name: "new"}), false);
    assert.equal(fs.readFileSync(file.file_path, "utf8"), "{");

    copy_file.mock.restore();
    file.write({name: "new"});
    assert.deepEqual(file.read(), {name: "new"});
    // A later change must not replace the copy.
    file.write({name: "newest"});
    assert.equal(fs.readFileSync(`${file.file_path}.damaged`, "utf8"), "{");
});

test("keeps the old content when a write fails", (t) => {
    const file = make_file(t);
    file.write({name: "old"});
    t.mock.method(fs, "renameSync", () => {
        throw new Error("The disk is full.");
    });
    assert.throws(() => {
        file.write({name: "new"});
    }, /disk is full/);
    assert.deepEqual(file.read(), {name: "old"});
});

test("reads a file that cannot be backed up", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    file.write({name: "Zulip"});
    fs.rmSync(`${file.file_path}.backup`);
    t.mock.method(fs, "writeFileSync", () => {
        throw new Error("The disk is full.");
    });
    assert.deepEqual(file.read(), {name: "Zulip"});
    assert.equal(log_error.mock.callCount(), 1);
});

test("keeps the old backup when the disk is full", (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    file.write({name: "old"});
    const {writeFileSync: write_file} = fs;
    t.mock.method(fs, "writeFileSync", (file_path: string, content: string) => {
        if (!file_path.startsWith(`${file.file_path}.backup`)) {
            write_file(file_path, content);
            return;
        }
        write_file(file_path, content.slice(0, 5));
        throw new Error("The disk is full.");
    });
    file.write({name: "new"});
    assert.deepEqual(file.read(), {name: "new"});

    fs.truncateSync(file.file_path);
    assert.deepEqual(file.read(), {name: "old"});
});

test("does not take a file that it cannot read for a missing one", (t) => {
    const file = make_file(t);
    // Nobody can read this like a file.
    fs.mkdirSync(file.file_path, {recursive: true});
    assert.throws(() => file.read(), /EISDIR/);
});

test("reads nothing if it cannot read the backup of a damaged file", (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    fs.mkdirSync(path.dirname(file.file_path), {recursive: true});
    fs.writeFileSync(file.file_path, "{");
    // Nobody can read this like a file.
    fs.mkdirSync(`${file.file_path}.backup`);
    assert.equal(file.read(), undefined);
});
