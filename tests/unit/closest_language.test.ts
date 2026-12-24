import assert from "node:assert/strict";
import {test} from "node:test";

import {find_closest_language} from "../../src/main/closest_language.ts";

test("finds the closest language", () => {
    const available = ["de", "en", "en-GB", "pt", "pt-PT", "zh-Hans", "zh-TW"];
    const cases = [
        {wanted: ["de-AT"], expected: "de"},
        {wanted: ["en-GB"], expected: "en-GB"},
        {wanted: ["en-IN"], expected: "en"},
        {wanted: ["pt-BR"], expected: "pt"},
        {wanted: ["zh-CN"], expected: "zh-Hans"},
        {wanted: ["zh-HK"], expected: "zh-TW"},
        {wanted: ["ja-JP", "de-DE"], expected: "de"},
        {wanted: ["not a language", "de"], expected: "de"},
        {wanted: ["ja-JP"], expected: undefined},
    ];
    for (const {wanted, expected} of cases) {
        assert.equal(find_closest_language(wanted, available), expected);
    }
});
