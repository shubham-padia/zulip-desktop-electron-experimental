import assert from "node:assert/strict";
import fs from "node:fs";
import {test} from "node:test";
import {setImmediate} from "node:timers/promises";

import {OrganizationStore} from "../../src/main/organization_store.ts";

import * as example_organizations from "./lib/example_organizations.ts";

function names(store: OrganizationStore): string[] {
    return store.organizations.map((organization) => organization.name);
}

test("saves the organizations", (t) => {
    const file = example_organizations.make_organizations_file(t);
    const store = new OrganizationStore(file);
    const [first] = ["first", "second", "third"].map((name) =>
        store.add(example_organizations.make_server_settings({name})),
    );
    store.update(first!.organization_id, {name: "renamed"});
    const reloaded_store = new OrganizationStore(file);
    assert.deepEqual(names(reloaded_store), ["renamed", "second", "third"]);
    assert.deepEqual(reloaded_store.organizations, store.organizations);
});

test("gives each organization its own ID and session", (t) => {
    const store = new OrganizationStore(example_organizations.make_organizations_file(t));
    const first = store.add(example_organizations.make_server_settings({name: "first"}));
    const second = store.add(example_organizations.make_server_settings({name: "second"}));
    assert.notEqual(first.organization_id, second.organization_id);
    assert.notEqual(first.session_partition, second.session_partition);
});

test("two organizations with one ID get different ones", (t) => {
    const file = example_organizations.make_organizations_file(t);
    new OrganizationStore(file).add(example_organizations.make_server_settings({name: "first"}));
    const {organizations} = file.read()!;
    assert.ok(Array.isArray(organizations));
    const first: unknown = organizations[0];
    assert.ok(typeof first === "object");
    file.write({organizations: [first, {...first, name: "copy"}]});

    const store = new OrganizationStore(file);
    assert.deepEqual(names(store), ["first", "copy"]);
    const [kept, copy] = store.organizations;
    assert.equal(
        kept!.organization_id,
        new OrganizationStore(file).organizations[0]!.organization_id,
    );
    assert.notEqual(copy!.organization_id, kept!.organization_id);
    assert.equal(store.is_incomplete, false);
});

test("a second account has only the server in common with the first", (t) => {
    const store = new OrganizationStore(example_organizations.make_organizations_file(t));
    const {organization_id} = store.add(
        example_organizations.make_server_settings({name: "Example"}),
    );
    store.set_user(organization_id, {full_name: "Ada", email: "ada@example.com"});
    const first = store.get(organization_id)!;
    const second = store.add_account(first);
    assert.deepEqual(second, {
        ...example_organizations.make_server_settings({name: "Example"}),
        organization_id: second.organization_id,
        session_partition: second.session_partition,
    });
    assert.notEqual(second.organization_id, first.organization_id);
    assert.notEqual(second.session_partition, first.session_partition);
});

test("remembers the active organization", (t) => {
    const file = example_organizations.make_organizations_file(t);
    const store = new OrganizationStore(file);
    assert.equal(store.active_organization, undefined);

    const first = store.add(example_organizations.make_server_settings({name: "first"}));
    const second = store.add(example_organizations.make_server_settings({name: "second"}));
    assert.deepEqual(store.active_organization, first);

    store.set_active(second.organization_id);
    store.save_unsaved();
    assert.deepEqual(new OrganizationStore(file).active_organization, second);

    store.remove(second.organization_id);
    assert.deepEqual(store.active_organization, first);
});

test("opens the next organization after removing the active one", (t) => {
    const store = new OrganizationStore(example_organizations.make_organizations_file(t));
    const [first, second, third] = ["first", "second", "third"].map((name) =>
        store.add(example_organizations.make_server_settings({name})),
    );
    store.set_active(second!.organization_id);
    store.remove(second!.organization_id);
    assert.deepEqual(store.active_organization, third);
    store.remove(second!.organization_id);
    assert.deepEqual(names(store), ["first", "third"]);
    store.remove(third!.organization_id);
    assert.deepEqual(store.active_organization, first);
});

