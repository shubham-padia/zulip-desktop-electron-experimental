import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import {make_zip} from "../../src/main/zip.ts";
import {unpack_zip} from "../lib/unpack_zip.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

test("makes a file that other programs can read", (t) => {
    const directory = make_temporary_directory(t);
    const contents = {
        "first.txt": "Hello\n".repeat(1000),
        "logs/second.txt": "ok",
        "empty.txt": "",
    };
    const zip_path = path.join(directory, "test.zip");
    fs.writeFileSync(
        zip_path,
        make_zip(
            Object.entries(contents).map(([name, content]) => ({
                name,
                content: Buffer.from(content),
            })),
        ),
    );
    unpack_zip(zip_path, directory);
    for (const [name, content] of Object.entries(contents)) {
        assert.equal(fs.readFileSync(path.join(directory, name), "utf8"), content);
    }
});
