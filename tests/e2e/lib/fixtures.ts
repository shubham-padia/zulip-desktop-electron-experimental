import {execFile} from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {inspect, promisify} from "node:util";

import {
    type ElectronApplication,
    type Page,
    _electron,
    test as base,
    expect,
} from "@playwright/test";

import type {Organization} from "../../../src/main/organization_store.ts";
import type {Settings} from "../../../src/shared/settings.ts";

import {AppErrors} from "./app_errors.ts";
import {run_between_events} from "./between_events.ts";
import {start_once_if_broken} from "./failed_start.ts";
import {FakeZulipServer} from "./fake_zulip_server.ts";
import {internet_trap} from "./internet_trap.ts";
import * as page_helpers from "./page_helpers.ts";
import {SECOND_ACCOUNT_ID} from "./page_helpers.ts";
import {save_screenshots} from "./screenshots.ts";
import {shell_report} from "./shell_report.ts";

export const REPOSITORY_ROOT = path.join(import.meta.dirname, "../../..");

type Fixtures = {
    // The settings that the app starts with. Override with test.use().
    saved_settings: Partial<Settings>;
    // Leave out only if something else keeps the window hidden.
    is_hidden_switch_used: boolean;
    // One fake server runs for each name, and the app starts with an
    // organization on each of them.
    organization_names: string[];
    // The servers without one are on localhost.
    server_hostnames: string[];
    // How many of those organizations the app already has.
    saved_organization_count: number;
    // Whether the user has another account on the last of those servers.
    has_second_account: boolean;
    // Whether the organizations keep their logins in one session, like those
    // from zulip-desktop.
    is_session_shared: boolean;
    // Switches that only some tests need.
    extra_switches: string[];
    // Starts another server, which runs until the app has ended.
    start_server: (name: string, hostname?: string) => Promise<FakeZulipServer>;
    servers: FakeZulipServer[];
    user_data_directory: string;
    // A test fails if the app logs an error that the test does not expect.
    app_errors: AppErrors;
    app: ElectronApplication;
    shell: Page;
};

// Runs the built app with a new data directory for each test. The window
// stays hidden, so that a test run does not take over the computer.
export const test = base.extend<Fixtures>({
    saved_settings: [{}, {option: true}],
    is_hidden_switch_used: [true, {option: true}],
    organization_names: [[], {option: true}],
    server_hostnames: [[], {option: true}],
    saved_organization_count: [Infinity, {option: true}],
    has_second_account: [false, {option: true}],
    is_session_shared: [false, {option: true}],
    extra_switches: [[], {option: true}],
    // Playwright needs the braces.
    // eslint-disable-next-line no-empty-pattern
    async start_server({}, use) {
        const servers: FakeZulipServer[] = [];
        await use(async (name, hostname) => {
            const server = new FakeZulipServer(name, hostname);
            await server.start();
            servers.push(server);
            return server;
        });
        await Promise.all(servers.map(async (server) => server.stop()));
    },
    async servers({organization_names, server_hostnames, start_server}, use) {
        await use(
            await Promise.all(
                organization_names.map(async (name, index) =>
                    start_server(name, server_hostnames[index]),
                ),
            ),
        );
    },
    async user_data_directory(
        {saved_settings, servers, saved_organization_count, has_second_account, is_session_shared},
        use,
    ) {
        const organizations = servers
            .slice(0, saved_organization_count)
            .map((server) => saved_organization(server));
        if (has_second_account) {
            organizations.push({
                ...organizations.at(-1)!,
                organization_id: SECOND_ACCOUNT_ID,
                session_partition: `persist:${SECOND_ACCOUNT_ID}`,
            });
        }
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), "zulip-desktop-test-"));
        await fs.mkdir(path.join(directory, "state"));
        await fs.writeFile(
            path.join(directory, "state", "settings.json"),
            JSON.stringify({
                // The tests look for the English text.
                language: "en",
                // An icon would flash in the menu bar for each test.
                show_tray_icon: false,
                ...saved_settings,
            }),
        );
        await fs.writeFile(
            path.join(directory, "state", "organizations.json"),
            JSON.stringify({
                organizations: organizations.map((organization) => ({
                    ...organization,
                    ...(is_session_shared && {session_partition: "persist:shared"}),
                })),
            }),
        );
        await use(directory);
        await delete_directory(directory);
    },
    app_errors: [
        async ({user_data_directory}, use, test_info) => {
            const app_errors = new AppErrors(user_data_directory);
            await use(app_errors);
            if (test_info.status === "skipped") {
                return;
            }
            internet_trap.check();
            app_errors.check_unexpected();
            if (test_info.status === "passed") {
                app_errors.check_expected();
            }
        },
        // Also checks the tests that do not ask for it.
        {auto: true},
    ],
    async app({user_data_directory, is_hidden_switch_used, extra_switches}, use, test_info) {
        const switches = test_switches(user_data_directory).filter(
            (item) => is_hidden_switch_used || item !== "--hidden",
        );
        const app = await start_app([...switches, ...extra_switches]);
        // Playwright forgets the process once it has ended.
        const process = app.process();
        await use(app);
        if (test_info.status !== test_info.expectedStatus) {
            await save_screenshots(app, test_info);
        }
        // The test may have quit or killed it.
        if (process.exitCode === null && process.signalCode === null) {
            await stop_app(app);
        }
    },
    async shell({app}, use) {
        const shell = await page_helpers.wait_for_page(app, "app://shell");
        // The page exists before its script runs and listens for the menu.
        try {
            await expect(shell.locator(".rail-tools")).toBeAttached();
        } catch (error) {
            throw new Error(`The shell stayed empty. ${await shell_report(app, shell)}`, {
                cause: error,
            });
        }
        await use(shell);
    },
});

