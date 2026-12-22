import assert from "node:assert/strict";
import {test} from "node:test";

import {RateLimiter} from "../../src/main/rate_limiter.ts";

test("does the first action at once, and later only the newest", (t) => {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const limiter = new RateLimiter(1000);
    const done: string[] = [];
    const run = (name: string): void => {
        limiter.run(() => {
            done.push(name);
        });
    };
    run("first");
    run("second");
    run("third");
    assert.deepEqual(done, ["first"]);

    t.mock.timers.tick(1000);
    assert.deepEqual(done, ["first", "third"]);
    run("fourth");
    assert.deepEqual(done, ["first", "third"]);
    t.mock.timers.tick(1000);
    assert.deepEqual(done, ["first", "third", "fourth"]);

    t.mock.timers.tick(1000);
    run("fifth");
    assert.deepEqual(done, ["first", "third", "fourth", "fifth"]);
});
