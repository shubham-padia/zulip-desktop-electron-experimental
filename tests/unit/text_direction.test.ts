import assert from "node:assert/strict";
import {test} from "node:test";

import {get_text_direction} from "../../src/shared/text_direction.ts";

test("some languages are written from right to left", () => {
    assert.equal(get_text_direction("ar"), "rtl");
    assert.equal(get_text_direction("fa-IR"), "rtl");
    assert.equal(get_text_direction("de"), "ltr");
    assert.equal(get_text_direction("zh-Hans"), "ltr");
});
