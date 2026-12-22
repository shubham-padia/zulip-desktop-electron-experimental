import {expect, test, wait_for_page, wait_for_shown_page} from "./lib/fixtures.ts";

test.use({organization_names: ["First", "Second"]});

test("switches between organizations that all stay open", async ({app, shell, servers}) => {
    const [first_page, second_page] = await Promise.all(
        servers.map(async (server) => wait_for_page(app, server.url)),
    );
    const first_button = shell.getByRole("button", {name: "First"});
    const second_button = shell.getByRole("button", {name: "Second"});
    async function visible_url(): Promise<string[]> {
        return app.evaluate(({BrowserWindow, WebContentsView}) =>
            BrowserWindow.getAllWindows()[0]!
                .contentView.children.filter((view) => view instanceof WebContentsView)
                .map((view) => view.webContents.getURL()),
        );
    }

    await expect(first_button).toHaveAttribute("aria-current", "true");
    await expect.poll(visible_url).toEqual([first_page!.url()]);

    await first_page!.evaluate(() => {
        document.title = "Not loaded again";
    });
    await second_button.click();
    await expect(second_button).toHaveAttribute("aria-current", "true");
    await expect.poll(visible_url).toEqual([second_page!.url()]);

    await first_button.click();
    await expect.poll(visible_url).toEqual([first_page!.url()]);
    expect(await first_page!.title()).toBe("Not loaded again");
});

test("organizations cannot read each other's data", async ({app, servers}) => {
    // Cookies ignore the port, so these servers would share them in one session.
    const [first_page, second_page] = await Promise.all(
        servers.map(async (server) => wait_for_page(app, server.url)),
    );
    await first_page!.evaluate(async () => cookieStore.set("session", "first"));
    expect(await first_page!.evaluate(async () => cookieStore.getAll())).toHaveLength(1);
    expect(await second_page!.evaluate(async () => cookieStore.getAll())).toHaveLength(0);
});

test("keeps the keyboard focus when the state changes", async ({shell}) => {
    const second_button = shell.getByRole("button", {name: "Second"});
    await second_button.focus();
    await shell.evaluate(async () => desktop_app.update_settings({quit_on_close: true}));
    await shell.evaluate(async () =>
        desktop_app.set_active_organization({organization_id: "id-of-Second"}),
    );
    await expect(second_button).toHaveAttribute("aria-current", "true");
    await expect(second_button).toBeFocused();
});

test("the shell gets the keyboard when the page with the focus goes away", async ({
    app,
    shell,
    servers,
}) => {
    await wait_for_shown_page(app, servers[0]!.url);
    // The window is hidden, so nothing in it really has the focus.
    const record = await app.evaluateHandle(({BrowserWindow, webContents}, url) => {
        const new_record = {has_page_focus: true};
        webContents
            .getAllWebContents()
            .find((contents) => contents.getURL().startsWith(url))!.isFocused = () =>
            new_record.has_page_focus;
        BrowserWindow.getAllWindows()[0]!.webContents.focus = () => {
            new_record.has_page_focus = false;
        };
        return new_record;
    }, servers[0]!.url);
    await shell.getByRole("button", {name: "Second"}).click();
    await expect.poll(async () => record.jsonValue()).toEqual({has_page_focus: false});
});

test("the page gets the keyboard when the user comes back", async ({app, shell, servers}) => {
    await wait_for_page(app, servers[0]!.url);
    const count_focus_calls = async (): Promise<number> =>
        app.evaluate(({BrowserWindow, webContents}, url) => {
            let count = 0;
            webContents
                .getAllWebContents()
                .find((contents) => contents.getURL().startsWith(url))!.focus = () => {
                count += 1;
            };
            BrowserWindow.getAllWindows()[0]!.emit("focus");
            return count;
        }, servers[0]!.url);
    await expect.poll(count_focus_calls).toBe(1);

    // The user may be typing an address.
    await shell.getByRole("button", {name: "Add organization"}).click();
    await expect.poll(count_focus_calls).toBe(0);
});

test("notices a new name when a page loads", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await wait_for_page(app, server!.url);
    server!.realm_name = "Renamed";
    await page.reload();
    await expect(shell.getByRole("button", {name: "Renamed"})).toBeVisible();
});
