import assert from "node:assert/strict";
import path from "node:path";
import {type TestContext, test} from "node:test";
import {setImmediate} from "node:timers/promises";

import {JsonFile} from "../../src/main/json_file.ts";
import {OrganizationStore} from "../../src/main/organization_store.ts";
import {delete_removed_data} from "../../src/main/removed_data.ts";

import * as example_organizations from "./lib/example_organizations.ts";
import {make_temporary_directory} from "./lib/temporary_directory.ts";

function make_file(t: TestContext): JsonFile {
    return new JsonFile(path.join(make_temporary_directory(t), "organizations.json"));
}

// Stands in for the app. Returns the sessions that it clears, and how often the
// user hears about a problem.
function run_app(
    organizations: OrganizationStore,
    clear: () => Promise<void>,
): {
    cleared_partitions: string[];
    cleared_origins: (string | undefined)[];
    cleared_from_app: string[];
    failure_count: () => number;
} {
    const cleared_partitions: string[] = [];
    const cleared_origins: (string | undefined)[] = [];
    const cleared_from_app: string[] = [];
    let failures = 0;
    delete_removed_data({
        organizations,
        app_session: {
            async clearStorageData(options) {
                cleared_from_app.push(...(options?.storages ?? []));
            },
            async clearCache() {
                cleared_from_app.push("cache");
            },
        },
        get_session: (partition) => ({
            async clearStorageData(options) {
                cleared_partitions.push(partition);
                cleared_origins.push(options?.origin);
                await clear();
            },
            clearCache: async () => undefined,
            clearAuthCache: async () => undefined,
        }),
        report_failure() {
            failures += 1;
        },
    });
    return {cleared_partitions, cleared_origins, cleared_from_app, failure_count: () => failures};
}

test("deletes the data of a removed organization once", async (t) => {
    const file = make_file(t);
    const organizations = new OrganizationStore(file);
    const {organization_id, session_partition} = organizations.add(
        example_organizations.make_server_settings(),
    );
    const app = run_app(organizations, async () => undefined);
    organizations.remove(organization_id);
    await setImmediate();
    assert.deepEqual(app.cleared_partitions, [session_partition]);
    // Everything goes away, not only the data of this address.
    assert.deepEqual(app.cleared_origins, [undefined]);
    assert.deepEqual(app.cleared_from_app, ["cache", "cookies"]);

    const next_app = run_app(new OrganizationStore(file), async () => undefined);
    assert.deepEqual(next_app.cleared_partitions, []);
    assert.deepEqual(next_app.cleared_from_app, []);
});

test("keeps the data of an organization that uses the old address of another", async (t) => {
    const file = make_file(t);
    const organizations = new OrganizationStore(file);
    const {organization_id} = organizations.add(example_organizations.make_server_settings());
    organizations.add(example_organizations.make_server_settings());
    organizations.update(organization_id, {
        url: "https://new.example.com",
        earlier_urls: ["https://chat.example.com"],
    });
    // Organizations from zulip-desktop share a session.
    file.write({
        organizations: organizations.organizations.map((organization) => ({
            ...organization,
            session_partition: "persist:webviewsession",
        })),
    });

    const next_organizations = new OrganizationStore(file);
    const app = run_app(next_organizations, async () => undefined);
    next_organizations.remove(organization_id);
    await setImmediate();
    assert.deepEqual(app.cleared_origins, ["https://new.example.com"]);
    assert.deepEqual(next_organizations.removed_organizations, []);
});

test("says so when deleting fails, and tries again at the next start", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    const organizations = new OrganizationStore(file);
    const {organization_id, session_partition} = organizations.add(
        example_organizations.make_server_settings(),
    );
    const app = run_app(organizations, async () => {
        throw new Error("The disk does not answer.");
    });
    organizations.remove(organization_id);
    await setImmediate();
    assert.equal(app.failure_count(), 1);
    organizations.add(example_organizations.make_server_settings());
    await setImmediate();
    assert.deepEqual(app.cleared_partitions, [session_partition]);

    const next_app = run_app(new OrganizationStore(file), async () => undefined);
    await setImmediate();
    assert.deepEqual(next_app.cleared_partitions, [session_partition]);
    assert.deepEqual(new OrganizationStore(file).removed_organizations, []);
});

test("finishes what the app was deleting when it stopped", async (t) => {
    const file = make_file(t);
    const organizations = new OrganizationStore(file);
    const {organization_id, session_partition} = organizations.add(
        example_organizations.make_server_settings(),
    );
    // This never ends.
    run_app(organizations, async () => new Promise(() => undefined));
    organizations.remove(organization_id);

    const next_app = run_app(new OrganizationStore(file), async () => undefined);
    await setImmediate();
    assert.deepEqual(next_app.cleared_partitions, [session_partition]);
});

test("deletes the data again if it could not save that it is gone", async (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    const organizations = new OrganizationStore(file);
    const {organization_id, session_partition} = organizations.add(
        example_organizations.make_server_settings(),
    );
    const app = run_app(organizations, async () => undefined);
    organizations.remove(organization_id);
    t.mock.method(file, "write").mock.mockImplementationOnce(() => {
        throw new Error("The disk is full.");
    });
    await setImmediate();
    assert.equal(log_error.mock.callCount(), 1);
    // Nothing of it is left, so the user does not have to know.
    assert.equal(app.failure_count(), 0);

    const next_app = run_app(new OrganizationStore(file), async () => undefined);
    await setImmediate();
    assert.deepEqual(next_app.cleared_partitions, [session_partition]);
});
