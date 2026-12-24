import fs from "node:fs/promises";
import path from "node:path";

import type {Locator} from "@playwright/test";

import {expect, test, wait_for_saved_organizations} from "./lib/fixtures.ts";
import {wait_for_page, wait_for_shown_page} from "./lib/page_helpers.ts";
import {
    answer_questions,
    pretend_shell_is_focused,
    pretend_window_is_focused,
    record_focus_order,
    record_menus,
} from "./lib/stand_ins.ts";

test.use({organization_names: ["First", "Second"]});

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
    const focused = await record_focus_order(app);
    const rows = shell.locator(".org");

    await pretend_shell_is_focused(shell, false);
    await drag_by(rows.nth(1), -50);
    await expect(rows.nth(1)).toBeFocused();
    await expect.poll(focused).toEqual(["shell"]);
    await shell.mouse.up();
    await expect.poll(focused).toEqual(["shell", "page"]);
    await expect(rows.nth(0)).toHaveAccessibleName("Second");

    await drag_by(rows.nth(1), -50);
    await shell.keyboard.press("Escape");
    await expect.poll(focused).toEqual(["shell", "page", "shell", "page"]);
    await shell.mouse.up();

    // The press itself has moved the focus to the shell.
    await pretend_shell_is_focused(shell, true);
    await rows.nth(1).hover();
    await shell.evaluate(() => window.dispatchEvent(new Event("focus")));
    await shell.mouse.down();
    await shell.mouse.move(0, 0);
    await shell.mouse.up();
    await expect(rows.nth(0)).toHaveAccessibleName("First");
    await expect.poll(async () => (await focused()).slice(4)).toEqual(["shell", "page"]);

    // The user was in the rail already.
    await drag_by(rows.nth(1), -50);
    await shell.mouse.up();
    await expect(rows.nth(0)).toHaveAccessibleName("Second");
    // The answer comes after those to all earlier requests.
    await shell.evaluate(async () => desktop_app.get_state());
    expect((await focused()).slice(6)).toEqual(["shell"]);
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
    await wait_for_saved_organizations(shell);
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

test.describe("with more organizations than fit", () => {
    const names = Array.from({length: 14}, (_, index) => `Organization ${index + 1}`);
    test.use({organization_names: names});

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
});
