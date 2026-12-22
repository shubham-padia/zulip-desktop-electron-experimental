import fs from "node:fs/promises";
import {fileURLToPath} from "node:url";

import {
    expect,
    record_opened_links,
    test,
    wait_for_page,
    wait_for_shown_page,
} from "./lib/fixtures.ts";

test.use({organization_names: ["Example"]});

test("links to other sites open in the browser", async ({app, servers}) => {
    const opened_links = await record_opened_links(app);
    const page = await wait_for_shown_page(app, servers[0]!.url);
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
    const opened_links = await record_opened_links(app);
    const page = await wait_for_shown_page(app, servers[0]!.url);
    await page.evaluate(() => {
        window.open('dangerous-scheme:"><script>alert(1)</script>');
    });
    await expect.poll(opened_links).toHaveLength(1);
    const [redirect_url] = await opened_links();
    const redirect_page = await fs.readFile(fileURLToPath(redirect_url!), "utf8");
    expect(redirect_page).toContain("url=dangerous-scheme:&quot;>&lt;script>");
});

test("a server can send the user to another site to log in", async ({app, servers}) => {
    const [server] = servers;
    const page = await wait_for_page(app, server!.url);
    const login_url = `${server!.url.replace("localhost", "127.0.0.1")}/login-site`;
    server!.redirects.set("/start-login", login_url);
    await page.evaluate(() => {
        location.assign("/start-login");
    });
    await page.waitForURL(login_url);
});

test("a page cannot open links while the user is elsewhere", async ({app, servers}) => {
    const opened_links = await record_opened_links(app);
    const page = await wait_for_shown_page(app, servers[0]!.url);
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

test.describe("with two organizations", () => {
    test.use({organization_names: ["First", "Second"]});

    test("only the organization on screen can open links", async ({app, servers}) => {
        const opened_links = await record_opened_links(app);
        const first_page = await wait_for_shown_page(app, servers[0]!.url);
        const second_page = await wait_for_page(app, servers[1]!.url);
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
