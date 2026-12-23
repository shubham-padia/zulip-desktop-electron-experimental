import {execFile} from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {inspect, promisify} from "node:util";

import {
    type ElectronApplication,
    type JSHandle,
    type Page,
    _electron,
    test as base,
    expect,
} from "@playwright/test";

import type {Organization} from "../../../src/main/organization_store.ts";
import type {Settings} from "../../../src/shared/settings.ts";
import type {ShellState} from "../../../src/shared/shell_ipc.ts";

import {AppErrors} from "./app_errors.ts";
import {run_between_events} from "./between_events.ts";
import {start_once_if_broken} from "./failed_start.ts";
import {FakeZulipServer} from "./fake_zulip_server.ts";
import {internet_trap} from "./internet_trap.ts";
import {save_screenshots} from "./screenshots.ts";
import {shell_report} from "./shell_report.ts";

export const REPOSITORY_ROOT = path.join(import.meta.dirname, "../../..");

export const SECOND_ACCOUNT_ID = "id-of-second-account";

type Fixtures = {
    // The settings that the app starts with.  Override with test.use().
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

// Runs the built app with a new data directory for each test.  The window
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
        const shell = await wait_for_page(app, "app://shell");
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

export async function start_app(switches: string[]): Promise<ElectronApplication> {
    const args = [...switches, ...(await internet_trap.switches()), REPOSITORY_ROOT];
    const app = await start_once_if_broken(async () => _electron.launch({args}));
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
// for threads with a low priority.  Until this returns, the app can still write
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
            // One of the processes can end by itself in the meantime.  If the app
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
        // Chromium encrypts cookies with a key from the keychain.  A test must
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

// Notices when the app shows its window, and keeps the window hidden.  A test
// must never take over the screen of the person who runs it.
export async function record_window_shown(
    app: ElectronApplication,
): Promise<() => Promise<boolean>> {
    const record = await app.evaluateHandle(({BrowserWindow}) => {
        const new_record = {is_shown: false};
        BrowserWindow.getAllWindows()[0]!.show = () => {
            new_record.is_shown = true;
        };
        return new_record;
    });
    return async () => record.evaluate(({is_shown}) => is_shown);
}

// Makes the app believe that the user is in its window, which stays hidden.
export async function pretend_window_is_focused(app: ElectronApplication): Promise<void> {
    // Waits until there is a window.
    await app.firstWindow();
    await app.evaluate(({app: electron_app, BrowserWindow, webContents}) => {
        // The app would also give the focus to a page, which could bring the
        // window to the front of the developer's screen.
        for (const contents of webContents.getAllWebContents()) {
            contents.focus = () => undefined;
        }
        electron_app.on("web-contents-created", (_event, contents) => {
            contents.focus = () => undefined;
        });
        BrowserWindow.getAllWindows()[0]!.isFocused = () => true;
    });
}

// Counts how often the app gives the keyboard to the shell or to a page, instead
// of doing it.
export async function record_focus_calls(
    app: ElectronApplication,
    origin: string,
): Promise<() => Promise<number>> {
    const web_contents = await get_web_contents(app, origin);
    const record = await web_contents.evaluateHandle((contents) => {
        const new_record = {count: 0};
        contents.focus = () => {
            new_record.count += 1;
        };
        return new_record;
    });
    return async () => record.evaluate(({count}) => count);
}

// Like record_focus_calls, but for the shell and all pages.  Returns "shell" or
// "page" for each call.
export async function record_focus_order(
    app: ElectronApplication,
): Promise<() => Promise<string[]>> {
    const names = await app.evaluateHandle(({BrowserWindow, webContents}) => {
        const new_names: string[] = [];
        const shell_contents = BrowserWindow.getAllWindows()[0]!.webContents;
        for (const contents of webContents.getAllWebContents()) {
            contents.focus = () => {
                new_names.push(contents === shell_contents ? "shell" : "page");
            };
        }
        return new_names;
    });
    return async () => names.jsonValue();
}

// Makes the shell believe that it has the keyboard, or that a page has it.
export async function pretend_shell_is_focused(shell: Page, is_focused: boolean): Promise<void> {
    await shell.evaluate((has_focus) => {
        document.hasFocus = () => has_focus;
    }, is_focused);
}

type RecordedMenus = {
    count: () => Promise<number>;
    // These are about the menu that opened last.
    items: () => Promise<{label: string; enabled: boolean}[]>;
    labels: () => Promise<string[]>;
    click: (label: string) => Promise<void>;
};

// Collects the context menus that the app opens, instead of showing them.
export async function record_menus(app: ElectronApplication): Promise<RecordedMenus> {
    const record = await app.evaluateHandle(({Menu}) => {
        const menus: Electron.Menu[] = [];
        Menu.prototype.popup = function popup(this: Electron.Menu) {
            menus.push(this);
        };
        return menus;
    });
    const items: RecordedMenus["items"] = async () =>
        record.evaluate((menus) =>
            (menus.at(-1)?.items ?? []).map(({label, enabled}) => ({label, enabled})),
        );
    return {
        count: async () => record.evaluate((menus) => menus.length),
        items,
        labels: async () => (await items()).map(({label}) => label),
        async click(label) {
            await record.evaluate((menus, chosen_label) => {
                const item = menus.at(-1)!.items.find(({label}) => label === chosen_label)!;
                Reflect.apply(item.click, item, []);
            }, label);
        },
    };
}

// Collects the links that the app opens in the browser, instead of opening
// them.  Pretends that the user is in the window, because the app ignores links
// otherwise.
export async function record_opened_links(
    app: ElectronApplication,
): Promise<() => Promise<string[]>> {
    // Waits until there is a window.
    await app.firstWindow();
    const links = await app.evaluateHandle(({BrowserWindow, shell}) => {
        BrowserWindow.getAllWindows()[0]!.isFocused = () => true;
        const opened_links: string[] = [];
        shell.openExternal = async (url) => {
            opened_links.push(url);
        };
        return opened_links;
    });
    return async () => links.jsonValue();
}

// Answers the next file dialogs with this path, instead of showing them.  Null
// closes them.
export async function answer_file_dialogs(
    app: ElectronApplication,
    chosen_path: string | null,
): Promise<void> {
    await app.evaluate(({dialog}, file_path) => {
        dialog.showOpenDialog = async () => ({
            canceled: file_path === null,
            filePaths: file_path === null ? [] : [file_path],
        });
    }, chosen_path);
}

type ShownNotification = {title: string; body: string};

// Collects the notifications of the app itself, instead of showing them.
export async function record_system_notifications(app: ElectronApplication): Promise<{
    shown: () => Promise<ShownNotification[]>;
    click_all: () => Promise<void>;
}> {
    const record = await app.evaluateHandle(({Notification}) => {
        const notifications: Electron.Notification[] = [];
        Notification.prototype.show = function show(this: Electron.Notification) {
            notifications.push(this);
        };
        return notifications;
    });
    return {
        shown: async () =>
            record.evaluate((notifications) =>
                notifications.map(({title, body}) => ({title, body})),
            ),
        async click_all() {
            await record.evaluate((notifications) => {
                for (const notification of notifications) {
                    notification.emit("click");
                }
            });
        },
    };
}

// Keeps the app from writing to a folder.
export async function make_read_only(shell: Page, directory: string): Promise<void> {
    // The app saves the icon last of all that it hears from a server when a page
    // loads.  This may not fail, because no test expects that.
    await expect
        .poll(async () => {
            const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
            return organizations.every(({icon_url}) => icon_url !== null);
        })
        .toBe(true);
    await fs.chmod(directory, 0o500);
}

// Shows the shell a state that is hard to cause in a test, also when the rest of
// the state changes.
export async function show_state(
    app: ElectronApplication,
    shell: Page,
    changes: Partial<ShellState>,
): Promise<void> {
    const state = await shell.evaluate(async () => desktop_app.get_state());
    await app.evaluate(
        ({BrowserWindow}, {current_state, kept_changes}) => {
            const contents = BrowserWindow.getAllWindows()[0]!.webContents;
            // Ends an earlier call.
            Reflect.deleteProperty(contents, "send");
            const send = contents.send.bind(contents);
            contents.send = (channel, message) => {
                send(channel, channel === "shell-state" ? {...message, ...kept_changes} : message);
            };
            contents.send("shell-state", current_state);
        },
        {current_state: state, kept_changes: changes},
    );
}

// Answers each question of the app with the button of this name, instead of
// showing a dialog.  Returns the questions.
export async function answer_questions(
    app: ElectronApplication,
    button: string,
): Promise<() => Promise<string[]>> {
    const questions = await app.evaluateHandle(({dialog}, chosen_button) => {
        const asked: string[] = [];
        // The app always passes the window first.
        const answer = async (
            _window: unknown,
            {message, buttons = []}: Electron.MessageBoxOptions,
        ): Promise<Electron.MessageBoxReturnValue> => {
            asked.push(message);
            return {response: buttons.indexOf(chosen_button), checkboxChecked: false};
        };
        Object.assign(dialog, {showMessageBox: answer});
        return asked;
    }, button);
    return async () => questions.jsonValue();
}

// Does as if the window opened, without taking over the screen.  Returns the
// messages that the app then shows, without showing them.
export async function read_start_messages(
    app: ElectronApplication,
): Promise<Electron.MessageBoxOptions[]> {
    // The window is ready for this once it loads its page.
    await wait_for_page(app, "app://shell");
    return app.evaluate(async ({BrowserWindow, dialog}) => {
        const messages: Electron.MessageBoxOptions[] = [];
        const show_message = async (
            _window: unknown,
            options: Electron.MessageBoxOptions,
        ): Promise<Electron.MessageBoxReturnValue> => {
            messages.push(options);
            return {response: 0, checkboxChecked: false};
        };
        Object.assign(dialog, {showMessageBox: show_message});
        BrowserWindow.getAllWindows()[0]!.emit("show");
        // The messages come one after the other.
        await new Promise(setImmediate);
        return messages;
    });
}

// Adds an organization, for a test that is not about the form for it.
export async function add_organization(shell: Page, url: string): Promise<void> {
    await shell.evaluate(async (address) => {
        await desktop_app.find_organization({address});
        await desktop_app.add_organization({url: address, address});
    }, url);
}

// Returns the page of the shell or of an organization.
export async function wait_for_page(app: ElectronApplication, origin: string): Promise<Page> {
    let page: Page | undefined;
    await expect(() => {
        page = app.windows().find((window) => window.url().startsWith(origin));
        expect(page, `a page of ${origin}`).toBeDefined();
    }).toPass();
    return page!;
}

// Returns what the main process has for a page, to do what Playwright cannot do
// with the page itself.
export async function get_web_contents(
    app: ElectronApplication,
    origin: string,
): Promise<JSHandle<Electron.WebContents>> {
    return app.evaluateHandle(
        ({webContents}, page_origin) =>
            webContents
                .getAllWebContents()
                .find((contents) => contents.getURL().startsWith(page_origin))!,
        origin,
    );
}

// Does what the web app does when the user logs in with their browser.  The key
// is for the server, and the token appears once the app finds it.
export async function start_browser_login(
    page: Page,
): Promise<JSHandle<{key: number[]; token?: string}>> {
    return page.evaluateHandle(() => {
        const {key, pasted} = electron_bridge.decrypt_clipboard(1);
        const login: {key: number[]; token?: string} = {key: [...key]};
        void (async () => {
            login.token = await pasted;
        })();
        return login;
    });
}

// Returns the pages of both accounts on a server, for has_second_account.
export async function wait_for_accounts(
    app: ElectronApplication,
    url: string,
): Promise<{first_page: Page; second_page: Page}> {
    let first_page: Page | undefined;
    let second_page: Page | undefined;
    await expect(async () => {
        const pages = app.windows().filter((window) => window.url().startsWith(url));
        expect(pages).toHaveLength(2);
        // Playwright does not say which page has which session.
        await app.evaluate(async ({session, webContents}, partition) => {
            const second_session = session.fromPartition(partition);
            for (const contents of webContents.getAllWebContents()) {
                if (contents.session === second_session) {
                    await contents.executeJavaScript('window.name = "second"; undefined');
                }
            }
        }, `persist:${SECOND_ACCOUNT_ID}`);
        for (const page of pages) {
            if ((await page.evaluate(() => window.name)) === "second") {
                second_page = page;
            } else {
                first_page = page;
            }
        }
        expect(first_page).toBeDefined();
        expect(second_page).toBeDefined();
    }).toPass();
    return {first_page: first_page!, second_page: second_page!};
}

// Returns the page of the active organization, once the user could see it.  The
// page exists a little before the shell makes room for it.
export async function wait_for_shown_page(app: ElectronApplication, origin: string): Promise<Page> {
    const page = await wait_for_page(app, origin);
    await expect
        .poll(async () =>
            app.evaluate(
                ({BrowserWindow, WebContentsView}, page_origin) =>
                    BrowserWindow.getAllWindows()[0]!.contentView.children.some(
                        (view) =>
                            view.getVisible() &&
                            view instanceof WebContentsView &&
                            view.webContents.getURL().startsWith(page_origin),
                    ),
                origin,
            ),
        )
        .toBe(true);
    return page;
}

export {expect} from "@playwright/test";
