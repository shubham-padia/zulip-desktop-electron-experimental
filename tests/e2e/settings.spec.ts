import fs from "node:fs/promises";
import path from "node:path";

import type {Locator} from "@playwright/test";

import {type Settings, setting_name_schema} from "../../src/shared/settings.ts";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["First", "Second", "Third", "Fourth"]});

test("changes settings", async ({shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("radio", {name: "Light"}).check();
    await expect(shell.getByLabel("Light", {exact: true})).toBeChecked();
    await expect(shell.locator("html")).toHaveCSS("color-scheme", "light");
    await shell.getByRole("radio", {name: "Dark"}).check();
    await expect(shell.locator("html")).toHaveCSS("color-scheme", "dark");
    await shell.getByRole("radio", {name: "Light"}).check();

    // The tests start without a tray icon.
    await expect(shell.getByLabel(/^Show Zulip in the/)).not.toBeChecked();

    await shell.getByRole("button", {name: "Notifications"}).click();
    await shell.getByLabel("Mute notification sounds").click();
    await shell.getByLabel(/^Show the unread count/).uncheck();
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
        show_badge: false,
        do_not_disturb: true,
    });
});

test("a click on a checkbox changes the right setting after scrolling", async ({app, shell}) => {
    await app.evaluate(({BrowserWindow}) => {
        BrowserWindow.getAllWindows()[0]!.setContentSize(800, 400);
    });
    await expect.poll(async () => shell.evaluate(() => window.innerHeight)).toBe(400);
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    const scroll_position = await shell.getByRole("main").evaluate((main) => {
        main.scrollTop = main.scrollHeight;
        return main.scrollTop;
    });
    expect(scroll_position).toBeGreaterThan(0);

    const checkbox = shell.getByLabel("Check spelling while you type");
    const picture = shell.locator(".checkbox", {has: checkbox}).locator("i");
    const {x, y, width, height} = (await picture.boundingBox())!;
    const center = {x: x + width / 2, y: y + height / 2};
    // The real checkbox is invisible, and has to be on top of its picture.
    const is_on_top = await checkbox.evaluate(
        (element, point) => document.elementFromPoint(point.x, point.y) === element,
        center,
    );
    expect(is_on_top).toBe(true);

    const read_settings = async (): Promise<Settings> =>
        shell.evaluate(async () => (await desktop_app.get_state()).settings);
    const settings = await read_settings();
    await shell.mouse.click(center.x, center.y);
    await expect.poll(read_settings).toEqual({...settings, check_spelling: false});
});

