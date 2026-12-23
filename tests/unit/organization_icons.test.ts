import assert from "node:assert/strict";
import {once} from "node:events";
import fs from "node:fs";
import path from "node:path";
import {type TestContext, test} from "node:test";

import {JsonFile} from "../../src/main/json_file.ts";
import {OrganizationIcons} from "../../src/main/organization_icons.ts";
import {OrganizationStore} from "../../src/main/organization_store.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

const FIRST_ICON = "https://chat.example.com/icon.png?version=1";
const SECOND_ICON = "https://chat.example.com/icon.png?version=2";

function set_up(t: TestContext): {directory: string; organizations: OrganizationStore} {
    const directory = make_temporary_directory(t);
    const organizations = new OrganizationStore(
        new JsonFile(path.join(directory, "organizations.json")),
    );
    organizations.add({
        url: "https://chat.example.com",
        name: "Example",
        icon_url: FIRST_ICON,
        server_version: "12.0",
        feature_level: 400,
    });
    return {directory: path.join(directory, "icons"), organizations};
}

async function fetch_png(url: string): Promise<Response> {
    return new Response(`icon at ${url}`, {headers: {"Content-Type": "image/png"}});
}

async function no_network(): Promise<Response> {
    throw new Error("There is no network.");
}

test("keeps a copy of each icon", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const {directory, organizations} = set_up(t);
    const icons = new OrganizationIcons({directory, organizations, fetch: fetch_png});
    assert.equal(icons.file_name(FIRST_ICON), null);
    await once(icons, "change");
    const first_name = icons.file_name(FIRST_ICON);
    assert.ok(first_name !== null);
    assert.equal(path.extname(first_name), ".png");
    assert.equal(
        fs.readFileSync(path.join(directory, first_name), "utf8"),
        `icon at ${FIRST_ICON}`,
    );

    // The copy is there at the next start, without a network.
    const next_icons = new OrganizationIcons({directory, organizations, fetch: no_network});
    assert.equal(next_icons.file_name(FIRST_ICON), first_name);
});

test("replaces an icon that has changed", async (t) => {
    const {directory, organizations} = set_up(t);
    const icons = new OrganizationIcons({directory, organizations, fetch: fetch_png});
    await once(icons, "change");
    const {organization_id} = organizations.organizations[0]!;
    organizations.update(organization_id, {icon_url: SECOND_ICON});
    await once(icons, "change");
    const second_name = icons.file_name(SECOND_ICON);

    const next_icons = new OrganizationIcons({directory, organizations, fetch: fetch_png});
    assert.equal(next_icons.file_name(SECOND_ICON), second_name);
    assert.deepEqual(fs.readdirSync(directory), [second_name]);
});

test("gets an icon again after a full disk left a part of it", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    const {directory, organizations} = set_up(t);
    const {writeFileSync: write_file} = fs;
    const write = t.mock.method(fs, "writeFileSync", (file_path: string) => {
        write_file(file_path, "ic");
        throw new Error("The disk is full.");
    });
    const icons = new OrganizationIcons({directory, organizations, fetch: fetch_png});
    while (errors.mock.callCount() === 0) {
        await new Promise(setImmediate);
    }
    assert.equal(icons.file_name(FIRST_ICON), null);

    write.mock.restore();
    const next_icons = new OrganizationIcons({directory, organizations, fetch: fetch_png});
    assert.equal(next_icons.file_name(FIRST_ICON), null);
    await once(next_icons, "change");
    const name = next_icons.file_name(FIRST_ICON)!;
    assert.equal(fs.readFileSync(path.join(directory, name), "utf8"), `icon at ${FIRST_ICON}`);
});

test("starts with an old icon that it cannot delete", (t) => {
    t.mock.method(console, "error", () => undefined);
    const {directory, organizations} = set_up(t);
    // Only a folder needs another way to delete it.
    fs.mkdirSync(path.join(directory, "old.png"), {recursive: true});
    const icons = new OrganizationIcons({directory, organizations, fetch: no_network});
    assert.equal(icons.file_name(FIRST_ICON), null);
});

test("refuses anything but a small picture", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    const headers = {"Content-Type": "image/png"};
    for (const response of [
        new Response("<svg>", {headers: {"Content-Type": "image/svg+xml"}}),
        new Response("Not found", {status: 404, headers}),
        new Response(new Uint8Array(6 * 1024 * 1024), {headers}),
    ]) {
        const {directory, organizations} = set_up(t);
        const errors_before = errors.mock.callCount();
        const icons = new OrganizationIcons({
            directory,
            organizations,
            fetch: async () => response,
        });
        while (errors.mock.callCount() === errors_before) {
            await new Promise(setImmediate);
        }
        assert.equal(icons.file_name(FIRST_ICON), null);
        assert.equal(fs.existsSync(directory), false);
    }
});

test("shows the icon of an organization before the user adds it", async (t) => {
    const {directory, organizations} = set_up(t);
    const icons = new OrganizationIcons({directory, organizations, fetch: fetch_png});
    await once(icons, "change");
    assert.equal(await icons.fetch_file_name(null), null);
    const name = await icons.fetch_file_name(SECOND_ICON);
    assert.ok(name !== null);
    assert.equal(fs.readFileSync(path.join(directory, name), "utf8"), `icon at ${SECOND_ICON}`);
});

test("does not wait long for an icon that the user could do without", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const {directory, organizations} = set_up(t);
    const icons = new OrganizationIcons({
        directory,
        organizations,
        fetch: async () => new Promise(() => undefined),
    });
    const name = icons.fetch_file_name(SECOND_ICON);
    t.mock.timers.tick(5000);
    assert.equal(await name, null);
});

test("does not ask again at once after a failure", async (t) => {
    t.mock.method(console, "error", () => undefined);
    let now = 0;
    t.mock.method(performance, "now", () => now);
    // Someone sets the clock back.
    let date = 1_000_000;
    t.mock.method(Date, "now", () => (date -= 1000));
    const {directory, organizations} = set_up(t);
    const fetch_icon = t.mock.fn(no_network);
    const icons = new OrganizationIcons({directory, organizations, fetch: fetch_icon});
    icons.fetch_missing();
    assert.equal(fetch_icon.mock.callCount(), 1);
    now = 5 * 60 * 1000;
    icons.fetch_missing();
    assert.equal(fetch_icon.mock.callCount(), 2);

    // The server is back.
    icons.retry(FIRST_ICON);
    assert.equal(fetch_icon.mock.callCount(), 3);
});

test("keeps the first copy when two answers arrive", async (t) => {
    const {directory, organizations} = set_up(t);
    const answers = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
    const waiting_answers = answers.values();
    const icons = new OrganizationIcons({
        directory,
        organizations,
        fetch: async () => waiting_answers.next().value!.promise,
    });
    // The server is back, so the app asks again.
    icons.retry(FIRST_ICON);
    const write = t.mock.method(fs, "writeFileSync");
    answers[0]!.resolve(await fetch_png(FIRST_ICON));
    await once(icons, "change");

    const second_answer = await fetch_png(FIRST_ICON);
    answers[1]!.resolve(second_answer);
    while (!second_answer.bodyUsed) {
        await new Promise(setImmediate);
    }
    await new Promise(setImmediate);
    assert.equal(write.mock.callCount(), 1);
});
