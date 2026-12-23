import fs from "node:fs/promises";
import path from "node:path";

import type {ElectronApplication, Locator, Page} from "@playwright/test";

import {
    answer_questions,
    test as base,
    expect,
    pretend_window_is_focused,
    read_start_messages,
    wait_for_page,
    wait_for_shown_page,
} from "./lib/fixtures.ts";

const test = base.extend<{damaged_file: string | null; damage: string; has_backup: boolean}>({
    damaged_file: [null, {option: true}],
    // What the file has in it.
    damage: ["{", {option: true}],
    has_backup: [false, {option: true}],
    async user_data_directory({user_data_directory, damaged_file, damage, has_backup}, use) {
        if (damaged_file !== null) {
            const file_path = path.join(user_data_directory, "state", damaged_file);
            if (has_backup) {
                await fs.copyFile(file_path, `${file_path}.backup`);
            }
            await fs.writeFile(file_path, damage);
        }
        await use(user_data_directory);
    },
});

test.use({organization_names: ["First", "Second"]});

test("disconnecting an organization deletes its data", async ({app, shell, servers}) => {
    const first_page = await wait_for_page(app, servers[0]!.url);
    await wait_for_page(app, servers[1]!.url);
    await first_page.evaluate(async () => cookieStore.set("session", "first"));
    async function count_cookies(): Promise<number> {
        return app.evaluate(async ({session}) => {
            const cookies = await session.fromPartition("persist:id-of-First").cookies.get({});
            return cookies.length;
        });
    }
    await expect.poll(count_cookies).toBe(1);

    await answer_questions(app, "Cancel");
    await shell.evaluate(async () =>
        desktop_app.disconnect_organization({organization_id: "id-of-First"}),
    );
    await expect(shell.getByRole("button", {name: "First"})).toBeVisible();

    const questions = await answer_questions(app, "Disconnect");
    const closed = first_page.waitForEvent("close");
    await shell.evaluate(async () =>
        desktop_app.disconnect_organization({organization_id: "id-of-First"}),
    );
    expect(await questions()).toEqual([expect.stringMatching(/^Disconnect .First.\?$/)]);
    await closed;
    await expect(shell.getByRole("button", {name: "First"})).toBeHidden();
    await expect(shell.getByRole("button", {name: "Second"})).toHaveAttribute(
        "aria-current",
        "page",
    );
    await expect.poll(count_cookies).toBe(0);
});

// Collects the titles of the window from now on.
async function record_titles(shell: Page): Promise<() => Promise<string[]>> {
    const titles = await shell.evaluateHandle(() => {
        const new_titles: string[] = [];
        new MutationObserver(() => {
            new_titles.push(document.title);
        }).observe(document.querySelector("title")!, {childList: true});
        return new_titles;
    });
    return async () => titles.jsonValue();
}

test("opens another organization without showing the old one", async ({shell, servers}) => {
    const add_button = shell.getByRole("button", {name: "Add organization"});
    const second_button = shell.getByRole("button", {name: "Second"});
    await add_button.click();
    const titles_from_list = await record_titles(shell);
    await second_button.click();
    await expect(second_button).toHaveAttribute("aria-current", "page");
    expect(await titles_from_list()).not.toContain("Zulip - First");

    await add_button.click();
    await shell.getByLabel("Organization URL").fill(servers[0]!.url);
    await shell.getByRole("button", {name: "Connect"}).click();
    const titles_from_form = await record_titles(shell);
    await shell.getByRole("button", {name: "Open it"}).click();
    await expect(shell.getByRole("button", {name: "First"})).toHaveAttribute(
        "aria-current",
        "page",
    );
    expect(await titles_from_form()).not.toContain("Zulip - Second");
});

type MenuItem = {label: string; enabled: boolean};

// Keeps the menus that the app opens, instead of showing them.
async function record_menus(app: ElectronApplication): Promise<{
    items: () => Promise<MenuItem[]>;
    click: (label: string) => Promise<void>;
}> {
    const record = await app.evaluateHandle(({Menu}) => {
        const new_record: {menu: Electron.Menu | undefined} = {menu: undefined};
        Menu.prototype.popup = function (this: Electron.Menu) {
            new_record.menu = this;
        };
        return new_record;
    });
    return {
        items: async () =>
            record.evaluate(({menu}) =>
                (menu?.items ?? []).map(({label, enabled}) => ({label, enabled})),
            ),
        async click(label) {
            await record.evaluate(({menu}, chosen_label) => {
                const chosen_item = menu!.items.find(({label}) => label === chosen_label)!;
                Reflect.apply(chosen_item.click, chosen_item, []);
            }, label);
        },
    };
}

