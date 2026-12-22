import fs from "node:fs/promises";
import path from "node:path";

import type {Page} from "@playwright/test";

import {replace_notifications} from "./lib/fake_notifications.ts";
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

        const notifications = await replace_notifications(app, SECOND_ACCOUNT_ID);
        const title_for_page = await second_page.evaluate(
            () => electron_bridge.new_notification("Title", {}, () => true).title,
        );
        expect(await notifications.last()).toMatchObject({title: "Title (Grace)"});
        // A server must not learn about the other account.
        expect(title_for_page).toBe("Title");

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

    test("a page that sends many names does not keep the app busy", async ({
        app,
        shell,
        servers,
    }) => {
        const {url} = servers[0]!;
        await wait_for_accounts(app, url);
        const message_counts = await app.evaluateHandle(
            ({session, webContents}, {organization_url, partition}) => {
                const second_session = session.fromPartition(partition);
                const counts = {shell: 0, first_page: 0, second_page: 0};
                for (const contents of webContents.getAllWebContents()) {
                    const is_page = contents.getURL().startsWith(organization_url);
                    const page_name =
                        contents.session === second_session ? "second_page" : "first_page";
                    const send = contents.send.bind(contents);
                    contents.send = (channel, ...values: unknown[]) => {
                        counts[is_page ? page_name : "shell"] += 1;
                        send(channel, ...values);
                    };
                }
                const second_page = webContents
                    .getAllWebContents()
                    .find((contents) => contents.session === second_session)!;
                for (let number = 1; number <= 100; number += 1) {
                    second_page.ipc.emit(
                        "page-message:user",
                        {senderFrame: {parent: null, origin: organization_url}},
                        {full_name: `Ada ${number}`, email: "ada@example.com"},
                    );
                }
                return counts;
            },
            {organization_url: url, partition: `persist:${SECOND_ACCOUNT_ID}`},
        );
        await expect(shell.locator(".org").nth(1)).toHaveAccessibleName(/Ada 100/);
        const counts = await message_counts.jsonValue();
        expect(counts.shell).toBeLessThan(20);
        // The first and the last name.
        expect(counts.second_page).toBe(2);
        // Its own name has not changed.
        expect(counts.first_page).toBe(0);
    });

    test("both accounts can show a notification for the same message", async ({app, servers}) => {
        const {first_page, second_page} = await wait_for_accounts(app, servers[0]!.url);
        const show = async (page: Page, tag: string): Promise<string> =>
            page.evaluate(
                (options) => electron_bridge.new_notification("Title", options, () => true).tag,
                {tag},
            );
        const first_notifications = await replace_notifications(app, "id-of-Example");
        const second_notifications = await replace_notifications(app, SECOND_ACCOUNT_ID);
        // The web app finds its own tag in the notification.
        expect(await show(first_page, "17")).toBe("17");
        expect(await show(second_page, "17")).toBe("17");
        expect(await first_notifications.last()).toMatchObject({tag: "id-of-Example:17"});
        expect(await second_notifications.last()).toMatchObject({tag: `${SECOND_ACCOUNT_ID}:17`});

        // Without a tag, no notification replaces another.
        expect(await show(first_page, "")).toBe("");
        expect(await first_notifications.last()).toMatchObject({tag: ""});
    });
});
