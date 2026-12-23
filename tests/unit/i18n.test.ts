import assert from "node:assert/strict";
import {test} from "node:test";

import {$t, $t_html, set_language} from "../../src/shared/i18n.ts";

function unread_messages(count: number): string {
    return $t(
        {defaultMessage: "{count, plural, one {# unread message} other {# unread messages}}"},
        {count},
    );
}

test("translates a string, or falls back to English", (t) => {
    assert.equal(unread_messages(1), "1 unread message");

    set_language("de", {
        "{count, plural, one {# unread message} other {# unread messages}}":
            "{count, plural, one {# ungelesene Nachricht} other {# ungelesene Nachrichten}}",
    });
    t.after(() => {
        set_language("en", {});
    });
    assert.equal(unread_messages(1000), "1.000 ungelesene Nachrichten");
    assert.equal($t({defaultMessage: "Not translated yet"}), "Not translated yet");
});

test("uses English for a translation that is broken", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    set_language("de", {"Hello {name}": "Hallo {name"});
    t.after(() => {
        set_language("en", {});
    });
    assert.equal($t({defaultMessage: "Hello {name}"}, {name: "Ada"}), "Hello Ada");
    assert.notEqual(log_error.mock.callCount(), 0);
});

test("keeps the parts of a sentence with links in order", () => {
    const parts = $t_html(
        {defaultMessage: "<first>Find</first> or <second>create</second>"},
        {first: (text) => ({first: text}), second: (text) => ({second: text})},
    );
    assert.deepEqual(parts, [{first: "Find"}, " or ", {second: "create"}]);
});
