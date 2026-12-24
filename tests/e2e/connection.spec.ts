import type {OrganizationSummary} from "../../src/shared/shell_ipc.ts";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["Broken", "Working"]});

test("reconnects to an organization without touching the others", async ({app, shell, servers}) => {
    const [broken_server, working_server] = servers;
    const broken_page = await page_helpers.wait_for_page(app, broken_server!.url);
    const working_page = await page_helpers.wait_for_page(app, working_server!.url);
    await working_page.evaluate(() => {
        document.title = "Not loaded again";
    });
    const problem = shell.getByRole("heading", {name: "Server error"});

    const broken_at = Date.now();
    broken_server!.status = 503;
    await broken_page.goto(`${broken_server!.url}/#narrow/is/dm`);
    await broken_page.reload();
    await expect(problem).toBeVisible();
    await expect
        .poll(async () => {
            const state = await shell.evaluate(async () => desktop_app.get_state());
            return state.organizations[0]!.next_try_at;
        })
        .toBeGreaterThanOrEqual(broken_at + 5000);

    broken_server!.status = 200;
    // The app tries again by itself.
    await expect(problem).toBeHidden();
    await expect(broken_page.getByText("Zulip web app")).toBeAttached();
    expect(broken_page.url()).toBe(`${broken_server!.url}/#narrow/is/dm`);
    expect(await working_page.title()).toBe("Not loaded again");
});

test("lets the user try again after the server was down", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    await server!.stop();
    await page.evaluate(() => {
        window.location.reload();
    });
    await expect(shell.getByRole("heading", {name: "Can't connect"})).toBeVisible();

    await server!.start();
    await shell.getByRole("button", {name: "Try now"}).click();
    await expect(shell.getByRole("button", {name: "Try now"})).toBeHidden();
});

test("blames the site to log in if only that one has a problem", async ({
    app,
    shell,
    servers,
    start_server,
}) => {
    const [server] = servers;
    const login_site = await start_server("Login", "login.localhost");
    server!.redirects.set("/accounts/login/social/", `${login_site.url}/`);
    const page = await page_helpers.wait_for_page(app, server!.url);
    const log_in = async (): Promise<void> =>
        page.evaluate(() => {
            window.location.assign("/accounts/login/social/");
        });
    const problem = shell.getByRole("main");
    const title = problem.getByRole("heading", {name: "Can't open the login page"});

    await login_site.stop();
    await log_in();
    await expect(title).toBeVisible();
    await expect(problem).toContainText("that website doesn't answer");
    await expect(problem.getByRole("button", {name: "Network settings"})).toBeVisible();
    await problem.getByRole("button", {name: "Reload"}).click();
    await expect(title).toBeHidden();
    await page.waitForURL(`${server!.url}/`);

    await log_in();
    await expect(problem).toContainText("Trying again in");
    await login_site.start();
    await page_helpers.wait_for_shown_page(app, login_site.url);
    await expect(problem).toBeHidden();
});

test("shows how the site to log in checks the browser", async ({
    app,
    shell,
    servers,
    start_server,
}) => {
    const [server] = servers;
    const login_site = await start_server("Login", "login.localhost");
    server!.redirects.set("/accounts/login/social/", `${login_site.url}/`);
    login_site.status = 503;
    login_site.page_html = `<button onclick="location.reload()">I'm not a robot</button>`;
    const page = await page_helpers.wait_for_page(app, server!.url);
    await page.evaluate(() => {
        window.location.assign("/accounts/login/social/");
    });
    await page_helpers.wait_for_shown_page(app, login_site.url);
    await expect(shell.getByRole("main")).toBeHidden();

    login_site.status = 200;
    login_site.page_html = "<h1>Log in</h1>";
    await page.getByRole("button", {name: "I'm not a robot"}).click();
    await expect(page.getByRole("heading", {name: "Log in"})).toBeVisible();
    await page_helpers.wait_for_shown_page(app, login_site.url);
});

test("explains a bad certificate of the site to log in", async ({app, shell, servers}) => {
    await Promise.all(servers.map(async ({url}) => page_helpers.wait_for_page(app, url)));
    const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
    const connection = {
        status: "login_site_failure",
        failure: {status: "untrusted_certificate", error: "net::ERR_CERT_AUTHORITY_INVALID"},
        is_retried: false,
    } as const;
    await stand_ins.show_state(app, shell, {
        organizations: organizations.map((organization) => ({...organization, connection})),
    });
    const problem = shell.getByRole("main");
    await expect(problem.getByRole("heading")).toHaveText("Can't open the login page");
    await expect(problem).toContainText("The certificate of that website isn't valid");
    await expect(problem).toContainText("doesn't come from a trusted authority");
    await expect(problem.getByRole("button")).toHaveText(["Reload"]);
});

