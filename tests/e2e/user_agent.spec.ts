import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";

test.use({organization_names: ["Example"]});

test("servers can recognize the desktop app", async ({app, shell, servers}) => {
    const [server] = servers;
    await page_helpers.wait_for_page(app, server!.url);
    await shell.evaluate(async (address) => desktop_app.find_organization({address}), server!.url);
    for (const path of ["/", "/api/v1/server_settings"]) {
        expect(server!.user_agents.get(path)).toMatch(/^ZulipElectron\/\d+\.\d+\.\d+\S* Mozilla\//);
    }
});
