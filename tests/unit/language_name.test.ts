import assert from "node:assert/strict";
import {test} from "node:test";

import {name_of_language, name_of_translation} from "../../src/shared/language_name.ts";

test("a language has its name in the language itself", () => {
    assert.equal(name_of_language("de-AT"), "Deutsch (Österreich)");
    assert.equal(name_of_language("fr"), "Français");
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
        assert.equal(name_of_language(locale), name);
    }
});

test("a translation for one of several countries says which one it is", () => {
    assert.equal(name_of_translation("en"), "English (United States)");
    assert.equal(name_of_translation("en-GB"), "English (United Kingdom)");
    assert.equal(name_of_translation("pt"), "Português (Brasil)");
    assert.equal(name_of_translation("fr"), "Français");
});

test("an unknown code stays as it is", () => {
    assert.equal(name_of_language("not a language"), "not a language");
});