test("explains what is wrong, and when the app tries again", async ({app, shell, servers}) => {
    await Promise.all(servers.map(async ({url}) => page_helpers.wait_for_page(app, url)));
    const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
    const connection = {
        status: "untrusted_certificate",
        error: "net::ERR_CERT_COMMON_NAME_INVALID",
    } as const;
    // It is null while the app tries.
    async function show_next_try(seconds: number | null): Promise<void> {
        const next_try_at = seconds === null ? null : Date.now() + seconds * 1000;
        await stand_ins.show_state(app, shell, {
            organizations: organizations.map((organization) => ({
                ...organization,
                connection,
                next_try_at,
            })),
        });
    }
    const page = shell.getByRole("main");
    // A screen reader would say nothing about a new element.
    const announcement = (await shell.$(".pane > [aria-live]"))!;
    const read_announcement = async (): Promise<string | undefined> =>
        (await announcement.textContent())?.trim();
    expect(await read_announcement()).toBe("");
    // The focus stays in the list, so it doesn't say what is wrong.
    await shell.getByRole("button", {name: "Settings", exact: true}).focus();
    await show_next_try(180);
    await expect(page.locator("header b")).toHaveText("Broken");
    await expect(page.getByRole("heading")).toHaveText("Can't connect securely");
    expect(await read_announcement()).toBe("Can't connect securely");
    await expect(page).toContainText("The certificate is for another address.");
    await expect(page).toContainText("Trying again in 3 minutes.");
    await show_next_try(60);
    await expect(page).toContainText(/Trying again in \d+ seconds\./);
    // Someone sets the clock back.
    await shell.clock.setFixedTime(Date.now() - 3_600_000);
    await expect(page).toContainText(/Trying again in 5[0-7] seconds\./);
    await show_next_try(null);
    await expect(page.locator(".retry")).toHaveText("Connecting…");

    // The certificate does not matter without a network.
    await shell.context().setOffline(true);
    await expect(page.getByRole("heading")).toHaveText("You're offline");
    expect(await read_announcement()).toBe("You're offline");
    await expect(page.getByRole("button", {name: "Network settings"})).toBeVisible();
    await expect(page).toContainText(/\u{2068}Broken\u{2069} will load when you're back online\./u);
    await shell.context().setOffline(false);
});

test("tells an expired certificate from one that starts later", async ({app, shell, servers}) => {
    const [{url} = {url: ""}] = servers;
    await page_helpers.wait_for_page(app, url);
    const web_contents = await page_helpers.get_web_contents(app, url);
    // Chromium only checks the dates if it trusts the certificate, and nobody
    // sells one with wrong dates.
    async function refuse_certificate(valid_from: number): Promise<void> {
        await web_contents.evaluate(
            (contents, {page_url, validStart}) => {
                const error = "ERR_CERT_DATE_INVALID";
                contents.emit("certificate-error", {}, page_url, error, {validStart});
                contents.emit("did-fail-load", {}, -201, error, page_url, true);
            },
            {page_url: url, validStart: valid_from / 1000},
        );
    }
    const page = shell.getByRole("main");
    const day = 24 * 60 * 60 * 1000;
    await refuse_certificate(Date.now() - day);
    await expect(page).toContainText("The certificate has expired.");
    await refuse_certificate(Date.now() + day);
    await expect(page).toContainText("The certificate isn't valid yet.");
});

test("says which organization is loading", async ({app, shell, start_server}) => {
    const server = await start_server("Slow");
    const answer = Promise.withResolvers<undefined>();
    server.page_gate = answer.promise;
    await page_helpers.add_organization(shell, server.url);
    await expect(shell.getByRole("main")).toHaveText(/^\s*Loading .*Slow/u);
    await expect(shell.getByRole("main")).toHaveAccessibleName(/^Loading .*Slow/u);

    answer.resolve(undefined);
    await page_helpers.wait_for_shown_page(app, server.url);
    await expect(shell.getByRole("main")).toBeHidden();
});

test("loads a missing icon once the server is back", async ({app, shell, start_server}) => {
    const server = await start_server("New");
    server.broken_paths.add("/icon.png");
    const new_organization = async (): Promise<OrganizationSummary | undefined> => {
        const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
        return organizations.find(({name}) => name === "New");
    };
    await page_helpers.add_organization(shell, server.url);
    const page = await page_helpers.wait_for_page(app, server.url);
    await expect.poll(async () => (await new_organization())?.connection.status).toBe("ready");
    expect((await new_organization())!.icon_url).toBeNull();

    server.status = 503;
    await page.reload();
    await expect
        .poll(async () => (await new_organization())?.connection.status)
        .toBe("server_error");
    server.status = 200;
    server.broken_paths.delete("/icon.png");
    const {organization_id} = (await new_organization())!;
    await shell.evaluate(async (params) => desktop_app.retry_connection(params), {
        organization_id,
    });
    await expect.poll(async () => (await new_organization())?.icon_url).not.toBeNull();
});

test("helps with a proxy when a server does not answer", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    await server!.stop();
    await page.evaluate(() => {
        window.location.reload();
    });
    await shell.getByRole("button", {name: "Network settings"}).click();
    await expect(shell.getByRole("combobox", {name: "Proxy", exact: true})).toBeVisible();
});

