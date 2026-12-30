import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {type TestContext, test} from "node:test";

import {JsonFile} from "../../src/main/json_file.ts";
import {OrganizationStore} from "../../src/main/organization_store.ts";
import {SettingsStore} from "../../src/main/settings_store.ts";
import * as zulip_desktop_import from "../../src/main/zulip_desktop_import.ts";

import * as example_organizations from "./lib/example_organizations.ts";
import {make_temporary_directory} from "./lib/temporary_directory.ts";

const FIRST = {
    url: "https://first.example.com",
    alias: "First",
    icon: "/home/user/.config/Zulip/server-icons/first.png",
    zulipVersion: "11.4",
    zulipFeatureLevel: 421,
};
const SECOND = {...FIRST, url: "https://second.example.com", alias: "Second"};

type Profile = {
    old_directory: string;
    file: JsonFile;
    import_file: JsonFile;
    // Returns whether to tell the user that something is missing.
    import_files: () => boolean;
    start_app: () => OrganizationStore;
};

function make_profile(t: TestContext, old_files: Record<string, string>): Profile {
    const directory = make_temporary_directory(t);
    const old_directory = path.join(directory, "config");
    fs.mkdirSync(old_directory);
    for (const [name, content] of Object.entries(old_files)) {
        fs.writeFileSync(path.join(old_directory, name), content);
    }
    const file = new JsonFile(path.join(directory, "state", "organizations.json"));
    const import_file = new JsonFile(path.join(directory, "state", "import.json"));
    const import_files = (): boolean =>
        zulip_desktop_import.import_organizations({
            zulip_desktop_directory: old_directory,
            organizations_file: file,
            import_file,
        });
    return {
        old_directory,
        file,
        import_file,
        import_files,
        start_app() {
            import_files();
            return new OrganizationStore(file);
        },
    };
}

function urls(store: OrganizationStore): string[] {
    return store.organizations.map(({url}) => url);
}

test("imports the organizations and leaves the old files alone", (t) => {
    const old_files = {
        "domain.json": JSON.stringify({domains: [FIRST, SECOND]}),
        "settings.json": JSON.stringify({lastActiveTab: 1}),
    };
    const {old_directory, start_app} = make_profile(t, old_files);
    const store = start_app();
    const {organization_id, ...organization} = store.active_organization!;
    assert.notEqual(organization_id, store.organizations[0]!.organization_id);
    assert.deepEqual(organization, {
        url: "https://second.example.com",
        session_partition: `persist:organization-${organization_id}`,
        name: "Second",
        icon_url: null,
        server_version: "11.4",
        feature_level: 421,
    });
    assert.deepEqual(urls(store), [FIRST.url, SECOND.url]);

    assert.deepEqual(fs.readdirSync(old_directory), Object.keys(old_files));
    for (const [name, content] of Object.entries(old_files)) {
        assert.equal(fs.readFileSync(path.join(old_directory, name), "utf8"), content);
    }
});

test("finds the files of old versions, which had no folder for them", (t) => {
    const directory = make_temporary_directory(t);
    const user_data_directory = path.join(directory, "Zulip Electron");
    const old_directory = path.join(directory, "Zulip");
    assert.equal(
        zulip_desktop_import.find_zulip_desktop_directory(user_data_directory),
        old_directory,
    );
    fs.mkdirSync(path.join(old_directory, "config"), {recursive: true});
    assert.equal(
        zulip_desktop_import.find_zulip_desktop_directory(user_data_directory),
        path.join(old_directory, "config"),
    );
});

test("imports the only organization of the oldest versions", (t) => {
    const {start_app} = make_profile(t, {"domain.json": JSON.stringify({domain: FIRST.url})});
    assert.deepEqual(urls(start_app()), [FIRST.url]);
});

test("imports only once", (t) => {
    const {start_app} = make_profile(t, {"domain.json": JSON.stringify({domains: [FIRST]})});
    const store = start_app();
    const {organization_id} = store.active_organization!;
    assert.equal(start_app().active_organization!.organization_id, organization_id);

    store.remove(organization_id);
    assert.deepEqual(urls(start_app()), []);
});

test("imports what it can from a file with problems", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const {file, import_file, import_files} = make_profile(t, {
        "domain.json": JSON.stringify({
            domains: [
                {...FIRST, url: "file:///etc/passwd"},
                null,
                {url: "https://first.example.com"},
                SECOND,
                {...SECOND, url: "https://SECOND.example.com/"},
            ],
        }),
        "settings.json": JSON.stringify({lastActiveTab: 4}),
    });
    assert.equal(import_files(), true);
    // The window may not have opened.
    assert.equal(import_files(), true);
    zulip_desktop_import.record_import_report(import_file);
    assert.equal(import_files(), false);
    assert.equal(log_error.mock.callCount(), 2);
    const store = new OrganizationStore(file);
    assert.deepEqual(urls(store), [FIRST.url, SECOND.url]);
    assert.equal(store.organizations[0]!.name, "first.example.com");
    assert.equal(store.organizations[0]!.server_version, "unknown");
    assert.equal(store.active_organization!.url, SECOND.url);
    // The user already hears about these from the import.
    assert.equal(store.is_incomplete, false);
});

