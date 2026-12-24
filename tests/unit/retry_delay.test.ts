import assert from "node:assert/strict";
import {test} from "node:test";

import {get_retry_delay} from "../../src/main/retry_delay.ts";

test("waits longer after each failure, up to a limit", () => {
    assert.equal(get_retry_delay(1), 5000);
    assert.equal(get_retry_delay(4), 15_000);
    assert.equal(get_retry_delay(11), 300_000);
    assert.equal(get_retry_delay(1000), 300_000);
});
