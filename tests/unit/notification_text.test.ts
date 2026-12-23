import assert from "node:assert/strict";
import {test} from "node:test";

import {notification_text} from "../../src/shared/notification_text.ts";

const TEXT = 'a < b &amp; <a href="https://example.com">c</a>';

test("Linux does not read the text of a notification as HTML", () => {
    assert.equal(
        notification_text(TEXT, {platform: "linux", env: {}}),
        'a &lt; b &amp;amp; &lt;a href="https://example.com"&gt;c&lt;/a&gt;',
    );
});

test("the text stays the same where it is not HTML", () => {
    for (const program of [
        {platform: "darwin", env: {}},
        {platform: "win32", env: {}},
        {platform: "linux", env: {SNAP: "/snap/zulip/1"}},
        {platform: "linux", env: {FLATPAK_ID: "org.zulip.Zulip"}},
    ] as const) {
        assert.equal(notification_text(TEXT, program), TEXT);
    }
});
