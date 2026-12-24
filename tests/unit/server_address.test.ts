import assert from "node:assert/strict";
import {test} from "node:test";

import * as server_address from "../../src/main/server_address.ts";

test("understands addresses the way people type them", () => {
    const origins = {
        "chat.zulip.org": "https://chat.zulip.org",
        "  Chat.Zulip.org/#narrow/is/starred ": "https://chat.zulip.org",
        "http://zulip.example.com:9991/login": "http://zulip.example.com:9991",
        "zulip.example.com:8443": "https://zulip.example.com:8443",
        "localhost:9991": "http://localhost:9991",
        "https://localhost": "https://localhost",
        "localhost.example.com": "https://localhost.example.com",
        " Your-Org1 ": "https://your-org1.zulipchat.com",
        localhost: "http://localhost",
        "https://zulip": "https://zulip",
        "https//chat.zulip.org": "https://chat.zulip.org",
        "https:/chat.zulip.org/login/": "https://chat.zulip.org",
        "HTTP//zulip.example.com": "http://zulip.example.com",
        "https.example.com": "https://https.example.com",
    };
    for (const [address, origin] of Object.entries(origins)) {
        assert.equal(server_address.parse_organization_address(address), origin);
    }
    for (const address of [
        "",
        "two words",
        "file:///etc/passwd",
        "ftp://example.com",
        "iago@example.com",
        "https://iago:secret@zulip.example.com",
    ]) {
        assert.equal(server_address.parse_organization_address(address), undefined, address);
    }
});

test("finds the invitation in an address", () => {
    const url = "https://example.zulipchat.com";
    const key = "abcdefghijklmnopqrstu234";
    const invitations = {
        [`${url}/join/${key}/`]: `${url}/join/${key}/`,
        [` example.zulipchat.com/join/${key} `]: `${url}/join/${key}`,
        [`${url}/accounts/do_confirm/${key}`]: `${url}/accounts/do_confirm/${key}`,
        [`${url}/join/${"0a".repeat(20)}/`]: `${url}/join/${"0a".repeat(20)}/`,
        [`${url}/join/${key}/?next=/logout#narrow`]: `${url}/join/${key}/`,
    };
    for (const [address, invitation] of Object.entries(invitations)) {
        assert.equal(server_address.parse_invitation(address, url), invitation);
    }
    for (const address of [
        "",
        "example",
        url,
        `${url}/join/`,
        `${url}/join/short/`,
        `${url}/join/${key}/more/`,
        `${url}/join/${key}/../../logout/`,
        `${url}/join/%61${key.slice(1)}/`,
        `${url}/other/join/${key}/`,
        `${url}/accounts/deactivate/${key}`,
        // Another organization has to answer for its own invitations.
        `https://other.zulipchat.com/join/${key}/`,
        `http://example.zulipchat.com/join/${key}/`,
        `${url}:8443/join/${key}/`,
    ]) {
        assert.equal(server_address.parse_invitation(address, url), undefined, address);
    }
});
