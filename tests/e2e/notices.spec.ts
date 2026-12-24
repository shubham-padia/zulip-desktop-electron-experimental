import fs from "node:fs/promises";
import path from "node:path";

import {expect, make_read_only, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["Example"]});

test("says when a change cannot be saved", async ({shell, user_data_directory, app_errors}) => {
    test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
    app_errors.expect("Could not save a change.");
    const state_directory = path.join(user_data_directory, "state");
    const notice = shell.getByRole("alert");
    const quiet_button = shell.getByRole("button", {name: "Do not disturb"});
    await make_read_only(shell, state_directory);
    try {
        await quiet_button.click();
        await expect(notice).toContainText("isn't allowed to write to");
        await expect(quiet_button).toHaveAttribute("aria-pressed", "false");
    } finally {
        await fs.chmod(state_directory, 0o700);
    }
    await notice.getByRole("button", {name: "Try again"}).click();
    await expect(notice).toBeHidden();
    await expect(quiet_button).toHaveAttribute("aria-pressed", "true");
});

test("a new organization ends the notice about an earlier problem", async ({
    shell,
    user_data_directory,
    start_server,
    app_errors,
}) => {
    test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
    app_errors.expect("Could not save a change.");
    const state_directory = path.join(user_data_directory, "state");
    await make_read_only(shell, state_directory);
    try {
        await shell.getByRole("button", {name: "Do not disturb"}).click();
        await expect(shell.getByRole("alert")).toContainText("isn't allowed to write to");
    } finally {
        await fs.chmod(state_directory, 0o700);
    }
    const server = await start_server("New");
    await page_helpers.add_organization(shell, server.url);
    await expect(shell.getByRole("button", {name: "New"})).toBeVisible();
    await expect(shell.getByRole("alert")).toBeHidden();
});

test("warns about an old server", async ({app, shell, servers}) => {
    const [server] = servers;
    server!.zulip_version = "3.4";
    server!.feature_level = 30;
    const page = await page_helpers.wait_for_page(app, server!.url);
    await page.reload();
    const notice = shell.locator(".notice");
    await expect(notice).toContainText("outdated Zulip Server version 3.4");
    await expect(shell.locator(".pane > [aria-live]").nth(1)).toContainText("outdated");
    await notice.getByRole("button", {name: "Close"}).click();
    await expect(notice).toBeHidden();
});

test("says how to leave the full screen, also in the settings", async ({app, shell, servers}) => {
    const [server] = servers;
    server!.zulip_version = "3.4";
    server!.feature_level = 30;
    const page = await page_helpers.wait_for_page(app, server!.url);
    await page.reload();
    const notice = shell.locator(".notice");
    await expect(notice).toContainText("outdated");
    // A real full screen would cover the screen of whoever runs the tests.
    const set_full_screen = async (is_full_screen: boolean): Promise<void> =>
        stand_ins.show_state(app, shell, {is_full_screen});
    await stand_ins.show_state(app, shell, {
        is_full_screen: true,
        save_failure: {reason: "failed"},
    });
    await expect(shell.getByRole("alert")).toBeVisible();
    await expect(notice).toHaveCount(1);
    await set_full_screen(true);
    await expect(notice).toContainText("to exit full screen.");
    // It goes away by itself.
    await expect(notice).toContainText("outdated");

    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await expect(notice).toBeHidden();
    await set_full_screen(false);
    await set_full_screen(true);
    await notice.getByRole("button", {name: "Close"}).click();
    await expect(notice).toBeHidden();
    // The keyboard goes on from the page.
    await expect(shell.getByRole("main")).toBeFocused();
});

test("says how to leave the full screen after a video", async ({app, servers, shell}) => {
    const notice = shell.locator(".notice");
    await page_helpers.stop_clock(app, shell, servers);
    await stand_ins.show_state(app, shell, {is_full_screen: true, is_page_full_screen: true});
    // The window stays in full screen if the user goes to another organization.
    await stand_ins.show_state(app, shell, {is_full_screen: true, is_page_full_screen: false});
    // At the end of most videos, the window leaves the full screen a moment later.
    await shell.clock.runFor(500);
    await expect(notice).toBeHidden();
    await shell.clock.runFor(1000);
    await expect(notice).toContainText("to exit full screen.");
});

test("a video brings back no notice about a full screen that the user chose", async ({
    app,
    servers,
    shell,
}) => {
    const notice = shell.locator(".notice");
    await page_helpers.stop_clock(app, shell, servers);
    await stand_ins.show_state(app, shell, {is_full_screen: true, is_page_full_screen: false});
    await expect(notice).toContainText("to exit full screen.");
    await stand_ins.show_state(app, shell, {is_full_screen: true, is_page_full_screen: true});
    await expect(notice).toBeHidden();
    // The other notice shows that the video has ended for the shell.
    await stand_ins.show_state(app, shell, {
        is_full_screen: true,
        is_page_full_screen: false,
        save_failure: {reason: "failed"},
    });
    await expect(shell.getByRole("alert")).toBeVisible();
    // A notice would wait, because the window could still leave the full screen.
    await shell.clock.runFor(1500);
    await stand_ins.show_state(app, shell, {is_full_screen: true, is_page_full_screen: false});
    await expect(notice).toBeHidden();

    await stand_ins.show_state(app, shell, {is_full_screen: false, is_page_full_screen: false});
    await stand_ins.show_state(app, shell, {is_full_screen: true, is_page_full_screen: false});
    await expect(notice).toContainText("to exit full screen.");
});
