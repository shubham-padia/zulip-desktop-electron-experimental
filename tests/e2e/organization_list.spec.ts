import fs from "node:fs/promises";
import path from "node:path";

import {test as base, expect, read_start_messages, wait_for_page} from "./lib/fixtures.ts";

const test = base.extend<{damaged_file: string | null; damage: string; has_backup: boolean}>({
    damaged_file: [null, {option: true}],
    // What the file has in it.
    damage: ["{", {option: true}],
    has_backup: [false, {option: true}],
    async user_data_directory({user_data_directory, damaged_file, damage, has_backup}, use) {
        if (damaged_file !== null) {
            const file_path = path.join(user_data_directory, "state", damaged_file);
            if (has_backup) {
                await fs.copyFile(file_path, `${file_path}.backup`);
            }
            await fs.writeFile(file_path, damage);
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
        "page",
    );
    await expect.poll(count_cookies).toBe(0);
});

test("opens another organization without showing the old one", async ({shell}) => {
    await shell.getByRole("button", {name: "Add organization"}).click();
    const titles = await shell.evaluateHandle(() => {
        const new_titles: string[] = [];
        new MutationObserver(() => {
            new_titles.push(document.title);
        }).observe(document.querySelector("title")!, {childList: true});
        return new_titles;
    });
    const second_button = shell.getByRole("button", {name: "Second"});
    await second_button.click();
    await expect(second_button).toHaveAttribute("aria-current", "page");
    expect(await titles.jsonValue()).not.toContain("Zulip - First");
});

test.describe("with a damaged list", () => {
    test.use({damaged_file: "organizations.json"});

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
        // The next start does not say it again.
        const content = await fs.readFile(path.join(state_directory, "organizations.json"), "utf8");
        expect(JSON.parse(content)).toMatchObject({organizations: []});
    });

    test.describe("in which only one organization is damaged", () => {
        test.use({damage: JSON.stringify({organizations: [{name: "First"}]})});

        test("says that it is missing", async ({app, user_data_directory}) => {
            const state_directory = path.join(user_data_directory, "state");
            expect(await read_start_messages(app)).toEqual([
                expect.objectContaining({message: "Some of your organizations are missing"}),
            ]);
            const content = await fs.readFile(
                path.join(state_directory, "organizations.json.damaged"),
                "utf8",
            );
            expect(JSON.parse(content)).toEqual({organizations: [{name: "First"}]});
        });
    });
});

test.describe("with damaged settings", () => {
    test.use({damaged_file: "settings.json"});

    test("says that the app uses the default settings", async ({app, user_data_directory}) => {
        const state_directory = path.join(user_data_directory, "state");
        expect(await read_start_messages(app)).toEqual([
            expect.objectContaining({
                message: "Some of your settings are lost",
                detail: expect.stringContaining(state_directory),
            }),
        ]);
        expect(await fs.readdir(state_directory)).toContain("settings.json.damaged");
        const content = await fs.readFile(path.join(state_directory, "settings.json"), "utf8");
        expect(JSON.parse(content)).toMatchObject({show_tray_icon: true});
    });

    test.describe("and a backup", () => {
        test.use({has_backup: true});

        test("asks the user to check them", async ({app, user_data_directory}) => {
            const state_directory = path.join(user_data_directory, "state");
            expect(await read_start_messages(app)).toEqual([
                expect.objectContaining({
                    message: "Check your settings",
                    detail: expect.stringContaining(state_directory),
                }),
            ]);
            const content = await fs.readFile(path.join(state_directory, "settings.json"), "utf8");
            // The tests turn this off.
            expect(JSON.parse(content)).toMatchObject({show_tray_icon: false});
        });
    });
});
