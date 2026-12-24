import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {type TestContext, test} from "node:test";
import {inspect} from "node:util";

import {
    get_managed_configuration_path,
    read_managed_configuration,
} from "../../src/main/managed_configuration.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

function read_content(t: TestContext, content: string): unknown {
    const file_path = path.join(make_temporary_directory(t), "global_config.json");
    fs.writeFileSync(file_path, content);
    return read_managed_configuration(file_path);
}

test("reads the names that zulip-desktop uses", (t) => {
    const configuration = {
        quitOnClose: true,
        unknownName: 1,
        presetOrganizations: ["https://chat.example.com"],
    };
    assert.deepEqual(read_content(t, JSON.stringify(configuration)), {
        settings: {quit_on_close: true},
        organization_addresses: ["https://chat.example.com"],
        is_damaged: false,
    });
});

test("looks where administrators put the file for zulip-desktop", () => {
    const unix_path = "/etc/zulip-desktop-config/global_config.json";
    assert.equal(get_managed_configuration_path("darwin"), unix_path);
    assert.equal(get_managed_configuration_path("linux"), unix_path);
    assert.equal(
        get_managed_configuration_path("win32"),
        String.raw`C:\Program Files\Zulip-Desktop-Config\global_config.json`,
    );
});

test("most computers have no such file", (t) => {
    const missing_path = path.join(make_temporary_directory(t), "global_config.json");
    assert.deepEqual(read_managed_configuration(missing_path), {
        settings: {},
        organization_addresses: [],
        is_damaged: false,
    });
});

test("uses no proxy if the fields for it are empty", (t) => {
    const fields = {useManualProxy: true, proxyPAC: "", proxyRules: " "};
    assert.partialDeepStrictEqual(read_content(t, JSON.stringify(fields)), {
        settings: {proxy_mode: "direct"},
    });
    // The app has to block everything for a proxy that it cannot use.
    for (const wrong_fields of [{proxyRules: "a b"}, {proxyPAC: "proxy.example.com/a.pac"}]) {
        const content = JSON.stringify({...fields, ...wrong_fields});
        assert.partialDeepStrictEqual(read_content(t, content), {settings: {proxy_mode: "manual"}});
    }
});

test("does not mix its proxy with the fields of the user", (t) => {
    const script = "http://proxy.example.com/a.pac";
    const rules = "http://proxy.example.com:3128";
    const empty_fields = {proxy_pac_url: "", proxy_rules: "", proxy_bypass_rules: ""};
    for (const [chosen_fields, settings] of [
        [{proxyRules: rules}, {...empty_fields, proxy_rules: rules}],
        [
            {proxyPAC: script, proxyBypass: "*.example.com"},
            {...empty_fields, proxy_pac_url: script, proxy_bypass_rules: "*.example.com"},
        ],
        // Then the user chooses the proxy.
        [{}, {}],
        [{proxyRules: ""}, {proxy_rules: ""}],
    ]) {
        const content = JSON.stringify({useManualProxy: true, ...chosen_fields});
        assert.deepEqual(read_content(t, content), {
            settings: {proxy_mode: "manual", ...settings},
            organization_addresses: [],
            is_damaged: false,
        });
    }
});

const damaged = {
    settings: {proxy_mode: "manual", proxy_pac_url: "", proxy_rules: "", auto_update: false},
    organization_addresses: [],
    is_damaged: true,
};

test("allows no traffic and no updates if it cannot read the file", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    assert.deepEqual(read_content(t, '{"autoUpdate": true'), damaged);
    assert.deepEqual(read_content(t, "[]"), damaged);
    assert.deepEqual(read_content(t, '{"proxyRules": secret}'), damaged);
    // This is a folder.
    assert.deepEqual(read_managed_configuration(make_temporary_directory(t)), damaged);
    assert.equal(log_error.mock.callCount(), 4);
    // JSON.stringify() would leave out the text of an error.
    const log = inspect(
        log_error.mock.calls.map((call) => call.arguments),
        {depth: null},
    );
    assert.match(log, /not JSON/);
    assert.doesNotMatch(log, /secret/);
});

test("does not ignore a value of the wrong type", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    for (const wrong_values of [
        {useManualProxy: "true", proxyRules: "http://user:secret@proxy.example.com"},
        {proxyRules: ["http://user:secret@proxy.example.com"]},
        {autoUpdate: "false"},
        {quitOnClose: null},
        {presetOrganizations: "https://secret.example.com"},
        {presetOrganizations: [null, "https://secret.example.com"]},
    ]) {
        const configuration = read_content(t, JSON.stringify(wrong_values));
        assert.deepEqual(configuration, damaged, JSON.stringify(wrong_values));
    }
    const log = inspect(
        log_error.mock.calls.map((call) => call.arguments),
        {depth: null},
    );
    assert.match(log, /autoUpdate/);
    assert.doesNotMatch(log, /secret/);
});

const BYTE_ORDER_MARK = "\u{FEFF}";

test("reads a file that starts with a byte order mark", (t) => {
    assert.deepEqual(read_content(t, `${BYTE_ORDER_MARK}{"quitOnClose": true}`), {
        settings: {quit_on_close: true},
        organization_addresses: [],
        is_damaged: false,
    });
});
