import type {ShellState} from "../../src/shared/shell_ipc.ts";

import {expect, start_app, stop_app, test, test_switches} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["First", "Second"]});

test("switches between organizations that all stay open", async ({app, shell, servers}) => {
    const [first_page, second_page] = await Promise.all(
        servers.map(async (server) => page_helpers.wait_for_page(app, server.url)),
    );
    const first_button = shell.getByRole("button", {name: "First"});
    const second_button = shell.getByRole("button", {name: "Second"});
    async function visible_url(): Promise<string[]> {
        return app.evaluate(({BrowserWindow, WebContentsView}) =>
            BrowserWindow.getAllWindows()[0]!
                .contentView.children.filter((view) => view.getVisible())
                .filter((view) => view instanceof WebContentsView)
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

test("the title of the window says what is open", async ({app, shell}) => {
    const title = async (): Promise<string> =>
        app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]!.getTitle());
    await expect.poll(title).toBe("Zulip - First");
    await shell.getByRole("button", {name: "Second"}).click();
    await expect.poll(title).toBe("Zulip - Second");
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await expect.poll(title).toBe("Zulip - Settings");
    await shell.getByRole("button", {name: "Add organization"}).click();
    await expect.poll(title).toBe("Zulip - Add organization");
});

test("a video in full screen covers the list of organizations", async ({app, servers}) => {
    const {url} = servers[0]!;
    await page_helpers.wait_for_shown_page(app, url);
    // A real full screen would cover the screen of whoever runs the tests.
    const space_after = async (event: string): Promise<number[]> =>
        app.evaluate(
            ({BrowserWindow, WebContentsView}, {page_url, event_name}) => {
                const window = BrowserWindow.getAllWindows()[0]!;
                const view = window.contentView.children
                    .filter((child) => child instanceof WebContentsView)
                    .find(({webContents}) => webContents.getURL().startsWith(page_url))!;
                view.webContents.emit(event_name);
                const {x, y, width, height} = view.getBounds();
                const room = window.getContentBounds();
                return [x, y, room.width - width, room.height - height];
            },
            {page_url: url, event_name: event},
        );
    expect(await space_after("enter-html-full-screen")).toEqual([0, 0, 0, 0]);
    const [left] = await space_after("leave-html-full-screen");
    expect(left).toBeGreaterThan(0);
});

test("a video ends when the window leaves the full screen", async ({app, shell, servers}) => {
    const {url} = servers[0]!;
    const page = await page_helpers.wait_for_shown_page(app, url);
    await page.evaluate(() => {
        document.exitFullscreen = async () => {
            document.title = "Left the full screen";
        };
    });
    const web_contents = await page_helpers.get_web_contents(app, url);
    const emit_on_page = async (event: string): Promise<void> =>
        web_contents.evaluate((contents, event_name) => {
            contents.emit(event_name);
        }, event);
    const leave_with_window = async (): Promise<void> =>
        app.evaluate(({BrowserWindow}) => {
            BrowserWindow.getAllWindows()[0]!.emit("leave-full-screen");
        });
    const is_page_full_screen = async (): Promise<boolean> =>
        shell.evaluate(async () => (await desktop_app.get_state()).is_page_full_screen);
    // Esc ends the video first.
    await emit_on_page("enter-html-full-screen");
    await emit_on_page("leave-html-full-screen");
    await leave_with_window();
    expect(await page.title()).not.toBe("Left the full screen");

    await emit_on_page("enter-html-full-screen");
    expect(await is_page_full_screen()).toBe(true);
    await leave_with_window();
    await expect(page).toHaveTitle("Left the full screen");
    // This page does not really end its video.
    expect(await is_page_full_screen()).toBe(false);
});

test("a video in full screen brings no notice about F11", async ({
    app,
    shell,
    servers,
    app_errors,
}) => {
    // The page does not really show a video.
    app_errors.expect("Could not end the full screen of a page.");
    const {url} = servers[0]!;
    await page_helpers.wait_for_shown_page(app, url);
    const web_contents = await page_helpers.get_web_contents(app, url);
    // Linux sends the event of the window first, both for entering and leaving.
    const set_full_screen = async (
        is_full_screen: boolean,
        {is_video}: {is_video: boolean},
    ): Promise<void> =>
        app.evaluate(
            ({BrowserWindow}, options) => {
                const window = BrowserWindow.getAllWindows()[0]!;
                const verb = options.is_full_screen ? "enter" : "leave";
                window.isFullScreen = () => options.is_full_screen;
                window.emit(`${verb}-full-screen`);
                if (options.is_video) {
                    options.contents.emit(`${verb}-html-full-screen`);
                }
            },
            {contents: web_contents, is_full_screen, is_video},
        );
    // The notice goes away by itself, so remember whether it was ever there.
    const record = await shell.evaluateHandle(() => {
        const new_record = {had_notice: false};
        new MutationObserver(() => {
            new_record.had_notice ||= document.querySelector(".notice") !== null;
        }).observe(document.body, {childList: true, subtree: true});
        return new_record;
    });
    const get_state = async (): Promise<ShellState> =>
        shell.evaluate(async () => desktop_app.get_state());

    await set_full_screen(true, {is_video: true});
    await expect.poll(get_state).toMatchObject({is_full_screen: true, is_page_full_screen: true});
    await set_full_screen(false, {is_video: true});
    await expect.poll(get_state).toMatchObject({is_full_screen: false, is_page_full_screen: false});
    expect(await record.jsonValue()).toEqual({had_notice: false});

    await set_full_screen(true, {is_video: false});
    await expect.poll(async () => record.jsonValue()).toEqual({had_notice: true});
});

test("organizations cannot read each other's data", async ({app, servers}) => {
    // Cookies ignore the port, so these servers would share them in one session.
    const [first_page, second_page] = await Promise.all(
        servers.map(async (server) => page_helpers.wait_for_page(app, server.url)),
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
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    // The window is hidden, so nothing in it really has the focus.
    const web_contents = await page_helpers.get_web_contents(app, servers[0]!.url);
    const record = await app.evaluateHandle(({BrowserWindow}, contents) => {
        const new_record = {has_page_focus: true};
        contents.isFocused = () => new_record.has_page_focus;
        BrowserWindow.getAllWindows()[0]!.webContents.focus = () => {
            new_record.has_page_focus = false;
        };
        return new_record;
    }, web_contents);
    await shell.getByRole("button", {name: "Second"}).click();
    await expect.poll(async () => record.jsonValue()).toEqual({has_page_focus: false});
});

test("the page gets the keyboard when the user comes back", async ({app, shell, servers}) => {
    await page_helpers.wait_for_page(app, servers[0]!.url);
    const web_contents = await page_helpers.get_web_contents(app, servers[0]!.url);
    const count_focus_calls = async (): Promise<number> =>
        app.evaluate(({BrowserWindow}, contents) => {
            let count = 0;
            // The window of a test never has the focus.
            BrowserWindow.getAllWindows()[0]!.isFocused = () => true;
            contents.focus = () => {
                count += 1;
            };
            BrowserWindow.getAllWindows()[0]!.emit("focus");
            return count;
        }, web_contents);
    await expect.poll(count_focus_calls).toBe(1);

    // The user may be typing an address.
    await shell.getByRole("button", {name: "Add organization"}).click();
    await expect.poll(count_focus_calls).toBe(0);
});

test("the page gets the keyboard after a button of the shell", async ({app, shell, servers}) => {
    const page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await stand_ins.pretend_window_is_focused(app);
    const focus_calls = await stand_ins.record_focus_calls(app, servers[0]!.url);
    await shell.getByRole("button", {name: "First"}).click();
    await expect.poll(focus_calls).toBe(1);
    await shell.getByRole("button", {name: "Reload"}).click();
    await expect.poll(focus_calls).toBe(2);
    await shell.getByRole("button", {name: "Do not disturb"}).click();
    await expect.poll(focus_calls).toBe(3);

    await page.evaluate(() => {
        window.location.hash = "#recent";
    });
    await shell.getByRole("button", {name: "Go back"}).click();
    await expect.poll(focus_calls).toBe(4);

    // Whoever uses the keyboard may want to press the button again.
    const do_not_disturb = shell.getByRole("button", {name: "Do not disturb"});
    await do_not_disturb.press("Space");
    await expect(do_not_disturb).toHaveAttribute("aria-pressed", "false");
    await expect(do_not_disturb).toBeFocused();
    expect(await focus_calls()).toBe(4);
});

test("a hidden page gives the keyboard back to the page on screen", async ({app, servers}) => {
    const [first_server, second_server] = [servers[0]!, servers[1]!];
    await page_helpers.wait_for_shown_page(app, first_server.url);
    const page = await page_helpers.wait_for_page(app, second_server.url);
    await stand_ins.pretend_window_is_focused(app);
    const focus_calls = await stand_ins.record_focus_calls(app, first_server.url);
    // Electron says this on macOS when a page that crashed loads again.
    const web_contents = await page_helpers.get_web_contents(app, second_server.url);
    await web_contents.evaluate((contents) => {
        contents.isFocused = () => true;
    });
    await page.reload();
    await expect.poll(focus_calls).toBeGreaterThan(0);
});

test("notices a new name when a page loads", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    server!.realm_name = "Renamed";
    await page.reload();
    await expect(shell.getByRole("button", {name: "Renamed"})).toBeVisible();
});

test("follows a server that has moved to another address", async ({
    servers,
    user_data_directory,
    start_server,
}) => {
    const [old_server] = servers;
    const new_server = await start_server("Moved");
    old_server!.new_url = new_server.url;
    // Web servers often send everything to the new address.
    old_server!.redirects.set("/", `${new_server.url}/`);

    const app = await start_app(test_switches(user_data_directory));
    try {
        const shell = await page_helpers.wait_for_page(app, "app://shell");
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
    }
});

test("does not follow a server while the user writes", async ({
    app,
    shell,
    servers,
    start_server,
}) => {
    const [old_server] = servers;
    const page = await page_helpers.wait_for_page(app, old_server!.url);
    const new_server = await start_server("Moved");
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
    await page_helpers.wait_for_page(app, new_server.url);
});

test("goes back in the history of an organization", async ({app, shell, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    const can_go_back = async (): Promise<boolean[]> =>
        shell.evaluate(async () => {
            const {organizations} = await desktop_app.get_state();
            return organizations.map((organization) => organization.can_go_back);
        });
    await expect.poll(can_go_back).toEqual([false, false]);
    await page.evaluate(() => {
        window.location.hash = "#narrow/is/dm";
    });
    await expect.poll(can_go_back).toEqual([true, false]);

    await shell.evaluate(async () => desktop_app.go_back({organization_id: "id-of-First"}));
    await page.waitForURL(`${servers[0]!.url}/`);
    await expect.poll(can_go_back).toEqual([false, false]);
});

test("knows whether a page is loading", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    const is_loading = async (): Promise<boolean> =>
        shell.evaluate(async () => (await desktop_app.get_state()).organizations[0]!.is_loading);
    await expect.poll(is_loading).toBe(false);

    const answer = Promise.withResolvers<undefined>();
    server!.page_gate = answer.promise;
    await page.evaluate(() => {
        window.location.reload();
    });
    await expect.poll(is_loading).toBe(true);
    answer.resolve(undefined);
    await expect.poll(is_loading).toBe(false);
});

test("a page that is not on screen stays in the window", async ({
    app,
    shell,
    servers,
    app_errors,
}) => {
    test.skip(process.platform === "darwin", "a screen reader would read it there");
    app_errors.expect("The page of an organization stopped working (");
    const server = servers[1]!;
    const hidden_page = await page_helpers.wait_for_page(app, server.url);
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    const hidden_urls = async (): Promise<string[]> =>
        app.evaluate(({BrowserWindow, WebContentsView}) =>
            BrowserWindow.getAllWindows()[0]!
                .contentView.children.filter((view) => !view.getVisible())
                .filter((view) => view instanceof WebContentsView)
                .map((view) => view.webContents.getURL()),
        );
    const get_status = async (): Promise<string> => {
        const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
        return organizations[1]!.connection.status;
    };
    expect(await hidden_urls()).toEqual([hidden_page.url()]);

    // The page of an error can also print.
    server.status = 503;
    await hidden_page.reload();
    await expect.poll(get_status).toBe("server_error");
    expect(await hidden_urls()).toEqual([hidden_page.url()]);

    // Only a crash takes the page out of the window, until it has loaded again.
    server.status = 200;
    const web_contents = await page_helpers.get_web_contents(app, server.url);
    await page_helpers.crash_page(web_contents);
    await expect.poll(get_status).toBe("crashed");
    expect(await hidden_urls()).toEqual([]);
    await expect.poll(get_status, {timeout: 20_000}).toBe("ready");
    expect(await hidden_urls()).toEqual([hidden_page.url()]);
});

test("shows a page that loads again after a crash before the shell answers", async ({
    app,
    shell,
    servers,
    app_errors,
}) => {
    app_errors.expect("The page of an organization stopped working (");
    const server = servers[1]!;
    await page_helpers.wait_for_page(app, server.url);
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    const web_contents = await page_helpers.get_web_contents(app, server.url);
    const get_status = async (): Promise<string> => {
        const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
        return organizations[1]!.connection.status;
    };
    await page_helpers.crash_page(web_contents);
    await expect.poll(get_status).toBe("crashed");
    const {promise: page_gate, resolve: open_gate} = Promise.withResolvers<undefined>();
    server.page_gate = page_gate;
    await expect.poll(get_status, {timeout: 20_000}).toBe("loading");

    // A shell that hears nothing keeps the place of the page on screen.
    await app.evaluate(({BrowserWindow}) => {
        BrowserWindow.getAllWindows()[0]!.webContents.send = () => undefined;
    });
    await shell.getByRole("button", {name: "Second"}).click();
    open_gate(undefined);
    await expect.poll(get_status).toBe("ready");
    const is_shown = await app.evaluate(
        ({BrowserWindow, WebContentsView}, contents) =>
            BrowserWindow.getAllWindows()[0]!.contentView.children.some(
                (view) =>
                    view instanceof WebContentsView &&
                    view.webContents === contents &&
                    view.getVisible(),
            ),
        web_contents,
    );
    expect(is_shown).toBe(true);
});

test("a page that closes itself does not affect other organizations", async ({
    app,
    shell,
    servers,
    app_errors,
}) => {
    app_errors.expect("The page of an organization has closed itself.");
    const page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    const closed = page.waitForEvent("close");
    await page.evaluate(() => {
        setTimeout(() => {
            window.close();
        }, 0);
    });
    await closed;

    const first_button = shell.getByRole("button", {name: "First"});
    const second_button = shell.getByRole("button", {name: "Second"});
    await second_button.click();
    await expect(second_button).toHaveAttribute("aria-current", "page");
    await page_helpers.wait_for_shown_page(app, servers[1]!.url);

    await first_button.click();
    const new_page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await expect(new_page.getByRole("heading", {name: "Zulip web app"})).toBeVisible();
});

test("the shell gets the keyboard when the page on screen closes itself", async ({
    app,
    servers,
    app_errors,
}) => {
    app_errors.expect("The page of an organization has closed itself.");
    const shown_page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    const hidden_page = await page_helpers.wait_for_page(app, servers[1]!.url);
    await stand_ins.pretend_window_is_focused(app);
    const focus_calls = await stand_ins.record_focus_calls(app, "app://shell");
    for (const [page, expected_calls] of [
        [hidden_page, 0],
        [shown_page, 1],
    ] as const) {
        const closed = page.waitForEvent("close");
        await page.evaluate(() => {
            setTimeout(() => {
                window.close();
            }, 0);
        });
        await closed;
        await expect.poll(focus_calls).toBe(expected_calls);
    }
});

test("a page that closes itself does not bring the window to the front", async ({
    app,
    shell,
    servers,
    app_errors,
}) => {
    app_errors.expect("The page of an organization has closed itself.");
    const page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    const focus_calls = await stand_ins.record_focus_calls(app, "app://shell");
    const closed = page.waitForEvent("close");
    await page.evaluate(() => {
        setTimeout(() => {
            window.close();
        }, 0);
    });
    await closed;
    await expect(shell.locator(".page.is-loading")).toBeVisible();
    expect(await focus_calls()).toBe(0);
});

test("the user can stop a page that opens one dialog after another", async ({app, servers}) => {
    await page_helpers.wait_for_page(app, servers[1]!.url);
    // Playwright answers the dialogs of a page itself, so this tells Electron
    // about them in the way that Chromium does.
    const web_contents = await page_helpers.get_web_contents(app, servers[1]!.url);
    const checkbox_labels = await app.evaluate(async ({dialog}, page_contents) => {
        const labels: (string | undefined)[] = [];
        dialog.showMessageBox = async (
            window: Electron.BaseWindow | Electron.MessageBoxOptions,
            options?: Electron.MessageBoxOptions,
        ) => {
            const shown_options = options ?? ("checkboxLabel" in window ? window : undefined);
            labels.push(shown_options?.checkboxLabel);
            return {response: 0, checkboxChecked: labels.length === 2};
        };
        const contents: Electron.WebContents & NodeJS.EventEmitter = page_contents;
        for (let count = 0; count < 3; count += 1) {
            await new Promise<void>((resolve) => {
                const info = {frame: contents.mainFrame, dialogType: "alert", messageText: "Hi"};
                contents.emit("-run-dialog", info, () => {
                    resolve();
                });
            });
        }
        return labels;
    }, web_contents);
    expect(checkbox_labels).toEqual(["", "Don't let this organization open more dialogs"]);
});

test("a page without its own background is readable in the dark theme", async ({
    app,
    shell,
    servers,
}) => {
    const page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    const web_contents = await page_helpers.get_web_contents(app, servers[0]!.url);
    await shell.evaluate(async () => desktop_app.update_settings({theme: "dark"}));
    // The page is empty in this corner.  Chromium may not have drawn it yet.
    await expect(async () => {
        const corner = await web_contents.evaluate(async (contents) => {
            const image = await contents.capturePage({x: 0, y: 0, width: 1, height: 1});
            return [...image.toBitmap().subarray(0, 3)];
        });
        expect(corner).toEqual([0xff, 0xff, 0xff]);
    }).toPass();

    // A picture of a page that is loading would still show the last one.
    const colors = await app.evaluateHandle(({BrowserWindow, WebContentsView}, contents) => {
        const view = BrowserWindow.getAllWindows()[0]!
            .contentView.children.filter((child) => child instanceof WebContentsView)
            .find(({webContents}) => webContents === contents)!;
        const calls: string[] = [];
        view.setBackgroundColor = (color) => {
            calls.push(color);
        };
        return calls;
    }, web_contents);
    await page.reload();
    await expect.poll(async () => colors.jsonValue()).toEqual(["#1c1c1c", "#ffffff"]);
});
