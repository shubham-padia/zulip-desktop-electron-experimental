import assert from "node:assert/strict";
import {test} from "node:test";

import {get_failure_from_error, is_failure} from "../../src/shared/connection.ts";

test("knows which connections have a problem", () => {
    assert.equal(is_failure({status: "loading"}), false);
    assert.equal(is_failure({status: "ready"}), false);
    assert.equal(is_failure({status: "crashed"}), true);
    assert.equal(is_failure(get_failure_from_error("ERR_CERT_DATE_INVALID")), true);
});