test("organizations have a menu", async ({app, shell, servers}) => {
    const second_page = await wait_for_page(app, servers[1]!.url);
    await second_page.evaluate(() => {
        electron_bridge.on_event("show-notification-settings", () => {
            document.title = "Notification settings";
        });
    });
    const menus = await record_menus(app);
    const second_button = shell.getByRole("button", {name: "Second"});
    await second_button.click({button: "right"});
    await expect.poll(menus.items).toEqual([
        {label: "Disconnect organization", enabled: true},
        {label: "Notification settings", enabled: true},
        {label: "Copy Zulip URL", enabled: true},
        {label: "", enabled: true},
        {label: "Move up", enabled: true},
        {label: "Move down", enabled: false},
    ]);
    await expect(second_button).not.toHaveAttribute("aria-current");

    const copied_text = await app.evaluateHandle(({clipboard}) => {
        // Leave the clipboard of whoever runs the tests alone.
        const new_copied_text: {value: string | undefined} = {value: undefined};
        clipboard.writeText = async (text) => {
            new_copied_text.value = text;
        };
        return new_copied_text;
    });
    await menus.click("Copy Zulip URL");
    expect(await copied_text.jsonValue()).toEqual({value: servers[1]!.url});

    await menus.click("Notification settings");
    await expect(second_button).toHaveAttribute("aria-current", "page");
    await expect(second_page).toHaveTitle("Notification settings");
});

test("the page gets the keyboard after the menu of an organization", async ({
    app,
    shell,
    servers,
}) => {
    await wait_for_shown_page(app, servers[0]!.url);
    await pretend_window_is_focused(app);
    const record = await app.evaluateHandle(({Menu, webContents}, url) => {
        const new_record = {focus_count: 0, close_menu: (): void => undefined, menu_count: 0};
        webContents
            .getAllWebContents()
            .find((contents) => contents.getURL().startsWith(url))!.focus = () => {
            new_record.focus_count += 1;
        };
        Menu.prototype.popup = (options) => {
            new_record.close_menu = options!.callback!;
            new_record.menu_count += 1;
        };
        return new_record;
    }, servers[0]!.url);
    const counts = async (): Promise<{menu_count: number; focus_count: number}> =>
        record.evaluate(({menu_count, focus_count}) => ({menu_count, focus_count}));
    const close_menu = async (): Promise<void> =>
        record.evaluate(({close_menu: close}) => {
            close();
        });
    const first_button = shell.getByRole("button", {name: "First"});

    await first_button.click({button: "right"});
    await expect.poll(counts).toEqual({menu_count: 1, focus_count: 0});
    await close_menu();
    await expect.poll(counts).toEqual({menu_count: 1, focus_count: 1});

    // Somebody who uses the keyboard wants to stay in the rail.
    await first_button.evaluate((button) => {
        button.dispatchEvent(new PointerEvent("contextmenu", {bubbles: true, button: -1}));
    });
    await expect.poll(counts).toEqual({menu_count: 2, focus_count: 1});
    await close_menu();
    // The answer comes after those to all earlier requests.
    await shell.evaluate(async () => desktop_app.get_state());
    expect(await counts()).toEqual({menu_count: 2, focus_count: 1});
});

test("the menu of an organization moves it", async ({app, shell, servers}) => {
    const pages = await Promise.all(servers.map(async ({url}) => wait_for_page(app, url)));
    for (const page of pages) {
        await page.evaluate(() => {
            document.title = "Not loaded again";
        });
    }
    const menus = await record_menus(app);
    const buttons = shell.locator(".org");
    await buttons.nth(1).click({button: "right"});
    await expect.poll(menus.items).toContainEqual({label: "Move up", enabled: true});
    await menus.click("Move up");
    await expect(buttons).toHaveText([/⌘1|Ctrl\+1/, /⌘2|Ctrl\+2/]);
    await expect(buttons.nth(0)).toHaveAccessibleName("Second");
    await expect(buttons.nth(1)).toHaveAccessibleName("First");
    await expect(buttons.nth(1)).toHaveAttribute("aria-current", "page");
    await expect(shell.locator(".rail [aria-live]")).toHaveText(/^.Second.: position 1 of 2$/);
    for (const page of pages) {
        await expect(page).toHaveTitle("Not loaded again");
    }

    // The shortcuts in the menu follow the list.
    await app.evaluate(({Menu}) => {
        const second = Menu.getApplicationMenu()!
            .items.flatMap(({submenu}) => submenu?.items ?? [])
            .find(({accelerator}) => accelerator === "CommandOrControl+1")!;
        Reflect.apply(second.click, second, []);
    });
    await expect(buttons.nth(0)).toHaveAttribute("aria-current", "page");
});

