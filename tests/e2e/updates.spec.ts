import type {ElectronApplication} from "@playwright/test";

import type {ShellRequestName} from "../../src/shared/shell_ipc.ts";
import type {UpdateStatus} from "../../src/shared/update.ts";

import {expect, test} from "./lib/fixtures.ts";
import * as stand_ins from "./lib/stand_ins.ts";

// A build from source has no updates, so the tests tell the shell about them.

// Collects the requests about updates, instead of answering them.
async function record_update_requests(app: ElectronApplication): Promise<() => Promise<string[]>> {
    const names: ShellRequestName[] = ["download_update", "install_update"];
    const requests = await app.evaluateHandle(({BrowserWindow}, recorded_names) => {
        const new_requests: string[] = [];
        const {ipc} = BrowserWindow.getAllWindows()[0]!.webContents;
        for (const name of recorded_names) {
            ipc.removeHandler(`shell-request:${name}`);
            ipc.handle(`shell-request:${name}`, () => {
                new_requests.push(name);
            });
        }
        return new_requests;
    }, names);
    return async () => requests.jsonValue();
}

test("the settings show what happens with an update", async ({app, shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("button", {name: "Updates"}).click();
    await stand_ins.show_state(app, shell, {update: {status: "idle"}});

    const result = shell.getByRole("status");
    const check_button = shell.getByRole("button", {name: "Check for updates"});
    const download_link = shell.getByRole("link", {name: "Download Zulip from zulip.com"});
    await expect(result).toBeEmpty();
    await check_button.focus();
    await stand_ins.show_state(app, shell, {update: {status: "checking"}});
    await expect(check_button).toBeDisabled();
    await expect(check_button).toBeFocused();
    await stand_ins.show_state(app, shell, {update: {status: "failed", is_offline: true}});
    await expect(result).toHaveText(
        "Couldn't check for updates. Check your internet connection, then try again.",
    );
    await stand_ins.show_state(app, shell, {update: {status: "failed", is_offline: false}});
    await expect(result).toHaveText("Couldn't check for updates.");
    await expect(download_link).toBeVisible();
    await expect(check_button).toBeEnabled();

    const requests = await record_update_requests(app);
    await stand_ins.show_state(app, shell, {update: {status: "install_failed", version: "6.0.1"}});
    await expect(result).toHaveText("Couldn't install Zulip 6.0.1.");
    await stand_ins.show_state(app, shell, {
        update: {status: "download_failed", version: "6.0.1", is_offline: true},
    });
    await expect(result).toHaveText(
        "Couldn't download Zulip 6.0.1. Check your internet connection, then try again.",
    );
    await stand_ins.show_state(app, shell, {
        update: {status: "download_failed", version: "6.0.1", is_offline: false},
    });
    await expect(result).toHaveText("Couldn't download Zulip 6.0.1.");
    await shell.getByRole("button", {name: "Try again"}).click();
    await expect.poll(requests).toEqual(["download_update"]);

    await stand_ins.show_state(app, shell, {
        update: {status: "ready", version: "6.0.1", is_disk_full: false},
    });
    await expect(result).toHaveText("Zulip 6.0.1 is ready to install.");
    await stand_ins.show_state(app, shell, {
        update: {status: "ready", version: "6.0.1", is_disk_full: true},
    });
    await expect(result).toHaveText(
        "Couldn't install Zulip 6.0.1. There isn't enough space on your disk. Make room, then try again.",
    );
    await expect(download_link).toBeHidden();
    await shell.getByRole("button", {name: "Install and relaunch"}).click();
    await expect.poll(requests).toEqual(["download_update", "install_update"]);
});

test("a new version waits when the app does not install it by itself", async ({app, shell}) => {
    const update: UpdateStatus = {status: "available", version: "6.0.1"};
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await stand_ins.show_state(app, shell, {update, updated_by_package_manager: true});
    await shell.getByRole("button", {name: "Updates"}).click();
    const download_button = shell.getByRole("button", {name: "Download"});
    await expect(shell.getByRole("status")).toHaveText(
        "Zulip 6.0.1 is available. Update it with your package manager.",
    );
    await expect(shell.getByLabel("Tell me about new versions")).toBeVisible();
    await expect(download_button).toBeHidden();

    const requests = await record_update_requests(app);
    await stand_ins.show_state(app, shell, {update});
    await expect(shell.getByRole("status")).toHaveText("Zulip 6.0.1 is available.");
    await download_button.click();
    await expect.poll(requests).toEqual(["download_update"]);
});

test("beta versions need the setting for updates", async ({app, shell}) => {
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await stand_ins.show_state(app, shell, {update: {status: "idle"}});
    await shell.getByRole("button", {name: "Updates"}).click();
    const beta_checkbox = shell.getByLabel("Get beta versions");
    await beta_checkbox.click();
    await shell.getByLabel("Install updates automatically").click();
    await expect
        .poll(async () => shell.evaluate(async () => (await desktop_app.get_state()).settings))
        .toMatchObject({auto_update: false, beta_updates: false});
    await expect(beta_checkbox).toBeDisabled();

    // The administrator can set one without the other.
    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    await stand_ins.show_state(app, shell, {
        update: {status: "idle"},
        settings: {...settings, beta_updates: true},
        locked_settings: ["beta_updates"],
    });
    await expect(shell.getByText("Set by your administrator")).toBeVisible();
    await expect(beta_checkbox).not.toBeChecked();

    // A copy that somebody built from the source only shows its version.
    await stand_ins.show_state(app, shell, {update: {status: "unavailable"}});
    await expect(beta_checkbox).toBeHidden();
    await expect(shell.getByRole("main")).toHaveText(/^\s*Zulip [\d.]+\s*$/);
});

test("the window does not stay open when an update is installed", async ({app, shell}) => {
    await expect(shell.getByRole("main")).toBeAttached();
    await app.evaluate(
        async ({app: electron_app, BrowserWindow, autoUpdater}) =>
            new Promise<void>((resolve) => {
                electron_app.on("will-quit", (event) => {
                    // Stay, so that the test can get this answer.
                    event.preventDefault();
                    resolve();
                });
                autoUpdater.emit("before-quit-for-update");
                BrowserWindow.getAllWindows()[0]!.close();
            }),
    );
});
