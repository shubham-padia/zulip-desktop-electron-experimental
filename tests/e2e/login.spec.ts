import {setTimeout} from "node:timers/promises";

import {encrypt_token} from "../lib/encrypt_token.ts";

import {
    expect,
    record_opened_links,
    test,
    wait_for_page,
    wait_for_shown_page,
} from "./lib/fixtures.ts";

test.use({organization_names: ["Example"]});

test("finishes a login that happened in the browser", async ({app, servers}) => {
    const page = await wait_for_page(app, servers[0]!.url);
    // Stands in for the clipboard and the focus of the person who runs the
    // tests.
    const computer = await app.evaluateHandle(({clipboard, webContents}, url) => {
        const state = {clipboard_text: "", is_focused: false, focus_checks: 0, clipboard_reads: 0};
        clipboard.readText = async () => {
            state.clipboard_reads += 1;
            return state.clipboard_text;
        };
        const contents = webContents
            .getAllWebContents()
            .find((candidate) => candidate.getURL().startsWith(url))!;
        contents.isFocused = () => {
            state.focus_checks += 1;
            return state.is_focused;
        };
        return state;
    }, servers[0]!.url);

    const login = await page.evaluateHandle(() => {
        const {key, pasted} = electron_bridge.decrypt_clipboard(1);
        const state: {key: number[]; token?: string} = {key: [...key]};
        void (async () => {
            state.token = await pasted;
        })();
        return state;
    });
    const {key} = await login.jsonValue();

    // The user is in the browser, or in any other app.
    await expect
        .poll(async () => computer.evaluate((state) => state.focus_checks))
        .toBeGreaterThan(0);
    expect(await computer.evaluate((state) => state.clipboard_reads)).toBe(0);

    // The user comes back with something else on the clipboard.
    await computer.evaluate((state) => {
        state.clipboard_text = "something private";
        state.is_focused = true;
    });
    await expect
        .poll(async () => computer.evaluate((state) => state.clipboard_reads))
        .toBeGreaterThan(0);
    expect(await login.evaluate((state) => state.token)).toBeUndefined();

    await computer.evaluate(
        (state, clipboard_text) => {
            state.clipboard_text = clipboard_text;
        },
        encrypt_token(Uint8Array.from(key), "login-token"),
    );
    await expect.poll(async () => login.evaluate((state) => state.token)).toBe("login-token");
});

test("opens the browser when the user comes back to a slow login page", async ({
    app,
    servers,
    app_errors,
}) => {
    app_errors.expect("Ignoring a link that nobody clicked.");
    const {url} = servers[0]!;
    const opened_links = await record_opened_links(app);
    const page = await wait_for_shown_page(app, url);
    async function set_focused(is_focused: boolean): Promise<void> {
        await app.evaluate(({BrowserWindow, webContents}, is_window_focused) => {
            for (const contents of webContents.getAllWebContents()) {
                // This could bring the window to the front.
                contents.focus = () => undefined;
            }
            const window = BrowserWindow.getAllWindows()[0]!;
            window.isFocused = () => is_window_focused;
            window.emit(is_window_focused ? "focus" : "blur");
        }, is_focused);
    }
    const login_link = `${url}/login/?desktop_flow_otp=00`;
    async function open_links(): Promise<void> {
        await page.evaluate((link) => {
            window.open(link, "_blank");
            window.open("https://example.com/advertisement", "_blank");
        }, login_link);
    }
    await set_focused(false);
    await open_links();
    expect(await opened_links()).toEqual([]);
    await set_focused(true);
    await expect.poll(opened_links).toEqual([login_link]);

    // The link belongs to a page that is gone.
    await set_focused(false);
    await open_links();
    await page.goto(`${url}/other`);
    await set_focused(true);
    await set_focused(false);
    await set_focused(true);
    expect(await opened_links()).toEqual([login_link]);
});

test("opens the browser for a login page that is still loading", async ({app, shell, servers}) => {
    const {url} = servers[0]!;
    const opened_links = await record_opened_links(app);
    await wait_for_shown_page(app, url);
    const login_link = `${url}/login/?desktop_flow_otp=00`;
    // The rest of the page never arrives.
    servers[0]!.settings_gate = new Promise(() => undefined);
    servers[0]!.page_html = `<!doctype html>
        <button>Try again</button>
        <script>
            open("${login_link}", "_blank");
            open("${login_link}", "_blank");
            document.querySelector("button").addEventListener("click", () => {
                open("${login_link}", "_blank");
            });
        </script>
        <img src="/api/v1/server_settings">`;
    const page = await wait_for_page(app, url);
    await page.goto(`${url}/login/`, {waitUntil: "commit"});
    await expect.poll(opened_links).toEqual([login_link]);

    // A page may only do this again after the user has done something.
    await page.getByRole("button").click();
    await expect.poll(opened_links).toEqual([login_link, login_link]);

    // This is a click in the shell.
    await shell.evaluate(async () => {
        const {active_organization_id} = await desktop_app.get_state();
        await desktop_app.reload({organization_id: active_organization_id!});
    });
    await expect.poll(opened_links).toEqual([login_link, login_link, login_link]);
});

test("stops reading the clipboard when the page is gone", async ({app, servers}) => {
    const {url} = servers[0]!;
    const page = await wait_for_page(app, url);
    const clipboard_reads = await app.evaluateHandle(({clipboard, webContents}, page_url) => {
        const record = {count: 0};
        clipboard.readText = async () => {
            record.count += 1;
            return "something private";
        };
        webContents
            .getAllWebContents()
            .find((contents) => contents.getURL().startsWith(page_url))!.isFocused = () => true;
        return record;
    }, url);
    const read_count = async (): Promise<number> => (await clipboard_reads.jsonValue()).count;
    await page.evaluate(() => {
        electron_bridge.decrypt_clipboard(1);
    });
    await expect.poll(read_count).toBeGreaterThan(0);

    await page.goto(`${url}/other`);
    const count = await read_count();
    // The app would read it again within a second.
    await setTimeout(2000);
    expect(await read_count()).toBe(count);
});

test("notices whether the user is logged in", async ({app, shell, servers}) => {
    const {url} = servers[0]!;
    const page = await wait_for_page(app, url);
    const is_logged_out = async (): Promise<boolean> =>
        shell.evaluate(async () => (await desktop_app.get_state()).organizations[0]!.is_logged_out);
    await page.goto(`${url}/login/?next=/`);
    await expect.poll(is_logged_out).toBe(true);
    await page.goto(`${url}/#narrow/is/dm`);
    await expect.poll(is_logged_out).toBe(false);
});

test("login pages do not show the website's header and footer", async ({app, servers}) => {
    const [server] = servers;
    const page = await wait_for_page(app, server!.url);
    server!.page_html = `
        <div class="portico-container">
            <div class="portico-wrap">
                <div class="header portico-header">Website</div>
                <div class="app portico-page">Log in</div>
            </div>
            <footer id="footer">About</footer>
            <div class="footer">About, before Zulip 7.0</div>
        </div>`;
    await page.goto(`${server!.url}/login/`);
    await expect(page.getByText("Log in")).toBeVisible();
    await expect(page.getByText("Website")).toBeHidden();
    await expect(page.getByText("About", {exact: true})).toBeHidden();
    await expect(page.getByText("About, before Zulip 7.0")).toBeHidden();

    // Another site, where the user logs in, keeps its header.
    await page.goto(`${server!.url.replace("localhost", "127.0.0.1")}/login/`);
    await expect(page.getByText("Website")).toBeVisible();
});