test("the keyboard moves an organization", async ({shell}) => {
    const buttons = shell.locator(".org");
    const second_button = shell.getByRole("button", {name: "Second"});
    const announcement = shell.locator(".rail [aria-live]");
    await second_button.focus();
    await shell.keyboard.press("Alt+ArrowUp");
    await expect(buttons.nth(0)).toHaveAccessibleName("Second");
    await expect(second_button).toBeFocused();
    await expect(announcement).toHaveText(/^.Second.: position 1 of 2$/);

    // It is at the top already.
    await shell.keyboard.press("Alt+ArrowUp");
    await shell.keyboard.press("Alt+ArrowDown");
    await expect(buttons.nth(1)).toHaveAccessibleName("Second");
    await expect(second_button).toBeFocused();
    await expect(announcement).toHaveText(/^.Second.: position 2 of 2$/);
    // Without this, Electron would give the focus to the menu bar.
    const is_key_for_page = await second_button.evaluate(
        (button) =>
            !button.dispatchEvent(
                new KeyboardEvent("keydown", {
                    key: "ArrowDown",
                    altKey: true,
                    bubbles: true,
                    cancelable: true,
                }),
            ),
    );
    expect(is_key_for_page).toBe(process.platform === "darwin");
    // The keys open nothing.
    await expect(buttons.nth(0)).toHaveAttribute("aria-current", "page");
});

