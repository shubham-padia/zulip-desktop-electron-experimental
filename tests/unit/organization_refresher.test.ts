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
    may_move = (): boolean => true,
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
        may_move,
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

test("does not ask about an organization that was removed", async (t) => {
    const fetch = t.mock.fn(answer);
    const {store, organization, refresher} = set_up(t, fetch);
    refresher.refresh();
    refresher.refresh();
    store.remove(organization.organization_id);
    t.mock.timers.tick(3000);
    await wait_for_refresh();
    assert.equal(fetch.mock.callCount(), 1);
});

type FakeServer = {
    // The address that it calls its own.
    realm_uri: string;
    // Where it sends every request.
    redirect_to?: string;
};

function serve(servers: Record<string, FakeServer>): Fetch {
    return async (url, options) => {
        const server = servers[new URL(url).origin];
        if (server?.redirect_to !== undefined && options.redirect === "error") {
            throw new Error("Redirect was cancelled");
        }
        const last_server =
            server?.redirect_to === undefined ? server : servers[server.redirect_to];
        if (last_server === undefined) {
            throw new Error("net::ERR_NAME_NOT_RESOLVED");
        }
        return Response.json({...NEW_SETTINGS, realm_uri: last_server.realm_uri});
    };
}

const OLD_URL = "https://chat.example.com";
const NEW_URL = "https://new.example.com";
const NEWER_URL = "https://newer.example.com";

test("follows a server once in each run, and remembers its addresses", async (t) => {
    const servers: Record<string, FakeServer> = {
        [OLD_URL]: {realm_uri: NEW_URL, redirect_to: NEW_URL},
        [NEW_URL]: {realm_uri: NEW_URL},
        [NEWER_URL]: {realm_uri: NEWER_URL},
    };
    const {store, organization, refresher} = set_up(t, serve(servers));
    const {organization_id, session_partition} = organization;
    // The log file leaves out console.info().
    const log = t.mock.method(console, "log", () => undefined);
    refresher.refresh();
    await wait_for_refresh();
    assert.equal(log.mock.callCount(), 1);
    assert.partialDeepStrictEqual(store.organizations, [
        {organization_id, session_partition, url: NEW_URL, earlier_urls: [OLD_URL]},
    ]);

    // Two addresses can name each other.
    servers[NEW_URL] = {realm_uri: NEWER_URL};
    t.mock.timers.tick(3000);
    refresher.refresh();
    await wait_for_refresh();
    assert.equal(store.organizations[0]!.url, NEW_URL);

    t.mock.timers.tick(3000);
    const next_start = new OrganizationRefresher({
        organization_id,
        organizations: store,
        fetch: serve(servers),
        may_move: () => true,
    });
    next_start.refresh();
    await wait_for_refresh();
    assert.partialDeepStrictEqual(store.organizations, [
        {url: NEWER_URL, earlier_urls: [OLD_URL, NEW_URL]},
    ]);

    // The app has to delete the data of all of them.
    store.remove(organization_id);
    assert.deepEqual(
        store.removed_organizations,
        [NEWER_URL, OLD_URL, NEW_URL].map((url) => ({url, session_partition})),
    );
});

test("follows a server that moves after another change", async (t) => {
    t.mock.method(console, "log", () => undefined);
    const servers: Record<string, FakeServer> = {[OLD_URL]: {realm_uri: OLD_URL}};
    const {store, refresher} = set_up(t, serve(servers));
    refresher.refresh();
    await wait_for_refresh();
    assert.partialDeepStrictEqual(store.organizations, [{url: OLD_URL, name: "New name"}]);

    servers[OLD_URL] = {realm_uri: NEW_URL};
    servers[NEW_URL] = {realm_uri: NEW_URL};
    t.mock.timers.tick(3000);
    refresher.refresh();
    await wait_for_refresh();
    assert.equal(store.organizations[0]!.url, NEW_URL);
});

test("follows a server later if the app cannot save its address at first", async (t) => {
    t.mock.method(console, "log", () => undefined);
    t.mock.method(console, "error", () => undefined);
    const fetch = serve({[OLD_URL]: {realm_uri: NEW_URL}, [NEW_URL]: {realm_uri: NEW_URL}});
    const {store, refresher} = set_up(t, fetch);
    t.mock.method(store, "update").mock.mockImplementationOnce(() => {
        throw new Error("ENOSPC");
    });
    refresher.refresh();
    await wait_for_refresh();
    assert.equal(store.organizations[0]!.url, OLD_URL);

    t.mock.timers.tick(3000);
    refresher.refresh();
    await wait_for_refresh();
    assert.equal(store.organizations[0]!.url, NEW_URL);
});

