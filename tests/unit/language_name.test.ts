import assert from "node:assert/strict";
import {test} from "node:test";

import * as language_name from "../../src/shared/language_name.ts";

test("a language has its name in the language itself", () => {
    assert.equal(language_name.get_language_display_name("de-AT"), "Deutsch (Österreich)");
    assert.equal(language_name.get_language_display_name("fr"), "Français");
});

test("a language that Chromium cannot name has its name too", () => {
    const names = {
        be: "Беларуская",
        bqi: "Bakhtiari",
        cy: "Cymraeg",
        eu: "Euskara",
        fo: "Føroyskt",
        gl: "Galego",
        hy: "Հայերեն",
        mn: "Монгол",
        nn: "Norsk nynorsk",
        si: "සිංහල",
        sq: "Shqip",
        tg: "Тоҷикӣ",
    };
    for (const [locale, name] of Object.entries(names)) {
        assert.equal(language_name.get_language_display_name(locale), name);
    }
});

test("a translation for one of several countries says which one it is", () => {
    assert.equal(language_name.get_translation_display_name("en"), "English (United States)");
    assert.equal(language_name.get_translation_display_name("en-GB"), "English (United Kingdom)");
    assert.equal(language_name.get_translation_display_name("pt"), "Português (Brasil)");
    assert.equal(language_name.get_translation_display_name("fr"), "Français");
});

test("an unknown code stays as it is", () => {
    assert.equal(language_name.get_language_display_name("not a language"), "not a language");
});
