import type {Page} from "@playwright/test";

import {isolate} from "../../src/shared/i18n.ts";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["Example"]});

async function submit(shell: Page, address: string): Promise<void> {
    await shell.getByLabel("Organization URL").fill(address);
    await shell.getByRole("button", {name: "Connect"}).click();
}

test("opens an organization that was already added", async ({shell, servers}) => {
    await shell.getByRole("button", {name: "Add organization"}).click();
    // The server calls itself by the lower case name.
    await submit(shell, servers[0]!.url.replace("http://localhost", "LOCALHOST"));
    await expect(shell.getByRole("alert")).toContainText(/already connected to .Example./);
    await expect(shell.getByRole("button", {name: "Example"})).toHaveCount(1);
    await shell.getByRole("button", {name: "Open it"}).click();
    await expect(shell.getByLabel("Organization URL")).toBeHidden();
});

test("the button for the form gives the focus to the address", async ({shell}) => {
    const add_button = shell.getByRole("button", {name: "Add organization"});
    const address_input = shell.getByLabel("Organization URL");
    await add_button.click();
    await expect(address_input).toBeFocused();
    // The user forgets that the form is open.
    await add_button.click();
    await expect(address_input).toBeFocused();
});

test("explains why an address does not work", async ({shell, start_server}) => {
    await shell.getByRole("button", {name: "Add organization"}).click();
    const address_input = shell.getByLabel("Organization URL");
    const message = shell.getByRole("alert");

    await submit(shell, "not a URL");
    await expect(message).toContainText("Enter an address such as");
    await expect(address_input).toBeFocused();
    await expect(address_input).toHaveAttribute("aria-invalid", "true");

    const server = await start_server("Broken");
    server.status = 502;
    await submit(shell, server.url);
    await expect(message).toContainText(`${isolate(server.url)} has a problem right now.`);

    server.status = 200;
    server.files.set("/api/v1/server_settings", "This is a blog.");
    await submit(shell, server.url);
    await expect(message).toContainText(`No Zulip organization found at ${isolate(server.url)}`);

    await address_input.fill("");
    await expect(message).toBeHidden();
    await server.stop();
    await submit(shell, server.url);
    await expect(message).toContainText(`Can't reach ${isolate(server.url)}.`);
});

test("helps people who type their email address", async ({app, shell}) => {
    const opened_links = await stand_ins.record_opened_links(app);
    await shell.getByRole("button", {name: "Add organization"}).click();
    await submit(shell, "iago@example.com");
    const message = shell.getByRole("alert");
    await expect(message).toContainText("This looks like an email address.");
    await expect(shell.getByLabel("Organization URL")).toBeFocused();
    await message.getByRole("link", {name: "find your accounts by email"}).click();
    await expect.poll(opened_links).toEqual(["https://zulipchat.com/accounts/find/"]);

    await submit(shell, "https://iago:secret@zulip.example.com");
    await expect(message).toContainText("Enter an address such as");
});

test("shows an organization before the user connects", async ({app, shell, start_server}) => {
    const server = await start_server("New organization");
    await shell.getByRole("button", {name: "Add organization"}).click();
    await shell.getByLabel("Organization URL").fill(server.url);
    const preview = shell.locator(".found-org");
    await expect(preview.locator("bdi")).toHaveText("New organization");
    // This is what a screen reader says.
    await expect(shell.locator(".pane > [aria-live]").first()).toContainText("New organization");
    await expect
        .poll(async () =>
            preview
                .getByRole("presentation")
                .evaluate((image) => (image instanceof HTMLImageElement ? image.naturalWidth : 0)),
        )
        .toBe(1);

    // The app does not ask the server again.
    await server.stop();
    await shell.getByRole("button", {name: "Connect"}).click();
    // The name can already say that the app cannot reach the server.
    await expect(shell.getByRole("button", {name: /^.?New organization/})).toBeVisible();
    await expect.poll(() => app.windows()).toHaveLength(3);
});