// Presses the main button on an organization and moves the pointer down.
async function drag_by(row: Locator, distance: number): Promise<{x: number; y: number}> {
    const box = (await row.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const {mouse} = row.page();
    await mouse.move(x, y);
    await mouse.down();
    await mouse.move(x, y + distance, {steps: 5});
    return {x, y: y + distance};
}

test("dragging moves an organization", async ({shell}) => {
    const rows = shell.locator(".org");
    const second_button = shell.getByRole("button", {name: "Second"});
    const {y} = await drag_by(second_button, -50);
    // The list has the same order until the user releases the button.
    await expect(rows.nth(1)).toHaveAccessibleName("Second");
    const top_of = async (row: Locator): Promise<number> => (await row.boundingBox())!.y;
    await expect.poll(async () => top_of(rows.nth(0))).toBeGreaterThan(await top_of(rows.nth(1)));
    await expect(second_button).not.toHaveAttribute("title");

    // The pointer is on the page of the organization now.
    await shell.mouse.move(400, y);
    await shell.mouse.up();
    await expect(rows.nth(0)).toHaveAccessibleName("Second");
    await expect(rows.nth(1)).toHaveAttribute("aria-current", "page");
    await expect(shell.locator(".rail [aria-live]")).toHaveText(/^.Second.: position 1 of 2$/);
    expect(await top_of(rows.nth(0))).toBeLessThan(await top_of(rows.nth(1)));
    await expect(second_button).toHaveAttribute("title", "Second");

    // A press that moves only a little is a click.
    await drag_by(second_button, 4);
    await shell.mouse.up();
    await expect(second_button).toHaveAttribute("aria-current", "page");
});

test("Escape ends a drag", async ({shell}) => {
    const rows = shell.locator(".org");
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    const {x, y} = await drag_by(rows.nth(1), -50);
    await shell.keyboard.press("Escape");
    await expect(rows.nth(1)).toHaveAttribute("title", "Second");
    await shell.mouse.move(x, y - 5);
    await shell.mouse.up();
    await expect(rows.nth(1)).toHaveAccessibleName("Second");
    // Neither the key nor the button does anything else.
    await expect(shell.getByRole("navigation", {name: "App settings"})).toBeVisible();
    await expect(rows.nth(1)).not.toHaveAttribute("aria-current");
});

test("dragging gives the focus back to the page", async ({app, shell, servers}) => {
    await wait_for_shown_page(app, servers[0]!.url);
    await pretend_window_is_focused(app);
    const focused = await app.evaluateHandle(({BrowserWindow, webContents}) => {
        const names: string[] = [];
        const shell_contents = BrowserWindow.getAllWindows()[0]!.webContents;
        for (const contents of webContents.getAllWebContents()) {
            contents.focus = () => {
                names.push(contents === shell_contents ? "shell" : "page");
            };
        }
        return names;
    });
    const pretend_shell_is_focused = async (is_focused: boolean): Promise<void> =>
        shell.evaluate((has_focus) => {
            document.hasFocus = () => has_focus;
        }, is_focused);
    const rows = shell.locator(".org");

    await pretend_shell_is_focused(false);
    await drag_by(rows.nth(1), -50);
    await expect(rows.nth(1)).toBeFocused();
    await expect.poll(async () => focused.jsonValue()).toEqual(["shell"]);
    await shell.mouse.up();
    await expect.poll(async () => focused.jsonValue()).toEqual(["shell", "page"]);
    await expect(rows.nth(0)).toHaveAccessibleName("Second");

    await drag_by(rows.nth(1), -50);
    await shell.keyboard.press("Escape");
    await expect.poll(async () => focused.jsonValue()).toEqual(["shell", "page", "shell", "page"]);
    await shell.mouse.up();

    // The press itself has moved the focus to the shell.
    await pretend_shell_is_focused(true);
    await rows.nth(1).hover();
    await shell.evaluate(() => window.dispatchEvent(new Event("focus")));
    await shell.mouse.down();
    await shell.mouse.move(0, 0);
    await shell.mouse.up();
    await expect(rows.nth(0)).toHaveAccessibleName("First");
    await expect.poll(async () => (await focused.jsonValue()).slice(4)).toEqual(["shell", "page"]);

    // The user was in the rail already.
    await drag_by(rows.nth(1), -50);
    await shell.mouse.up();
    await expect(rows.nth(0)).toHaveAccessibleName("Second");
    // The answer comes after those to all earlier requests.
    await shell.evaluate(async () => desktop_app.get_state());
    expect((await focused.jsonValue()).slice(6)).toEqual(["shell"]);
});

test("drops an organization if the release of the button got lost", async ({shell}) => {
    const rows = shell.locator(".org");
    await drag_by(rows.nth(1), -50);
    await shell.evaluate(() => {
        window.dispatchEvent(new PointerEvent("pointermove", {buttons: 0, clientX: 30}));
    });
    await expect(rows.nth(0)).toHaveAccessibleName("Second");
    await shell.mouse.up();
});

test.describe("with three organizations", () => {
    test.use({organization_names: ["First", "Second", "Third"]});

    test("a drag ends when an organization disappears", async ({app, shell}) => {
        const rows = shell.locator(".org");
        await answer_questions(app, "Disconnect");
        await drag_by(rows.nth(1), -50);
        await shell.evaluate(async () =>
            desktop_app.disconnect_organization({organization_id: "id-of-Third"}),
        );
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(1)).toHaveAttribute("title", "Second");
        await shell.mouse.up();
        await expect(rows.nth(1)).toHaveAccessibleName("Second");
    });
});

test("says when a new order could not be saved", async ({
    shell,
    user_data_directory,
    app_errors,
}) => {
    app_errors.expect("Could not save a change.");
    const second_button = shell.getByRole("button", {name: "Second"});
    await second_button.focus();
    // A folder in the place of the file makes saving fail.
    const new_file_path = path.join(user_data_directory, "state", "organizations.json.new");
    await fs.mkdir(new_file_path);
    await shell.keyboard.press("Alt+ArrowUp");
    await expect(shell.getByRole("alert")).toBeVisible();
    await expect(shell.locator(".org").nth(1)).toHaveAccessibleName("Second");
    await expect(shell.locator(".rail [aria-live]")).toBeEmpty();

    // This one is at the top already.  So the problem is still there.
    await shell.evaluate(async () =>
        desktop_app.move_organization({organization_id: "id-of-First", step_count: -1}),
    );
    const {save_failure} = await shell.evaluate(async () => desktop_app.get_state());
    expect(save_failure).not.toBeNull();

    await fs.rmdir(new_file_path);
    await shell.getByRole("button", {name: "Try again"}).click();
    await expect(shell.locator(".org").nth(0)).toHaveAccessibleName("Second");
    await expect(shell.getByRole("alert")).toBeHidden();
});

test("a page that cannot load has no notification settings", async ({app, shell, servers}) => {
    const page = await wait_for_page(app, servers[0]!.url);
    servers[0]!.status = 503;
    await page.reload();
    const menus = await record_menus(app);
    await shell.getByRole("button", {name: /^.First., server error$/}).click({button: "right"});
    await expect.poll(menus.items).toContainEqual({label: "Notification settings", enabled: false});
});

