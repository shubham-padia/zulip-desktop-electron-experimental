import assert from "node:assert/strict";
import {test} from "node:test";

import {starts_with_window, with_shown_window} from "../../src/main/window_switches.ts";

function is_shown(arguments_: string[], start_hidden: boolean): boolean {
    return starts_with_window((name) => arguments_.includes(`--${name}`), {start_hidden});
}

test("starts without a window if the login or the settings say so", () => {
    assert.equal(is_shown([], false), true);
    assert.equal(is_shown([], true), false);
    assert.equal(is_shown(["--hidden"], false), false);
});

test("shows the window after a restart that the user asked for", () => {
    for (const arguments_ of [[], ["--hidden"], ["--shown"]]) {
        const new_arguments = with_shown_window(["--other", ...arguments_]);
        assert.deepEqual(new_arguments, ["--other", "--shown"]);
        assert.equal(is_shown(new_arguments, true), true);
    }
});