test("opens an invitation once", async ({app, shell, start_server}) => {
    const server = await start_server("New organization");
    const invitation = `${server.url}/join/abcdefghijklmnopqrstu234/`;
    await shell.getByRole("button", {name: "Add organization"}).click();
    await shell.getByLabel("Organization URL").fill(invitation);
    await expect(shell.locator(".found-org")).toContainText("New organization");
    // The app still opens the invitation when the server answers again.
    await server.stop();
    await shell.getByRole("button", {name: "Connect"}).click();
    await expect(shell.getByRole("heading", {name: "Can't connect"})).toBeVisible();
    await server.start();
    await shell.getByRole("button", {name: "Try now"}).click();
    const page = await page_helpers.wait_for_page(app, invitation);
    await expect(page.getByRole("heading", {name: "Zulip web app"})).toBeVisible();

    const saved = await shell.evaluate(async () => desktop_app.get_state());
    expect(saved.organizations.map(({url}) => url)).toContain(server.url);
});

test("goes back from an invitation to the login page", async ({app, shell, start_server}) => {
    const server = await start_server("New organization");
    const invitation = `${server.url}/join/abcdefghijklmnopqrstu234/`;
    await shell.getByRole("button", {name: "Add organization"}).click();
    await submit(shell, invitation);
    // Zulip's page for an expired invitation has no links.
    const page = await page_helpers.wait_for_page(app, invitation);
    const back_button = shell.getByRole("button", {name: "Go back"});
    await back_button.click();
    await page.waitForURL(`${server.url}/login/`);
    // This would only lead to the invitation again.
    await expect(back_button).toBeDisabled();

    await page.goto(`${server.url}/register/`);
    await back_button.click();
    await page.waitForURL(`${server.url}/login/`);
});

test("goes back from an invitation that is still loading", async ({app, shell, start_server}) => {
    const server = await start_server("New organization");
    const invitation = `${server.url}/join/abcdefghijklmnopqrstu234/`;
    const picture = Promise.withResolvers<undefined>();
    server.files.set("/picture", "GIF");
    server.files_gate = picture.promise;
    server.page_html = '<img src="/picture">';
    await shell.getByRole("button", {name: "Add organization"}).click();
    await submit(shell, invitation);
    const page = await page_helpers.wait_for_page(app, invitation);
    await expect.poll(() => server.user_agents.has("/picture")).toBe(true);

    // The invitation finishes loading before the login page answers.
    const login_page = Promise.withResolvers<undefined>();
    server.page_gate = login_page.promise;
    server.page_html = "<h1>Log in</h1>";
    const back_button = shell.getByRole("button", {name: "Go back"});
    await back_button.click();
    await expect.poll(() => server.user_agents.has("/login/")).toBe(true);
    picture.resolve(undefined);
    await page.waitForLoadState("load");
    login_page.resolve(undefined);
    await page.waitForURL(`${server.url}/login/`);
    await expect(back_button).toBeDisabled();
});

test("opens an invitation to an organization where nobody is logged in", async ({
    app,
    shell,
    servers,
}) => {
    const {url} = servers[0]!;
    const invitation = `${url}/join/abcdefghijklmnopqrstu234/`;
    const page = await page_helpers.wait_for_page(app, url);
    const add_button = shell.getByRole("button", {name: "Add organization"});

    // Here the user could be writing a message.
    await add_button.click();
    await submit(shell, invitation);
    await expect(shell.getByRole("alert")).toContainText("already connected");
    expect(page.url()).toBe(`${url}/`);
    await shell.getByRole("button", {name: "Open it"}).click();

    await page.goto(`${url}/login/`);
    await add_button.click();
    await submit(shell, url);
    await expect(shell.getByRole("alert")).toContainText("already connected");
    await submit(shell, invitation);
    await expect(shell.getByLabel("Organization URL")).toBeHidden();
    await page.waitForURL(invitation);
    await expect(shell.getByRole("button", {name: "Example"})).toHaveCount(1);

    const back_button = shell.getByRole("button", {name: "Go back"});
    await back_button.click();
    await page.waitForURL(`${url}/login/`);
    await back_button.click();
    await page.waitForURL(`${url}/`);
});

test("opens no invitation in a page that is not ready", async ({app, shell, servers}) => {
    const [server] = servers;
    const {url} = server!;
    const invitation = `${url}/join/abcdefghijklmnopqrstu234/`;
    const page = await page_helpers.wait_for_page(app, url);
    await page.goto(`${url}/login/`);

    // The user may have just logged in.
    const answer = Promise.withResolvers<undefined>();
    server!.page_gate = answer.promise;
    const loading = page.goto(`${url}/`);
    await expect(shell.getByRole("button", {name: "Loading"})).toBeVisible();
    await shell.getByRole("button", {name: "Add organization"}).click();
    await submit(shell, invitation);
    await expect(shell.getByRole("alert")).toContainText("already connected");
    answer.resolve(undefined);
    await loading;
    expect(page.url()).toBe(`${url}/`);

    // Once the server works again, this page comes back.
    server!.broken_paths.add("/login/");
    await page.goto(`${url}/login/`);
    await expect
        .poll(async () => {
            const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
            return organizations[0]!.connection.status;
        })
        .not.toBe("ready");
    await submit(shell, invitation);
    await expect(shell.getByRole("alert")).toContainText("already connected");
});

