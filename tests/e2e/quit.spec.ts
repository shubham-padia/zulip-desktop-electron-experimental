import {execFile} from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {promisify} from "node:util";

import type {ElectronApplication, Page} from "@playwright/test";

import type {FakeZulipServer} from "./lib/fake_zulip_server.ts";
import {expect, start_app, stop_app, test, test_switches} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import {PAGE_WITH_DRAFT} from "./lib/page_with_draft.ts";

const HANGING_PAGE = `
    <textarea></textarea>
    <script>
        addEventListener("beforeunload", () => {
            for (;;);
        });
    </script>`;

test.use({organization_names: ["First", "Second"], server_hostnames: ["first.localhost"]});

// On a busy computer, Chromium can need more than a minute to end after the app
// has done its part.  The same happens to an app that only opens a page.
// Windows can also need half a minute to start the script below.
test.describe.configure({timeout: 180_000});

type ElectronModule = typeof Electron.CrossProcessExports;

async function end_windows_session(app: ElectronApplication): Promise<void> {
    if (process.platform === "win32") {
        const process_id = await app.evaluate(() => process.pid);
        const script = path.join(import.meta.dirname, "lib/end_windows_session.ps1");
        await promisify(execFile)("powershell.exe", [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            script,
            String(process_id),
        ]);
        return;
    }
    // Do what Electron does when it gets these messages.  The app cannot answer
    // the test then.
    const answer = app.evaluate(({BrowserWindow}) => {
        BrowserWindow.getAllWindows()[0]!.emit("session-end", {reasons: ["shutdown"]});
        process.kill(process.pid, "SIGKILL");
    });
    await expect(answer).rejects.toThrow();
}

// Returns once the app has quit.
async function quit(
    app: ElectronApplication,
    way_out: ((electron: ElectronModule) => void) | "SIGTERM" | "session-end",
): Promise<void> {
    const closed = app.waitForEvent("close", {timeout: 0});
    if (way_out === "session-end") {
        await end_windows_session(app);
    } else if (way_out === "SIGTERM") {
        app.process().kill(way_out);
    } else {
        await app.evaluate(way_out);
    }
    await closed;
}

async function open_page(app: ElectronApplication, origin: string): Promise<Page> {
    const page = await page_helpers.wait_for_page(app, origin);
    await expect(page.getByRole("textbox")).toBeVisible();
    return page;
}

function quit_app({app}: ElectronModule): void {
    app.quit();
}

function close_window({BrowserWindow}: ElectronModule): void {
    BrowserWindow.getAllWindows()[0]!.close();
}

const ways_out = [
    {name: "ending the session on Windows", way_out: "session-end" as const},
    {name: "quitting the app", way_out: quit_app},
    {name: "closing the window", way_out: close_window},
    // Linux asks every program to end like this before it shuts down.  Windows
    // has no such signal.
    ...(process.platform === "win32"
        ? []
        : [{name: "ending the session", way_out: "SIGTERM" as const}]),
];

for (const {name, way_out} of ways_out) {
    test.describe(name, () => {
        test.use({saved_settings: {quit_on_close: true}});

        test("keeps what the user has typed in every organization", async ({
            servers,
            app,
            user_data_directory,
        }) => {
            test.slow(
                way_out === "session-end" && process.platform === "win32",
                "it starts PowerShell",
            );
            for (const server of servers) {
                server.page_html = PAGE_WITH_DRAFT;
            }
            for (const {url} of servers) {
                const page = await page_helpers.wait_for_page(app, url);
                await page.reload();
                await page.getByRole("textbox").fill(`A draft for ${url}`);
            }
            await quit(app, way_out);

            const new_app = await start_app(test_switches(user_data_directory));
            try {
                for (const {url} of servers) {
                    const page = await open_page(new_app, url);
                    await expect(page.getByRole("textbox")).toHaveValue(`A draft for ${url}`);
                }
            } finally {
                await stop_app(new_app);
            }
        });
    });
}

async function open_hanging_page(app: ElectronApplication, server: FakeZulipServer): Promise<void> {
    const page = await page_helpers.wait_for_page(app, server.url);
    await expect(page.getByText("Zulip web app")).toBeAttached();
    server.page_html = HANGING_PAGE;
    await page.reload();
    await expect(page.getByRole("textbox")).toBeVisible();
}

test("a page that hangs cannot stop the app from quitting", async ({servers, app}) => {
    await open_hanging_page(app, servers[0]!);
    await quit(app, quit_app);
});

test("closing the window while the app quits does not stop it", async ({servers, app}) => {
    await open_hanging_page(app, servers[0]!);
    await quit(app, ({app: electron_app, BrowserWindow}) => {
        const window = BrowserWindow.getAllWindows()[0]!;
        electron_app.quit();
        window.close();
        window.close();
    });
});

