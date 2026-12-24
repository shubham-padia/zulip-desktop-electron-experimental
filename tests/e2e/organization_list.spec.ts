import type {Page} from "@playwright/test";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["First", "Second"]});

test("disconnecting an organization deletes its data", async ({app, shell, servers}) => {
    const first_page = await page_helpers.wait_for_page(app, servers[0]!.url);
    await page_helpers.wait_for_page(app, servers[1]!.url);
    await first_page.evaluate(async () => cookieStore.set("session", "first"));
    async function count_cookies(): Promise<number> {
        return app.evaluate(async ({session}) => {
            const cookies = await session.fromPartition("persist:id-of-First").cookies.get({});
            return cookies.length;
        });
    }
    await expect.poll(count_cookies).toBe(1);

    await stand_ins.answer_questions(app, "Cancel");
    await shell.evaluate(async () =>
        desktop_app.disconnect_organization({organization_id: "id-of-First"}),
    );
    await expect(shell.getByRole("button", {name: "First"})).toBeVisible();

    const questions = await stand_ins.answer_questions(app, "Disconnect");
    const closed = first_page.waitForEvent("close");
    await shell.evaluate(async () =>
        desktop_app.disconnect_organization({organization_id: "id-of-First"}),
    );
    expect(await questions()).toEqual([expect.stringMatching(/^Disconnect .?First.?\?$/)]);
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

test("organizations have a menu", async ({app, shell, servers}) => {
    const second_page = await page_helpers.wait_for_page(app, servers[1]!.url);
    await second_page.evaluate(() => {
        electron_bridge.on_event("show-notification-settings", () => {
            document.title = "Notification settings";
        });
    });
    const menus = await stand_ins.record_menus(app);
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
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await stand_ins.pretend_window_is_focused(app);
    const web_contents = await page_helpers.get_web_contents(app, servers[0]!.url);
    const record = await app.evaluateHandle(({Menu}, contents) => {
        const new_record = {focus_count: 0, close_menu: (): void => undefined, menu_count: 0};
        contents.focus = () => {
            new_record.focus_count += 1;
        };
        Menu.prototype.popup = (options) => {
            new_record.close_menu = options!.callback!;
            new_record.menu_count += 1;
        };
        return new_record;
    }, web_contents);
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

test("the page gets the keyboard for its notification settings", async ({app, shell, servers}) => {
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await stand_ins.pretend_window_is_focused(app);
    const focus_count = await stand_ins.record_focus_calls(app, servers[0]!.url);
    const menus = await stand_ins.record_menus(app);
    // A key opens the menu, so the list keeps the keyboard until then.
    await shell.getByRole("button", {name: "First"}).evaluate((button) => {
        button.dispatchEvent(new PointerEvent("contextmenu", {bubbles: true, button: -1}));
    });
    await expect.poll(menus.count).toBe(1);
    expect(await focus_count()).toBe(0);
    await menus.click("Notification settings");
    await expect.poll(focus_count).toBe(1);
});

test("the shortcut for the menu on macOS doesn't open the organization", async ({shell}) => {
    test.skip(process.platform !== "darwin", "only macOS has this shortcut");
    const second_button = shell.getByRole("button", {name: "Second"});
    await second_button.press("Control+Enter");
    // The answer comes after those to all earlier requests.
    await shell.evaluate(async () => desktop_app.get_state());
    await expect(second_button).not.toHaveAttribute("aria-current", "page");

    await second_button.press("Enter");
    await expect(second_button).toHaveAttribute("aria-current", "page");
});

test("a page that cannot load has no notification settings", async ({app, shell, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    servers[0]!.status = 503;
    await page.reload();
    const menus = await stand_ins.record_menus(app);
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
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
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
    const page = await page_helpers.wait_for_page(app, server!.url);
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
