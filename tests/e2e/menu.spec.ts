import fs from "node:fs/promises";
import path from "node:path";

import type {ElectronApplication, Page} from "@playwright/test";

import type {Settings} from "../../src/shared/settings.ts";
import {RELEASES_URL} from "../../src/shared/update.ts";

import {expect, make_read_only, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import {PAGE_WITH_DRAFT} from "./lib/page_with_draft.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["First", "Second", "Third"]});

type MenuItemState = {enabled: boolean; checked: boolean; accelerator: string | null};

async function click_menu_item(app: ElectronApplication, label: string): Promise<void> {
    await app.evaluate(({Menu}, wanted_label) => {
        const found = Menu.getApplicationMenu()!
            .items.flatMap((menu) => menu.submenu?.items ?? [])
            .find((item) => item.label === wanted_label)!;
        Reflect.apply(found.click, found, []);
    }, label);
}

async function get_menu_item(
    app: ElectronApplication,
    label: string,
): Promise<MenuItemState | undefined> {
    return app.evaluate(({Menu}, wanted_label) => {
        const found = Menu.getApplicationMenu()!
            .items.flatMap((menu) => menu.submenu?.items ?? [])
            .find((item) => item.label === wanted_label);
        return (
            found && {
                enabled: found.enabled,
                checked: found.checked,
                accelerator: found.accelerator ?? null,
            }
        );
    }, label);
}

// The items for the page of an organization are off before this. The default
// menu of Electron, which is there first, has no such item.
async function wait_for_open_page(app: ElectronApplication): Promise<void> {
    await expect
        .poll(async () => get_menu_item(app, "Log out of organization"))
        .toMatchObject({enabled: true});
}

async function active_organization_id(shell: Page): Promise<string | null> {
    return shell.evaluate(async () => (await desktop_app.get_state()).active_organization_id);
}

test("has the shortcuts that people know from zulip-desktop", async ({app}) => {
    const is_macos = process.platform === "darwin";
    await wait_for_open_page(app);
    const shortcuts = await app.evaluate(({Menu}) => {
        const found: Record<string, string[]> = {};
        const items = Menu.getApplicationMenu()!.items.flatMap((menu) => menu.submenu?.items ?? []);
        for (const {label, accelerator} of items) {
            if (accelerator) {
                (found[label] ??= []).push(accelerator);
            }
        }
        return found;
    });
    // Electron chooses the others.
    expect(shortcuts).toMatchObject({
        "Add organization": ["CommandOrControl+Shift+N"],
        "Do not disturb": ["CommandOrControl+Shift+M"],
        "App settings": ["CommandOrControl+,"],
        "Keyboard shortcuts": ["CommandOrControl+Shift+K"],
        "Copy Zulip URL": ["CommandOrControl+Shift+C"],
        Quit: ["CommandOrControl+Q"],
        Reload: ["CommandOrControl+R"],
        "Hard reload": ["CommandOrControl+Shift+R", "F5"],
        "Zoom in": ["CommandOrControl+=", "CommandOrControl+Plus", "CommandOrControl+numadd"],
        "Zoom out": ["CommandOrControl+-", "CommandOrControl+numsub"],
        "Actual size": ["CommandOrControl+0", "CommandOrControl+num0"],
        "Show organization list": ["CommandOrControl+Shift+S"],
        F6: ["F6"],
        Back: [is_macos ? "Command+Left" : "Alt+Left"],
        Forward: [is_macos ? "Command+Right" : "Alt+Right"],
        First: ["CommandOrControl+1"],
        Second: ["CommandOrControl+2"],
        Third: ["CommandOrControl+3"],
        "Switch to next organization": ["Ctrl+Tab"],
        "Switch to previous organization": ["Ctrl+Shift+Tab"],
        "Toggle DevTools for Zulip app": [is_macos ? "Alt+Command+I" : "Ctrl+Shift+I"],
        "Toggle DevTools for active tab": [is_macos ? "Alt+Command+U" : "Ctrl+Shift+U"],
    });
});

test("a hard reload leaves the page of a finished sign-up", async ({app, servers}) => {
    const {url} = servers[0]!;
    const page = await page_helpers.wait_for_page(app, url);
    await page.goto(`${url}/accounts/send_confirm/?email=new@example.com`);
    await click_menu_item(app, "Hard reload");
    await page.waitForURL(`${url}/login/`);
});

test("switches between organizations, in both directions", async ({app, shell}) => {
    const is_window_shown = await stand_ins.record_window_shown(app);
    await click_menu_item(app, "Switch to previous organization");
    expect(await active_organization_id(shell)).toBe("id-of-Third");
    await click_menu_item(app, "Switch to next organization");
    expect(await active_organization_id(shell)).toBe("id-of-First");
    await click_menu_item(app, "Second");
    expect(await active_organization_id(shell)).toBe("id-of-Second");
    expect(await is_window_shown()).toBe(true);
    expect(await get_menu_item(app, "Second")).toEqual({
        enabled: true,
        checked: true,
        accelerator: "CommandOrControl+2",
    });
    expect(await get_menu_item(app, "First")).toMatchObject({checked: false});
    await click_menu_item(app, "Second");
    expect(await get_menu_item(app, "Second")).toMatchObject({checked: true});
});

test("F6 moves the keyboard between the rail and the page", async ({app, shell, servers}) => {
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await stand_ins.pretend_window_is_focused(app);
    const focused = await stand_ins.record_focus_order(app);
    const press_f6 = async (is_shell_focused: boolean): Promise<void> => {
        await stand_ins.pretend_shell_is_focused(shell, is_shell_focused);
        await app.evaluate(({Menu}) => {
            const item = Menu.getApplicationMenu()!
                .items.flatMap((menu) => menu.submenu?.items ?? [])
                .find(({accelerator}) => accelerator === "F6")!;
            Reflect.apply(item.click, item, []);
        });
    };
    const first_button = shell.getByRole("button", {name: "First"});

    await press_f6(false);
    await expect(first_button).toBeFocused();
    await expect.poll(focused).toEqual(["shell"]);
    await press_f6(true);
    await expect.poll(focused).toEqual(["shell", "page"]);

    // The app's own pages have the keyboard at once.
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await press_f6(true);
    await expect(shell.getByRole("main")).toBeFocused();
    await press_f6(true);
    await expect(shell.getByRole("button", {name: "Settings", exact: true})).toBeFocused();
});

test("the settings get the focus after the user worked in an organization", async ({
    app,
    shell,
}) => {
    await stand_ins.record_window_shown(app);
    await wait_for_open_page(app);
    const first_button = shell.getByRole("button", {name: "First"});
    // The button keeps the focus of the shell while the page has the keyboard.
    await first_button.click();
    await expect(first_button).toBeFocused();
    await click_menu_item(app, "App settings");
    await expect(shell.getByRole("main", {name: "General"})).toBeFocused();

    // The user may be typing there.
    const search = shell.getByLabel("Search settings");
    await search.focus();
    await click_menu_item(app, "App settings");
    await expect(search).toBeFocused();
});

test("the page gets the keyboard after the shortcut of its organization", async ({
    app,
    servers,
}) => {
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await wait_for_open_page(app);
    await stand_ins.pretend_window_is_focused(app);
    // The real window would tell again that it has the focus.
    await stand_ins.record_window_shown(app);
    const focus_calls = await stand_ins.record_focus_calls(app, servers[0]!.url);
    await click_menu_item(app, "First");
    expect(await focus_calls()).toBe(1);
});

test("the page gets the keyboard after a hard reload", async ({app, servers}) => {
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await stand_ins.pretend_window_is_focused(app);
    const focus_calls = await stand_ins.record_focus_calls(app, servers[0]!.url);
    await click_menu_item(app, "Hard reload");
    await expect.poll(focus_calls).toBeGreaterThan(0);
});

test("opens the form to add an organization, and leaves it", async ({app, shell}) => {
    await stand_ins.record_window_shown(app);
    await wait_for_open_page(app);
    await click_menu_item(app, "App settings");
    // The Tab key goes on from there, and a screen reader says where it is.
    await expect(shell.getByRole("main", {name: "General"})).toBeFocused();

    await click_menu_item(app, "Add organization");
    await expect(shell.getByLabel("Organization URL")).toBeVisible();
    // This would change an organization that the user cannot see.
    await expect
        .poll(async () => get_menu_item(app, "Log out of organization"))
        .toMatchObject({enabled: false});
    await expect.poll(async () => get_menu_item(app, "First")).toMatchObject({checked: false});
    await click_menu_item(app, "First");
    await expect(shell.getByLabel("Organization URL")).toBeHidden();
    await wait_for_open_page(app);
    await expect.poll(async () => get_menu_item(app, "First")).toMatchObject({checked: true});
});

test("marks an organization with a problem while the window shows it", async ({
    app,
    servers,
    shell,
}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    server!.status = 503;
    await page.reload();
    const problem = shell.getByRole("heading", {name: "Server error"});
    await expect(problem).toBeVisible();
    await expect.poll(async () => get_menu_item(app, "First")).toMatchObject({checked: true});
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await expect.poll(async () => get_menu_item(app, "First")).toMatchObject({checked: false});
});

test("helps to find out why a page cannot load", async ({app, servers, shell}) => {
    const {url} = servers[0]!;
    const page = await page_helpers.wait_for_page(app, url);
    servers[0]!.status = 503;
    await page.reload();
    await expect(shell.getByRole("heading", {name: "Server error"})).toBeVisible();
    const items = ["Copy Zulip URL", "Toggle DevTools for active tab"];
    await expect
        .poll(async () => get_menu_item(app, "Log out of organization"))
        .toMatchObject({enabled: false});
    for (const label of items) {
        expect(await get_menu_item(app, label)).toMatchObject({enabled: true});
    }

    // The clipboard belongs to the person who runs the tests, and the tools
    // would appear on their screen.
    const record = await app.evaluateHandle(({clipboard, webContents}, page_url) => {
        const calls: string[] = [];
        clipboard.writeText = async (text) => {
            calls.push(text);
        };
        for (const contents of webContents.getAllWebContents()) {
            const name = contents.getURL().startsWith(page_url) ? "page" : "other";
            contents.openDevTools = () => {
                calls.push(`tools of ${name}`);
            };
        }
        return calls;
    }, url);
    for (const label of items) {
        await click_menu_item(app, label);
    }
    expect(await record.jsonValue()).toEqual([url, "tools of page"]);

    // They would belong to an organization that the user cannot see.
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    for (const label of items) {
        await expect.poll(async () => get_menu_item(app, label)).toMatchObject({enabled: false});
    }
});

test("shows the version in the help menu", async ({app}) => {
    await wait_for_open_page(app);
    const items = await app.evaluate(({Menu, app}) => {
        const help_menu = Menu.getApplicationMenu()!.items.find(({label}) => label === "Help")!;
        const version_label = `Zulip Desktop v${app.getVersion()}`;
        return help_menu.submenu!.items.map(({label, enabled}) => ({
            label: label === version_label ? "the version" : label,
            enabled,
        }));
    });
    expect(items).toEqual([
        {label: "the version", enabled: false},
        {label: "About Zulip", enabled: true},
        {label: "Help center", enabled: true},
        {label: "Report an issue", enabled: true},
    ]);
});

test("opens the settings, and brings back the list of organizations", async ({app, shell}) => {
    await stand_ins.record_window_shown(app);
    await click_menu_item(app, "App settings");
    const checkbox = shell.getByLabel("Show the organization list");
    await checkbox.click();
    const organization_list = shell.getByRole("navigation", {name: "Organizations"});
    await expect(organization_list).toBeHidden();
    await click_menu_item(app, "Show organization list");
    await expect(organization_list).toBeVisible();
    await expect(checkbox).toBeChecked();

    // The focus cannot stay in a list that goes away.
    await organization_list.getByRole("button", {name: "First"}).focus();
    await click_menu_item(app, "Show organization list");
    await expect(organization_list).toBeHidden();
    await expect(shell.getByRole("main")).toBeFocused();
});

test("opens the settings even if the shell is still starting", async ({app, shell}) => {
    await stand_ins.record_window_shown(app);
    await expect(shell.getByRole("button", {name: "First"})).toBeVisible();
    const state = await shell.evaluate(async () => desktop_app.get_state());
    await app.evaluate(({BrowserWindow, Menu}, saved_state) => {
        const {ipc} = BrowserWindow.getAllWindows()[0]!.webContents;
        ipc.removeHandler("shell-request:get_state");
        ipc.handle("shell-request:get_state", () => {
            const item = Menu.getApplicationMenu()!
                .items.flatMap((menu) => menu.submenu?.items ?? [])
                .find(({label}) => label === "App settings")!;
            Reflect.apply(item.click, item, []);
            return saved_state;
        });
    }, state);
    await shell.reload();
    await expect(shell.getByRole("navigation", {name: "App settings"})).toBeVisible();
});

test("zooms and reloads only the active organization", async ({app, servers}) => {
    const [first_page, second_page] = await Promise.all(
        servers.map(async (server) => page_helpers.wait_for_page(app, server.url)),
    );
    const zoom_levels = async (): Promise<number[]> =>
        Promise.all(
            servers.slice(0, 2).map(async ({url}) => {
                const web_contents = await page_helpers.get_web_contents(app, url);
                return web_contents.evaluate((contents) => contents.getZoomLevel());
            }),
        );
    await wait_for_open_page(app);
    await click_menu_item(app, "Zoom in");
    await expect.poll(zoom_levels).toEqual([0.5, 0]);
    await click_menu_item(app, "Zoom out");
    await click_menu_item(app, "Zoom out");
    await expect.poll(zoom_levels).toEqual([-0.5, 0]);
    await click_menu_item(app, "Actual size");
    await expect.poll(zoom_levels).toEqual([0, 0]);

    for (const page of [first_page!, second_page!]) {
        await page.evaluate(() => {
            document.title = "Not reloaded";
        });
    }
    await click_menu_item(app, "Reload");
    await expect(first_page!).toHaveTitle("First");
    await expect(second_page!).toHaveTitle("Not reloaded");
});

test("shows and changes a setting", async ({app, shell}) => {
    await click_menu_item(app, "Do not disturb");
    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    expect(settings.do_not_disturb).toBe(true);
    expect(await get_menu_item(app, "Do not disturb")).toMatchObject({checked: true});
});

test("does not show a setting that could not be saved", async ({
    app,
    shell,
    user_data_directory,
    app_errors,
}) => {
    test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
    app_errors.expect("Could not save a change.");
    // On macOS, the temporary folder is behind a link, which the app resolves.
    const state_directory = path.join(await fs.realpath(user_data_directory), "state");
    await make_read_only(shell, state_directory);
    try {
        await click_menu_item(app, "Do not disturb");
        await expect
            .poll(async () => {
                const {save_failure} = await shell.evaluate(async () => desktop_app.get_state());
                return save_failure;
            })
            .toEqual({reason: "not_allowed", folder: state_directory});
        expect(await get_menu_item(app, "Do not disturb")).toMatchObject({checked: false});
    } finally {
        // The test could not delete its files otherwise.
        await fs.chmod(state_directory, 0o700);
    }
});

test("hides the menu bar if the user wants that", async ({app, shell}) => {
    test.skip(process.platform === "darwin", "macOS has no menu bar in the window");
    const is_hidden = async (): Promise<boolean> =>
        app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]!.isMenuBarAutoHide());
    expect(await is_hidden()).toBe(false);
    await click_menu_item(app, "Auto hide menu bar");
    await expect.poll(is_hidden).toBe(true);
    await shell.evaluate(async () => desktop_app.update_settings({auto_hide_menu_bar: false}));
    await expect.poll(is_hidden).toBe(false);
});

