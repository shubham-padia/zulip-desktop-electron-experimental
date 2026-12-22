import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import {JsonFile} from "../../src/main/json_file.ts";
import {UpdateHistory} from "../../src/main/update_history.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

test("remembers the attempts and the announcement for one version", (t) => {
    const file = new JsonFile(path.join(make_temporary_directory(t), "update.json"));
    new UpdateHistory(file).record_attempt("6.0.1");
    assert.equal(new UpdateHistory(file).has_failed("6.0.1"), false);
    new UpdateHistory(file).record_attempt("6.0.1");
    new UpdateHistory(file).record_announcement("6.0.1");

    const history = new UpdateHistory(file);
    assert.equal(history.has_failed("6.0.1"), true);
    assert.equal(history.was_announced("6.0.1"), true);
    // A newer version may have fixed the problem.
    assert.equal(history.has_failed("6.0.2"), false);
    assert.equal(history.was_announced("6.0.2"), false);
    history.record_failure("6.0.2");
    assert.equal(history.has_failed("6.0.2"), true);
});

test("remembers it until the app quits if the file cannot be written", (t) => {
    t.mock.method(console, "error", () => undefined);
    const directory = make_temporary_directory(t);
    fs.writeFileSync(path.join(directory, "file"), "");
    const history = new UpdateHistory(new JsonFile(path.join(directory, "file", "update.json")));
    assert.equal(history.was_announced("6.0.1"), false);
    history.record_announcement("6.0.1");
    assert.equal(history.was_announced("6.0.1"), true);
});
