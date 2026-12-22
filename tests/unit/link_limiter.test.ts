import assert from "node:assert/strict";
import {test} from "node:test";

import {LinkLimiter} from "../../src/main/link_limiter.ts";

test("allows a few links at a time", (t) => {
    t.mock.timers.enable({apis: ["Date"]});
    const limiter = new LinkLimiter();
    const results = Array.from({length: 7}, () => limiter.try_to_open());
    assert.deepEqual(results, [true, true, true, true, true, false, false]);

    t.mock.timers.tick(9999);
    assert.equal(limiter.try_to_open(), false);
    t.mock.timers.tick(1);
    assert.equal(limiter.try_to_open(), true);
});
