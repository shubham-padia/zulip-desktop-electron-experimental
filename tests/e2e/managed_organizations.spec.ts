import fs from "node:fs/promises";
import path from "node:path";

import {test as base, expect} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

// Starts the app with the file of an administrator who chose the last server.
const test = base.extend<{
    is_file_damaged: boolean;
    is_server_down: boolean;
    managed_proxy: Record<string, unknown>;
}>({
    is_file_damaged: [false, {option: true}],
    is_server_down: [false, {option: true}],
    managed_proxy: [{}, {option: true}],
    async extra_switches(
        {servers, user_data_directory, is_file_damaged, is_server_down, managed_proxy},
        use,
    ) {
        if (is_server_down) {
            await servers.at(-1)!.stop();
        }
        const file_path = path.join(user_data_directory, "global_config.json");
        const content = JSON.stringify({
            presetOrganizations: [servers.at(-1)!.url],
            quitOnClose: true,
            ...managed_proxy,
        });
        await fs.writeFile(file_path, is_file_damaged ? content.slice(0, -1) : content);
        await use([`--managed-configuration=${file_path}`]);
    },
});

test.use({organization_names: ["Own", "Managed"], saved_organization_count: 1});

test("adds the organization that an administrator chose, and keeps it", async ({
    app,
    shell,
    servers,
}) => {
    await expect(shell.getByRole("button", {name: "Managed"})).toBeVisible();
    await page_helpers.wait_for_page(app, servers[1]!.url);

    const questions = await stand_ins.answer_questions(app, "Disconnect");
    const state = await shell.evaluate(async () => {
        const {organizations} = await desktop_app.get_state();
        for (const {organization_id} of organizations) {
            await desktop_app.disconnect_organization({organization_id});
        }
        return desktop_app.get_state();
    });
    expect(await questions()).toEqual([
        expect.stringMatching(/^Disconnect .?Own.?\?$/),
        expect.stringMatching(/^.?Managed.? can't be disconnected\.$/),
    ]);
    expect(state.organizations).toEqual([
        expect.objectContaining({name: "Managed", can_disconnect: false}),
    ]);
    expect(state.settings.quit_on_close).toBe(true);
    expect(state.locked_settings).toEqual(["quit_on_close"]);

    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell
        .getByRole("navigation", {name: "App settings"})
        .getByRole("button", {name: "Organizations"})
        .click();
    await expect(shell.getByText("Added by your administrator")).toBeVisible();
    await expect(shell.getByRole("button", {name: "Disconnect Managed"})).toBeHidden();
});

test.describe("with a server that does not answer", () => {
    test.use({is_server_down: true});

    test("shows the organization, and what is wrong", async ({app, shell, servers}) => {
        const server = servers[1]!;
        const {host} = new URL(server.url);
        const button = shell.getByRole("button", {name: new RegExp(`^.${host}., can't connect$`)});
        await button.click();
        await expect(shell.getByRole("heading", {name: "Can't connect"})).toBeVisible();

        await server.start();
        await expect(shell.getByRole("button", {name: "Managed", exact: true})).toBeVisible();
        await page_helpers.wait_for_page(app, server.url);
    });
});

test.describe("with a manual proxy that has no address", () => {
    test.use({managed_proxy: {useManualProxy: true}});

    test("connects directly", async ({app, shell, servers}) => {
        await page_helpers.wait_for_page(app, servers[1]!.url);
        const {settings, locked_settings} = await shell.evaluate(async () =>
            desktop_app.get_state(),
        );
        expect(settings.proxy_mode).toBe("direct");
        expect(locked_settings).toContain("proxy_mode");
    });

    test("lets the user enter the address", async ({shell}) => {
        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        await shell
            .getByRole("navigation", {name: "App settings"})
            .getByRole("button", {name: "Network"})
            .click();
        const mode = shell.getByRole("combobox", {name: "Proxy"});
        const rules = shell.getByLabel("Proxy rules");
        const warning = shell.getByText("without a proxy until you enter an address");
        await expect(mode).toHaveValue("manual");
        await expect(mode).toBeDisabled();
        await expect(warning).toBeVisible();

        // Nothing listens on this port.
        await rules.fill("127.0.0.1:9");
        await shell.getByRole("button", {name: "Discard"}).click();
        await expect(shell.getByLabel("PAC script")).toBeFocused();
        await rules.fill("127.0.0.1:9");
        await shell.getByRole("button", {name: "Save changes"}).click();
        await expect(shell.getByText("Saved.")).toBeVisible();
        await expect(warning).toBeHidden();
        const settings_with_proxy = await shell.evaluate(async () => desktop_app.get_state());
        expect(settings_with_proxy.settings).toMatchObject({
            proxy_mode: "manual",
            proxy_rules: "127.0.0.1:9",
        });

        // The user can also go back to having none.
        await rules.fill("");
        await shell.getByRole("button", {name: "Save changes"}).click();
        await expect(warning).toBeVisible();
        const settings_without_proxy = await shell.evaluate(async () => desktop_app.get_state());
        expect(settings_without_proxy.settings.proxy_mode).toBe("direct");
    });
});

test.describe("with a manual proxy that has an address", () => {
    test.use({managed_proxy: {useManualProxy: true, proxyRules: "127.0.0.1:9"}});

    test("lets the user change nothing", async ({shell}) => {
        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        await shell
            .getByRole("navigation", {name: "App settings"})
            .getByRole("button", {name: "Network"})
            .click();
        await expect(shell.getByRole("combobox", {name: "Proxy"})).toBeDisabled();
        for (const label of ["PAC script", "Proxy rules"]) {
            await expect(shell.getByLabel(label, {exact: true})).toBeDisabled();
        }
        await expect(shell.getByRole("button", {name: "Save changes"})).toBeHidden();
    });
});

test.describe("with a file that cannot be read", () => {
    test.use({is_file_damaged: true});

    test("does not connect, and says why", async ({app, shell, servers, app_errors}) => {
        app_errors.expect("global_config.json. It is not JSON.");
        const title = "Can't use your administrator's settings";
        await expect(shell.getByRole("heading", {name: title})).toBeVisible();
        // A screen reader then says it.
        await expect(shell.getByRole("main")).toBeFocused();
        await expect(shell.getByRole("button", {name: "Network settings"})).toBeHidden();
        expect(servers[0]!.user_agents.size).toBe(0);
        const {locked_settings} = await shell.evaluate(async () => desktop_app.get_state());
        expect(locked_settings).toEqual(expect.arrayContaining(["proxy_mode", "auto_update"]));
        expect(await stand_ins.read_start_messages(app)).toEqual([
            expect.objectContaining({message: "Error loading global_config"}),
        ]);

        // The app cannot know whether the administrator chose this one.
        const questions = await stand_ins.answer_questions(app, "Disconnect");
        const {organizations} = await shell.evaluate(async () => {
            const [organization] = (await desktop_app.get_state()).organizations;
            await desktop_app.disconnect_organization(organization!);
            return desktop_app.get_state();
        });
        expect(await questions()).toEqual([title]);
        expect(organizations).toHaveLength(1);
    });

    test("the user can only start the app again", async ({app, shell, servers, app_errors}) => {
        app_errors.expect("global_config.json. It is not JSON.");
        await shell.getByRole("button", {name: "Add organization"}).click();
        await shell.getByLabel("Organization URL").fill(servers[1]!.url);
        await shell.getByRole("button", {name: "Connect", exact: true}).click();
        await expect(shell.getByRole("alert")).toContainText("global_config.json is damaged");

        await shell.getByRole("button", {name: "Cancel"}).click();
        // A second copy of the app would outlive the test.
        const is_restarted = await app.evaluateHandle(({app}) => {
            const record = {value: false};
            app.relaunch = () => {
                record.value = true;
            };
            app.quit = () => undefined;
            return record;
        });
        await shell.getByRole("button", {name: "Restart Zulip"}).click();
        await expect.poll(async () => is_restarted.evaluate(({value}) => value)).toBe(true);
    });
});
