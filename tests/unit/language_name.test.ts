import assert from "node:assert/strict";
import {test} from "node:test";

import {name_of_language} from "../../src/shared/language_name.ts";

test("a language has its name in the language itself", () => {
    assert.equal(name_of_language("de-AT"), "Österreichisches Deutsch");
    assert.equal(name_of_language("fr"), "Français");
});

test("an unknown code stays as it is", () => {
    assert.equal(name_of_language("not a language"), "not a language");
});
