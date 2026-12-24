import fs from "node:fs/promises";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";

test.use({organization_names: ["Example"]});

test("an organization can only use the permissions that it needs", async ({app, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    expect(await page.evaluate(() => Notification.permission)).toBe("granted");
    const microphone_state = await page.evaluate(async () => {
        const status = await navigator.permissions.query({name: "microphone"});
        return status.state;
    });
    expect(microphone_state).toBe("denied");
    // Unlike a microphone, a location can be requested without a device.
    const location_error = await page.evaluate(
        async () =>
            new Promise((resolve) => {
                navigator.geolocation.getCurrentPosition(resolve, (error) => {
                    resolve(error.code === error.PERMISSION_DENIED);
                });
            }),
    );
    expect(location_error).toBe(true);
});

test("other sites inside an organization's page get no permissions", async ({app, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    // 127.0.0.1 is another origin than localhost, on the same fake server.
    const other_url = servers[0]!.url.replace("localhost", "127.0.0.1");
    await page.evaluate((url) => {
        const frame = document.createElement("iframe");
        frame.src = url;
        document.body.append(frame);
    }, other_url);
    await expect.poll(() => page.frames().map((frame) => frame.url())).toContain(`${other_url}/`);
    const frame = page.frame({url: `${other_url}/`});
    expect(await frame!.evaluate(() => Notification.permission)).toBe("denied");
});

test("the pages run in the sandbox of Chromium", async ({app, servers}) => {
    test.skip(process.platform !== "linux", "Only Linux shows this in a file");
    for (const url of ["app://shell", servers[0]!.url]) {
        await page_helpers.wait_for_page(app, url);
        const web_contents = await page_helpers.get_web_contents(app, url);
        const process_id = await web_contents.evaluate((contents) => contents.getOSProcessId());
        const status = await fs.readFile(`/proc/${process_id}/status`, "utf8");
        // The kernel filters the system calls of the process.
        expect(status).toMatch(/^Seccomp:\s2$/m);
    }
});
