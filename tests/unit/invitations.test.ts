import assert from "node:assert/strict";
import {type TestContext, test} from "node:test";

import * as invitations from "../../src/main/invitations.ts";
import type {OrganizationStore} from "../../src/main/organization_store.ts";

import * as example_organizations from "./lib/example_organizations.ts";

const ORGANIZATION_URL = "https://chat.example.com";
const INVITATION = `${ORGANIZATION_URL}/join/abcdefghijklmnopqrstu234/`;

class FakePage {
    readonly url = ORGANIZATION_URL;
    is_replaceable = true;
    is_waiting_for_email = false;
    readonly opened_urls: string[] = [];

    open_view(url: string): void {
        this.opened_urls.push(url);
    }
}

// Starts with two accounts on one server.  The second one is active.
function set_up(t: TestContext): {
    organizations: OrganizationStore;
    first: FakePage;
    second: FakePage;
    pages: {active_page: FakePage | undefined; get: (id: string) => FakePage | undefined};
} {
    const organizations = example_organizations.make_organization_store(t);
    const {organization_id: first_id} = organizations.add(
        example_organizations.make_server_settings({url: ORGANIZATION_URL}),
    );
    const {organization_id: second_id} = organizations.add_account(organizations.get(first_id)!);
    organizations.set_active(second_id);
    const first = new FakePage();
    const second = new FakePage();
    const all_pages = new Map([
        [first_id, first],
        [second_id, second],
    ]);
    return {
        organizations,
        first,
        second,
        pages: {active_page: second, get: (organization_id) => all_pages.get(organization_id)},
    };
}

test("opens an invitation in the first page that can give way", (t) => {
    const {organizations, first, second, pages} = set_up(t);
    assert.equal(invitations.open_invitation(INVITATION, organizations, pages), true);
    assert.deepEqual(first.opened_urls, [INVITATION]);
    assert.deepEqual(second.opened_urls, []);
    assert.equal(organizations.active_organization, organizations.organizations[0]);

    first.is_replaceable = false;
    assert.equal(invitations.open_invitation(INVITATION, organizations, pages), true);
    assert.deepEqual(second.opened_urls, [INVITATION]);
    assert.equal(organizations.active_organization, organizations.organizations[1]);
});

test("prefers the page that waits for the link in an email", (t) => {
    const {organizations, first, second, pages} = set_up(t);
    second.is_waiting_for_email = true;
    assert.equal(invitations.open_invitation(INVITATION, organizations, pages), true);
    assert.deepEqual(first.opened_urls, []);
    assert.deepEqual(second.opened_urls, [INVITATION]);
});

test("leaves every page that the user could lose something in", (t) => {
    const {organizations, first, second, pages} = set_up(t);
    first.is_replaceable = false;
    second.is_replaceable = false;
    assert.equal(invitations.open_invitation(INVITATION, organizations, pages), false);
    assert.equal(invitations.open_invitation(ORGANIZATION_URL, organizations, pages), false);
    assert.deepEqual([...first.opened_urls, ...second.opened_urls], []);
    assert.equal(organizations.active_organization, organizations.organizations[1]);
});

test("opens the invitation to an organization that the user has just added", (t) => {
    const {second, pages} = set_up(t);
    invitations.open_invitation_in_new_page(ORGANIZATION_URL, pages);
    assert.deepEqual(second.opened_urls, []);
    invitations.open_invitation_in_new_page(INVITATION, pages);
    assert.deepEqual(second.opened_urls, [INVITATION]);

    pages.active_page = undefined;
    invitations.open_invitation_in_new_page(INVITATION, pages);
    assert.deepEqual(second.opened_urls, [INVITATION]);
});
