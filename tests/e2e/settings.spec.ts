import {setting_name_schema} from "../../src/shared/settings.ts";

import {expect, show_state, test} from "./lib/fixtures.ts";

test.use({organization_names: ["First", "Second"]});

test("changes settings", async ({shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("radio", {name: "Light"}).check();
    await expect(shell.getByLabel("Light", {exact: true})).toBeChecked();

    await shell.getByRole("button", {name: "Notifications"}).click();
    await shell.getByLabel("Mute notification sounds").click();
    await shell.getByRole("checkbox", {name: "Do not disturb"}).check();
    // The system's own checkbox stays invisible behind the one of the design.
    const muted = shell.getByRole("checkbox", {name: "Mute notification sounds"});
    await expect(muted).toBeDisabled();
    await expect(muted).toHaveCSS("opacity", "0");
    await expect(shell.getByLabel("Show desktop notifications")).toBeDisabled();

    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    expect(settings).toMatchObject({
        theme: "light",
        show_notifications: true,
        play_notification_sounds: false,
        do_not_disturb: true,
    });
});

test("moves between the sections with the arrow keys", async ({shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    const settings_navigation = shell.getByRole("navigation", {name: "App settings"});
    await settings_navigation.getByRole("button", {name: "General"}).press("ArrowDown");
    const notifications_button = settings_navigation.getByRole("button", {name: "Notifications"});
    await expect(notifications_button).toBeFocused();
    await notifications_button.press("Enter");
    await expect(shell.getByRole("heading", {name: "Notifications"})).toBeVisible();
});

test("nobody can change what the administrator has set", async ({app, shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await show_state(app, shell, {
        locked_settings: setting_name_schema.options,
    });

    const buttons_without_setting = {
        General: [],
        Notifications: [],
    };
    const page = shell.getByRole("main");
    for (const [name, buttons] of Object.entries(buttons_without_setting)) {
        await shell.getByRole("button", {name, exact: true}).click();
        await expect(page.getByText("Set by your administrator").first()).toBeVisible();
        await expect(page.locator(":is(input, select, button):enabled")).toHaveText(buttons);
    }
});