const process_ids = new WeakMap<ElectronApplication, number>();

export async function start_app(
    switches: string[],
    environment: Record<string, string> = {},
): Promise<ElectronApplication> {
    const args = [...switches, ...(await internet_trap.switches()), REPOSITORY_ROOT];
    // Playwright replaces the whole environment.
    const env = Object.fromEntries(
        Object.entries({...process.env, ...environment}).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
        ),
    );
    const app = await start_once_if_broken(async () =>
        // Playwright turns the sandbox off on Linux by default.
        _electron.launch({args, env, chromiumSandbox: true}),
    );
    run_between_events(app);
    const child = app.process();
    try {
        process_ids.set(app, await app.evaluate(() => process.pid));
    } catch (error) {
        const {exitCode: exit_code, signalCode: signal} = child;
        throw new Error(`The app stopped at its start: ${inspect({exit_code, signal})}`, {
            cause: error,
        });
    }
    return app;
}

// Quitting normally can take a minute on a busy computer, because Chromium waits
// for threads with a low priority. Until this returns, the app can still write
// to its data directory.
export async function stop_app(app: ElectronApplication): Promise<void> {
    const closed = app.waitForEvent("close");
    const child = app.process();
    if (process.platform === "win32") {
        // Playwright starts the app from a shell there, so this process is only
        // the parent of the app.
        try {
            // Otherwise, the pages could end first, and the app would log that.
            process.kill(process_ids.get(app)!);
            await promisify(execFile)("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
        } catch {
            // One of the processes can end by itself in the meantime. If the app
            // goes on, the next line notices.
        }
    } else {
        child.kill("SIGKILL");
    }
    await closed;
}

// Windows can keep a file locked for a moment after its program ended.
export async function delete_directory(directory: string): Promise<void> {
    await fs.rm(directory, {recursive: true, force: true, maxRetries: 5});
}

export function test_switches(user_data_directory: string): string[] {
    return [
        `--user-data-dir=${user_data_directory}`,
        "--hidden",
        "--mute-audio",
        // Chromium encrypts cookies with a key from the keychain. A test must
        // not touch the developer's own.
        "--use-mock-keychain",
        "--password-store=basic",
    ];
}

function saved_organization(server: FakeZulipServer): Organization {
    const organization_id = `id-of-${server.realm_name}`;
    return {
        organization_id,
        url: server.url,
        session_partition: `persist:${organization_id}`,
        name: server.realm_name,
        icon_url: null,
        server_version: "12.0",
        feature_level: 400,
    };
}

// The app saves the icon last of all that it hears from a server when a page
// loads. A test that makes saving fail waits for this first, because it does not
// expect that this fails too.
export async function wait_for_saved_organizations(shell: Page): Promise<void> {
    await expect
        .poll(async () => {
            const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
            return organizations.every(({icon_url}) => icon_url !== null);
        })
        .toBe(true);
}

// Keeps the app from writing to a folder.
export async function make_read_only(shell: Page, directory: string): Promise<void> {
    await wait_for_saved_organizations(shell);
    await fs.chmod(directory, 0o500);
}

export {expect} from "@playwright/test";
