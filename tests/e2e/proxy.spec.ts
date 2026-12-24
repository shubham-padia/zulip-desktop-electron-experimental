import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

import {test as base, expect, make_read_only} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";

// Passes requests on to the server that they are for.
class FakeProxy {
    readonly requested_urls: string[] = [];
    #port = 0;
    readonly #server = http.createServer((request, response) => {
        this.requested_urls.push(request.url!);
        const forwarded = http.request(
            request.url!,
            {method: request.method, headers: request.headers},
            (answer) => {
                response.writeHead(answer.statusCode!, answer.headers);
                answer.pipe(response);
            },
        );
        forwarded.on("error", () => {
            response.destroy();
        });
        request.pipe(forwarded);
    });

    get rules(): string {
        return `127.0.0.1:${this.#port}`;
    }

    async start(): Promise<void> {
        return new Promise((resolve) => {
            this.#server.listen(0, "127.0.0.1", () => {
                const address = this.#server.address();
                if (address !== null && typeof address !== "string") {
                    this.#port = address.port;
                }
                resolve();
            });
        });
    }

    async stop(): Promise<void> {
        return new Promise((resolve) => {
            this.#server.close(() => {
                resolve();
            });
            this.#server.closeAllConnections();
        });
    }
}

const test = base.extend<{fake_proxy: FakeProxy}>({
    // eslint-disable-next-line no-empty-pattern -- Playwright needs this.
    async fake_proxy({}, use) {
        const proxy = new FakeProxy();
        await proxy.start();
        await use(proxy);
        await proxy.stop();
    },
});

test.use({organization_names: ["Example"]});

// By default, Chromium does not use a proxy for this computer, where the fake
// servers are.
const NO_BYPASS = "<-loopback>";

test.describe("with a proxy", () => {
    test.use({
        async saved_settings({fake_proxy}, use) {
            await use({
                proxy_mode: "manual",
                proxy_rules: fake_proxy.rules,
                proxy_bypass_rules: NO_BYPASS,
            });
        },
    });

    test("every request goes through the proxy", async ({app, servers, shell, fake_proxy}) => {
        const [server] = servers;
        await page_helpers.wait_for_page(app, server!.url);
        // The first request matters most, since it could be sent before the
        // proxy is ready.
        expect(fake_proxy.requested_urls).toContain(`${server!.url}/`);

        await shell.evaluate(
            async (address) => desktop_app.find_organization({address}),
            server!.url,
        );
        expect(fake_proxy.requested_urls).toContain(`${server!.url}/api/v1/server_settings`);
    });
});

test("a new proxy applies without a restart", async ({app, servers, shell, fake_proxy}) => {
    const [server] = servers;
    await page_helpers.wait_for_page(app, server!.url);
    expect(fake_proxy.requested_urls).toEqual([]);

    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("button", {name: "Network"}).click();
    await shell.getByRole("combobox", {name: "Proxy", exact: true}).selectOption("Set up manually");
    const save_button = shell.getByRole("button", {name: "Save changes"});
    const rules = shell.getByLabel("Proxy rules");
    const bypass_rules = shell.getByLabel("Addresses that skip the proxy");
    await expect(save_button).toBeDisabled();
    // Nothing is left of the form after a change of mind.
    const mode = shell.getByRole("combobox", {name: "Proxy", exact: true});
    await mode.selectOption("No proxy");
    await expect(save_button).toBeHidden();
    await expect(rules).toBeHidden();
    await mode.selectOption("Set up manually");
    await shell.getByRole("button", {name: "Discard"}).click();
    await expect(mode).toHaveValue("direct");
    await expect(mode).toBeFocused();
    await mode.selectOption("Set up manually");
    // The search finds all fields, because an error can be at any of them.
    const search = shell.getByLabel("Search settings");
    await search.fill("PAC script");
    await expect(rules).toBeVisible();
    await search.press("Escape");
    await bypass_rules.fill(NO_BYPASS);
    await bypass_rules.press("Enter");
    await expect(rules).toHaveAccessibleDescription("Enter a PAC script or proxy rules.");
    await rules.fill(fake_proxy.rules);
    // Nothing goes through the proxy before the user has saved it.
    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    expect(settings.proxy_mode).toBe("direct");

    await save_button.click();
    await expect(shell.getByRole("status")).toHaveText("Saved. Your organizations are reloading.");
    await expect.poll(() => fake_proxy.requested_urls).toContain(`${server!.url}/`);
});