test("finds a setting", async ({shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    const search = shell.getByLabel("Search settings");
    await search.fill("SOUNDS");
    await expect(shell.getByRole("checkbox")).toHaveCount(2);
    // This is what a screen reader says.
    const announcement = shell.locator(".pane > [aria-live]").first();
    await expect(announcement).toHaveText("2 settings found");
    await expect(shell.getByLabel("Mute notification sounds")).toBeVisible();
    // The words can have others between them.
    await search.fill("mute sounds");
    await expect(announcement).toHaveText("1 setting found");
    await search.fill("download folder");
    await expect(shell.getByRole("button", {name: "Change the downloads folder"})).toBeVisible();
    await search.fill("hard reload");
    await expect(shell.getByRole("table", {name: "App shortcuts"})).toBeVisible();
    await search.fill("nothing like this");
    await expect(shell.getByRole("main")).toContainText("nothing like this");
    await expect(announcement).toContainText("nothing like this");

    // The first Escape only ends the search.
    await search.press("Escape");
    await expect(shell.getByRole("heading", {name: "General"})).toBeVisible();
    await search.press("Escape");
    await expect(search).toBeHidden();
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

test("scrolls the shortcuts with the keyboard", async ({app, shell}) => {
    await app.evaluate(({BrowserWindow}) => {
        BrowserWindow.getAllWindows()[0]!.setContentSize(800, 400);
    });
    await expect.poll(async () => shell.evaluate(() => window.innerHeight)).toBe(400);
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("button", {name: "Shortcuts"}).click();
    const list = shell.getByRole("main", {name: "Shortcuts"});
    await shell.getByRole("button", {name: /First.* settings/u}).press("Tab");
    await expect(list).toBeFocused();
    // On macOS, Chromium can ignore the key in the first moments of a page.
    await expect(async () => {
        await list.press("End");
        expect(await list.evaluate(({scrollTop}) => scrollTop)).toBeGreaterThan(0);
    }).toPass();
});

test("opens the settings of the organization", async ({app, shell, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("button", {name: /First.* settings/u}).click();
    await page.waitForURL(`${servers[0]!.url}/#settings`);
    await expect(shell.getByRole("navigation", {name: "App settings"})).toBeHidden();
});

test("shows the organization's settings also from the page to add another one", async ({
    app,
    shell,
    servers,
}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    await shell.getByRole("button", {name: "Add organization"}).click();
    const address = shell.getByLabel("Organization URL");
    await expect(address).toBeVisible();
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("button", {name: /First.* settings/u}).click();
    await page.waitForURL(`${servers[0]!.url}/#settings`);
    await expect(address).toBeHidden();
});

test("disconnects an organization", async ({app, shell}) => {
    const disconnect_button = (name: string): Locator =>
        shell.getByRole("button", {
            name: new RegExp(String.raw`^Disconnect \u{2068}${name}\u{2069}$`, "u"),
        });
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell
        .getByRole("navigation", {name: "App settings"})
        .getByRole("button", {name: "Organizations"})
        .click();
    await expect(shell.getByRole("listitem").locator("bdi")).toHaveText([
        "First",
        "Second",
        "Third",
        "Fourth",
    ]);

    // After Cancel, the focus stays when the organization goes away later.
    const questions = await stand_ins.answer_questions(app, "Cancel");
    await disconnect_button("Fourth").click();
    await expect.poll(questions).toHaveLength(1);
    const search = shell.getByLabel("Search settings");
    await search.focus();
    await stand_ins.answer_questions(app, "Disconnect");
    await shell.evaluate(async () =>
        desktop_app.disconnect_organization({organization_id: "id-of-Fourth"}),
    );
    await expect(disconnect_button("Fourth")).toBeHidden();
    await expect(search).toBeFocused();

    await disconnect_button("First").click();
    await expect(disconnect_button("First")).toBeHidden();
    // The next one takes its place, also for the keyboard.
    await expect(disconnect_button("Second")).toBeFocused();

    // Nothing comes after the last one.
    await disconnect_button("Third").click();
    await expect(disconnect_button("Second")).toBeFocused();

    await disconnect_button("Second").click();
    await expect(
        shell.getByRole("main").getByRole("button", {name: "Add organization"}),
    ).toBeFocused();
});

test("a long translation of the title stays in the sidebar", async ({shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    const sidebar = shell.getByRole("navigation", {name: "App settings"});
    await sidebar.getByText("App settings").evaluate((title) => {
        title.textContent = "Configuración de la aplicación";
    });
    expect(await sidebar.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test("high contrast colors reach the icons and links", async ({shell}) => {
    await shell.emulateMedia({forcedColors: "active"});
    const color_of = async (element: Locator): Promise<string> =>
        element.evaluate((node) => getComputedStyle(node).color);
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    const button = shell.getByRole("navigation").getByRole("button", {name: "Files"});
    expect(await color_of(button.locator("svg"))).toBe(await color_of(button));

    await shell.getByRole("button", {name: "Add organization"}).first().click();
    const link = shell.getByRole("link", {name: "create an organization"});
    const button_like_link = shell.getByRole("button", {name: "Network settings"});
    expect(await color_of(button_like_link)).toBe(await color_of(link));
});

test("soft text and lines are clear if the user asks for more contrast", async ({shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    const title = shell.getByRole("heading", {name: "General"});
    const description = shell.getByText("For the app's own screens.");
    const list = shell.getByRole("combobox").first();
    const color_of = async (
        element: Locator,
        property: "color" | "borderTopColor",
    ): Promise<string> => element.evaluate((node, name) => getComputedStyle(node)[name], property);
    expect(await color_of(description, "color")).not.toBe(await color_of(title, "color"));

    await shell.emulateMedia({contrast: "more"});
    expect(await color_of(description, "color")).toBe(await color_of(title, "color"));
    expect(await color_of(list, "borderTopColor")).toBe(await color_of(title, "color"));
});

test("notices when it cannot save to the folder for downloads", async ({
    app,
    shell,
    user_data_directory,
}) => {
    const directory = path.join(user_data_directory, "downloads");
    await fs.mkdir(directory);
    await stand_ins.answer_file_dialogs(app, directory);
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("button", {name: "Files"}).click();
    await shell.getByRole("button", {name: "Change the downloads folder"}).click();
    await expect(shell.getByText(directory)).toBeVisible();
    // A screen reader says the folder with the button.
    await expect(
        shell.getByRole("button", {name: "Change the downloads folder"}),
    ).toHaveAccessibleDescription(directory);

    const problem = shell.getByText("Zulip can't save to this folder.");
    await expect(problem).toBeHidden();
    // The app may still have its test file in there.
    await fs.rm(directory, {recursive: true, maxRetries: 5});
    await shell.getByRole("button", {name: "Files"}).click();
    await expect(problem).toBeVisible();
    await expect(
        shell.getByRole("button", {name: "Change the downloads folder"}),
    ).toHaveAccessibleDescription(/^Zulip can't save to this folder/);

    // The user cannot choose another folder than the administrator's.
    await stand_ins.show_state(app, shell, {locked_settings: ["download_directory"]});
    await expect(
        shell.getByText(
            "Zulip can't save to this folder, so files are saved to your downloads folder.",
        ),
    ).toBeVisible();
    await stand_ins.show_state(app, shell, {locked_settings: []});

    // The same folder can come back.
    await fs.mkdir(directory);
    await shell.getByRole("button", {name: "Change the downloads folder"}).click();
    await expect(problem).toBeHidden();
});

test("nobody can change what the administrator has set", async ({app, shell}) => {
    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await stand_ins.show_state(app, shell, {
        locked_settings: setting_name_schema.options,
        settings: {...settings, language: "de-AT", proxy_mode: "manual", custom_css_path: "a.css"},
        update: {status: "idle"},
    });
    await expect(shell.getByRole("combobox", {name: "Language", exact: true})).toHaveValue("de-AT");

    const buttons_without_setting = {
        General: [],
        Notifications: [],
        Files: [],
        Network: [],
        Updates: ["Check for updates"],
        Advanced: ["Save logs", "Reset app"],
    };
    const page = shell.getByRole("main");
    for (const [name, buttons] of Object.entries(buttons_without_setting)) {
        await shell.getByRole("button", {name, exact: true}).click();
        await expect(page.getByText("Set by your administrator").first()).toBeVisible();
        await expect(page.locator(":is(input, select, button):enabled")).toHaveText(buttons);
    }
    await shell.getByRole("button", {name: "Network"}).click();
    await expect(page.getByLabel("Proxy rules")).toHaveAccessibleDescription(
        "Set by your administrator",
    );
});
