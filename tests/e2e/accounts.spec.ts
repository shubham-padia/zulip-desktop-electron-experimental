import fs from "node:fs/promises";
import path from "node:path";

import {
    SECOND_ACCOUNT_ID,
    answer_questions,
    expect,
    test,
    wait_for_accounts,
} from "./lib/fixtures.ts";

test.use({organization_names: ["Example"]});

test.describe("with two accounts on one server", () => {
    test.use({has_second_account: true});

    test("shows who is logged in", async ({app, shell, servers}) => {
        const [server] = servers;
        const rows = shell.locator(".org");
        await expect(rows.nth(0)).toHaveAttribute("title", "Example");

        const {first_page, second_page} = await wait_for_accounts(app, server!.url);
        await first_page.goto(`${server!.url}/login/`);
        await expect(rows.nth(0)).toHaveAttribute("title", /^.Example. \(not logged in\)$/);
        // The mark on the icon says the same.
        await expect(rows.nth(0).locator(".is-logged-out")).toBeVisible();
        await expect(rows.nth(0)).toHaveAccessibleName(/^.Example. \(not logged in\)$/);
        await first_page.goto(server!.url);
        server!.users.set("1", {full_name: "Ada", delivery_email: "ada@example.com"});
        server!.users.set("2", {full_name: "Grace", delivery_email: "grace@example.com"});
        for (const [index, page] of [first_page, second_page].entries()) {
            await page.evaluate(
                async (login) => cookieStore.set("login", login),
                String(index + 1),
            );
            await page.reload();
        }
        await expect(rows.nth(0)).toHaveAttribute("title", /^.Example. \(.Ada.\)$/);
        await expect(rows.nth(1)).toHaveAttribute("title", /^.Example. \(.Grace.\)$/);
        await expect(rows.nth(1)).toHaveAccessibleName(/Grace/);
        await expect(shell.locator(".org-account")).toHaveText(["A", "G"]);

        const menu_labels = await app.evaluate(({Menu}) =>
            Menu.getApplicationMenu()!.items.flatMap(({submenu}) =>
                (submenu?.items ?? []).map(({label}) => label),
            ),
        );
        expect(menu_labels).toContainEqual(expect.stringMatching(/^.Example. \(.Ada.\)$/));

        const questions = await answer_questions(app, "Disconnect");
        await shell.evaluate(async (organization_id) => {
            await desktop_app.disconnect_organization({organization_id});
        }, SECOND_ACCOUNT_ID);
        expect(await questions()).toEqual([
            expect.stringMatching(/^Disconnect .+Example.+Grace.+\?$/),
        ]);
        await expect(rows).toHaveCount(1);
        await expect(rows.nth(0)).toHaveAttribute("title", "Example");
        await expect(shell.locator(".org-account")).toHaveCount(0);
    });

    test("the settings find an account by its full name", async ({app, shell, servers}) => {
        const [server] = servers;
        const {first_page} = await wait_for_accounts(app, server!.url);
        await first_page.evaluate(async () => cookieStore.set("login", "1"));
        server!.users.set("1", {full_name: "Ada", delivery_email: "ada@example.com"});
        await first_page.reload();
        await expect(shell.locator(".org").nth(0)).toHaveAccessibleName(/Ada/);

        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        const search = shell.getByLabel("Search settings");
        const result = shell.getByRole("button", {name: /^Disconnect .+Ada/});
        await search.fill("nothing like this");
        await expect(result).toBeHidden();
        await search.fill("example (ada)");
        await expect(result).toBeVisible();
    });

    test("remembers a new name after the app quits", async ({
        app,
        shell,
        servers,
        user_data_directory,
    }) => {
        const [server] = servers;
        const {first_page} = await wait_for_accounts(app, server!.url);
        await first_page.evaluate(async () => cookieStore.set("login", "1"));
        for (const full_name of ["Ada Byron", "Ada Lovelace"]) {
            server!.users.set("1", {full_name, delivery_email: "ada@example.com"});
            await first_page.reload();
            await expect(shell.locator(".org").nth(0)).toHaveAccessibleName(new RegExp(full_name));
        }
        await app.close();
        const file_path = path.join(user_data_directory, "state", "organizations.json");
        expect(await fs.readFile(file_path, "utf8")).toContain("Ada Lovelace");
    });
});