test("does not count the current address as an earlier one after a move back", async (t) => {
    t.mock.method(console, "log", () => undefined);
    const fetch = serve({[OLD_URL]: {realm_uri: NEW_URL}, [NEW_URL]: {realm_uri: NEW_URL}});
    const {store, organization, refresher} = set_up(t, fetch);
    store.update(organization.organization_id, {earlier_urls: [NEW_URL]});
    refresher.refresh();
    await wait_for_refresh();
    assert.partialDeepStrictEqual(store.organizations, [{url: NEW_URL}]);
    assert.deepEqual(store.organizations[0]!.earlier_urls, [OLD_URL]);
});

test("does not close a page that the user has started to use", async (t) => {
    let is_used = false;
    const serve_both = serve({[OLD_URL]: {realm_uri: NEW_URL}, [NEW_URL]: {realm_uri: NEW_URL}});
    const {store, refresher} = set_up(
        t,
        async (url, options) => {
            // The user does not wait for the answers.
            is_used = true;
            return serve_both(url, options);
        },
        () => !is_used,
    );
    refresher.refresh();
    await wait_for_refresh();
    assert.partialDeepStrictEqual(store.organizations, [{url: OLD_URL, name: "New name"}]);
});

test("follows a slow server that the app has to ask twice", async (t) => {
    t.mock.method(console, "log", () => undefined);
    const slow_answer = Promise.withResolvers<Response>();
    const serve_both = serve({[OLD_URL]: {realm_uri: NEW_URL}, [NEW_URL]: {realm_uri: NEW_URL}});
    let is_first = true;
    const {store, refresher} = set_up(t, async (url, options) => {
        if (is_first) {
            is_first = false;
            return slow_answer.promise;
        }
        return serve_both(url, options);
    });
    refresher.refresh();
    // Something else has changed before the server answers.
    refresher.refresh();
    t.mock.timers.tick(3000);
    slow_answer.reject(new Error("The request was cancelled."));
    await wait_for_refresh();
    assert.equal(store.organizations[0]!.url, NEW_URL);
});

const ADDRESSES_TO_REFUSE: {name: string; servers: Record<string, FakeServer>}[] = [
    {name: "does not answer", servers: {}},
    {name: "calls itself something else", servers: {[NEW_URL]: {realm_uri: NEWER_URL}}},
    {
        name: "only leads back",
        servers: {[NEW_URL]: {realm_uri: NEW_URL, redirect_to: OLD_URL}},
    },
    {name: "only answers without https", servers: {"http://new.example.com": {realm_uri: NEW_URL}}},
];

for (const {name, servers} of ADDRESSES_TO_REFUSE) {
    test(`stays at the address if the new one ${name}`, async (t) => {
        const fetch = serve({
            [OLD_URL]: {realm_uri: NEW_URL.replace("https:", "http:")},
            ...servers,
        });
        const {store, refresher} = set_up(t, fetch);
        refresher.refresh();
        await wait_for_refresh();
        assert.partialDeepStrictEqual(store.organizations, [{url: OLD_URL, name: "New name"}]);
        assert.equal(store.organizations[0]!.earlier_urls, undefined);
    });
}

test("does not add the same organization twice", async (t) => {
    const fetch = serve({[OLD_URL]: {realm_uri: NEW_URL}, [NEW_URL]: {realm_uri: NEW_URL}});
    const {store, organization, refresher} = set_up(t, fetch);
    store.add({...organization, url: NEW_URL});
    refresher.refresh();
    await wait_for_refresh();
    assert.deepEqual(
        store.organizations.map(({url}) => url),
        [OLD_URL, NEW_URL],
    );
});

test("does not join an organization that the user adds while the server answers", async (t) => {
    const answers = serve({[OLD_URL]: {realm_uri: NEW_URL}, [NEW_URL]: {realm_uri: NEW_URL}});
    const {store, organization, refresher} = set_up(t, async (url, options) => {
        if (url.startsWith(NEW_URL)) {
            store.add({...organization, url: NEW_URL});
        }
        return answers(url, options);
    });
    refresher.refresh();
    await wait_for_refresh();
    assert.deepEqual(
        store.organizations.map(({url}) => url),
        [OLD_URL, NEW_URL],
    );
});

test("moves both accounts on a server", async (t) => {
    t.mock.method(console, "log", () => undefined);
    const fetch = serve({[OLD_URL]: {realm_uri: NEW_URL}, [NEW_URL]: {realm_uri: NEW_URL}});
    const {store, organization, refresher} = set_up(t, fetch);
    const {organization_id} = store.add({...organization, url: OLD_URL});
    refresher.refresh();
    await wait_for_refresh();
    new OrganizationRefresher({
        organization_id,
        organizations: store,
        fetch,
        may_move: () => true,
    }).refresh();
    await wait_for_refresh();
    assert.partialDeepStrictEqual(store.organizations, [
        {url: NEW_URL, earlier_urls: [OLD_URL]},
        {url: NEW_URL, earlier_urls: [OLD_URL]},
    ]);
});
