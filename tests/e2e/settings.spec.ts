import {setting_name_schema} from "../../src/shared/settings.ts";

import {expect, show_state, test} from "./lib/fixtures.ts";

test.use({organization_names: ["First", "Second"]});

test("changes settings", async ({shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("radio", {name: "Light"}).check();
    await expect(shell.getByLabel("Light", {exact: true})).toBeChecked();

    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    expect(settings).toMatchObject({
        theme: "light",
    });
});

test("nobody can change what the administrator has set", async ({app, shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await show_state(app, shell, {
        locked_settings: setting_name_schema.options,
    });

    const buttons_without_setting = {
        General: [],
    };
    const page = shell.getByRole("main");
    for (const [name, buttons] of Object.entries(buttons_without_setting)) {
        await shell.getByRole("button", {name, exact: true}).click();
        await expect(page.getByText("Set by your administrator").first()).toBeVisible();
        await expect(page.locator(":is(input, select, button):enabled")).toHaveText(buttons);
    }
});
