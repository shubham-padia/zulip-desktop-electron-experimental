import assert from "node:assert/strict";
import {test} from "node:test";

import {action_for_navigation} from "../../src/main/links.ts";

const organization_url = "https://chat.example.com";

test("keeps an organization's page in its own site", () => {
    const actions = {
        "https://chat.example.com/login/": "open_here",
        "https://example.com/": "open_in_browser",
        "http://chat.example.com/": "open_in_browser",
        "https://chat.example.com.evil.example/": "open_in_browser",
        "https://chat.example.com@evil.example/": "open_in_browser",
        "vscode://file/etc/passwd": "open_in_browser",
        "data:text/html,hello": "open_in_browser",
    };
    for (const [target_url, action] of Object.entries(actions)) {
        const current_url = "https://chat.example.com/#narrow/is/dm";
        assert.equal(
            action_for_navigation({organization_url, current_url, target_url}),
            action,
            target_url,
        );
    }
});

test("lets the user finish a login on another site", () => {
    const current_url = "https://login.example.com/start";
    const actions = {
        "https://login.example.com/password": "open_here",
        "https://second-factor.example.net/": "open_here",
        "https://chat.example.com/": "open_here",
        "vscode://file/etc/passwd": "open_in_browser",
    };
    for (const [target_url, action] of Object.entries(actions)) {
        assert.equal(
            action_for_navigation({organization_url, current_url, target_url}),
            action,
            target_url,
        );
    }
});
