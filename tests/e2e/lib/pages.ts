import {type ElectronApplication, type JSHandle, type Page, expect} from "@playwright/test";

import type {FakeZulipServer} from "./fake_zulip_server.ts";

export const SECOND_ACCOUNT_ID = "id-of-second-account";

// Adds an organization, for a test that is not about the form for it.
export async function add_organization(shell: Page, url: string): Promise<void> {
    await shell.evaluate(async (address) => {
        await desktop_app.find_organization({address});
        await desktop_app.add_organization({url: address, address});
    }, url);
}

// Returns the page of the shell or of an organization.
export async function wait_for_page(app: ElectronApplication, origin: string): Promise<Page> {
    let page: Page | undefined;
    await expect(() => {
        page = app.windows().find((window) => window.url().startsWith(origin));
        expect(page, `a page of ${origin}`).toBeDefined();
    }).toPass();
    return page!;
}

// Stops the time in the shell, which starts again at one second.  Then only
// clock.runFor() lets it pass.  Playwright does this in the pages of the
// organizations too, and fails in one that has only begun to load.
export async function stop_clock(
    app: ElectronApplication,
    shell: Page,
    servers: FakeZulipServer[],
): Promise<void> {
    for (const server of servers) {
        await wait_for_page(app, server.url);
    }
    await shell.clock.install({time: 0});
    await shell.clock.pauseAt(1000);
}

// Returns what the main process has for a page, to do what Playwright cannot do
// with the page itself.
export async function get_web_contents(
    app: ElectronApplication,
    origin: string,
): Promise<JSHandle<Electron.WebContents>> {
    return app.evaluateHandle(
        ({webContents}, page_origin) =>
            webContents
                .getAllWebContents()
                .find((contents) => contents.getURL().startsWith(page_origin))!,
        origin,
    );
}

// Ends the process of a page.  Unlike after forcefullyCrashRenderer(), Linux does
// not save its memory first, which can take minutes.
export async function crash_page(web_contents: JSHandle<Electron.WebContents>): Promise<void> {
    await web_contents.evaluate((contents) => {
        process.kill(contents.getOSProcessId(), "SIGKILL");
    });
}

// Does what the web app does when the user logs in with their browser.  The key
// is for the server, and the token appears once the app finds it.
export async function start_browser_login(
    page: Page,
): Promise<JSHandle<{key: number[]; token?: string}>> {
    return page.evaluateHandle(() => {
        const {key, pasted} = electron_bridge.decrypt_clipboard(1);
        const login: {key: number[]; token?: string} = {key: [...key]};
        void (async () => {
            login.token = await pasted;
        })();
        return login;
    });
}

// Returns the pages of both accounts on a server, for has_second_account.
export async function wait_for_accounts(
    app: ElectronApplication,
    url: string,
): Promise<{first_page: Page; second_page: Page}> {
    let first_page: Page | undefined;
    let second_page: Page | undefined;
    await expect(async () => {
        const pages = app.windows().filter((window) => window.url().startsWith(url));
        expect(pages).toHaveLength(2);
        // Playwright does not say which page has which session.
        await app.evaluate(async ({session, webContents}, partition) => {
            const second_session = session.fromPartition(partition);
            for (const contents of webContents.getAllWebContents()) {
                if (contents.session === second_session) {
                    await contents.executeJavaScript('window.name = "second"; undefined');
                }
            }
        }, `persist:${SECOND_ACCOUNT_ID}`);
        for (const page of pages) {
            if ((await page.evaluate(() => window.name)) === "second") {
                second_page = page;
            } else {
                first_page = page;
            }
        }
        expect(first_page).toBeDefined();
        expect(second_page).toBeDefined();
    }).toPass();
    return {first_page: first_page!, second_page: second_page!};
}

// Returns the page of the active organization, once the user could see it.  The
// page exists a little before the shell makes room for it.
export async function wait_for_shown_page(app: ElectronApplication, origin: string): Promise<Page> {
    const page = await wait_for_page(app, origin);
    await expect
        .poll(async () =>
            app.evaluate(
                ({BrowserWindow, WebContentsView}, page_origin) =>
                    BrowserWindow.getAllWindows()[0]!.contentView.children.some(
                        (view) =>
                            view.getVisible() &&
                            view instanceof WebContentsView &&
                            view.webContents.getURL().startsWith(page_origin),
                    ),
                origin,
            ),
        )
        .toBe(true);
    return page;
}
