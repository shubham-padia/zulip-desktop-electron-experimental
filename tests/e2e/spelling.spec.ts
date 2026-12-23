import {expect, test, wait_for_page} from "./lib/fixtures.ts";

test.use({organization_names: ["Example"]});

test("the spelling checker follows its setting", async ({app, servers, shell}) => {
    await wait_for_page(app, servers[0]!.url);
    const is_enabled = async (): Promise<boolean> =>
        app.evaluate(
            ({webContents}, url) =>
                webContents
                    .getAllWebContents()
                    .find((contents) => contents.getURL().startsWith(url))!
                    .session.isSpellCheckerEnabled(),
            servers[0]!.url,
        );
    await expect.poll(is_enabled).toBe(true);
    const chosen_languages = async (): Promise<readonly string[]> =>
        shell.evaluate(async () => (await desktop_app.get_spelling_languages()).chosen);
    const languages = await chosen_languages();
    await shell.evaluate(async () => desktop_app.update_settings({check_spelling: false}));
    await expect.poll(is_enabled).toBe(false);
    // The settings go on showing them.
    expect(await chosen_languages()).toEqual(languages);
    await shell.evaluate(async () => desktop_app.update_settings({check_spelling: true}));
    await expect.poll(is_enabled).toBe(true);
});

test("the spelling checker uses the chosen languages", async ({app, servers, shell}) => {
    test.skip(process.platform === "darwin", "macOS detects the language");
    await wait_for_page(app, servers[0]!.url);
    await shell.evaluate(async () =>
        desktop_app.update_settings({spelling_languages: ["fr", "not-a-language"]}),
    );
    await expect
        .poll(async () =>
            app.evaluate(
                ({webContents}, url) =>
                    webContents
                        .getAllWebContents()
                        .find((contents) => contents.getURL().startsWith(url))!
                        .session.getSpellCheckerLanguages(),
                servers[0]!.url,
            ),
        )
        .toEqual(["fr"]);
});

test("the user can tell the languages apart", async ({shell}) => {
    test.skip(process.platform === "darwin", "macOS has no such setting");
    const {names, english_names} = await shell.evaluate(async () => {
        const {available} = await desktop_app.get_spelling_languages();
        const names_in_english = new Intl.DisplayNames(["en"], {type: "language"});
        return {
            names: available.map(({name}) => name),
            english_names: available
                .filter(({locale, name}) => name === names_in_english.of(locale))
                .map(({name}) => name)
                .filter((name) => !name.includes("English")),
        };
    });
    expect(english_names).toEqual(["Afrikaans"]);
    expect(names).toContain("English (United States)");
    expect(new Set(names).size).toBe(names.length);
});

test("the user can choose the languages", async ({app, shell}) => {
    // macOS has no such setting, so this acts like another system there.
    await app.evaluate(({BrowserWindow}) => {
        const {ipc} = BrowserWindow.getAllWindows()[0]!.webContents;
        const available = ["da", "de", "fr", "it"].map((locale) => ({locale, name: locale}));
        let chosen = ["da"];
        ipc.removeHandler("shell-request:get_spelling_languages");
        ipc.handle("shell-request:get_spelling_languages", () => ({available, chosen}));
        ipc.removeHandler("shell-request:update_settings");
        ipc.handle(
            "shell-request:update_settings",
            (_event, changes: {spelling_languages: string[]}) => {
                chosen = changes.spelling_languages;
            },
        );
    });
    await shell.addInitScript(() => {
        Object.defineProperty(navigator, "userAgent", {value: "Linux"});
    });
    await shell.reload();
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    const menu = shell.getByRole("combobox", {name: "Spelling languages"});
    const remove_buttons = shell.getByRole("button", {name: /^Remove /});
    // Unlike a user, Playwright does not move the focus to the menu.
    await menu.focus();
    await menu.selectOption("de");
    await expect(remove_buttons).toHaveCount(2);
    await expect(menu).toBeVisible();

    await menu.selectOption("fr");
    // There is no room for a fourth one.
    await expect(menu).toBeHidden();
    await expect(shell.getByRole("button", {name: "Remove fr"})).toBeFocused();

    // Another press of the key must not remove the next language.
    await shell.getByRole("button", {name: "Remove da"}).press("Enter");
    await expect(remove_buttons).toHaveCount(2);
    await expect(menu).toBeFocused();
});
