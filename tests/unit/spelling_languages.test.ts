import assert from "node:assert/strict";
import {test} from "node:test";

import {
    choose_spelling_languages,
    get_default_spelling_languages,
} from "../../src/main/spelling_languages.ts";

test("finds the closest dictionary for each language", () => {
    const available = [
        "de",
        "de-DE",
        "en",
        "en-AU",
        "en-GB",
        "en-US",
        "es-419",
        "fr",
        "pt",
        "pt-BR",
        "pt-PT",
    ];
    const cases = [
        {wanted: ["en-US"], expected: ["en-US"]},
        {wanted: ["fr-CA"], expected: ["fr"]},
        {wanted: ["en-SG"], expected: ["en"]},
        {wanted: ["es-CL"], expected: ["es-419"]},
        {wanted: ["en-GB", "en"], expected: ["en-GB"]},
        {wanted: ["pt-PT", "pt"], expected: ["pt-PT"]},
        {wanted: ["de-DE", "de", "en-GB", "en", "fr"], expected: ["de-DE", "en-GB", "fr"]},
        {wanted: ["ja-JP", "pt-PT"], expected: ["pt-PT"]},
        {wanted: ["en-SG", "en-NZ"], expected: ["en"]},
        {wanted: ["de-DE", "fr", "pt-BR", "en-US"], expected: ["de-DE", "fr", "pt-BR"]},
        {wanted: ["ja-JP"], expected: []},
        {wanted: ["", "e"], expected: []},
    ];
    for (const {wanted, expected} of cases) {
        assert.deepEqual(choose_spelling_languages(wanted, available), expected);
    }
});

test("checks English if the computer names no language", () => {
    const available = ["de-DE", "en-US"];
    const cases = [
        {system_languages: ["de-DE", "de"], expected: ["de-DE"]},
        // LANG=C, and LANG=C.UTF-8.
        {system_languages: [], expected: ["en-US"]},
        {system_languages: ["c"], expected: ["en-US"]},
        // There is no dictionary for these.
        {system_languages: ["ja-JP"], expected: []},
        {system_languages: ["eu-ES", "eu"], expected: []},
    ];
    for (const {system_languages, expected} of cases) {
        assert.deepEqual(get_default_spelling_languages(system_languages, available), expected);
    }
});
