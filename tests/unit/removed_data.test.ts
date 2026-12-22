import assert from "node:assert/strict";
import path from "node:path";
import {type TestContext, test} from "node:test";
import {setImmediate} from "node:timers/promises";

import {JsonFile} from "../../src/main/json_file.ts";
import {OrganizationStore} from "../../src/main/organization_store.ts";
import {delete_removed_data} from "../../src/main/removed_data.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

function make_file(t: TestContext): JsonFile {
    return new JsonFile(path.join(make_temporary_directory(t), "organizations.json"));
}

function add_organization(organizations: OrganizationStore): {
    organization_id: string;
    session_partition: string;
} {
    return organizations.add({
        url: "https://chat.example.com",
        name: "Example",
        icon_url: null,
        server_version: "12.0",
        feature_level: 400,
    });
}

// Stands in for the app.  Returns the sessions that it clears, and how often the
// user hears about a problem.
function run_app(
    organizations: OrganizationStore,
    clear: () => Promise<void>,
): {cleared_partitions: string[]; failure_count: () => number} {
    const cleared_partitions: string[] = [];
    let failures = 0;
    delete_removed_data({
        organizations,
        get_session: (partition) => ({
            async clearStorageData() {
                cleared_partitions.push(partition);
                await clear();
            },
            clearCache: async () => undefined,
            clearAuthCache: async () => undefined,
        }),
        report_failure() {
            failures += 1;
        },
    });
    return {cleared_partitions, failure_count: () => failures};
}

test("deletes the data of a removed organization once", async (t) => {
    const file = make_file(t);
    const organizations = new OrganizationStore(file);
    const {organization_id, session_partition} = add_organization(organizations);
    const app = run_app(organizations, async () => undefined);
    organizations.remove(organization_id);
    await setImmediate();
    assert.deepEqual(app.cleared_partitions, [session_partition]);

    const next_app = run_app(new OrganizationStore(file), async () => undefined);
    assert.deepEqual(next_app.cleared_partitions, []);
});

test("says so when deleting fails, and tries again at the next start", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = make_file(t);
    const organizations = new OrganizationStore(file);
    const {organization_id, session_partition} = add_organization(organizations);
    const app = run_app(organizations, async () => {
        throw new Error("The disk does not answer.");
    });
    organizations.remove(organization_id);
    await setImmediate();
    assert.equal(app.failure_count(), 1);
    add_organization(organizations);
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
    const {organization_id, session_partition} = add_organization(organizations);
    // This never ends.
    run_app(organizations, async () => new Promise(() => undefined));
    organizations.remove(organization_id);

    const next_app = run_app(new OrganizationStore(file), async () => undefined);
    await setImmediate();
    assert.deepEqual(next_app.cleared_partitions, [session_partition]);
});
