import type {ElectronApplication, Page} from "@playwright/test";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";

test("shows the chosen language without a restart", async ({app, shell}) => {
    const address_label = shell.getByLabel("Organization URL");
    const menu_labels = async (): Promise<string[]> =>
        app.evaluate(({Menu}) => Menu.getApplicationMenu()!.items.map((item) => item.label));
    await expect(address_label).toBeVisible();
    expect(await menu_labels()).toContain("Edit");
    const languages = await shell.evaluate(async () => desktop_app.get_languages());
    expect(languages).toContainEqual({locale: "de", name: "Deutsch"});

    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("combobox", {name: "Language", exact: true}).selectOption("Deutsch");
    await expect(shell.getByRole("button", {name: "Organisation hinzufügen"})).toBeVisible();
    await expect(shell.locator("html")).toHaveAttribute("lang", "de");
    expect(await menu_labels()).toContain("Bearbeiten");
});

// Node.js knows more names of languages than Chromium does.
test("each language has its name in the language itself", async ({shell}) => {
    const english_names = await shell.evaluate(async () => {
        const names = new Intl.DisplayNames(["en"], {type: "language"});
        const languages = await desktop_app.get_languages();
        return languages
            .filter(({locale, name}) => !locale.startsWith("en") && name === names.of(locale))
            .map(({name}) => name);
    });
    expect(english_names).toEqual([]);
});

test.describe("with an organization", () => {
    test.use({organization_names: ["Example"]});

    test("an organization moves to the other side in a language from right to left", async ({
        app,
        shell,
        servers,
    }) => {
        await page_helpers.wait_for_shown_page(app, servers[0]!.url);
        const page_x = async (): Promise<number> =>
            app.evaluate(
                ({BrowserWindow}) =>
                    BrowserWindow.getAllWindows()[0]!
                        .contentView.children.find((view) => view.getVisible())!
                        .getBounds().x,
            );
        expect(await page_x()).toBeGreaterThan(0);
        await shell.evaluate(async () => desktop_app.update_settings({language: "ar"}));
        await expect(shell.locator("html")).toHaveAttribute("dir", "rtl");
        await expect.poll(page_x).toBe(0);
        await shell.evaluate(async () => desktop_app.update_settings({language: "en"}));
        await expect.poll(page_x).toBeGreaterThan(0);
    });

    test("a long name loses its end in every direction of the text", async ({shell, servers}) => {
        await servers[0]!.stop();
        await shell.evaluate(async () => desktop_app.update_settings({language: "ar"}));
        await shell.getByRole("button", {name: "Reload"}).click();
        const header = shell.locator(".page-header");
        await expect(shell.locator("html")).toHaveAttribute("dir", "rtl");
        await expect(header.getByText("Example")).toHaveCSS("direction", "ltr");
        await expect(header.locator(".address")).toHaveCSS("direction", "ltr");
    });
});

// Electron tells the same position when it mirrors the page.  The page itself
// knows where it is on the screen.
async function distance_from_window(app: ElectronApplication, page: Page): Promise<number> {
    const screen_x = page.evaluate(
        async () =>
            new Promise<number>((resolve) => {
                const listener = ({screenX, clientX}: MouseEvent): void => {
                    resolve(screenX - clientX);
                };
                window.addEventListener("mousemove", listener, {once: true});
            }),
    );
    await page.mouse.move(10, 10);
    await page.mouse.move(20, 20);
    const window_x = await app.evaluate(
        ({BrowserWindow}) => BrowserWindow.getAllWindows()[0]!.getContentBounds().x,
    );
    return (await screen_x) - window_x;
}

async function x_of_keyboard_menu(app: ElectronApplication, url: string): Promise<number> {
    const contents = await page_helpers.get_web_contents(app, url);
    return app.evaluate(
        async ({Menu}, page) =>
            new Promise<number>((resolve) => {
                Menu.prototype.popup = (options) => {
                    resolve(options!.x!);
                };
                page.emit(
                    "context-menu",
                    {},
                    {
                        x: 0,
                        y: 0,
                        isEditable: true,
                        misspelledWord: "",
                        selectionText: "",
                        editFlags: {},
                        linkURL: "",
                        mediaType: "none",
                        menuSourceType: "keyboard",
                        frame: null,
                    },
                );
            }),
        contents,
    );
}

test.describe("on a system in Arabic", () => {
    test.use({
        organization_names: ["Example"],
        extra_switches: ["--lang=ar"],
    });

    test("an organization is beside the list", async ({app, shell, servers}) => {
        test.skip(process.platform === "darwin", "Electron's own app is only in English there");
        expect(await app.evaluate(({app: electron_app}) => electron_app.getLocale())).toBe("ar");
        const page = await page_helpers.wait_for_shown_page(app, servers[0]!.url);
        const web_area_x = async (): Promise<number> =>
            shell.locator(".web-area").evaluate((element) => element.getBoundingClientRect().x);
        expect(await web_area_x()).toBeGreaterThan(0);
        await expect.poll(async () => distance_from_window(app, page)).toBe(await web_area_x());
        expect(await x_of_keyboard_menu(app, servers[0]!.url)).toBe(await web_area_x());

        await shell.evaluate(async () => desktop_app.update_settings({language: "ar"}));
        await expect.poll(async () => distance_from_window(app, page)).toBe(0);
    });
});
