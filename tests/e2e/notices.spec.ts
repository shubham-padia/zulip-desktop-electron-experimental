import fs from "node:fs/promises";
import path from "node:path";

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