test("opens the link from Zulip's email where the user signed up", async ({
    app,
    shell,
    servers,
}) => {
    const {url} = servers[0]!;
    const link = `${url}/accounts/do_confirm/abcdefghijklmnopqrstu234`;
    const first_page = await page_helpers.wait_for_page(app, url);
    await shell.getByRole("button", {name: "Add organization"}).click();
    await submit(shell, `${url}/join/abcdefghijklmnopqrstu234/`);
    await shell.getByRole("button", {name: "Add another account"}).click();
    const second_page = await page_helpers.wait_for_page(app, `${url}/join/`);
    // The login of the first account has expired.
    await first_page.goto(`${url}/login/`);
    await second_page.goto(`${url}/accounts/send_confirm/?email=new@example.com`);

    await shell.getByRole("button", {name: "Add organization"}).click();
    await submit(shell, link);
    await second_page.waitForURL(link);
    expect(first_page.url()).toBe(`${url}/login/`);
});

test("opens the login page for somebody who signed up in the browser", async ({
    app,
    shell,
    servers,
}) => {
    const {url} = servers[0]!;
    const page = await page_helpers.wait_for_page(app, url);
    const reload_button = shell.getByRole("button", {name: "Reload"});
    await page.goto(`${url}/accounts/send_confirm/?email=new@example.com`);
    await reload_button.click();
    await page.waitForURL(`${url}/login/`);

    // Every other page stays.
    const register_url = `${url}/accounts/register/`;
    await page.goto(register_url);
    const reloaded = page.waitForEvent("load");
    await reload_button.click();
    await reloaded;
    expect(page.url()).toBe(register_url);
});

test("opens an invitation for another account", async ({app, shell, servers}) => {
    const {url} = servers[0]!;
    const invitation = `${url}/join/abcdefghijklmnopqrstu234/`;
    const page = await page_helpers.wait_for_page(app, url);
    await shell.getByRole("button", {name: "Add organization"}).click();
    await submit(shell, invitation);
    await shell.getByRole("button", {name: "Add another account"}).click();
    await page_helpers.wait_for_page(app, invitation);
    expect(page.url()).toBe(`${url}/`);
});

test("looks for accounts on the server that the user typed", async ({
    app,
    shell,
    servers,
    start_server,
}) => {
    const server = await start_server("New organization");
    const opened_links = await stand_ins.record_opened_links(app);
    await shell.getByRole("button", {name: "Add organization"}).click();
    const accounts_link = shell.getByRole("link", {name: "Find your accounts by email"});
    await accounts_link.click();
    await shell.getByLabel("Organization URL").fill(server.url);
    await expect(shell.locator(".found-org")).toContainText("New organization");
    await accounts_link.click();
    await shell.getByLabel("Organization URL").fill(`${servers[0]!.url}/other`);
    await expect(shell.locator(".found-org")).toBeHidden();
    await accounts_link.click();
    await expect
        .poll(opened_links)
        .toEqual([
            "https://zulipchat.com/accounts/find/",
            `${server.url}/accounts/find/`,
            "https://zulipchat.com/accounts/find/",
        ]);
});

test("stops connecting when the user cancels", async ({shell, start_server}) => {
    const server = await start_server("Slow");
    const answer = Promise.withResolvers<undefined>();
    server.settings_gate = answer.promise;
    await shell.getByRole("button", {name: "Add organization"}).click();
    await submit(shell, server.url);
    await expect(shell.getByRole("button", {name: "Connecting…"})).toBeDisabled();
    await shell.getByRole("button", {name: "Cancel"}).click();
    await expect(shell.getByLabel("Organization URL")).toBeHidden();

    answer.resolve(undefined);
    // The answer to a newer request shows that the first one has arrived.
    await shell.evaluate(async (address) => desktop_app.find_organization({address}), server.url);
    await expect(shell.getByRole("button", {name: "Slow"})).toBeHidden();
});

