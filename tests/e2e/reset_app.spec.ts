import {spawn} from "node:child_process";
import {once} from "node:events";
import fs from "node:fs/promises";
import {createRequire} from "node:module";
import path from "node:path";

import type {ElectronApplication} from "@playwright/test";

import {
    REPOSITORY_ROOT,
    test as base,
    expect,
    make_read_only,
    test_switches,
} from "./lib/fixtures.ts";
import * as stand_ins from "./lib/stand_ins.ts";

const test = base.extend<{is_reset_requested: boolean}>({
    is_reset_requested: [false, {option: true}],
    async user_data_directory({user_data_directory, is_reset_requested}, use) {
        if (is_reset_requested) {
            await fs.writeFile(path.join(user_data_directory, "reset-requested"), "");
        }
        await use(user_data_directory);
    },
});

test.use({organization_names: ["Example"]});

// A second copy of the app would outlive the test.
async function record_restart(app: ElectronApplication): Promise<() => Promise<string[]>> {
    const calls = await app.evaluateHandle(({app}) => {
        const names: string[] = [];
        app.relaunch = (options) => {
            const is_hidden = options?.args?.includes("--hidden");
            names.push(is_hidden ? "relaunch without a window" : "relaunch");
        };
        app.quit = () => {
            names.push("quit");
        };
        return names;
    });
    return async () => calls.jsonValue();
}

test.describe("with a setting that a reset has to turn off", () => {
    test.use({saved_settings: {start_at_login: true}});

    test("asks the next start to delete everything, even if it cannot save settings", async ({
        app,
        shell,
        user_data_directory,
    }) => {
        const calls = await record_restart(app);
        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        await shell.getByRole("button", {name: "Advanced"}).click();
        const reset_button = shell.getByRole("button", {name: "Reset app"});
        const refused_questions = await stand_ins.answer_questions(app, "Cancel");
        await reset_button.click();
        await expect.poll(refused_questions).toEqual(["Reset the app?"]);
        expect(await fs.readdir(user_data_directory)).not.toContain("reset-requested");

        await stand_ins.answer_questions(app, "Reset app");
        const state_directory = path.join(user_data_directory, "state");
        await make_read_only(shell, state_directory);
        try {
            await reset_button.click();
            await expect.poll(calls).toEqual(["relaunch", "quit"]);
        } finally {
            await fs.chmod(state_directory, 0o700);
        }
        expect(await fs.readdir(user_data_directory)).toContain("reset-requested");
    });
});

test("says so when it cannot start a reset", async ({
    app,
    shell,
    user_data_directory,
    app_errors,
}) => {
    test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
    app_errors.expect("Could not save a change.");
    const calls = await record_restart(app);
    await stand_ins.answer_questions(app, "Reset app");
    await make_read_only(shell, user_data_directory);
    try {
        await shell.evaluate(async () => desktop_app.reset_app());
        const {save_failure} = await shell.evaluate(async () => desktop_app.get_state());
        // On macOS, the temporary folder is behind a link, which the app resolves.
        const folder = await fs.realpath(user_data_directory);
        expect(save_failure).toEqual({reason: "not_allowed", folder});
        expect(await calls()).toEqual([]);

        // The user may have changed their mind since the first question.
        const questions = await stand_ins.answer_questions(app, "Cancel");
        await shell.getByRole("button", {name: "Try again"}).click();
        await expect.poll(questions).toEqual(["Reset the app?"]);
        expect(await calls()).toEqual([]);
    } finally {
        await fs.chmod(user_data_directory, 0o700);
    }
});

test.describe("after a reset", () => {
    test.use({is_reset_requested: true});

    test("the app starts without organizations", async ({shell, user_data_directory}) => {
        const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
        expect(organizations).toEqual([]);
        expect(await fs.readdir(user_data_directory)).not.toContain("reset-requested");
    });

    test.describe("that could not delete a file", () => {
        test.use({
            async user_data_directory({user_data_directory}, use) {
                const locked_directory = path.join(user_data_directory, "locked");
                await fs.mkdir(locked_directory);
                await fs.writeFile(path.join(locked_directory, "Cookies"), "");
                await fs.chmod(locked_directory, 0o500);
                await use(user_data_directory);
                await fs.chmod(locked_directory, 0o700);
            },
        });

        test("the app says so", async ({shell, user_data_directory, app_errors}) => {
            test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
            app_errors.expect("Could not delete everything during a reset.");
            const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
            expect(organizations).toEqual([]);
            const log_path = path.join(user_data_directory, "state/logs/zulip.log");
            await expect
                .poll(async () => fs.readFile(log_path, "utf8"))
                .toMatch(/Could not delete everything during a reset.*locked/s);
        });
    });
});

test.describe("before a reset that cannot read the folder", () => {
    test.use({is_reset_requested: true});

    test("the app quits, so that the user can try again", async ({user_data_directory}) => {
        test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
        const electron_path = String(createRequire(import.meta.url)("electron"));
        await fs.chmod(user_data_directory, 0o300);
        try {
            // Playwright expects that the app keeps running.
            const app = spawn(
                electron_path,
                [...test_switches(user_data_directory), REPOSITORY_ROOT],
                {
                    stdio: "ignore",
                    timeout: 20_000,
                    killSignal: "SIGKILL",
                },
            );
            await once(app, "exit");
            expect(app.exitCode).toBe(1);
        } finally {
            await fs.chmod(user_data_directory, 0o700);
        }
    });
});
