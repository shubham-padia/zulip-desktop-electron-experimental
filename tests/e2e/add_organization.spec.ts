import {FakeZulipServer} from "./lib/fake_zulip_server.ts";
import {expect, test, wait_for_page} from "./lib/fixtures.ts";

test.use({organization_names: ["Example"]});

test("shows an organization that was already added", async ({shell, servers}) => {
    await shell.getByRole("button", {name: "Add organization"}).click();
    // The server calls itself by the lower case name.
    const address = servers[0]!.url.replace("http://localhost", "LOCALHOST");
    await shell.getByLabel("Organization URL").fill(address);
    await shell.getByRole("button", {name: "Add", exact: true}).click();
    await expect(shell.getByRole("alert")).toContainText("already added");
    await expect(shell.getByRole("button", {name: "Example"})).toHaveCount(1);
});

test("explains why an address does not work", async ({shell, servers}) => {
    const [server] = servers;
    await shell.getByRole("button", {name: "Add organization"}).click();
    async function submit(address: string): Promise<void> {
        await shell.getByLabel("Organization URL").fill(address);
        await shell.getByRole("button", {name: "Add", exact: true}).click();
    }
    const message = shell.getByRole("alert");

    await submit("not a URL");
    await expect(message).toContainText("valid URL");

    server!.status = 502;
    await submit(server!.url);
    await expect(message).toContainText("502");

    await server!.stop();
    await submit(server!.url);
    await expect(message).toContainText("Could not connect");
});

test.describe("without organizations", () => {
    test.use({organization_names: []});

    test("adds the first organization", async ({app, shell}) => {
        const address_input = shell.getByLabel("Organization URL");
        await expect(address_input).toBeFocused();

        const server = new FakeZulipServer("New organization");
        await server.start();
        await address_input.fill(server.url);
        await shell.getByRole("button", {name: "Add", exact: true}).click();
        await expect(shell.getByRole("button", {name: "New organization"})).toHaveAttribute(
            "aria-current",
            "true",
        );
        await wait_for_page(app, server.url);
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
});
