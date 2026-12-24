import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";

import type {Page} from "@playwright/test";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import {SECOND_ACCOUNT_ID} from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["Example"]});

test("links to other sites open in the browser", async ({app, servers}) => {
    const opened_links = await stand_ins.record_opened_links(app);
    const page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await page.setContent(`
        <a href="https://example.com/same-window">Same window</a>
        <a href="https://example.com/new-window" target="_blank">New window</a>
    `);
    await page.getByText("New window").click();
    // click() would wait for the navigation that the app prevents.
    await page.getByText("Same window").dispatchEvent("click");
    await expect
        .poll(opened_links)
        .toEqual(["https://example.com/new-window", "https://example.com/same-window"]);
    expect(page.url()).toBe(`${servers[0]!.url}/`);
    expect(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().length)).toBe(1);
});

test("links that could start a program go through the browser", async ({app, servers}) => {
    const opened_links = await stand_ins.record_opened_links(app);
    const page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await page.evaluate(() => {
        window.open('dangerous-scheme:"><script>alert(1)</script>');
    });
    await expect.poll(opened_links).toHaveLength(1);
    const [redirect_url] = await opened_links();
    const redirect_page = await fs.readFile(fileURLToPath(redirect_url!), "utf8");
    expect(redirect_page).toContain("url=dangerous-scheme:&quot;>&lt;script>");
});

test("an empty window does not open the browser", async ({app, servers}) => {
    const opened_links = await stand_ins.record_opened_links(app);
    const page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await page.evaluate(() => {
        window.open("");
        window.open("https://example.com/");
    });
    await expect.poll(opened_links).toEqual(["https://example.com/"]);
});

