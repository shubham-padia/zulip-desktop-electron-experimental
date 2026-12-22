import assert from "node:assert/strict";
import {test} from "node:test";

import {type Release, find_wrong_marks} from "../../tools/release-marks.ts";

function release(tagName: string, mark?: "latest" | "prerelease"): Release {
    return {tagName, isPrerelease: mark === "prerelease", isLatest: mark === "latest"};
}

test("keeps the newest stable version as the latest release", () => {
    const older = [release("v6.0.9"), release("v5.12.3")];
    assert.deepEqual(find_wrong_marks([release("v6.0.10", "latest"), ...older]), []);
    // A fix for an old version was published last.
    assert.deepEqual(
        find_wrong_marks([release("v5.12.4", "latest"), release("v6.0.10"), ...older]),
        ["v6.0.10 --latest"],
    );
});

test("marks beta versions, even if one became the latest release", () => {
    assert.deepEqual(find_wrong_marks([release("v6.1.0-beta.1", "latest"), release("v6.0.1")]), [
        "v6.1.0-beta.1 --prerelease",
        "v6.0.1 --latest",
    ]);
    assert.deepEqual(
        find_wrong_marks([release("v6.1.0-beta.1", "prerelease"), release("v6.0.1", "latest")]),
        [],
    );
});

test("leaves a stable version alone that is marked as a pre-release", () => {
    assert.deepEqual(
        find_wrong_marks([release("v6.0.2", "prerelease"), release("v6.0.1", "latest")]),
        [],
    );
});
