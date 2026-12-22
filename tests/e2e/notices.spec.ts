import fs from "node:fs/promises";
import path from "node:path";

import {FakeZulipServer} from "./lib/fake_zulip_server.ts";
import {expect, test} from "./lib/fixtures.ts";

test.use({organization_names: ["Example"]});

test("says when a change cannot be saved", async ({shell, user_data_directory}) => {
    test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
    const state_directory = path.join(user_data_directory, "state");
    const notice = shell.getByRole("alert");
    const quiet_button = shell.getByRole("button", {name: "Do not disturb"});
    await fs.chmod(state_directory, 0o500);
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
}) => {
    test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
    const state_directory = path.join(user_data_directory, "state");
    await fs.chmod(state_directory, 0o500);
    try {
        await shell.getByRole("button", {name: "Do not disturb"}).click();
        await expect(shell.getByRole("alert")).toContainText("isn't allowed to write to");
    } finally {
        await fs.chmod(state_directory, 0o700);
    }
    const server = new FakeZulipServer("New");
    await server.start();
    await shell.evaluate(async (url) => {
        await desktop_app.find_organization({address: url});
        await desktop_app.add_organization({url});
    }, server.url);
    await expect(shell.getByRole("button", {name: "New"})).toBeVisible();
    await expect(shell.getByRole("alert")).toBeHidden();
    await server.stop();
});
