import assert from "node:assert/strict";
import {test} from "node:test";

import * as account_names from "../../src/main/account_names.ts";
import type {Organization} from "../../src/main/organization_store.ts";

import * as example_organizations from "./lib/example_organizations.ts";

function make_organization(
    organization_id: string,
    changes: Partial<Organization> = {},
): Organization {
    return {
        ...example_organizations.make_server_settings(),
        organization_id,
        session_partition: `persist:${organization_id}`,
        ...changes,
    };
}

// Without the invisible marks around each name.
function display_names(organizations: Organization[], is_logged_out = false): string[] {
    return organizations.map((organization) =>
        account_names
            .get_display_name(organization, organizations, {is_logged_out})
            .replaceAll(/[\u{2068}\u{2069}]/gu, ""),
    );
}

const ACUTE_ACCENT = "\u{301}";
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

test("describes an account with a letter and the email address", () => {
    const organizations = [
        make_organization("1", {user: {...ADA, full_name: ` e${ACUTE_ACCENT}lodie`}}),
        make_organization("2", {user: {...GRACE, full_name: " "}}),
        make_organization("3"),
        make_organization("4", {user: ADA, url: "https://other.example.com"}),
    ];
    assert.deepEqual(
        organizations.map((organization) =>
            account_names.describe_account(organization, organizations),
        ),
        [
            {mark: `E${ACUTE_ACCENT}`, email: "ada@example.com"},
            {mark: "", email: "grace@example.com"},
            null,
            null,
        ],
    );
});

test("takes the first letter that people can see", () => {
    const ZERO_WIDTH_SPACE = "\u{200B}";
    const WORD_JOINER = "\u{2060}";
    const EMPTY_BRAILLE_PATTERN = "\u{2800}";
    const organizations = [
        make_organization("1", {user: {...ADA, full_name: `${ZERO_WIDTH_SPACE} ada`}}),
        make_organization("2", {user: {...GRACE, full_name: `${WORD_JOINER}grace`}}),
        make_organization("3", {user: {...ADA_ADMIN, full_name: ZERO_WIDTH_SPACE}}),
        make_organization("4", {user: {...ADA, full_name: `${EMPTY_BRAILLE_PATTERN}zoe`}}),
    ];
    assert.deepEqual(
        organizations.map(
            (organization) => account_names.describe_account(organization, organizations)?.mark,
        ),
        ["A", "G", "", "Z"],
    );
});

test("numbers the accounts if two have the same letter", () => {
    const personal = make_organization("a", {user: {...ADA, full_name: "ada"}});
    const admin = make_organization("b", {user: {...ADA_ADMIN, full_name: "Ada (admin)"}});
    const other = make_organization("c", {user: GRACE});
    function marks(organizations: Organization[]): (string | undefined)[] {
        return organizations.map(
            (organization) => account_names.describe_account(organization, organizations)?.mark,
        );
    }
    assert.deepEqual(marks([personal, other]), ["A", "G"]);
    assert.deepEqual(marks([personal, admin, other]), ["1", "2", "3"]);
    // Moving an organization does not change its number.
    assert.deepEqual(marks([other, admin, personal]), ["3", "2", "1"]);
});