test("ignores a late answer after the page works again", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    const retry_button = shell.getByRole("button", {name: "Try now"});
    server!.status = 503;
    await page.reload();
    await expect(retry_button).toBeVisible();

    // The first check hangs, as after waking from sleep.
    const late_answer = Promise.withResolvers<undefined>();
    server!.settings_gate = late_answer.promise;
    await retry_button.click();
    server!.settings_gate = Promise.resolve();
    server!.status = 200;
    await expect(retry_button).toBeDisabled();
    await expect(retry_button).toBeFocused();
    // For example, because the computer is online again.
    await shell.evaluate(async () => desktop_app.retry_failed_connections());
    await expect(retry_button).toBeHidden();
    await expect(page.getByText("Zulip web app")).toBeAttached();
    await page.evaluate(() => {
        document.title = "Not loaded again";
    });

    server!.status = 503;
    late_answer.resolve(undefined);
    // The answer to a newer request shows that the late one has arrived.
    await app.evaluate(async ({session}, url) => {
        const page_session = session.fromPartition("persist:id-of-Broken");
        await page_session.fetch(`${url}/api/v1/server_settings`, {cache: "no-store"});
    }, server!.url);
    await expect(retry_button).toBeHidden();
    expect(await page.title()).toBe("Not loaded again");
});

test("ignores a check that the page has overtaken", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    const retry_button = shell.getByRole("button", {name: "Try now"});
    server!.status = 503;
    await page.reload();
    await expect(retry_button).toBeVisible();

    server!.settings_gate = new Promise(() => undefined);
    await retry_button.click();
    server!.status = 200;
    await page.reload();
    await expect(retry_button).toBeHidden();
    const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
    expect(organizations[0]!.connection).toEqual({status: "ready"});
});

test("leaves an address that keeps failing", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    server!.broken_paths.add("/broken");
    await page.goto(`${server!.url}/broken`);
    await expect(shell.getByRole("button", {name: "Try now"})).toBeVisible();
    await page.waitForURL(`${server!.url}/`);
    await expect(shell.getByRole("button", {name: "Try now"})).toBeHidden();
});

test("the shell gets the keyboard when a page crashes", async ({
    app,
    shell,
    servers,
    app_errors,
}) => {
    app_errors.expect("The page of an organization stopped working (");
    const {url} = servers[0]!;
    await page_helpers.wait_for_shown_page(app, url);
    await stand_ins.pretend_window_is_focused(app);
    const focus_calls = await stand_ins.record_focus_calls(app, "app://shell");
    const web_contents = await page_helpers.get_web_contents(app, url);
    await page_helpers.crash_page(web_contents);
    await expect(shell.getByRole("heading", {name: "Stopped working"})).toBeVisible();
    await expect.poll(focus_calls).toBeGreaterThan(0);
});