test.describe("with a window that quits the app", () => {
    test.use({saved_settings: {quit_on_close: true}});

    test("closing it twice still quits", async ({servers, app}) => {
        await open_hanging_page(app, servers[0]!);
        await quit(app, ({BrowserWindow}) => {
            const window = BrowserWindow.getAllWindows()[0]!;
            window.close();
            window.close();
        });
    });
});

test("goes on as before if something stops the app from quitting", async ({servers, app}) => {
    await page_helpers.wait_for_page(app, servers[0]!.url);
    await app.evaluate(async ({app: electron_app, BrowserWindow}) => {
        const window = BrowserWindow.getAllWindows()[0]!;
        const stopped = new Promise<void>((resolve) => {
            // The app itself also listens to this, and keeps the window until
            // the pages have closed.
            window.on("close", function stop(event) {
                if (!event.defaultPrevented) {
                    window.off("close", stop);
                    event.preventDefault();
                    resolve();
                }
            });
        });
        electron_app.quit();
        await stopped;
        // The user opens the window again.
        window.emit("show");
    });
    await page_helpers.wait_for_page(app, servers[0]!.url);

    const is_window_kept = await app.evaluate(({BrowserWindow}) => {
        const window = BrowserWindow.getAllWindows()[0]!;
        window.close();
        return !window.isDestroyed();
    });
    expect(is_window_kept).toBe(true);
    await quit(app, quit_app);
});

test("saves an answer that arrives after the window is gone", async ({
    app,
    servers,
    user_data_directory,
}) => {
    const server = servers[0]!;
    const page = await page_helpers.wait_for_page(app, server.url);
    const {promise: gate, resolve: open_gate} = Promise.withResolvers<undefined>();
    server.settings_gate = gate;
    server.zulip_version = "12.34";
    server.user_agents.clear();
    await page.reload();
    await expect.poll(() => server.user_agents.has("/api/v1/server_settings")).toBe(true);

    await app.evaluate(({app: electron_app}) => {
        electron_app.on("will-quit", (event) => {
            event.preventDefault();
        });
        electron_app.quit();
    });
    await expect
        .poll(async () => app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().length))
        .toBe(0);
    open_gate(undefined);
    await expect
        .poll(async () =>
            fs.readFile(path.join(user_data_directory, "state/organizations.json"), "utf8"),
        )
        .toContain("12.34");
});

test("keeps the zoom of each organization after a restart", async ({
    app,
    servers,
    user_data_directory,
}) => {
    const urls = servers.map(({url}) => url);
    const zoom_levels = async (running_app: ElectronApplication): Promise<number[]> =>
        Promise.all(
            urls.map(async (url) => {
                const web_contents = await page_helpers.get_web_contents(running_app, url);
                return web_contents.evaluate((contents) => contents.getZoomLevel());
            }),
        );
    await Promise.all(urls.map(async (url) => page_helpers.wait_for_page(app, url)));
    const web_contents = await page_helpers.get_web_contents(app, urls[0]!);
    await web_contents.evaluate((contents) => {
        contents.setZoomLevel(1.5);
    });
    await quit(app, quit_app);

    const new_app = await start_app(test_switches(user_data_directory));
    try {
        await Promise.all(urls.map(async (url) => page_helpers.wait_for_page(new_app, url)));
        await expect.poll(async () => zoom_levels(new_app)).toEqual([1.5, 0]);
    } finally {
        await stop_app(new_app);
    }
});

test("the user is still logged in after a restart, where they were", async ({
    app,
    shell,
    start_server,
    user_data_directory,
}) => {
    const server = await start_server("Example");
    await shell.getByRole("button", {name: "Add organization"}).click();
    await shell.getByLabel("Organization URL").fill(server.url);
    await shell.getByRole("button", {name: "Connect"}).click();
    const page = await page_helpers.wait_for_page(app, server.url);
    await page.evaluate(async () =>
        cookieStore.set({name: "login", value: "secret", expires: Date.now() + 86_400_000}),
    );
    await quit(app, quit_app);

    const new_app = await start_app(test_switches(user_data_directory));
    try {
        const new_shell = await page_helpers.wait_for_page(new_app, "app://shell");
        await expect(new_shell.getByRole("button", {name: "Example"})).toHaveAttribute(
            "aria-current",
            "page",
        );
        const new_page = await page_helpers.wait_for_page(new_app, server.url);
        expect(await new_page.evaluate(() => document.cookie)).toBe("login=secret");
    } finally {
        await stop_app(new_app);
    }
});
