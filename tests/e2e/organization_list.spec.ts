import fs from "node:fs/promises";
import path from "node:path";

import type {ElectronApplication, Page} from "@playwright/test";

import {
    answer_questions,
    test as base,
    expect,
    read_start_messages,
    wait_for_page,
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
    await expect(shell.locator("[aria-live]")).toHaveText(/^.Second.: position 1 of 2$/);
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
    const announcement = shell.locator("[aria-live]");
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

test("says when a new order could not be saved", async ({shell, user_data_directory}) => {
    const second_button = shell.getByRole("button", {name: "Second"});
    await second_button.focus();
    // A folder in the place of the file makes saving fail.
    const new_file_path = path.join(user_data_directory, "state", "organizations.json.new");
    await fs.mkdir(new_file_path);
    await shell.keyboard.press("Alt+ArrowUp");
    await expect(shell.getByRole("alert")).toBeVisible();
    await expect(shell.locator(".org").nth(1)).toHaveAccessibleName("Second");
    await expect(shell.locator("[aria-live]")).toBeEmpty();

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
                expect(await shell.evaluate(() => innerHeight)).toBe(height);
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
});

test.describe("with a damaged list", () => {
    test.use({damaged_file: "organizations.json"});

    test("says why the organizations are gone", async ({app, shell, user_data_directory}) => {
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

        test("says that it is missing", async ({app, user_data_directory}) => {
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

    test("says that the app uses the default settings", async ({app, user_data_directory}) => {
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

        test("asks the user to check them", async ({app, user_data_directory}) => {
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