test.describe("the settings for the proxy", () => {
    test.use({
        saved_settings: {proxy_mode: "manual", proxy_rules: "http=127.0.0.1:1"},
    });

    test("say what is wrong", async ({shell}) => {
        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        await shell.getByRole("button", {name: "Network"}).click();
        const mode = shell.getByRole("combobox", {name: "Proxy", exact: true});
        const script = shell.getByLabel("PAC script");
        const rules = shell.getByLabel("Proxy rules");
        await expect(mode).toHaveAccessibleDescription(
            "These rules have no proxy server for https addresses. Zulip connects to those without a proxy.",
        );

        await rules.fill("a b");
        await rules.press("Enter");
        await expect(rules).toHaveAccessibleDescription(
            "Enter the address of a server, such as proxy.example.com:8080.",
        );
        await expect(rules).toBeFocused();
        // Chromium accepts the space, but Node does not.
        await script.fill("https://proxy example.com/proxy.pac");
        await script.press("Enter");
        await expect(script).toHaveAccessibleDescription(
            "Enter a web address, starting with http:// or https://.",
        );
        const {settings} = await shell.evaluate(async () => desktop_app.get_state());
        expect(settings).toMatchObject({proxy_rules: "http=127.0.0.1:1", proxy_pac_url: ""});

        // Leaving the page forgets what the user did not save.
        await shell.getByRole("button", {name: "General"}).click();
        await shell.getByRole("button", {name: "Network"}).click();
        await expect(rules).toHaveValue("http=127.0.0.1:1");
        await expect(script).toHaveValue("");
    });

    test("can try again to save", async ({shell, user_data_directory, app_errors}) => {
        test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
        app_errors.expect("Could not save a change.");
        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        await shell.getByRole("button", {name: "Network"}).click();
        const save_button = shell.getByRole("button", {name: "Save changes"});
        const result = shell.getByRole("main").getByRole("status");
        const state_directory = path.join(user_data_directory, "state");
        await make_read_only(shell, state_directory);
        try {
            const rules = shell.getByLabel("Proxy rules");
            // Spaces at the ends do not change anything.
            await rules.fill(" http=127.0.0.1:1 ");
            await expect(save_button).toBeDisabled();
            await rules.fill(" 127.0.0.1:1 ");
            await save_button.click();
            await expect(shell.getByRole("alert")).toBeVisible();
            await expect(save_button).toBeEnabled();
            await expect(result).toHaveText("");
        } finally {
            await fs.chmod(state_directory, 0o700);
        }
        await shell.getByRole("button", {name: "Try again"}).click();
        await expect(result).toHaveText("Saved. Your organizations are reloading.");
        await expect(save_button).toBeDisabled();
        // The keyboard can still reach the button.
        await save_button.focus();
        await expect(save_button).toBeFocused();
    });
});

test.describe("a proxy that does not answer", () => {
    test.use({
        saved_settings: {
            proxy_mode: "manual",
            proxy_rules: "127.0.0.1:1",
            proxy_bypass_rules: NO_BYPASS,
        },
    });

    test("can be the reason why the app cannot connect", async ({shell}) => {
        await expect(shell.getByRole("heading", {name: "Can't connect"})).toBeVisible();
        await expect(shell.getByRole("main")).toContainText("your proxy settings may be wrong");
    });
});

test.describe("a proxy from zulip-desktop with a space at its end", () => {
    test.use({saved_settings: {proxy_mode: "manual", proxy_rules: "127.0.0.1:1 "}});

    test("has nothing to save", async ({shell}) => {
        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        await shell.getByRole("button", {name: "Network"}).click();
        await expect(shell.getByRole("button", {name: "Save changes"})).toBeDisabled();
        await expect(shell.getByRole("button", {name: "Discard"})).toBeHidden();
    });
});

