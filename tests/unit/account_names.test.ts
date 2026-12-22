import assert from "node:assert/strict";
import {test} from "node:test";

import {display_name} from "../../src/main/account_names.ts";
import type {Organization} from "../../src/main/organization_store.ts";

function make_organization(
    organization_id: string,
    changes: Partial<Organization> = {},
): Organization {
    return {
        organization_id,
        url: "https://chat.example.com",
        session_partition: `persist:${organization_id}`,
        name: "Example",
        icon_url: null,
        server_version: "12.0",
        feature_level: 400,
        ...changes,
    };
}

// Without the invisible marks around each name.
function display_names(organizations: Organization[], is_logged_out = false): string[] {
    return organizations.map((organization) =>
        display_name(organization, organizations, {is_logged_out}).replaceAll(
            /[\u{2068}\u{2069}]/gu,
            "",
        ),
    );
}

const ADA = {full_name: "Ada", email: "ada@example.com"};
const ADA_ADMIN = {full_name: "Ada", email: "admin@example.com"};
const GRACE = {full_name: "Grace", email: "grace@example.com"};

test("tells only accounts on the same server apart", () => {
    assert.deepEqual(
        display_names([
            make_organization("1", {user: ADA}),
            make_organization("2", {user: ADA, url: "https://other.example.com"}),
        ]),
        ["Example", "Example"],
    );
    assert.deepEqual(
        display_names([make_organization("1", {user: ADA}), make_organization("2", {user: GRACE})]),
        ["Example (Ada)", "Example (Grace)"],
    );
});

test("says that nobody is logged in only if that is true", () => {
    const organizations = [make_organization("1", {user: ADA}), make_organization("2")];
    assert.deepEqual(display_names(organizations, true), [
        "Example (Ada)",
        "Example (not logged in)",
    ]);
    // The server may be down.
    assert.deepEqual(display_names(organizations, false), ["Example (Ada)", "Example"]);
});

test("keeps the names while only one of two accounts has moved", () => {
    const old_url = "https://chat.example.com";
    assert.deepEqual(
        display_names([
            make_organization("1", {user: ADA, url: old_url}),
            make_organization("2", {
                user: GRACE,
                url: "https://new.example.com",
                earlier_urls: [old_url],
            }),
        ]),
        ["Example (Ada)", "Example (Grace)"],
    );
});

test("shows the email address if two accounts have the same name", () => {
    assert.deepEqual(
        display_names([
            make_organization("1", {user: ADA}),
            make_organization("2", {user: ADA_ADMIN}),
            make_organization("3", {user: GRACE}),
        ]),
        ["Example (ada@example.com)", "Example (admin@example.com)", "Example (Grace)"],
    );
});
