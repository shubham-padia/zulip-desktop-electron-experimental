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

test.describe("when a hidden window comes back", () => {
    test.use({extra_switches: ["--ozone-platform=wayland"]});

    // Only GNOME forgets the size, so this checks that the app sets it again.
    test("the app repeats its size", async ({app, shell}) => {
        await expect(shell.getByRole("main")).toBeAttached();
        const {size, new_sizes} = await app.evaluate(({BrowserWindow}) => {
            const window = BrowserWindow.getAllWindows()[0]!;
            window.show();
            window.hide();
            const sizes: number[][] = [];
            const set_size = window.setSize.bind(window);
            window.setSize = (width, height) => {
                sizes.push([width, height]);
                set_size(width, height);
            };
            window.show();
            return {size: window.getSize(), new_sizes: sizes};
        });
        expect(new_sizes.length).toBeGreaterThan(1);
        expect(new_sizes[0]).not.toEqual(size);
        expect(new_sizes.at(-1)).toEqual(size);
    });
});

async function has_line_with(stream: NodeJS.ReadableStream, text: string): Promise<boolean> {
    for await (const line of readline.createInterface(stream)) {
        if (line.includes(text)) {
            return true;
        }
    }
    return false;
}
