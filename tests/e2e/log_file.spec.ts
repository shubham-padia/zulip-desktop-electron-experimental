import fs from "node:fs/promises";
import path from "node:path";

import {expect, test, wait_for_page} from "./lib/fixtures.ts";

test("logs problems of the shell", async ({shell, user_data_directory}) => {
    await shell.evaluate(() => {
        console.error("The test failed on purpose.");
    });
    const file_path = path.join(user_data_directory, "state/logs/zulip.log");
    await expect
        .poll(async () => fs.readFile(file_path, "utf8"))
        .toMatch(/LOG Starting Zulip [^]*ERROR The shell reported .*The test failed on purpose\./);
});

test.describe("with an organization", () => {
    test.use({organization_names: ["Example"]});

    test("never logs the messages of its page", async ({
        app,
        servers,
        shell,
        user_data_directory,
    }) => {
        const page = await wait_for_page(app, servers[0]!.url);
        await page.evaluate(() => {
            console.error("private content");
        });
        // The page of the organization was first, so its message would be here.
        await shell.evaluate(() => {
            console.error("The end");
        });
        const file_path = path.join(user_data_directory, "state/logs/zulip.log");
        await expect.poll(async () => fs.readFile(file_path, "utf8")).toContain("The end");
        expect(await fs.readFile(file_path, "utf8")).not.toContain("private content");
    });
});
