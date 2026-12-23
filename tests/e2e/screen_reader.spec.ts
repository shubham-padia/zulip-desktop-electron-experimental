import {expect, test} from "./lib/fixtures.ts";
import {wait_for_page, wait_for_shown_page} from "./lib/pages.ts";

test.use({organization_names: ["Broken", "Working"]});

test("a screen reader says what is wrong with the organization that opens", async ({
    app,
    shell,
    servers,
}) => {
    const [broken_server, working_server] = servers;
    const broken_page = await wait_for_page(app, broken_server!.url);
    const broken_button = shell.getByRole("button", {name: "Broken"});
    const working_button = shell.getByRole("button", {name: "Working"});
    await working_button.click();
    await wait_for_shown_page(app, working_server!.url);
    await broken_server!.stop();
    await broken_page.evaluate(() => {
        window.location.reload();
    });
    await expect(broken_button).toHaveAccessibleName(/can't connect/);

    // The page of the other organization takes the keyboard from the rail.
    await working_button.focus();
    await shell.evaluate(() => {
        window.dispatchEvent(new FocusEvent("blur"));
    });
    await expect(working_button).not.toBeFocused();
    await shell.evaluate(async () => {
        const {organizations} = await desktop_app.get_state();
        await desktop_app.set_active_organization({
            organization_id: organizations[0]!.organization_id,
        });
    });
    const problem = shell.getByRole("main");
    await expect(problem).toBeFocused();
    await expect(problem).toHaveAccessibleName("Broken Can't connect");
    await expect(problem).toHaveAccessibleDescription(/^The server may be down/);
});
