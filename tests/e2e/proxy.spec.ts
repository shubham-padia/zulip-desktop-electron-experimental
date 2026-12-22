import http from "node:http";

import {test as base, expect, wait_for_page, wait_for_shown_page} from "./lib/fixtures.ts";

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
        await wait_for_page(app, server!.url);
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
    await wait_for_page(app, server!.url);
    expect(fake_proxy.requested_urls).toEqual([]);
    await shell.evaluate(
        async ({proxy_rules, proxy_bypass_rules}) =>
            desktop_app.update_settings({proxy_mode: "manual", proxy_rules, proxy_bypass_rules}),
        {proxy_rules: fake_proxy.rules, proxy_bypass_rules: NO_BYPASS},
    );
    await expect.poll(() => fake_proxy.requested_urls).toContain(`${server!.url}/`);
});

test("WebRTC does not go around the proxy", async ({app, servers, shell}) => {
    const [server] = servers;
    await wait_for_page(app, server!.url);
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
    "an unusable address for the PAC script": {proxy_pac_url: "not a url"},
    "unusable proxy rules": {proxy_rules: "htp=proxy.example.com"},
};
for (const [name, unusable_settings] of Object.entries(unusable_proxies)) {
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
        });
    });
}

test("connects to nothing if the system cannot use the proxy", async ({app, servers, shell}) => {
    await wait_for_shown_page(app, servers[0]!.url);
    await app.evaluate(({session}) => {
        const page_session = session.fromPartition("persist:id-of-Example");
        const set_proxy = page_session.setProxy.bind(page_session);
        page_session.setProxy = async () => {
            page_session.setProxy = set_proxy;
            throw new Error("The system cannot use this.");
        };
    });
    await shell.evaluate(async () => desktop_app.update_settings({proxy_mode: "system"}));
    await expect(shell.getByRole("heading", {name: /^Could not show/})).toBeVisible();
});