test("hides the menu bar in full screen", async ({app, shell}) => {
    test.skip(process.platform === "darwin", "macOS has no menu bar in the window");
    const is_visible = async (): Promise<boolean> =>
        app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]!.isMenuBarVisible());
    const set_full_screen = async (is_full_screen: boolean): Promise<void> => {
        await app.evaluate(({BrowserWindow}, new_value) => {
            BrowserWindow.getAllWindows()[0]!.setFullScreen(new_value);
        }, is_full_screen);
        await expect
            .poll(async () => shell.evaluate(async () => desktop_app.get_state()))
            .toMatchObject({is_full_screen});
    };
    const change_settings = async (changes: Partial<Settings>): Promise<void> =>
        shell.evaluate(async (new_values) => desktop_app.update_settings(new_values), changes);
    await expect.poll(is_visible).toBe(true);

    await set_full_screen(true);
    await expect.poll(is_visible).toBe(false);
    await change_settings({do_not_disturb: true});
    expect(await is_visible()).toBe(false);
    await set_full_screen(false);
    await expect.poll(is_visible).toBe(true);

    await change_settings({auto_hide_menu_bar: true});
    await set_full_screen(true);
    await change_settings({auto_hide_menu_bar: false});
    expect(await is_visible()).toBe(false);
    await set_full_screen(false);
    await expect.poll(is_visible).toBe(true);
});

