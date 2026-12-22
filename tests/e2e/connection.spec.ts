import {expect, test, wait_for_page} from "./lib/fixtures.ts";

test.use({organization_names: ["Example"]});

test("explains why a page does not load", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await wait_for_page(app, server!.url);
    server!.status = 503;
    await page.reload();
    await expect(shell.getByRole("heading", {name: "Could not show Example"})).toBeVisible();
    await expect(shell.getByText("503")).toBeVisible();

    server!.status = 200;
    await page.reload();
    await expect(shell.getByRole("heading", {name: "Could not show Example"})).toBeHidden();

    await server!.stop();
    await page.evaluate(() => {
        location.reload();
    });
    await expect(shell.getByText("ERR_CONNECTION_REFUSED")).toBeVisible();
});

test("explains that a page crashed", async ({app, shell, servers}) => {
    const {url} = servers[0]!;
    await wait_for_page(app, url);
    await app.evaluate(({webContents}, organization_url) => {
        webContents
            .getAllWebContents()
            .find((contents) => contents.getURL().startsWith(organization_url))!
            .forcefullyCrashRenderer();
    }, url);
    await expect(shell.getByText("The page stopped working.")).toBeVisible();
});

test("waits for a page that does not respond", async ({app, shell, servers}) => {
    const {url} = servers[0]!;
    await wait_for_page(app, url);
    async function emit(event: "responsive" | "unresponsive"): Promise<void> {
        await app.evaluate(
            ({webContents}, options) => {
                webContents
                    .getAllWebContents()
                    .find((contents) => contents.getURL().startsWith(options.url))!
                    .emit(options.event);
            },
            {url, event},
        );
    }
    await emit("unresponsive");
    await expect(shell.getByText("The page is not responding.")).toBeVisible();
    await emit("responsive");
    await expect(shell.getByText("The page is not responding.")).toBeHidden();
});