test("a server can send the user to another site to log in", async ({app, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    const login_url = `${server!.url.replace("localhost", "127.0.0.1")}/login-site`;
    server!.redirects.set("/start-login", login_url);
    await page.evaluate(() => {
        window.location.assign("/start-login");
    });
    await page.waitForURL(login_url);
});

test("a page cannot open links while the user is elsewhere", async ({app, servers, app_errors}) => {
    app_errors.expect("Ignoring a link that nobody clicked.");
    const opened_links = await stand_ins.record_opened_links(app);
    const page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    async function open_link(link: string, is_window_focused: boolean): Promise<void> {
        await app.evaluate(({BrowserWindow}, is_focused) => {
            BrowserWindow.getAllWindows()[0]!.isFocused = () => is_focused;
        }, is_window_focused);
        await page.evaluate((url) => {
            window.open(url);
        }, link);
    }
    await open_link("https://example.com/away", false);
    await open_link("https://example.com/back", true);
    await expect.poll(opened_links).toEqual(["https://example.com/back"]);
});

test("a link to the same organization stays in the app", async ({app, servers}) => {
    const opened_links = await stand_ins.record_opened_links(app);
    const page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    const message_url = `${servers[0]!.url}/#narrow/channel/1-general/near/5`;
    await page.evaluate((url) => {
        window.open(url);
    }, message_url);
    await page.waitForURL(message_url);
    expect(await opened_links()).toEqual([]);
});

test.describe("with two organizations", () => {
    test.use({organization_names: ["First", "Second"]});

    test("a link opens in an organization that could not load", async ({app, shell, servers}) => {
        await stand_ins.record_opened_links(app);
        const [first_server, second_server] = servers;
        const first_page = await page_helpers.wait_for_shown_page(app, first_server!.url);
        const second_page = await page_helpers.wait_for_page(app, second_server!.url);
        async function second_status(): Promise<string> {
            const state = await shell.evaluate(async () => desktop_app.get_state());
            return state.organizations[1]!.connection.status;
        }
        second_server!.status = 503;
        await second_page.reload();
        await expect.poll(second_status).toBe("server_error");

        second_server!.status = 200;
        const slow_page = Promise.withResolvers<undefined>();
        second_server!.page_gate = slow_page.promise;
        const message_url = `${second_server!.url}/#narrow/channel/1-general/near/5`;
        await first_page.evaluate((url) => {
            window.open(url);
        }, message_url);
        // The old problem goes away at once.
        await expect.poll(second_status).toBe("loading");
        slow_page.resolve(undefined);
        await second_page.waitForURL(message_url);
        await expect.poll(second_status).toBe("ready");
        await page_helpers.wait_for_shown_page(app, second_server!.url);
    });

    test("a link to another organization opens there", async ({app, shell, servers}) => {
        const opened_links = await stand_ins.record_opened_links(app);
        const first_page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
        const second_page = await page_helpers.wait_for_page(app, servers[1]!.url);
        await second_page.evaluate(() => {
            document.title = "Not loaded again";
        });
        const message_url = `${servers[1]!.url}/#narrow/channel/1-general/near/5`;
        await first_page.evaluate((url) => {
            window.open(url);
        }, message_url);

        await second_page.waitForURL(message_url);
        await expect(shell.getByRole("button", {name: "Second"})).toHaveAttribute(
            "aria-current",
            "page",
        );
        expect(await second_page.title()).toBe("Not loaded again");
        expect(await opened_links()).toEqual([]);
    });

    test("only the organization on screen can open links", async ({app, servers, app_errors}) => {
        app_errors.expect("Ignoring a link that nobody clicked.");
        const opened_links = await stand_ins.record_opened_links(app);
        const first_page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
        const second_page = await page_helpers.wait_for_page(app, servers[1]!.url);
        // The user cannot click anything on this page.
        await second_page.evaluate(() => {
            window.open("https://example.com/hidden");
        });
        await first_page.evaluate(() => {
            window.open("https://example.com/shown");
        });
        await expect.poll(opened_links).toEqual(["https://example.com/shown"]);
    });
});

test.describe("with two accounts on one server", () => {
    test.use({organization_names: ["Other", "Example"], has_second_account: true});

    async function active_id(shell: Page): Promise<string | null> {
        const {active_organization_id} = await shell.evaluate(async () => desktop_app.get_state());
        return active_organization_id;
    }

    async function open_organization(shell: Page, organization_id: string): Promise<void> {
        await shell.evaluate(async (id) => {
            await desktop_app.set_active_organization({organization_id: id});
        }, organization_id);
    }

    async function open_link(page: Page, url: string): Promise<void> {
        await page.evaluate((link) => {
            window.open(link);
        }, url);
    }

    test("a link opens in the account that the user works with", async ({app, shell, servers}) => {
        const [other_server, server] = servers;
        const opened_links = await stand_ins.record_opened_links(app);
        const {first_page, second_page} = await page_helpers.wait_for_accounts(app, server!.url);
        const other_page = await page_helpers.wait_for_shown_page(app, other_server!.url);
        const message_url = (id: number): string => `${server!.url}/#narrow/near/${id}`;

        // The user has used neither account since the start.
        await open_link(other_page, message_url(1));
        await first_page.waitForURL(message_url(1));
        expect(await active_id(shell)).toBe("id-of-Example");

        await open_organization(shell, SECOND_ACCOUNT_ID);
        await open_link(second_page, message_url(2));
        await second_page.waitForURL(message_url(2));
        expect(await active_id(shell)).toBe(SECOND_ACCOUNT_ID);

        await open_organization(shell, "id-of-Other");
        await open_link(other_page, message_url(3));
        await second_page.waitForURL(message_url(3));
        expect(await active_id(shell)).toBe(SECOND_ACCOUNT_ID);
        expect(first_page.url()).toBe(message_url(1));
        expect(await opened_links()).toEqual([]);
    });

    test("a link opens in the account that is logged in", async ({app, shell, servers}) => {
        const [other_server, server] = servers;
        const opened_links = await stand_ins.record_opened_links(app);
        const {first_page, second_page} = await page_helpers.wait_for_accounts(app, server!.url);
        const message_url = `${server!.url}/#narrow/near/1`;

        await open_organization(shell, "id-of-Example");
        await first_page.goto(`${server!.url}/login/`);
        await expect(shell.getByRole("button", {name: /not logged in/})).toBeVisible();
        await open_organization(shell, "id-of-Other");
        const other_page = await page_helpers.wait_for_shown_page(app, other_server!.url);
        await open_link(other_page, message_url);
        await second_page.waitForURL(message_url);
        expect(await active_id(shell)).toBe(SECOND_ACCOUNT_ID);

        // Without any login, the user can log in where they were last.
        await second_page.goto(`${server!.url}/login/`);
        await expect(shell.getByRole("button", {name: /not logged in/})).toHaveCount(2);
        await open_organization(shell, "id-of-Example");
        await open_organization(shell, "id-of-Other");
        await page_helpers.wait_for_shown_page(app, other_server!.url);
        await open_link(other_page, message_url);
        await expect.poll(async () => active_id(shell)).toBe("id-of-Example");
        expect(await opened_links()).toEqual([]);
    });
});

const moving_test = test.extend({
    // The second organization has followed the server of the first one to a new
    // address. The first one has not.
    async user_data_directory({user_data_directory, servers}, use) {
        const file_path = path.join(user_data_directory, "state", "organizations.json");
        const saved: unknown = JSON.parse(await fs.readFile(file_path, "utf8"));
        await fs.writeFile(
            file_path,
            JSON.stringify(saved, (_key, value: unknown) =>
                is_organization_at(value, servers[1]!.url)
                    ? {...value, earlier_urls: [servers[0]!.url]}
                    : value,
            ),
        );
        await use(user_data_directory);
    },
});

function is_organization_at(value: unknown, url: string): value is object {
    return typeof value === "object" && value !== null && "url" in value && value.url === url;
}

moving_test.describe("while only one of two accounts has moved", () => {
    moving_test.use({organization_names: ["Old address", "New address"]});

    moving_test("a link stays in its account", async ({app, shell, servers}) => {
        const opened_links = await stand_ins.record_opened_links(app);
        const urls = servers.map(({url}) => url);
        for (const [index, url] of urls.entries()) {
            const row = shell.locator(".org").nth(index);
            await row.click();
            const page = await page_helpers.wait_for_shown_page(app, url);
            const view = `/#narrow/channel/1-general/near/${index + 5}`;
            await page.evaluate(
                (link) => {
                    window.open(link);
                },
                `${urls[1 - index]!}${view}`,
            );
            await page.waitForURL(`${url}${view}`);
            await expect(row).toHaveAttribute("aria-current", "page");
        }
        expect(await opened_links()).toEqual([]);
    });
});