test("shows the shortcut of each organization", async ({shell}) => {
    const modifier = process.platform === "darwin" ? "⌘" : "Ctrl+";
    await expect(shell.locator(".org-shortcut")).toHaveText([`${modifier}1`, `${modifier}2`]);
    // The label hides that text from screen readers.
    await expect(shell.getByRole("button", {name: "Second"})).toHaveAttribute(
        "aria-keyshortcuts",
        process.platform === "darwin" ? "Meta+2" : "Control+2",
    );
});

test("marks an organization where the user is logged out", async ({app, shell, servers}) => {
    const page = await wait_for_page(app, servers[0]!.url);
    await page.goto(`${servers[0]!.url}/login/`);
    await expect(shell.getByRole("button", {name: /^.First., logged out$/})).toBeVisible();

    // Without a network, every organization would have a mark.
    await shell.context().setOffline(true);
    await expect(shell.getByRole("button", {name: "First", exact: true})).toBeVisible();
    await shell.context().setOffline(false);
    await expect(shell.getByRole("button", {name: /^.First., logged out$/})).toBeVisible();
});

test("the buttons below the list act on the open organization", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await wait_for_page(app, server!.url);
    const back_button = shell.getByRole("button", {name: "Go back"});
    await expect(back_button).toBeDisabled();
    await page.goto(`${server!.url}/#inbox`);
    await back_button.click();
    await expect(page).toHaveURL(`${server!.url}/`);

    await page.evaluate(() => {
        document.title = "Not loaded again";
    });
    await shell.getByRole("button", {name: "Reload"}).click();
    await expect(page).toHaveTitle("First");

    const quiet_button = shell.getByRole("button", {name: "Do not disturb"});
    await quiet_button.click();
    await expect(quiet_button).toHaveAttribute("aria-pressed", "true");
    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    expect(settings.do_not_disturb).toBe(true);
});

test.describe("with more organizations than fit", () => {
    const names = Array.from({length: 14}, (_, index) => `Organization ${index + 1}`);
    test.use({organization_names: names});

    test("shows how many are below", async ({app, shell}) => {
        const more_button = shell.getByRole("button", {name: /^\d+ more$/});
        const list = shell.locator(".org-list");
        async function count_below(): Promise<number> {
            return list.evaluate((element) => {
                const {bottom} = element.getBoundingClientRect();
                return [...element.children].filter((button) => {
                    const box = button.getBoundingClientRect();
                    return box.top + box.height / 2 > bottom;
                }).length;
            });
        }
        // The arrow takes space itself, which matters only at some heights.
        for (const height of [400, 420, 440, 460]) {
            await app.evaluate(({BrowserWindow}, new_height) => {
                BrowserWindow.getAllWindows()[0]!.setContentSize(800, new_height);
            }, height);
            await expect(async () => {
                expect(await shell.evaluate(() => window.innerHeight)).toBe(height);
                await expect(more_button).toHaveAccessibleName(`${await count_below()} more`);
            }).toPass();
        }

        await more_button.click();
        await expect.poll(async () => list.evaluate(({scrollTop}) => scrollTop)).toBeGreaterThan(0);
    });

    test("scrolls at once if the user wants less motion", async ({shell}) => {
        await shell.emulateMedia({reducedMotion: "reduce"});
        const scroll_position = await shell
            .getByRole("button", {name: /^\d+ more$/})
            .evaluate((button: HTMLElement) => {
                button.click();
                return document.querySelector(".org-list")!.scrollTop;
            });
        expect(scroll_position).toBeGreaterThan(0);
    });

    test("scrolls while an organization is at the edge", async ({app, shell}) => {
        await app.evaluate(({BrowserWindow}) => {
            BrowserWindow.getAllWindows()[0]!.setContentSize(800, 440);
        });
        const rows = shell.locator(".org");
        await drag_by(rows.nth(0), 400);
        const list = shell.locator(".org-list");
        await expect
            .poll(async () =>
                list.evaluate(
                    ({scrollTop, scrollHeight, clientHeight}) =>
                        scrollHeight - clientHeight - scrollTop,
                ),
            )
            .toBeLessThan(1);
        await shell.mouse.up();
        await expect(rows.nth(13)).toHaveAccessibleName("Organization 1");
    });

    test("scrolls to the organization that opens", async ({shell}) => {
        const last_button = shell.getByRole("button", {name: "Organization 14", exact: true});
        await shell.evaluate(async () =>
            desktop_app.set_active_organization({organization_id: "id-of-Organization 14"}),
        );
        await expect(last_button).toHaveAttribute("aria-current", "page");
        await expect(last_button).toBeInViewport({ratio: 1});

        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        await shell.locator(".org-list").evaluate((list) => {
            list.scrollTop = 0;
        });
        await expect(last_button).not.toBeInViewport();
        await shell.keyboard.press("Escape");
        await expect(last_button).toBeInViewport({ratio: 1});
    });

    test("keeps the open organization in view in a smaller window", async ({app, shell}) => {
        async function set_height(height: number): Promise<void> {
            await app.evaluate(({BrowserWindow}, new_height) => {
                BrowserWindow.getAllWindows()[0]!.setContentSize(800, new_height);
            }, height);
            await expect.poll(async () => shell.evaluate(() => window.innerHeight)).toBe(height);
        }
        const open_button = shell.locator('.org[aria-current="page"]');
        await set_height(480);
        await shell.evaluate(async () =>
            desktop_app.set_active_organization({organization_id: "id-of-Organization 14"}),
        );
        await expect(open_button).toHaveAccessibleName("Organization 14");
        await expect(open_button).toBeInViewport({ratio: 1});
        await set_height(400);
        await expect(open_button).toBeInViewport({ratio: 1});

        // The user has scrolled away.
        await shell.locator(".org-list").evaluate((list) => {
            list.scrollTop = 0;
        });
        await expect(open_button).not.toBeInViewport();
        await set_height(440);
        await expect(open_button).not.toBeInViewport();
    });
});

