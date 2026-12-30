import {spawn} from "node:child_process";
import {once} from "node:events";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

import {chromium} from "@playwright/test";

import package_json from "../../package.json" with {type: "json"};

import {expect, test, test_switches} from "./lib/fixtures.ts";

// Checks what "node --run package" makes. The other tests cannot run it,
// because the package does not let a debugger into the main process.

const OUTPUT_DIRECTORY = path.join(import.meta.dirname, "../../dist");
const EXECUTABLES = [
    "mac/Zulip Electron.app/Contents/MacOS/Zulip Electron",
    "mac-arm64/Zulip Electron.app/Contents/MacOS/Zulip Electron",
    "linux-unpacked/zulip-electron",
    "linux-arm64-unpacked/zulip-electron",
    "win-unpacked/Zulip Electron.exe",
    "win-arm64-unpacked/Zulip Electron.exe",
];

function find_executable(): string {
    const executable = EXECUTABLES.map((name) => path.join(OUTPUT_DIRECTORY, name)).find(
        (file_path) => fs.existsSync(file_path),
    );
    if (executable === undefined) {
        throw new Error('Run "node --run package" first.');
    }
    return executable;
}

// The other tests start the app from its source, which never looks for updates.
test.use({organization_names: ["Example"], saved_settings: {auto_update: false}});

test("the package starts and identifies itself", async ({user_data_directory, servers}) => {
    const app = spawn(
        find_executable(),
        [...test_switches(user_data_directory), "--remote-debugging-port=0"],
        {stdio: ["ignore", "ignore", "pipe"]},
    );
    const exited = once(app, "exit");
    try {
        let debugging_url: string | undefined;
        for await (const line of readline.createInterface(app.stderr)) {
            debugging_url = /DevTools listening on (\S+)/.exec(line)?.[1];
            if (debugging_url !== undefined) {
                break;
            }
        }
        app.stderr.resume();
        const browser = await chromium.connectOverCDP(debugging_url!);
        await expect
            .poll(() => servers[0]!.user_agents.get("/"))
            .toContain(`ZulipElectron/${package_json.version} `);
        const urls = browser.contexts().flatMap((context) => context.pages().map((p) => p.url()));
        expect(urls).toContain("app://shell/index.html");
    } finally {
        app.kill("SIGKILL");
        await exited;
    }
});
