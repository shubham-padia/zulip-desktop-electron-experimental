import fs from "node:fs/promises";
import path from "node:path";

import {test as base, expect, read_start_messages, wait_for_page} from "./lib/fixtures.ts";

const test = base.extend<{is_list_damaged: boolean}>({
    is_list_damaged: [false, {option: true}],
    async user_data_directory({user_data_directory, is_list_damaged}, use) {
        if (is_list_damaged) {
            const list_path = path.join(user_data_directory, "state/organizations.json");
            await fs.writeFile(list_path, "{");
        }
        await use(user_data_directory);
    },
});

test.use({organization_names: ["First", "Second"]});

test("removing an organization deletes its data", async ({app, shell, servers}) => {
    const first_page = await wait_for_page(app, servers[0]!.url);
    await wait_for_page(app, servers[1]!.url);
    await first_page.evaluate(async () => cookieStore.set("session", "first"));
    async function count_cookies(): Promise<number> {
        return app.evaluate(async ({session}) => {
            const cookies = await session.fromPartition("persist:id-of-First").cookies.get({});
            return cookies.length;
        });
    }
    await expect.poll(count_cookies).toBe(1);

    const closed = first_page.waitForEvent("close");
    await shell.evaluate(async () =>
        desktop_app.remove_organization({organization_id: "id-of-First"}),
    );
    await closed;
    await expect(shell.getByRole("button", {name: "First"})).toBeHidden();
    await expect(shell.getByRole("button", {name: "Second"})).toHaveAttribute(
        "aria-current",
        "true",
    );
    await expect.poll(count_cookies).toBe(0);
});

test.describe("with a damaged list", () => {
    test.use({is_list_damaged: true});

    test("says why the organizations are gone", async ({app, shell, user_data_directory}) => {
        await expect(shell.getByRole("textbox")).toBeVisible();
        const state_directory = path.join(user_data_directory, "state");
        expect(await read_start_messages(app)).toEqual([
            expect.objectContaining({
                message: "Some of your organizations are missing",
                detail: expect.stringContaining(state_directory),
            }),
        ]);
        expect(await fs.readdir(state_directory)).toContain("organizations.json.damaged");
    });
});