test("cleans up the names that servers sent", (t) => {
    const domains = [
        {...FIRST, alias: "First\n"},
        {...SECOND, alias: " ", zulipVersion: ""},
    ];
    const {organizations} = make_profile(t, {
        "domain.json": JSON.stringify({domains}),
    }).start_app();
    assert.deepEqual(
        organizations.map(({name, server_version}) => [name, server_version]),
        [
            ["First", "11.4"],
            ["second.example.com", "unknown"],
        ],
    );
});

test("starts empty if there is nothing to import", (t) => {
    const {file, import_files} = make_profile(t, {});
    assert.equal(import_files(), false);
    assert.equal(fs.existsSync(file.file_path), false);
});

test("finds nothing missing if the user never added an organization", (t) => {
    const {import_files, start_app} = make_profile(t, {"domain.json": "{}"});
    assert.equal(import_files(), false);
    assert.deepEqual(urls(start_app()), []);
});

test("tries again later if the old file is damaged", (t) => {
    t.mock.method(console, "error", () => undefined);
    const {old_directory, import_file, import_files, start_app} = make_profile(t, {
        "domain.json": "\0\0\0",
        "settings.json": JSON.stringify({lastActiveTab: 0}),
    });
    assert.equal(import_files(), true);
    zulip_desktop_import.record_import_report(import_file);
    assert.equal(import_files(), false);

    // The user or the administrator adds one of them in the meantime.
    const store = start_app();
    const {organization_id} = store.add(
        example_organizations.make_server_settings({url: SECOND.url}),
    );
    store.set_active(organization_id);
    const {organization_id: removed_id} = store.add(
        example_organizations.make_server_settings({url: "https://third.example.com"}),
    );
    store.remove(removed_id);
    fs.writeFileSync(
        path.join(old_directory, "domain.json"),
        JSON.stringify({domains: [FIRST, SECOND]}),
    );
    const next_store = start_app();
    assert.deepEqual(urls(next_store), [SECOND.url, FIRST.url]);
    assert.equal(next_store.active_organization!.organization_id, organization_id);
    // Its login may still be on the computer.
    assert.deepEqual(
        next_store.removed_organizations.map(({url}) => url),
        ["https://third.example.com"],
    );

    next_store.remove(next_store.organizations[1]!.organization_id);
    assert.deepEqual(urls(start_app()), [SECOND.url]);
});

test("reports that the list cannot be saved", (t) => {
    t.mock.method(console, "error", () => undefined);
    const {file, import_files} = make_profile(t, {
        "domain.json": JSON.stringify({domains: [FIRST]}),
    });
    // A file is in the way of the directory.
    fs.writeFileSync(path.dirname(file.file_path), "");
    assert.equal(import_files(), true);
});

test("says that something is missing even if it cannot save that", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const {import_file, import_files} = make_profile(t, {"domain.json": "{"});
    t.mock.method(import_file, "write", () => {
        throw new Error("The disk is full.");
    });
    assert.equal(import_files(), true);
    assert.equal(log_error.mock.callCount(), 2);
});

test("keeps no settings if the user never chose any", (t) => {
    const {old_directory, file} = make_profile(t, {
        "settings.json": JSON.stringify({appLanguage: "en"}),
    });
    assert.deepEqual(zulip_desktop_import.import_settings(old_directory, file), {
        is_damaged: false,
    });
    assert.equal(fs.existsSync(file.file_path), false);
});

test("imports the settings once", (t) => {
    const {old_directory} = make_profile(t, {
        "settings.json": JSON.stringify({quitOnClose: true, startMinimized: "yes"}),
    });
    const log_error = t.mock.method(console, "error", () => undefined);
    const file = new JsonFile(path.join(old_directory, "..", "state", "settings.json"));
    zulip_desktop_import.import_settings(old_directory, file);
    const settings = new SettingsStore(file, {});
    assert.equal(settings.current.quit_on_close, true);
    assert.equal(settings.current.start_hidden, false);
    assert.equal(log_error.mock.callCount(), 1);

    settings.update({quit_on_close: false});
    zulip_desktop_import.import_settings(old_directory, file);
    assert.equal(new SettingsStore(file, {}).current.quit_on_close, false);
});

