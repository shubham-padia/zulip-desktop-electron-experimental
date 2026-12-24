import type {ElectronApplication, Page} from "@playwright/test";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({
    organization_names: ["First", "Second"],
    server_hostnames: ["first.localhost", "second.localhost"],
    is_session_shared: true,
});

async function save_draft_and_login(page: Page): Promise<void> {
    await page.evaluate(async () => {
        localStorage.setItem("draft", "text");
        await cookieStore.set(`login_${window.location.port}`, "secret");
    });
}

async function login_cookies(app: ElectronApplication): Promise<string[]> {
    return app.evaluate(async ({session}) => {
        const cookies = await session.fromPartition("persist:shared").cookies.get({});
        return cookies.map((cookie) => cookie.name);
    });
}

async function disconnect_first_organization(app: ElectronApplication, shell: Page): Promise<void> {
    await stand_ins.answer_questions(app, "Disconnect");
    await shell.evaluate(async () =>
        desktop_app.disconnect_organization({organization_id: "id-of-First"}),
    );
}

async function draft_of(page: Page, url: string): Promise<string | null> {
    await page.goto(url);
    return page.evaluate(() => localStorage.getItem("draft"));
}

test("organizations in one session have the same permissions", async ({app, servers}) => {
    for (const server of servers) {
        const page = await page_helpers.wait_for_page(app, server.url);
        expect(await page.evaluate(() => Notification.permission)).toBe("granted");
    }
});

test("removing an organization keeps the others in its session", async ({app, shell, servers}) => {
    const [first_url, second_url] = servers.map(({url}) => url);
    const first_page = await page_helpers.wait_for_page(app, first_url!);
    const second_page = await page_helpers.wait_for_page(app, second_url!);
    await save_draft_and_login(first_page);
    await save_draft_and_login(second_page);
    await expect.poll(async () => login_cookies(app)).toHaveLength(2);

    await disconnect_first_organization(app, shell);
    const second_cookie = `login_${new URL(second_url!).port}`;
    await expect.poll(async () => login_cookies(app)).toEqual([second_cookie]);
    expect(await draft_of(second_page, second_url!)).toBe("text");
    // Show that the removed organization's storage is gone too.
    expect(await draft_of(second_page, first_url!)).toBeNull();
});

test.describe("on one host", () => {
    test.use({server_hostnames: []});

    test("removing an organization keeps the cookies of the others", async ({
        app,
        shell,
        servers,
    }) => {
        const [first_url, second_url] = servers.map(({url}) => url);
        const first_page = await page_helpers.wait_for_page(app, first_url!);
        const second_page = await page_helpers.wait_for_page(app, second_url!);
        await save_draft_and_login(first_page);
        await save_draft_and_login(second_page);
        await expect.poll(async () => login_cookies(app)).toHaveLength(2);

        await disconnect_first_organization(app, shell);
        // This is gone when the app has finished deleting.
        await expect.poll(async () => draft_of(second_page, first_url!)).toBeNull();
        expect(await login_cookies(app)).toContain(`login_${new URL(second_url!).port}`);
        expect(await draft_of(second_page, second_url!)).toBe("text");
    });
});