test("zooms with Ctrl and the mouse wheel", async ({app, servers}) => {
    const {url} = servers[0]!;
    await page_helpers.wait_for_page(app, url);
    // On macOS, the mouse wheel of Playwright does not cause this event.
    const web_contents = await page_helpers.get_web_contents(app, url);
    const zoom_level = await web_contents.evaluate((contents) => {
        contents.emit("zoom-changed", {}, "in");
        contents.emit("zoom-changed", {}, "in");
        contents.emit("zoom-changed", {}, "out");
        return contents.getZoomLevel();
    });
    expect(zoom_level).toBe(0.5);
});

test("passes commands to the web app of the active organization", async ({app, servers}) => {
    const pages = await Promise.all(
        servers.map(async ({url}) => page_helpers.wait_for_page(app, url)),
    );
    await stand_ins.record_window_shown(app);
    for (const page of pages) {
        await page.evaluate(() => {
            for (const command of ["logout", "show-keyboard-shortcuts"]) {
                electron_bridge.on_event(command, () => {
                    document.title += ` ${command}`;
                });
            }
        });
    }
    await wait_for_open_page(app);
    await click_menu_item(app, "Keyboard shortcuts");
    await click_menu_item(app, "Log out of organization");
    await expect(pages[0]!).toHaveTitle("First show-keyboard-shortcuts logout");
    await expect(pages[1]!).toHaveTitle("Second");
});

