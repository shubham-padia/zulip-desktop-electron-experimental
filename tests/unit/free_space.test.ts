import assert from "node:assert/strict";
import path from "node:path";
import {test} from "node:test";

import {get_free_space} from "../../src/main/free_space.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

test("only finds the free space of a folder that exists", (t) => {
    const directory = make_temporary_directory(t);
    assert.ok(get_free_space(directory)! > 0);
    assert.equal(get_free_space(path.join(directory, "missing")), undefined);
});
