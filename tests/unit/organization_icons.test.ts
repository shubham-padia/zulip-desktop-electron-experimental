import assert from "node:assert/strict";
import {once} from "node:events";
import fs from "node:fs";
import path from "node:path";
import {type TestContext, test} from "node:test";

import {JsonFile} from "../../src/main/json_file.ts";
import {OrganizationIcons} from "../../src/main/organization_icons.ts";
import {OrganizationStore} from "../../src/main/organization_store.ts";

import * as example_organizations from "./lib/example_organizations.ts";
import {make_temporary_directory} from "./lib/temporary_directory.ts";

const FIRST_ICON = "https://chat.example.com/icon.png?version=1";
const SECOND_ICON = "https://chat.example.com/icon.png?version=2";

function set_up(t: TestContext): {directory: string; organizations: OrganizationStore} {
    const directory = make_temporary_directory(t);
    const organizations = new OrganizationStore(
        new JsonFile(path.join(directory, "organizations.json")),
    );
    organizations.add(example_organizations.make_server_settings({icon_url: FIRST_ICON}));
    return {directory: path.join(directory, "icons"), organizations};
}

// Only has what comes before the pixels, and then a text.
function make_png(text: string, width = 100, height = 100): Buffer {
    const size = Buffer.alloc(8);
    size.writeUInt32BE(width);
    size.writeUInt32BE(height, 4);
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return Buffer.concat([signature, Buffer.from("\0\0\0\rIHDR"), size, Buffer.from(text)]);
}

async function fetch_png(url: string): Promise<Response> {
    return new Response(new Uint8Array(make_png(url)), {headers: {"Content-Type": "image/png"}});
}

async function no_network(): Promise<Response> {
    throw new Error("There is no network.");
}

test("keeps a copy of each icon", async (t) => {
    const {directory, organizations} = set_up(t);
    const icons = new OrganizationIcons({directory, organizations, fetch: fetch_png});
    assert.equal(icons.file_name(FIRST_ICON), null);
    await once(icons, "change");
    const first_name = icons.file_name(FIRST_ICON);
    assert.ok(first_name !== null);
    assert.equal(path.extname(first_name), ".png");
    assert.deepEqual(fs.readFileSync(path.join(directory, first_name)), make_png(FIRST_ICON));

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
    assert.deepEqual(fs.readdirSync(directory), [second_name]);

    const next_icons = new OrganizationIcons({directory, organizations, fetch: fetch_png});
    assert.equal(next_icons.file_name(SECOND_ICON), second_name);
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
    assert.deepEqual(fs.readFileSync(path.join(directory, name)), make_png(FIRST_ICON));
});

test("deletes the icons that are left when it starts", (t) => {
    const {directory, organizations} = set_up(t);
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, "old.png"), "");
    new OrganizationIcons({directory, organizations, fetch: async () => new Promise(() => null)});
    assert.deepEqual(fs.readdirSync(directory), []);
});

test("starts with an old icon that it cannot delete", (t) => {
    t.mock.method(console, "error", () => undefined);
    const {directory, organizations} = set_up(t);
    organizations.add(
        example_organizations.make_server_settings({name: "No icon", icon_url: null}),
    );
    // Only a folder needs another way to delete it.
    fs.mkdirSync(path.join(directory, "old.png"), {recursive: true});
    const icons = new OrganizationIcons({directory, organizations, fetch: no_network});
    assert.equal(icons.file_name(FIRST_ICON), null);
});

test("refuses anything but a small PNG", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    const headers = {"Content-Type": "image/png"};
    // Both start with a size of 100 by 100 pixels.
    const gif = Buffer.from("47494638396164006400000000", "hex");
    const jpeg = Buffer.from("ffd8ffc00011080064006403", "hex");
    for (const response of [
        new Response("<svg>", {headers: {"Content-Type": "image/svg+xml"}}),
        new Response(new Uint8Array(make_png("")), {status: 404, headers}),
        new Response(new Uint8Array(make_png("a".repeat(6 * 1024 * 1024))), {headers}),
        new Response("<html>", {headers}),
        new Response(gif, {headers: {"Content-Type": "image/gif"}}),
        new Response(jpeg, {headers: {"Content-Type": "image/jpeg"}}),
        new Response(new Uint8Array(make_png("").subarray(0, 20)), {headers}),
        new Response(new Uint8Array(make_png("", 20_000)), {headers}),
        new Response(new Uint8Array(make_png("", 100, 20_000)), {headers}),
        new Response(new Uint8Array(make_png("\0\0\0\bacTL")), {headers}),
    ]) {
        const {directory, organizations} = set_up(t);
        const errors_before = errors.mock.callCount();
        const icons = new OrganizationIcons({
            directory,
            organizations,
            fetch: async () => response,
        });
        while (errors.mock.callCount() === errors_before && icons.file_name(FIRST_ICON) === null) {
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
    assert.deepEqual(fs.readFileSync(path.join(directory, name)), make_png(SECOND_ICON));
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
    t.mock.timers.enable({apis: ["Date"], now: 1_000_000});
    const {directory, organizations} = set_up(t);
    const fetch_icon = t.mock.fn(no_network);
    const icons = new OrganizationIcons({directory, organizations, fetch: fetch_icon});
    icons.fetch_missing();
    assert.equal(fetch_icon.mock.callCount(), 1);
    now = 5 * 60 * 1000;
    // Someone has set the clock back.
    t.mock.timers.setTime(0);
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
