import assert from "node:assert/strict";
import path from "node:path";
import {type TestContext, test} from "node:test";
import {inspect} from "node:util";

import {JsonFile} from "../../src/main/json_file.ts";
import {ManagedOrganizations} from "../../src/main/managed_organizations.ts";
import {OrganizationStore} from "../../src/main/organization_store.ts";
import type {ServerSettings} from "../../src/main/server_settings.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

function make_store(t: TestContext): OrganizationStore {
    return new OrganizationStore(
        new JsonFile(path.join(make_temporary_directory(t), "organizations.json")),
    );
}

function make_response(url: string): Response {
    return Response.json({realm_uri: url, realm_name: url, realm_icon: "/icon.png"});
}

function make_server_settings(url: string): ServerSettings {
    return {url, name: url, icon_url: null, server_version: "12.0", feature_level: 400};
}

async function fetch(url: string): Promise<Response> {
    return make_response(new URL(url).origin);
}

function urls(store: OrganizationStore): string[] {
    return store.organizations.map(({url}) => url);
}

test("adds the organizations in order, once", async (t) => {
    const store = make_store(t);
    const addresses = ["https://b.example.com", "a.example.com"];
    const managed_organizations = new ManagedOrganizations(fetch, store, addresses);
    await managed_organizations.add_missing();
    assert.deepEqual(urls(store), ["https://b.example.com", "https://a.example.com"]);

    await new ManagedOrganizations(fetch, store, addresses).add_missing();
    assert.equal(store.organizations.length, 2);
});

test("does not take a short name for an organization on Zulip Cloud", async (t) => {
    const store = make_store(t);
    await new ManagedOrganizations(fetch, store, ["zulip"]).add_missing();
    assert.deepEqual(urls(store), ["https://zulip"]);
});

test("knows which organizations are managed", (t) => {
    const store = make_store(t);
    const managed = store.add(make_server_settings("https://a.example.com"));
    const own = store.add(make_server_settings("https://a.example.com.evil.example"));
    const managed_organizations = new ManagedOrganizations(fetch, store, ["a.example.com"]);
    assert.equal(managed_organizations.is_managed(managed), true);
    assert.equal(managed_organizations.is_managed(own), false);
});

test("remembers which server an address leads to", async (t) => {
    const store = make_store(t);
    const {organization_id} = store.add(make_server_settings("https://new.example.com"));
    let request_count = 0;
    let change_count = 0;
    store.on("change", () => {
        change_count += 1;
    });
    const start = (addresses: string[]): ManagedOrganizations =>
        new ManagedOrganizations(
            async () => {
                request_count += 1;
                return make_response("https://new.example.com");
            },
            store,
            addresses,
        );
    const is_managed = (managed_organizations: ManagedOrganizations): boolean =>
        managed_organizations.is_managed(store.get(organization_id)!);

    const first_start = start(["old.example.com"]);
    await first_start.add_missing();
    assert.deepEqual(urls(store), ["https://new.example.com"]);
    assert.equal(is_managed(first_start), true);
    assert.equal(change_count, 1);

    const next_start = start(["old.example.com"]);
    assert.equal(is_managed(next_start), true);
    await next_start.add_missing();
    assert.equal(request_count, 1);

    // The administrator can also stop choosing it.
    assert.equal(is_managed(start([])), false);
});

test("adds an organization whose server does not answer", async (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const store = make_store(t);
    const managed_organizations = new ManagedOrganizations(
        async (url) => {
            if (url.startsWith("https://blog.example.com")) {
                return new Response("<html>");
            }
            if (url.startsWith("https://offline.example.com")) {
                throw new Error("net::ERR_INTERNET_DISCONNECTED");
            }
            return fetch(url);
        },
        store,
        ["two words", "blog.example.com", "offline.example.com", "chat.example.com"],
    );
    await managed_organizations.add_missing();
    assert.deepEqual(
        store.organizations.map(({url, name}) => [url, name]),
        [
            ["https://blog.example.com", "blog.example.com"],
            ["https://offline.example.com", "offline.example.com"],
            ["https://chat.example.com", "https://chat.example.com"],
        ],
    );
    assert.equal(
        store.organizations.every((organization) => managed_organizations.is_managed(organization)),
        true,
    );
    assert.equal(log_error.mock.callCount(), 2);
    // People attach the log to public bug reports.
    assert.doesNotMatch(inspect(log_error.mock.calls), /example|two words/);
});

test("adds the other organizations when one cannot be saved", async (t) => {
    const store = make_store(t);
    const log_error = t.mock.method(console, "error", () => undefined);
    const add = t.mock.method(store, "add");
    add.mock.mockImplementationOnce(() => {
        throw new Error("ENOSPC: no space left on device");
    });
    const addresses = ["a.example.com", "b.example.com"];
    await new ManagedOrganizations(fetch, store, addresses).add_missing();
    assert.deepEqual(urls(store), ["https://b.example.com"]);
    assert.equal(log_error.mock.callCount(), 1);

    await new ManagedOrganizations(fetch, store, addresses).add_missing();
    assert.deepEqual(urls(store), ["https://b.example.com", "https://a.example.com"]);
});

test("still manages an organization whose server has moved", async (t) => {
    const store = make_store(t);
    const {organization_id} = store.add(make_server_settings("https://a.example.com"));
    store.update(organization_id, {
        url: "https://c.example.com",
        earlier_urls: ["https://a.example.com", "https://b.example.com"],
    });
    for (const address of ["a.example.com", "b.example.com", "c.example.com"]) {
        const managed_organizations = new ManagedOrganizations(fetch, store, [address]);
        await managed_organizations.add_missing();
        assert.deepEqual(urls(store), ["https://c.example.com"]);
        assert.equal(managed_organizations.is_managed(store.organizations[0]!), true);
    }
});