test("uses the languages of the computer unless the user chose others", (t) => {
    const {old_directory} = make_profile(t, {
        "settings.json": JSON.stringify({
            appLanguage: "en",
            spellcheckerLanguages: ["en-US"],
            quitOnClose: true,
        }),
    });
    const file = new JsonFile(path.join(old_directory, "..", "state", "settings.json"));
    zulip_desktop_import.import_settings(old_directory, file);
    assert.deepEqual(file.read(), {quit_on_close: true});
});

test("reports damaged settings until the app has its own", (t) => {
    t.mock.method(console, "error", () => undefined);
    // zulip-desktop does not write its files in one step, so a power cut can
    // leave an empty one.
    for (const content of ["", "\0\0\0", '{"proxyRules": "proxy.exam', "[]"]) {
        const {old_directory, file} = make_profile(t, {"settings.json": content});
        assert.equal(zulip_desktop_import.import_settings(old_directory, file).is_damaged, true);
        assert.equal(zulip_desktop_import.import_settings(old_directory, file).is_damaged, true);

        new SettingsStore(file, {}).update({});
        assert.equal(zulip_desktop_import.import_settings(old_directory, file).is_damaged, false);
        assert.equal(fs.readFileSync(path.join(old_directory, "settings.json"), "utf8"), content);
    }
    const {old_directory, file} = make_profile(t, {});
    assert.equal(zulip_desktop_import.import_settings(old_directory, file).is_damaged, false);
});

test("uses the imported settings even if they cannot be saved", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const {old_directory, file} = make_profile(t, {
        "settings.json": JSON.stringify({quitOnClose: true}),
    });
    t.mock.method(file, "write", () => {
        throw new Error("The disk is full.");
    });
    const {unsaved_settings} = zulip_desktop_import.import_settings(old_directory, file);
    const settings = new SettingsStore(file, {}, unsaved_settings);
    assert.equal(settings.current.quit_on_close, true);
    assert.equal(log_error.mock.callCount(), 1);
});

const DEFAULT_BOUNDS = {x: 170, y: 90, width: 1100, height: 720};

function import_window(
    t: TestContext,
    old_state: Record<string, unknown>,
): {file: JsonFile; import_again: () => void} {
    const content = JSON.stringify(old_state);
    const {old_directory} = make_profile(t, {"window-state.json": content});
    const file = new JsonFile(path.join(old_directory, "..", "state", "window.json"));
    function import_again(): void {
        zulip_desktop_import.import_window_state(old_directory, file, DEFAULT_BOUNDS);
    }
    import_again();
    // People can go back to zulip-desktop.
    assert.equal(fs.readFileSync(path.join(old_directory, "window-state.json"), "utf8"), content);
    return {file, import_again};
}

test("imports the position of the window once", (t) => {
    const {file, import_again} = import_window(t, {
        width: 1389,
        height: 931,
        x: -200,
        y: 33,
        displayBounds: {x: 0, y: 0, width: 1728, height: 1117},
        isMaximized: false,
        isFullScreen: true,
    });
    assert.deepEqual(file.read(), {
        bounds: {x: -200, y: 33, width: 1389, height: 931},
        is_maximized: false,
        is_full_screen: true,
    });

    const new_state = {bounds: DEFAULT_BOUNDS, is_maximized: false, is_full_screen: false};
    file.write(new_state);
    import_again();
    assert.deepEqual(file.read(), new_state);
});

test("imports that the window was always maximized", (t) => {
    const {file} = import_window(t, {width: 1100, height: 720, isMaximized: true});
    assert.deepEqual(file.read(), {
        bounds: DEFAULT_BOUNDS,
        is_maximized: true,
        is_full_screen: false,
    });
});

test("ignores a position of the window without coordinates", (t) => {
    const {file} = import_window(t, {width: 1100, height: 720});
    assert.equal(file.read(), undefined);
});

test("starts without the position of the window if the old one is damaged", (t) => {
    t.mock.method(console, "error", () => undefined);
    for (const content of ["", "\0\0\0", "null", '{"isMaximized": "yes"}']) {
        const {old_directory} = make_profile(t, {"window-state.json": content});
        const file = new JsonFile(path.join(old_directory, "..", "state", "window.json"));
        zulip_desktop_import.import_window_state(old_directory, file, DEFAULT_BOUNDS);
        assert.equal(file.read(), undefined);
    }
});

test("starts without the position of the window if it cannot be saved", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const {old_directory} = make_profile(t, {
        "window-state.json": JSON.stringify({...DEFAULT_BOUNDS, isMaximized: true}),
    });
    // A file is in the way of the directory.
    fs.writeFileSync(path.join(old_directory, "..", "state"), "");
    const file = new JsonFile(path.join(old_directory, "..", "state", "window.json"));
    zulip_desktop_import.import_window_state(old_directory, file, DEFAULT_BOUNDS);
    assert.equal(log_error.mock.callCount(), 1);
});
