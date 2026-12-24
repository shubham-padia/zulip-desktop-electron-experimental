import fs from "node:fs/promises";
import path from "node:path";

import {unpack_zip} from "../lib/unpack_zip.ts";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";

test("logs problems of the shell", async ({shell, user_data_directory, app_errors}) => {
    app_errors.expect("The test failed on purpose.");
    await shell.evaluate(() => {
        console.error("The test failed on purpose.");
    });
    const file_path = path.join(user_data_directory, "state/logs/zulip.log");
    await expect
        .poll(async () => fs.readFile(file_path, "utf8"))
        .toMatch(/LOG Starting Zulip [^]*ERROR The shell reported .*The test failed on purpose\./);
});

test.describe("with an organization", () => {
    test.use({organization_names: ["Example"]});

    test("never logs the messages of its page", async ({
        app,
        servers,
        shell,
        user_data_directory,
        app_errors,
    }) => {
        app_errors.expect("The end");
        const page = await page_helpers.wait_for_page(app, servers[0]!.url);
        await page.evaluate(() => {
            console.error("private content");
        });
        // The page of the organization was first, so its message would be here.
        await shell.evaluate(() => {
            console.error("The end");
        });
        const file_path = path.join(user_data_directory, "state/logs/zulip.log");
        await expect.poll(async () => fs.readFile(file_path, "utf8")).toContain("The end");
        expect(await fs.readFile(file_path, "utf8")).not.toContain("private content");
    });
});

test.describe("with a proxy", () => {
    test.use({
        saved_settings: {
            proxy_rules: "http://secret-host",
            proxy_pac_url: "http://secret-host/proxy.pac",
            proxy_bypass_rules: "secret-host",
        },
    });

    test("saves the logs in the download folder", async ({app, shell, user_data_directory}) => {
        const download_directory = path.join(user_data_directory, "downloads");
        await fs.mkdir(download_directory);
        const revealed_files = await app.evaluateHandle(({shell}) => {
            const file_paths: string[] = [];
            shell.showItemInFolder = (file_path) => {
                file_paths.push(file_path);
            };
            return file_paths;
        });
        await shell.evaluate(
            async (directory) => desktop_app.update_settings({download_directory: directory}),
            download_directory,
        );
        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        await shell.getByRole("button", {name: "Advanced"}).click();
        await shell.getByRole("button", {name: "Save logs"}).click();
        await expect(shell.getByRole("status")).toHaveText("Saved to your downloads folder.");
        // The message does not come back later.
        await shell.getByRole("button", {name: "General"}).click();
        await shell.getByRole("button", {name: "Advanced"}).click();
        await expect(shell.getByRole("status")).toBeEmpty();
        await fs.rm(download_directory, {recursive: true});
        await fs.mkdir(download_directory);
        await shell.getByRole("button", {name: "Save logs"}).click();
        await expect(shell.getByRole("status")).toHaveText("Saved to your downloads folder.");
        const [file_name] = await fs.readdir(download_directory);
        expect(file_name).toMatch(/^Zulip-logs-\d{4}-\d{2}-\d{2}\.zip$/);
        const zip_path = path.join(download_directory, file_name!);
        await shell.getByRole("button", {name: "Show in folder"}).click();
        await expect.poll(async () => revealed_files.jsonValue()).toEqual([zip_path]);

        const output_directory = path.join(user_data_directory, "unpacked");
        await fs.mkdir(output_directory);
        unpack_zip(zip_path, output_directory);
        const names = await fs.readdir(output_directory);
        expect(names.toSorted((a, b) => a.localeCompare(b))).toEqual([
            "about.txt",
            "settings.json",
            "zulip.log",
        ]);
        const settings = await fs.readFile(path.join(output_directory, "settings.json"), "utf8");
        expect(settings).toContain("download_directory");
        expect(settings).not.toContain("secret-host");
    });

    test("makes the downloads folder of the system when it is missing", async ({
        app,
        shell,
        user_data_directory,
    }) => {
        const system_directory = path.join(user_data_directory, "missing/downloads");
        await app.evaluate(({app, shell}, directory) => {
            app.setPath("downloads", directory);
            shell.showItemInFolder = () => undefined;
        }, system_directory);
        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        await shell.getByRole("button", {name: "Advanced"}).click();
        await shell.getByRole("button", {name: "Save logs"}).click();
        await expect(shell.getByRole("status")).toHaveText("Saved to your downloads folder.");
        expect(await fs.readdir(system_directory)).toHaveLength(1);
    });

    test("says when the logs cannot be saved", async ({shell, user_data_directory}) => {
        const download_directory = path.join(user_data_directory, "downloads");
        await fs.mkdir(download_directory);
        await shell.evaluate(
            async (directory) => desktop_app.update_settings({download_directory: directory}),
            download_directory,
        );
        // The app cannot read its logs from a file.
        const logs_directory = path.join(user_data_directory, "state/logs");
        await fs.rm(logs_directory, {recursive: true});
        await fs.writeFile(logs_directory, "");
        await shell.getByRole("button", {name: "Settings", exact: true}).click();
        await shell.getByRole("button", {name: "Advanced"}).click();
        await shell.getByRole("button", {name: "Save logs"}).click();
        await expect(shell.getByRole("status")).toContainText("Couldn't save the logs.");
        expect(await fs.readdir(download_directory)).toEqual([]);
    });
});
