import {FakeZulipServer} from "./lib/fake_zulip_server.ts";
import {
    expect,
    start_app,
    stop_app,
    test,
    test_switches,
    wait_for_page,
    wait_for_shown_page,
} from "./lib/fixtures.ts";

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

    await expect(first_button).toHaveAttribute("aria-current", "page");
    await expect.poll(visible_url).toEqual([first_page!.url()]);

    await first_page!.evaluate(() => {
        document.title = "Not loaded again";
    });
    await second_button.click();
    await expect(second_button).toHaveAttribute("aria-current", "page");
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
    await expect(second_button).toHaveAttribute("aria-current", "page");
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
            // The window of a test never has the focus.
            BrowserWindow.getAllWindows()[0]!.isFocused = () => true;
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

test("the page gets the keyboard after a button of the shell", async ({app, shell, servers}) => {
    const page = await wait_for_shown_page(app, servers[0]!.url);
    const focus_calls = await app.evaluateHandle(({BrowserWindow, webContents}, url) => {
        const record = {count: 0};
        // The window of a test never has the focus.
        BrowserWindow.getAllWindows()[0]!.isFocused = () => true;
        webContents
            .getAllWebContents()
            .find((contents) => contents.getURL().startsWith(url))!.focus = () => {
            record.count += 1;
        };
        return record;
    }, servers[0]!.url);
    await shell.getByRole("button", {name: "First"}).click();
    await expect.poll(async () => (await focus_calls.jsonValue()).count).toBe(1);
    await shell.getByRole("button", {name: "Reload"}).click();
    await expect.poll(async () => (await focus_calls.jsonValue()).count).toBe(2);
    await shell.getByRole("button", {name: "Do not disturb"}).click();
    await expect.poll(async () => (await focus_calls.jsonValue()).count).toBe(3);

    await page.evaluate(() => {
        location.hash = "#recent";
    });
    await shell.getByRole("button", {name: "Go back"}).click();
    await expect.poll(async () => (await focus_calls.jsonValue()).count).toBe(4);

    // Whoever uses the keyboard may want to press the button again.
    const do_not_disturb = shell.getByRole("button", {name: "Do not disturb"});
    await do_not_disturb.press("Space");
    await expect(do_not_disturb).toHaveAttribute("aria-pressed", "false");
    await expect(do_not_disturb).toBeFocused();
    expect((await focus_calls.jsonValue()).count).toBe(4);
});

test("notices a new name when a page loads", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await wait_for_page(app, server!.url);
    server!.realm_name = "Renamed";
    await page.reload();
    await expect(shell.getByRole("button", {name: "Renamed"})).toBeVisible();
});

test("follows a server that has moved to another address", async ({
    servers,
    user_data_directory,
}) => {
    const [old_server] = servers;
    const new_server = new FakeZulipServer("Moved");
    await new_server.start();
    old_server!.new_url = new_server.url;
    // Web servers often send everything to the new address.
    old_server!.redirects.set("/", `${new_server.url}/`);

    const app = await start_app(test_switches(user_data_directory));
    try {
        const shell = await wait_for_page(app, "app://shell");
        await expect
            .poll(async () =>
                shell.evaluate(async () => (await desktop_app.get_state()).organizations[0]),
            )
            .toMatchObject({
                organization_id: "id-of-First",
                name: "Moved",
                url: new_server.url,
                connection: {status: "ready"},
            });
        // The page that the old server had sent there is gone.
        const pages = app.windows().filter((window) => window.url().startsWith(new_server.url));
        expect(pages).toHaveLength(1);
    } finally {
        await stop_app(app);
        await new_server.stop();
    }
});

test("does not follow a server while the user writes", async ({app, shell, servers}) => {
    const [old_server] = servers;
    const page = await wait_for_page(app, old_server!.url);
    const new_server = new FakeZulipServer("Moved");
    await new_server.start();
    try {
        const {promise: gate, resolve: open_gate} = Promise.withResolvers<undefined>();
        old_server!.settings_gate = gate;
        old_server!.new_url = new_server.url;
        old_server!.realm_name = "Renamed";
        await page.reload();
        await page.keyboard.press("a");
        open_gate(undefined);
        await expect(shell.getByRole("button", {name: "Renamed"})).toBeVisible();
        expect(page.url()).toBe(`${old_server!.url}/`);

        // Nothing that the user wrote is left after this.
        await page.reload();
        await expect(shell.getByRole("button", {name: "Moved"})).toBeVisible();
        await wait_for_page(app, new_server.url);
    } finally {
        await new_server.stop();
    }
});

test("goes back in the history of an organization", async ({app, shell, servers}) => {
    const page = await wait_for_page(app, servers[0]!.url);
    const can_go_back = async (): Promise<boolean[]> =>
        shell.evaluate(async () => {
            const {organizations} = await desktop_app.get_state();
            return organizations.map((organization) => organization.can_go_back);
        });
    await expect.poll(can_go_back).toEqual([false, false]);
    await page.evaluate(() => {
        location.hash = "#narrow/is/dm";
    });
    await expect.poll(can_go_back).toEqual([true, false]);

    await shell.evaluate(async () => desktop_app.go_back({organization_id: "id-of-First"}));
    await page.waitForURL(`${servers[0]!.url}/`);
    await expect.poll(can_go_back).toEqual([false, false]);
});

test("knows whether a page is loading", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await wait_for_page(app, server!.url);
    const is_loading = async (): Promise<boolean> =>
        shell.evaluate(async () => (await desktop_app.get_state()).organizations[0]!.is_loading);
    await expect.poll(is_loading).toBe(false);

    const answer = Promise.withResolvers<undefined>();
    server!.page_gate = answer.promise;
    await page.evaluate(() => {
        location.reload();
    });
    await expect.poll(is_loading).toBe(true);
    answer.resolve(undefined);
    await expect.poll(is_loading).toBe(false);
});

test("the user can stop a page that opens one dialog after another", async ({app, servers}) => {
    await wait_for_page(app, servers[1]!.url);
    // Playwright answers the dialogs of a page itself, so this tells Electron
    // about them in the way that Chromium does.
    const checkbox_labels = await app.evaluate(async ({dialog, webContents}, url) => {
        const labels: (string | undefined)[] = [];
        dialog.showMessageBox = async (
            window: Electron.BaseWindow | Electron.MessageBoxOptions,
            options?: Electron.MessageBoxOptions,
        ) => {
            const shown_options = options ?? ("checkboxLabel" in window ? window : undefined);
            labels.push(shown_options?.checkboxLabel);
            return {response: 0, checkboxChecked: labels.length === 2};
        };
        const contents: Electron.WebContents & NodeJS.EventEmitter = webContents
            .getAllWebContents()
            .find((candidate) => candidate.getURL().startsWith(url))!;
        for (let count = 0; count < 3; count += 1) {
            await new Promise<void>((resolve) => {
                const info = {frame: contents.mainFrame, dialogType: "alert", messageText: "Hi"};
                contents.emit("-run-dialog", info, () => {
                    resolve();
                });
            });
        }
        return labels;
    }, servers[1]!.url);
    expect(checkbox_labels).toEqual(["", "Don't let this organization open more dialogs"]);
});
