import type {Page} from "@playwright/test";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["Broken", "Working"]});

// Collects what the shell asks a screen reader to say.
async function record_announcements(shell: Page): Promise<() => Promise<string[]>> {
    const announcements = await shell.evaluateHandle(() => {
        const texts: string[] = [];
        Object.assign(document, {
            ariaNotify(text: string) {
                texts.push(text);
            },
        });
        return texts;
    });
    return async () => announcements.jsonValue();
}

test("a screen reader on Linux says every message of the shell once", async ({
    app,
    shell,
    servers,
}) => {
    test.skip(process.platform !== "linux", "other screen readers follow the live regions");
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    const announcements = await record_announcements(shell);
    await shell.getByRole("button", {name: "Working"}).focus();
    await shell.keyboard.press("Alt+ArrowUp");
    await expect.poll(announcements).toEqual([expect.stringMatching(/Working.: position 1 of 2$/)]);
    await expect(shell.locator(".rail [aria-live]")).toHaveAttribute("aria-live", "off");

    await stand_ins.show_state(app, shell, {save_failure: {reason: "failed"}});
    await expect(shell.getByRole("alert")).toBeVisible();
    await expect.poll(announcements).toHaveLength(2);
    expect((await announcements())[1]).toMatch(/^Zulip couldn't save your last change\./);

    await stand_ins.show_state(app, shell, {save_failure: null});
    await shell.getByRole("button", {name: "Add organization"}).click();
    await shell.getByLabel("Organization URL").fill("iago@example.com");
    await shell.keyboard.press("Enter");
    // This belongs to the field that has the focus, and is said with it.
    await expect(shell.getByRole("alert")).toContainText("This looks like an email address.");
    expect((await announcements()).slice(2)).toEqual(["Connecting…"]);
});

test("a screen reader on macOS only gets the page on screen", async ({app, shell, servers}) => {
    test.skip(process.platform !== "darwin", "hidden pages stay in the window there");
    const urls_in_window = async (): Promise<string[]> =>
        app.evaluate(({BrowserWindow, WebContentsView}) =>
            BrowserWindow.getAllWindows()[0]!
                .contentView.children.filter((view) => view instanceof WebContentsView)
                .map((view) => view.webContents.getURL()),
        );
    const pages = [
        await page_helpers.wait_for_page(app, servers[0]!.url),
        await page_helpers.wait_for_page(app, servers[1]!.url),
    ];
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    expect(await urls_in_window()).toEqual([pages[0]!.url()]);

    await shell.getByRole("button", {name: "Working"}).click();
    await page_helpers.wait_for_shown_page(app, servers[1]!.url);
    expect(await urls_in_window()).toEqual([pages[1]!.url()]);

    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await expect.poll(urls_in_window).toEqual([]);
});

test("the heading of the settings doesn't include the button beside it", async ({shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await expect(shell.getByRole("heading", {level: 1})).toHaveAccessibleName("App settings");
});

test("a screen reader says what is wrong with the organization that opens", async ({
    app,
    shell,
    servers,
}) => {
    const [broken_server, working_server] = servers;
    const broken_page = await page_helpers.wait_for_page(app, broken_server!.url);
    const broken_button = shell.getByRole("button", {name: "Broken"});
    const working_button = shell.getByRole("button", {name: "Working"});
    await working_button.click();
    await page_helpers.wait_for_shown_page(app, working_server!.url);
    await broken_server!.stop();
    await broken_page.evaluate(() => {
        window.location.reload();
    });
    await expect(broken_button).toHaveAccessibleName(/can't connect/);

    // The page of the other organization takes the keyboard from the rail.
    await working_button.focus();
    await shell.evaluate(() => {
        window.dispatchEvent(new FocusEvent("blur"));
    });
    await expect(working_button).not.toBeFocused();
    await shell.evaluate(async () => {
        const {organizations} = await desktop_app.get_state();
        await desktop_app.set_active_organization({
            organization_id: organizations[0]!.organization_id,
        });
    });
    const problem = shell.getByRole("main");
    await expect(problem).toBeFocused();
    await expect(problem).toHaveAccessibleName("Broken Can't connect");
    await expect(problem).toHaveAccessibleDescription(/^The server may be down/);
    // This would begin the same once more.
    const announcement = shell.locator(".pane > [aria-live]").first();
    await expect(announcement).toHaveText("");

    // The page can appear just before the shell gets the keyboard.
    const is_focused = await problem.evaluate((element) => {
        element.blur();
        window.dispatchEvent(new FocusEvent("focus"));
        return document.activeElement === element;
    });
    expect(is_focused).toBe(true);

    // The keyboard stays here while the user is in another program.
    const try_button = problem.getByRole("button", {name: "Try now"});
    await try_button.focus();
    await shell.evaluate(() => {
        window.dispatchEvent(new FocusEvent("blur"));
    });
    await expect(try_button).toBeFocused();

    // The focus stays there when only the problem changes.
    await shell.context().setOffline(true);
    await expect(announcement).toHaveText("You're offline");
    await shell.context().setOffline(false);
});
