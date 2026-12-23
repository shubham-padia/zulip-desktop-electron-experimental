import assert from "node:assert/strict";
import {test} from "node:test";

import {BurstLimiter} from "../../src/main/burst_limiter.ts";

test("allows a few at a time", (t) => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    t.mock.timers.enable({apis: ["Date"], now: 1_000_000});
    const limiter = new BurstLimiter(5, 10_000);
    const results = Array.from({length: 7}, () => limiter.try_next());
    assert.deepEqual(results, [true, true, true, true, true, false, false]);

    now = 9999;
    // Someone has set the clock back.
    t.mock.timers.setTime(0);
    assert.equal(limiter.try_next(), false);
    now = 10_000;
    assert.equal(limiter.try_next(), true);
});