test("stays at the active organization after removing another one", (t) => {
    const store = new OrganizationStore(example_organizations.make_organizations_file(t));
    const [first, , third] = ["first", "second", "third"].map((name) =>
        store.add(example_organizations.make_server_settings({name})),
    );
    store.set_active(third!.organization_id);
    store.remove(first!.organization_id);
    assert.deepEqual(store.active_organization, third);
});

test("stays at the active organization if the new one is unknown", (t) => {
    const store = new OrganizationStore(example_organizations.make_organizations_file(t));
    store.add(example_organizations.make_server_settings({name: "first"}));
    const second = store.add(example_organizations.make_server_settings({name: "second"}));
    store.set_active(second.organization_id);
    // The user can click on an organization while the app removes it.
    store.set_active("unknown");
    assert.deepEqual(store.active_organization, second);
});

test("keeps what it cannot read in the file until the user knows", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const file = example_organizations.make_organizations_file(t);
    const good_organization = {
        ...new OrganizationStore(file).add(
            example_organizations.make_server_settings({name: "good"}),
        ),
        field_of_a_newer_version: 1,
    };
    const damaged_organizations = [null, {...good_organization, url: "file:///etc/passwd"}];
    file.write({
        organizations: [damaged_organizations[0], good_organization, damaged_organizations[1]],
        active_organization_id: 1,
    });
    const store = new OrganizationStore(file);
    assert.deepEqual(names(store), ["good"]);
    assert.equal(store.is_incomplete, true);
    assert.equal(log_error.mock.callCount(), 3);

    store.set_active(good_organization.organization_id);
    store.save_unsaved();
    assert.deepEqual(file.read()?.["organizations"], [good_organization, ...damaged_organizations]);

    const write = t.mock.method(file, "write", () => {
        throw new Error("The disk is full.");
    });
    assert.throws(() => {
        store.forget_unreadable();
    }, /disk is full/);
    write.mock.restore();
    // The next change must not drop them.
    store.update(good_organization.organization_id, {name: "still good"});
    assert.deepEqual(file.read()?.["organizations"], [
        {...good_organization, name: "still good"},
        ...damaged_organizations,
    ]);

    store.forget_unreadable();
    const next_store = new OrganizationStore(file);
    assert.deepEqual(next_store.organizations, [{...good_organization, name: "still good"}]);
    assert.equal(next_store.is_incomplete, false);
});

test("moves organizations", (t) => {
    const file = example_organizations.make_organizations_file(t);
    const store = new OrganizationStore(file);
    const [first, , third] = ["first", "second", "third"].map((name) =>
        store.add(example_organizations.make_server_settings({name})),
    );
    // Nobody has chosen this one.  It is active because it is the first.
    assert.deepEqual(store.active_organization, first);

    store.move_by(third!.organization_id, -1);
    assert.deepEqual(names(store), ["first", "third", "second"]);
    store.move_by(first!.organization_id, 2);
    assert.deepEqual(names(store), ["third", "second", "first"]);
    assert.deepEqual(store.active_organization, first);

    assert.equal(store.can_move_by(first!.organization_id, -1), true);
    assert.equal(store.can_move_by(first!.organization_id, 1), false);
    assert.equal(store.can_move_by("unknown", 1), false);
    store.move_by(first!.organization_id, 1);
    store.move_by(third!.organization_id, -5);
    store.move_by("unknown", 1);
    assert.deepEqual(names(store), ["third", "second", "first"]);

    const reloaded_store = new OrganizationStore(file);
    assert.deepEqual(reloaded_store.organizations, store.organizations);
    assert.deepEqual(reloaded_store.active_organization, first);
});