test("does not open an invitation that the user only types again", async ({
    app,
    shell,
    servers,
}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    await page.goto(`${server!.url}/login/`);
    const answer = Promise.withResolvers<undefined>();
    server!.settings_gate = answer.promise;
    const invitation = `${server!.url}/join/abcdefghijklmnopqrstu234/`;
    const add_button = shell.getByRole("button", {name: "Add organization"});
    const address_input = shell.getByLabel("Organization URL");
    await add_button.click();
    await submit(shell, invitation);
    await shell.getByRole("button", {name: "Cancel"}).click();
    await add_button.click();
    await address_input.fill(invitation);

    answer.resolve(undefined);
    await shell.evaluate(async (address) => {
        // The answer to a newer request shows that the first one has arrived.
        await desktop_app.find_organization({address});
        // This request comes after one for the invitation.
        await desktop_app.get_state();
    }, invitation);
    await expect(address_input).toHaveValue(invitation);
    expect(page.url()).toBe(`${server!.url}/login/`);
});

test("stops connecting when the user opens another organization", async ({shell, start_server}) => {
    const server = await start_server("Slow");
    const answer = Promise.withResolvers<undefined>();
    server.settings_gate = answer.promise;
    await shell.getByRole("button", {name: "Add organization"}).click();
    await submit(shell, server.url);
    await shell.getByRole("button", {name: "Example"}).click();
    await expect(shell.getByLabel("Organization URL")).toBeHidden();

    answer.resolve(undefined);
    // The answer to a newer request shows that the first one has arrived.
    await shell.evaluate(async (address) => desktop_app.find_organization({address}), server.url);
    await expect(shell.getByRole("button", {name: "Slow"})).toBeHidden();
});

test("keeps the address during a look at the settings", async ({shell}) => {
    const add_button = shell
        .getByRole("navigation", {name: "Organizations"})
        .getByRole("button", {name: "Add organization"});
    const address_input = shell.getByLabel("Organization URL");
    await add_button.click();
    await address_input.fill("half an addr");
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await add_button.click();
    await expect(address_input).toHaveValue("half an addr");

    // Closing the settings leads back to the form.
    await shell.getByRole("button", {name: "Network settings"}).click();
    await expect(address_input).toBeHidden();
    await shell.keyboard.press("Escape");
    await expect(address_input).toHaveValue("half an addr");
    await expect(address_input).toBeFocused();

    await address_input.press("Escape");
    await add_button.click();
    await expect(address_input).toHaveValue("");
});

test("leaves with the Escape key", async ({shell}) => {
    await shell.getByRole("button", {name: "Add organization"}).click();
    // This Escape only ends the composition of an input method.
    await shell
        .getByLabel("Organization URL")
        .dispatchEvent("keydown", {key: "Escape", isComposing: true});
    await expect(shell.getByLabel("Organization URL")).toBeVisible();
    await shell.getByLabel("Organization URL").press("Escape");
    await expect(shell.getByLabel("Organization URL")).toBeHidden();
});

test.describe("without organizations", () => {
    test.use({organization_names: []});

    test("adds the first organization", async ({app, shell, start_server}) => {
        await expect(shell.getByRole("heading", {name: "Welcome to Zulip"})).toBeVisible();
        const address_input = shell.getByLabel("Organization URL");
        await expect(address_input).toBeFocused();

        const server = await start_server("New organization");
        await address_input.fill(server.url);
        await address_input.press("Enter");
        await expect(shell.getByRole("button", {name: "New organization"})).toHaveAttribute(
            "aria-current",
            "page",
        );
        await page_helpers.wait_for_page(app, server.url);
        await server.stop();

        // The app has its own copy of the icon, which the shell may load.
        const load_icon = async (): Promise<number> =>
            shell.evaluate(async () => {
                const {organizations} = await desktop_app.get_state();
                const image = new Image();
                image.src = organizations[0]!.icon_url ?? "";
                await image.decode();
                return image.naturalWidth;
            });
        await expect(async () => {
            expect(await load_icon()).toBe(1);
        }).toPass();
    });

    test("helps people without an organization in the browser", async ({app, shell}) => {
        const opened_links = await stand_ins.record_opened_links(app);
        await shell.getByRole("link", {name: "create an organization"}).click();
        await expect.poll(opened_links).toEqual(["https://zulip.com/new/"]);
    });
});