test("leaves an address that keeps crashing", async ({app, shell, servers, app_errors}) => {
    app_errors.expect("The page of an organization stopped working (");
    const {url} = servers[0]!;
    const page = await page_helpers.wait_for_page(app, url);
    const web_contents = await page_helpers.get_web_contents(app, url);
    const problem = shell.getByRole("heading", {name: "Stopped working"});
    async function crash(): Promise<void> {
        await page_helpers.crash_page(web_contents);
        await expect(problem).toBeVisible();
    }
    const current_url = async (): Promise<string> =>
        web_contents.evaluate((contents) => contents.getURL());

    await page.goto(`${url}/conversation`);
    await crash();
    // The app loads the page again by itself.
    await expect(problem).toBeHidden();
    expect(await current_url()).toBe(`${url}/conversation`);

    await crash();
    await shell.getByRole("button", {name: "Try now"}).click();
    await expect(problem).toBeHidden();
    await expect.poll(current_url).toBe(`${url}/`);
});

test("sends nothing to a page that crashed", async ({app, shell, servers, app_errors}) => {
    app_errors.expect("The page of an organization stopped working (");
    const {url} = servers[0]!;
    await page_helpers.wait_for_page(app, url);
    const web_contents = await page_helpers.get_web_contents(app, url);
    await page_helpers.crash_page(web_contents);
    await expect(shell.getByRole("heading", {name: "Stopped working"})).toBeVisible();
    // The app would log a problem if it told that page.
    const quiet_button = shell.getByRole("button", {name: "Do not disturb"});
    await quiet_button.click();
    await expect(quiet_button).toHaveAttribute("aria-pressed", "true");
});

test("waits longer each time a page crashes", async ({app, shell, servers, app_errors}) => {
    app_errors.expect("The page of an organization stopped working (");
    const {url} = servers[0]!;
    await page_helpers.wait_for_page(app, url);
    // Remembers how long the app wants to wait, and does not wait.
    const web_contents = await page_helpers.get_web_contents(app, url);
    const waits = await web_contents.evaluateHandle((contents) => {
        const record: number[] = [];
        const original_set_timeout = setTimeout;
        contents.on("did-finish-load", () => {
            process.kill(contents.getOSProcessId(), "SIGKILL");
        });
        Object.defineProperty(globalThis, "setTimeout", {
            value(callback: () => void, delay: number) {
                // Longer than any wait for a new try after so few crashes.
                if (delay >= 30_000) {
                    return undefined;
                }
                // Other parts of the app wait too, but not for so long.
                if (delay < 5000) {
                    return original_set_timeout(callback, delay);
                }
                record.push(delay);
                return original_set_timeout(callback, 0);
            },
        });
        process.kill(contents.getOSProcessId(), "SIGKILL");
        return record;
    });
    await expect
        .poll(async () => (await waits.jsonValue()).slice(0, 5))
        .toEqual([5000, 5000, 10_000, 15_000, 25_000]);
    await expect(shell.getByRole("heading", {name: "Stopped working"})).toBeVisible();
});

test("waits for a page that does not respond", async ({app, shell, servers}) => {
    const {url} = servers[0]!;
    await page_helpers.wait_for_page(app, url);
    const web_contents = await page_helpers.get_web_contents(app, url);
    async function emit(event: "responsive" | "unresponsive"): Promise<void> {
        await web_contents.evaluate((contents, event_name) => {
            contents.emit(event_name);
        }, event);
    }
    await emit("unresponsive");
    await expect(shell.getByRole("heading", {name: "Not responding"})).toBeVisible();
    await emit("responsive");
    await expect(shell.getByRole("heading", {name: "Not responding"})).toBeHidden();
});

test("ends a page that does not respond", async ({app, shell, servers, app_errors}) => {
    app_errors.expect("The page of an organization stopped working (");
    const {url} = servers[0]!;
    await page_helpers.wait_for_page(app, url);
    const web_contents = await page_helpers.get_web_contents(app, url);
    await web_contents.evaluate(async (contents) => {
        await contents.executeJavaScript("setTimeout(() => { for (;;); }); undefined");
        // Chromium notices it only half a minute after a click on the page.
        contents.emit("unresponsive");
    });
    await shell.getByRole("main").getByRole("button", {name: "Reload"}).click();
    await expect(shell.getByRole("heading", {name: "Not responding"})).toBeHidden();
    // The app would say this if it waited before it loads the page again.
    expect(await shell.getByRole("heading", {name: "Stopped working"}).isVisible()).toBe(false);
    await expect
        .poll(async () =>
            web_contents.evaluate(async (contents): Promise<unknown> =>
                contents.executeJavaScript("document.title"),
            ),
        )
        .not.toBe("");
});

