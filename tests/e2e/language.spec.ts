import {expect, test} from "./lib/fixtures.ts";

test("shows the chosen language without a restart", async ({app, shell}) => {
    const address_label = shell.getByLabel("Organization URL");
    const menu_labels = async (): Promise<string[]> =>
        app.evaluate(({Menu}) => Menu.getApplicationMenu()!.items.map((item) => item.label));
    await expect(address_label).toBeVisible();
    expect(await menu_labels()).toContain("Edit");
    const languages = await shell.evaluate(async () => desktop_app.get_languages());
    expect(languages).toContainEqual({locale: "de", name: "Deutsch"});

    await shell.evaluate(async () => desktop_app.update_settings({language: "de"}));
    await expect(shell.getByRole("button", {name: "Organisation hinzufügen"})).toBeVisible();
    await expect(shell.locator("html")).toHaveAttribute("lang", "de");
    expect(await menu_labels()).toContain("Bearbeiten");
});
