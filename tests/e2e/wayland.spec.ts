import {spawn} from "node:child_process";
import {once} from "node:events";
import {createRequire} from "node:module";
import readline from "node:readline";

import {REPOSITORY_ROOT, expect, test, test_switches} from "./lib/fixtures.ts";

// Playwright makes Chromium draw a hidden window, which hides the bug that this
// looks for.  So the app runs without it, and prints what it asks of the screen.
test("the app shows its window", async ({user_data_directory}) => {
    const app = spawn(
        String(createRequire(import.meta.url)("electron")),
        [
            ...test_switches(user_data_directory).filter((item) => item !== "--hidden"),
            "--ozone-platform=wayland",
            REPOSITORY_ROOT,
        ],
        {stdio: ["ignore", "ignore", "pipe"], env: {...process.env, WAYLAND_DEBUG: "client"}},
    );
    const exited = once(app, "exit");
    try {
        // This is how a program shows a window.
        expect(await has_line_with(app.stderr, "get_toplevel")).toBe(true);
    } finally {
        app.kill("SIGKILL");
        await exited;
    }
});

async function has_line_with(stream: NodeJS.ReadableStream, text: string): Promise<boolean> {
    for await (const line of readline.createInterface(stream)) {
        if (line.includes(text)) {
            return true;
        }
    }
    return false;
}