test("recovers without taking the focus", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    const focus_calls = await stand_ins.record_focus_calls(app, server!.url);
    const retry_button = shell.getByRole("button", {name: "Try now"});
    server!.status = 503;
    await page.reload();
    await expect(retry_button).toBeVisible();
    server!.status = 200;
    await expect(retry_button).toBeHidden();
    expect(await focus_calls()).toBe(0);
});

test("forgets a page that crashes while it closes", async ({app, shell, servers, app_errors}) => {
    app_errors.expect("The page of an organization stopped working (");
    const {url} = servers[1]!;
    await page_helpers.wait_for_page(app, url);
    await stand_ins.answer_questions(app, "Disconnect");
    const web_contents = await page_helpers.get_web_contents(app, url);
    const errors = await web_contents.evaluateHandle((contents) => {
        const messages: string[] = [];
        process.on("unhandledRejection", (error) => {
            messages.push(String(error));
        });
        // The next try comes sooner.
        const set_timeout = setTimeout;
        Object.defineProperty(globalThis, "setTimeout", {
            value: (callback: () => void, delay: number) =>
                set_timeout(callback, Math.min(delay, 500)),
        });
        const close = contents.close.bind(contents);
        contents.close = () => {
            contents.emit("render-process-gone", {}, {reason: "crashed"});
            close();
        };
        return messages;
    });
    await shell.evaluate(async () =>
        desktop_app.disconnect_organization({organization_id: "id-of-Working"}),
    );
    await expect(shell.getByRole("button", {name: "Working"})).toBeHidden();
    await app.evaluate(async () => new Promise((resolve) => setTimeout(resolve, 500)));
    await app.evaluate(async () => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(await errors.jsonValue()).toEqual([]);
});

test("reconnects at once when the computer is online again", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    const problem = shell.getByRole("heading", {name: "Server error"});
    // The app must not try again because enough time has passed.
    await app.evaluate(() => {
        Object.defineProperty(globalThis, "setTimeout", {value: () => undefined});
    });
    server!.status = 503;
    await page.reload();
    await expect(problem).toBeVisible();
    server!.status = 200;
    await shell.evaluate(() => {
        dispatchEvent(new Event("online"));
    });
    await expect(problem).toBeHidden();
});

test("offers to reload a page whose server never answers", async ({
    app,
    servers,
    shell,
    start_server,
}) => {
    const server = await start_server("New");
    server.page_gate = new Promise(() => undefined);
    await page_helpers.add_organization(shell, server.url);
    await shell.evaluate(async () => {
        const {organizations} = await desktop_app.get_state();
        const {organization_id} = organizations.at(-1)!;
        await desktop_app.set_active_organization({organization_id});
    });
    const page = shell.getByRole("main");
    await expect(page).toContainText("Loading");
    // Some screen readers would hide the page, with its button to reload.
    await expect(page).not.toHaveAttribute("aria-busy");
    const reload_button = page.getByRole("button", {name: "Reload"});
    await expect(reload_button).toBeHidden();
    // A request that arrives later would get its answer without the button.
    await expect.poll(() => server.user_agents.has("/")).toBe(true);
    const loading_milliseconds = await shell.evaluate(() => performance.now());
    await page_helpers.stop_clock(app, shell, servers);
    await shell.clock.runFor(13_000);
    // A look at the settings does not start the time from the beginning.
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.keyboard.press("Escape");
    await expect(page).toContainText("Loading");
    await expect(reload_button).toBeHidden();
    await shell.clock.runFor(1000 + loading_milliseconds);
    await expect(page.getByRole("status")).toContainText("This is taking longer than usual.");
    const {promise: page_gate, resolve: open_gate} = Promise.withResolvers<undefined>();
    server.page_gate = page_gate;
    await reload_button.click();
    await expect(reload_button).toBeHidden();
    await shell.clock.runFor(15_000);
    await expect(reload_button).toBeVisible();
    open_gate(undefined);
    const web_app = await page_helpers.wait_for_shown_page(app, server.url);

    // The time starts again for the next loading.
    server.status = 503;
    await web_app.reload();
    server.status = 200;
    const {promise: next_page_gate, resolve: open_next_gate} = Promise.withResolvers<undefined>();
    server.page_gate = next_page_gate;
    await page.getByRole("button", {name: "Try now"}).click();
    await expect(page).toContainText("Loading");
    await expect(reload_button).toBeHidden();
    open_next_gate(undefined);
    await page_helpers.wait_for_shown_page(app, server.url);
});