test("remembers who is logged in", (t) => {
    const file = example_organizations.make_organizations_file(t);
    const store = new OrganizationStore(file);
    const {organization_id} = store.add(
        example_organizations.make_server_settings({name: "first"}),
    );
    const on_change = t.mock.fn();
    store.on("change", on_change);
    const user = {full_name: "Ada Lovelace", email: "ada@example.com"};
    store.set_user(organization_id, user);
    store.set_user(organization_id, {...user});
    store.set_user("unknown", user);
    assert.equal(on_change.mock.callCount(), 1);
    assert.deepEqual(new OrganizationStore(file).organizations[0]!.user, user);

    // A page could send new names all the time.
    const write = t.mock.method(file, "write");
    const new_user = {...user, full_name: "Ada King"};
    store.set_user(organization_id, new_user);
    assert.equal(on_change.mock.callCount(), 2);
    assert.deepEqual(store.organizations[0]!.user, new_user);
    assert.equal(write.mock.callCount(), 0);
    store.save_unsaved();
    store.save_unsaved();
    assert.equal(write.mock.callCount(), 1);
    assert.deepEqual(new OrganizationStore(file).organizations[0]!.user, new_user);
});

test("a damaged user does not hide the organization", (t) => {
    const file = example_organizations.make_organizations_file(t);
    const organization = new OrganizationStore(file).add(
        example_organizations.make_server_settings({name: "first"}),
    );
    for (const user of [null, "Ada", {full_name: "Ada", email: null}]) {
        file.write({organizations: [{...organization, user}]});
        const store = new OrganizationStore(file);
        assert.deepEqual(names(store), ["first"]);
        assert.equal(store.organizations[0]!.user, undefined);
        store.set_user(organization.organization_id, {full_name: "Ada", email: "ada@example.com"});
        assert.equal(new OrganizationStore(file).organizations[0]!.user?.full_name, "Ada");
    }
});

test("keeps what a newer version knows about the user", (t) => {
    const file = example_organizations.make_organizations_file(t);
    const organization = new OrganizationStore(file).add(
        example_organizations.make_server_settings({name: "first"}),
    );
    const user = {full_name: "Ada", email: "ada@example.com", pronouns: "she/her"};
    file.write({organizations: [{...organization, user}]});
    const store = new OrganizationStore(file);
    store.set_user(organization.organization_id, {full_name: "Ada King", email: user.email});
    store.save_unsaved();
    assert.deepEqual(new OrganizationStore(file).organizations[0]!.user, {
        ...user,
        full_name: "Ada King",
    });
});

test("changes nothing when saving fails", (t) => {
    const file = example_organizations.make_organizations_file(t);
    const store = new OrganizationStore(file);
    const first = store.add(example_organizations.make_server_settings({name: "first"}));
    store.add(example_organizations.make_server_settings({name: "second"}));
    t.mock.method(file, "write", () => {
        throw new Error("The disk is full.");
    });
    assert.throws(
        () => store.add(example_organizations.make_server_settings({name: "third"})),
        /disk is full/,
    );
    assert.throws(() => {
        store.remove(first.organization_id);
    }, /disk is full/);
    assert.throws(() => {
        store.move_by(first.organization_id, 1);
    }, /disk is full/);
    assert.deepEqual(names(store), ["first", "second"]);
});

test("goes on when it cannot save a new name", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const file = example_organizations.make_organizations_file(t);
    const store = new OrganizationStore(file);
    const {organization_id} = store.add(
        example_organizations.make_server_settings({name: "first"}),
    );
    t.mock.method(file, "write").mock.mockImplementationOnce(() => {
        throw new Error("The disk is full.");
    });
    const user = {full_name: "Ada Lovelace", email: "ada@example.com"};
    store.set_user(organization_id, user);
    assert.equal(log_error.mock.callCount(), 1);
    assert.deepEqual(store.organizations[0]!.user, user);
    // The app tries again when it quits.
    store.save_unsaved();
    assert.deepEqual(new OrganizationStore(file).organizations[0]!.user, user);
});

