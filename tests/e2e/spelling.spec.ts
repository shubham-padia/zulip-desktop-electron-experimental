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
    await shell.evaluate(async () => desktop_app.update_settings({check_spelling: false}));
    await expect.poll(is_enabled).toBe(false);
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