test("a late answer does not bring back a form that the user has left", async ({app, shell}) => {
    // Refuses the proxy, but only once the test says so.
    const answers = await app.evaluateHandle(({BrowserWindow}) => {
        const {ipc} = BrowserWindow.getAllWindows()[0]!.webContents;
        const waiting: (() => void)[] = [];
        ipc.removeHandler("shell-request:set_up_proxy");
        ipc.handle(
            "shell-request:set_up_proxy",
            async () =>
                new Promise((resolve) => {
                    waiting.push(() => {
                        resolve("proxy_rules");
                    });
                }),
        );
        return waiting;
    });
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    const network_button = shell.getByRole("button", {name: "Network"});
    await network_button.click();
    const mode = shell.getByRole("combobox", {name: "Proxy", exact: true});
    const rules = shell.getByLabel("Proxy rules");
    const ways_to_leave = {
        async discard() {
            await shell.getByRole("button", {name: "Discard"}).click();
        },
        async choose_another_mode() {
            await mode.selectOption("No proxy");
        },
        async open_another_section() {
            await shell.getByRole("button", {name: "General"}).click();
            await network_button.click();
        },
    };
    for (const leave of Object.values(ways_to_leave)) {
        await mode.selectOption("Set up manually");
        await rules.fill("a b");
        await shell.getByRole("button", {name: "Save changes"}).click();
        await expect.poll(async () => answers.evaluate((waiting) => waiting.length)).toBe(1);
        await leave();
        await expect(mode).toHaveValue("direct");

        await mode.selectOption("Set up manually");
        await answers.evaluate((waiting) => {
            waiting.pop()!();
        });
        // The answer to a later request comes after that one.
        await shell.evaluate(async () => desktop_app.get_state());
        await expect(rules).toHaveValue("");
        await expect(rules).toHaveAccessibleDescription("");
        await mode.selectOption("No proxy");
        await expect(rules).toBeHidden();
    }
});

test("keeps a form when the user asks for the settings that are open", async ({app, shell}) => {
    const settings_button = shell.getByRole("button", {name: "Settings", exact: true});
    await settings_button.click();
    await shell.getByRole("button", {name: "Network"}).click();
    await shell.getByRole("combobox", {name: "Proxy", exact: true}).selectOption("Set up manually");
    const rules = shell.getByLabel("Proxy rules");
    await rules.fill("proxy.example.com");
    await settings_button.click();
    await expect(rules).toHaveValue("proxy.example.com");
    // This is what the menu does.
    await app.evaluate(({BrowserWindow}) => {
        BrowserWindow.getAllWindows()[0]!.webContents.send("shell-command", "open_settings");
    });
    await shell.evaluate(async () => desktop_app.get_state());
    await expect(rules).toHaveValue("proxy.example.com");
});

test("WebRTC does not go around the proxy", async ({app, servers, shell}) => {
    const [server] = servers;
    await page_helpers.wait_for_page(app, server!.url);
    const policies = async (): Promise<string[]> =>
        app.evaluate(({webContents}) =>
            webContents.getAllWebContents().map((contents) => contents.getWebRTCIPHandlingPolicy()),
        );
    expect(new Set(await policies())).toEqual(new Set(["default"]));
    await shell.evaluate(async () => desktop_app.update_settings({proxy_mode: "system"}));
    await expect
        .poll(async () => new Set(await policies()))
        .toEqual(new Set(["disable_non_proxied_udp"]));
});

const unusable_proxies = {
    "an unusable address for the PAC script": {
        unusable_settings: {proxy_pac_url: "not a url"},
        field: "PAC script",
        problem: "Enter a web address, starting with http:// or https://.",
    },
    "unusable proxy rules": {
        unusable_settings: {proxy_rules: "htp=proxy.example.com"},
        field: "Proxy rules",
        problem: "Enter the address of a server, such as proxy.example.com:8080.",
    },
};
for (const [name, {unusable_settings, field, problem}] of Object.entries(unusable_proxies)) {
    test.describe(`with ${name}`, () => {
        test.use({saved_settings: {proxy_mode: "manual", ...unusable_settings}});

        test("nothing goes around the proxy", async ({servers, shell}) => {
            await expect
                .poll(async () => {
                    const {organizations} = await shell.evaluate(async () =>
                        desktop_app.get_state(),
                    );
                    return organizations[0]!.connection.status;
                })
                .toBe("unreachable");
            expect(servers[0]!.user_agents.size).toBe(0);

            await shell.getByRole("button", {name: "Settings", exact: true}).click();
            await shell.getByRole("button", {name: "Network"}).click();
            await expect(shell.getByLabel(field, {exact: true})).toHaveAccessibleDescription(
                problem,
            );
        });
    });
}

test("connects to nothing if the system cannot use the proxy", async ({
    app,
    servers,
    shell,
    app_errors,
}) => {
    app_errors.expect("Could not set the proxy.");
    await page_helpers.wait_for_shown_page(app, servers[0]!.url);
    await app.evaluate(({session}) => {
        const page_session = session.fromPartition("persist:id-of-Example");
        const set_proxy = page_session.setProxy.bind(page_session);
        page_session.setProxy = async () => {
            page_session.setProxy = set_proxy;
            throw new Error("The system cannot use this.");
        };
    });
    await shell.evaluate(async () => desktop_app.update_settings({proxy_mode: "system"}));
    await expect(shell.getByRole("heading", {name: "Can't connect"})).toBeVisible();
});
