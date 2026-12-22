import assert from "node:assert/strict";
import path from "node:path";
import {test} from "node:test";

import {find_bundle_file} from "../../src/main/bundle_file.ts";

const ROOT = path.resolve("/bundle");

test("finds a file in the bundle", () => {
    assert.deepEqual(find_bundle_file(ROOT, new URL("app://shell/assets/index.css?v=1")), {
        content_type: "text/css; charset=utf-8",
        relative_path: path.join("assets", "index.css"),
    });
});

test("refuses anything else", () => {
    for (const url of [
        "app://other/index.html",
        "app://shell/",
        "app://shell/index",
        "app://shell/secret.json",
        "app://shell/..%2Fsecret.html",
        "app://shell/assets/..%2F..%2Fsecret.html",
        "app://shell/%E0.html",
    ]) {
        assert.equal(find_bundle_file(ROOT, new URL(url)), undefined, url);
    }
});
