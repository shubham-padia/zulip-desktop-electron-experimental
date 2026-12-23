import assert from "node:assert/strict";
import fs from "node:fs";
import {test} from "node:test";

import {get_error_code} from "../../src/main/error_code.ts";

test("reads the code of an error of the operating system", () => {
    assert.throws(
        () => fs.readFileSync("/no/such/file"),
        (error) => get_error_code(error) === "ENOENT",
    );
});

test("other errors have no such code", () => {
    assert.equal(get_error_code(new Error("ENOENT")), undefined);
    assert.equal(get_error_code(Object.assign(new Error("Failed."), {code: 2})), undefined);
    assert.equal(get_error_code({code: "ENOENT"}), undefined);
});