test("opens another organization without waiting for the disk", (t) => {
    const file = example_organizations.make_organizations_file(t);
    const store = new OrganizationStore(file);
    const first = store.add(example_organizations.make_server_settings({name: "first"}));
    const second = store.add(example_organizations.make_server_settings({name: "second"}));
    const write_later = t.mock.method(file, "write_later", async () => false);
    const on_change = t.mock.fn();
    store.on("change", on_change);

    store.set_active(second.organization_id);
    assert.equal(store.active_organization, second);
    // The window has to show it.
    assert.equal(on_change.mock.callCount(), 1);
    assert.deepEqual(new OrganizationStore(file).active_organization, first);
    const [saved] = write_later.mock.calls[0]!.arguments;
    assert.deepEqual(saved, {
        organizations: store.organizations,
        removed_organizations: [],
        active_organization_id: second.organization_id,
    });

    // The settings may have covered it.
    store.set_active(second.organization_id);
    assert.equal(on_change.mock.callCount(), 2);
    assert.equal(write_later.mock.callCount(), 1);
});

test("saves the active organization again only if that is needed", async (t) => {
    const file = example_organizations.make_organizations_file(t);
    const store = new OrganizationStore(file);
    const [first, second] = ["first", "second"].map((name) =>
        store.add(example_organizations.make_server_settings({name})),
    );
    const write = t.mock.method(file, "write");
    const write_later = t.mock.method(file, "write_later", async () => true);
    store.set_active(second!.organization_id);
    await setImmediate();
    store.save_unsaved();
    assert.equal(write.mock.callCount(), 0);

    const user = {full_name: "Ada", email: "ada@example.com"};
    store.set_user(first!.organization_id, user);
    write.mock.resetCalls();
    store.set_active(first!.organization_id);
    store.set_user(first!.organization_id, {...user, full_name: "Ada King"});
    await setImmediate();
    store.save_unsaved();
    assert.equal(write.mock.callCount(), 1);

    write_later.mock.mockImplementation(async () => false);
    store.set_active(second!.organization_id);
    await setImmediate();
    store.save_unsaved();
    assert.equal(write.mock.callCount(), 2);
});

test("goes back to the last good file if the list is damaged", (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = example_organizations.make_organizations_file(t);
    new OrganizationStore(file).add(example_organizations.make_server_settings({name: "good"}));
    fs.writeFileSync(file.file_path, JSON.stringify({organizations: "damaged"}));
    assert.deepEqual(names(new OrganizationStore(file)), ["good"]);
    assert.deepEqual(names(new OrganizationStore(file)), ["good"]);
});

test("takes a damaged organization from the backup", (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = example_organizations.make_organizations_file(t);
    const store = new OrganizationStore(file);
    const organizations = [
        store.add(example_organizations.make_server_settings({name: "first"})),
        store.add(example_organizations.make_server_settings({name: "second"})),
    ];
    const damaged_organizations = [organizations[0], {...organizations[1], url: "damaged"}];
    fs.writeFileSync(file.file_path, JSON.stringify({organizations: damaged_organizations}));
    const next_store = new OrganizationStore(file);
    assert.deepEqual(next_store.organizations, organizations);
    assert.equal(next_store.is_incomplete, false);
});

test("says that the list is lost until there is a new one", (t) => {
    t.mock.method(console, "error", () => undefined);
    const file = example_organizations.make_organizations_file(t);
    fs.writeFileSync(file.file_path, "{");
    const store = new OrganizationStore(file);
    assert.equal(store.is_incomplete, true);
    // The app can add one for the administrator before the window opens.
    store.add(example_organizations.make_server_settings({name: "new"}));
    store.forget_unreadable();
    const next_store = new OrganizationStore(file);
    assert.deepEqual(names(next_store), ["new"]);
    assert.equal(next_store.is_incomplete, false);
});

test("keeps what a newer version of the app has written", (t) => {
    const file = example_organizations.make_organizations_file(t);
    file.write({organizations: [], field_of_a_newer_version: 1});
    new OrganizationStore(file).add(example_organizations.make_server_settings({name: "new"}));
    assert.equal(file.read()?.["field_of_a_newer_version"], 1);
});