test.describe("with a damaged list", () => {
    test.use({damaged_file: "organizations.json"});

    test("says why the organizations are gone", async ({
        app,
        shell,
        user_data_directory,
        app_errors,
    }) => {
        app_errors.expect("organizations.json is damaged.");
        await expect(shell.getByRole("textbox")).toBeVisible();
        const state_directory = path.join(user_data_directory, "state");
        expect(await read_start_messages(app)).toEqual([
            expect.objectContaining({
                message: "Some of your organizations are missing",
                detail: expect.stringContaining(state_directory),
            }),
        ]);
        expect(await fs.readdir(state_directory)).toContain("organizations.json.damaged");
        // The next start does not say it again.
        const content = await fs.readFile(path.join(state_directory, "organizations.json"), "utf8");
        expect(JSON.parse(content)).toMatchObject({organizations: []});
    });

    test.describe("in which only one organization is damaged", () => {
        test.use({damage: JSON.stringify({organizations: [{name: "First"}]})});

        test("says that it is missing", async ({app, user_data_directory, app_errors}) => {
            app_errors.expect("organizations.json is damaged.");
            app_errors.expect("Ignoring an organization that cannot be read.");
            const state_directory = path.join(user_data_directory, "state");
            expect(await read_start_messages(app)).toEqual([
                expect.objectContaining({message: "Some of your organizations are missing"}),
            ]);
            const content = await fs.readFile(
                path.join(state_directory, "organizations.json.damaged"),
                "utf8",
            );
            expect(JSON.parse(content)).toEqual({organizations: [{name: "First"}]});
        });
    });
});

test.describe("with damaged settings", () => {
    test.use({damaged_file: "settings.json"});

    test("says that the app uses the default settings", async ({
        app,
        user_data_directory,
        app_errors,
    }) => {
        app_errors.expect("settings.json is damaged.");
        const state_directory = path.join(user_data_directory, "state");
        expect(await read_start_messages(app)).toEqual([
            expect.objectContaining({
                message: "Some of your settings are lost",
                detail: expect.stringContaining(state_directory),
            }),
        ]);
        expect(await fs.readdir(state_directory)).toContain("settings.json.damaged");
        const content = await fs.readFile(path.join(state_directory, "settings.json"), "utf8");
        expect(JSON.parse(content)).toMatchObject({show_tray_icon: true});
    });

    test.describe("and a backup", () => {
        test.use({has_backup: true});

        test("asks the user to check them", async ({app, user_data_directory, app_errors}) => {
            app_errors.expect("settings.json is damaged.");
            const state_directory = path.join(user_data_directory, "state");
            expect(await read_start_messages(app)).toEqual([
                expect.objectContaining({
                    message: "Check your settings",
                    detail: expect.stringContaining(state_directory),
                }),
            ]);
            const content = await fs.readFile(path.join(state_directory, "settings.json"), "utf8");
            // The tests turn this off.
            expect(JSON.parse(content)).toMatchObject({show_tray_icon: false});
        });
    });
});