test("a build from source cannot check for updates", async ({app}) => {
    await wait_for_open_page(app);
    expect(await get_menu_item(app, "Check for updates")).toMatchObject({enabled: false});
});

test("reloads an organization while the shell explains a problem", async ({
    app,
    shell,
    servers,
}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    await wait_for_open_page(app);
    server!.status = 503;
    await page.reload();
    const problem = shell.getByRole("heading", {name: "Server error"});
    await expect(problem).toBeVisible();
    // Only "Reload" may end the problem.
    await app.evaluate(() => {
        Object.defineProperty(globalThis, "setTimeout", {value: () => undefined});
    });
    await page.reload();
    server!.status = 200;
    await expect.poll(async () => get_menu_item(app, "Reload")).toMatchObject({enabled: true});
    await click_menu_item(app, "Reload");
    await expect(problem).toBeHidden();

    await stand_ins.record_window_shown(app);
    await click_menu_item(app, "App settings");
    await expect.poll(async () => get_menu_item(app, "Reload")).toMatchObject({enabled: false});
});

test("goes back and forward in the history of the active organization", async ({app, servers}) => {
    const [first_page, second_page] = await Promise.all(
        servers.map(async ({url}) => page_helpers.wait_for_page(app, url)),
    );
    for (const page of [first_page!, second_page!]) {
        await page.evaluate(() => {
            window.location.hash = "#narrow/is/dm";
        });
    }
    await wait_for_open_page(app);
    await click_menu_item(app, "Back");
    await expect(first_page!).toHaveURL(`${servers[0]!.url}/`);
    await click_menu_item(app, "Forward");
    await expect(first_page!).toHaveURL(`${servers[0]!.url}/#narrow/is/dm`);
    await expect(second_page!).toHaveURL(`${servers[1]!.url}/#narrow/is/dm`);
});

test("opens the website's pages about the app in the browser", async ({app}) => {
    await wait_for_open_page(app);
    const opened_links = await stand_ins.record_opened_links(app);
    for (const label of ["Release notes", "Help center", "Report an issue"]) {
        await click_menu_item(app, label);
    }
    const version = await app.evaluate(({app}) => app.getVersion());
    await expect
        .poll(opened_links)
        .toEqual([
            `${RELEASES_URL}/tag/v${version}`,
            "https://zulip.com/help/",
            "https://zulip.com/help/contact-support",
        ]);
});

for (const label of ["Reload", "Hard reload"]) {
    test(`keeps what the user has typed: ${label}`, async ({app, servers}) => {
        const [server] = servers;
        const page = await page_helpers.wait_for_page(app, server!.url);
        server!.page_html = PAGE_WITH_DRAFT;
        await page.reload();
        await page.getByRole("textbox").fill("A draft");
        await page.evaluate(() => {
            document.title = "Not reloaded";
        });
        await wait_for_open_page(app);
        await click_menu_item(app, label);
        await expect(page).toHaveTitle("First");
        await expect(page.getByRole("textbox")).toHaveValue("A draft");
    });
}
