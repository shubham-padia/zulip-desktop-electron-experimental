import assert from "node:assert/strict";
import path from "node:path";
import {type TestContext, test} from "node:test";

import {JsonFile} from "../../src/main/json_file.ts";
import {OrganizationRefresher} from "../../src/main/organization_refresher.ts";
import {type Organization, OrganizationStore} from "../../src/main/organization_store.ts";
import type {Fetch} from "../../src/main/server_settings.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

const NEW_SETTINGS = {
    realm_uri: "https://chat.example.com",
    realm_name: "New name",
    realm_icon: "/icon.png",
    zulip_version: "12.0",
    zulip_feature_level: 400,
};

async function answer(): Promise<Response> {
    return Response.json(NEW_SETTINGS);
}

// Lets the promises of a refresh with a fake server finish.
async function wait_for_refresh(): Promise<void> {
    await new Promise(setImmediate);
}

function set_up(
    t: TestContext,
    fetch: Fetch,
): {store: OrganizationStore; organization: Organization; refresher: OrganizationRefresher} {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const store = new OrganizationStore(
        new JsonFile(path.join(make_temporary_directory(t), "organizations.json")),
    );
    const organization = store.add({
        url: "https://chat.example.com",
        name: "Old name",
        icon_url: null,
        server_version: "11.0",
        feature_level: 1,
    });
    const {organization_id} = organization;
    const refresher = new OrganizationRefresher({
        organization_id,
        organizations: store,
        fetch,
    });
    return {store, organization, refresher};
}

test("follows the server, and saves only what has changed", async (t) => {
    const {store, organization, refresher} = set_up(t, answer);
    const on_change = t.mock.fn();
    store.on("change", on_change);
    refresher.refresh();
    await wait_for_refresh();
    assert.deepEqual(store.organizations, [
        {
            ...organization,
            name: "New name",
            icon_url: "https://chat.example.com/icon.png",
            server_version: "12.0",
            feature_level: 400,
        },
    ]);

    t.mock.timers.tick(3000);
    refresher.refresh();
    await wait_for_refresh();
    assert.equal(on_change.mock.callCount(), 1);
});

test("asks the server only every few seconds", async (t) => {
    const fetch = t.mock.fn(answer);
    const {refresher} = set_up(t, fetch);
    for (let count = 0; count < 2000; count += 1) {
        refresher.refresh();
    }
    assert.equal(fetch.mock.callCount(), 1);

    // The last change must not get lost.
    t.mock.timers.tick(3000);
    assert.equal(fetch.mock.callCount(), 2);
    t.mock.timers.tick(3000);
    assert.equal(fetch.mock.callCount(), 2);
    await wait_for_refresh();
});

test("ignores an answer that is older than the last one", async (t) => {
    const slow_answer = Promise.withResolvers<Response>();
    const answers = [
        slow_answer.promise,
        Promise.resolve(Response.json({...NEW_SETTINGS, realm_name: "Newest name"})),
    ];
    const {store, refresher} = set_up(t, async () => answers.shift()!);
    refresher.refresh();
    t.mock.timers.tick(3000);
    refresher.refresh();
    await wait_for_refresh();
    slow_answer.resolve(await answer());
    await wait_for_refresh();
    assert.equal(store.organizations[0]!.name, "Newest name");
});

test("keeps what it knows when the server does not answer", async (t) => {
    const {store, organization, refresher} = set_up(t, async () => {
        throw new Error("net::ERR_NAME_NOT_RESOLVED");
    });
    refresher.refresh();
    await wait_for_refresh();
    assert.deepEqual(store.organizations, [organization]);
});

test("does not bring back an organization that was removed", async (t) => {
    const {store, organization, refresher} = set_up(t, answer);
    refresher.refresh();
    store.remove(organization.organization_id);
    await wait_for_refresh();
    assert.deepEqual(store.organizations, []);
});
