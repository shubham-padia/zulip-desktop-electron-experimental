import {type ChildProcess, spawn} from "node:child_process";
import {once} from "node:events";
import {createRequire} from "node:module";
import path from "node:path";

import type {FakeZulipServer} from "./lib/fake_zulip_server.ts";
import {REPOSITORY_ROOT, expect, test, test_switches} from "./lib/fixtures.ts";

// The app does nothing with this key.
const KEY = "F9";

// The page can get the focus a few times while the app starts.
const PAGE = `<script>
    let focus_count = 0;
    addEventListener("focus", () => {
        focus_count += 1;
        if (focus_count === 20) {
            fetch("/too-many-focus-events");
        }
    });
    addEventListener("keydown", (event) => fetch("/key/" + event.key + location.pathname));
    fetch("/loaded");
    setInterval(async () => {
        const response = await fetch("/title");
        if (response.headers.has("Content-Disposition")) {
            document.title = await response.text();
        }
    }, 500);
</script>`;

// Presses the key again and again in whichever window has the keyboard.
function start_pressing(): ChildProcess {
    return process.platform === "win32"
        ? spawn(
              "powershell.exe",
              [
                  "-NoProfile",
                  "-ExecutionPolicy",
                  "Bypass",
                  "-File",
                  path.join(import.meta.dirname, "lib/press_f9.ps1"),
              ],
              {stdio: "inherit"},
          )
        : spawn("xdotool", ["key", "--repeat", "1000", "--repeat-delay", "500", KEY], {
              stdio: "inherit",
          });
}

async function end(child: ChildProcess): Promise<void> {
    if (child.exitCode === null && child.signalCode === null) {
        const exit = once(child, "exit");
        child.kill("SIGKILL");
        await exit;
    }
}

test.use({organization_names: ["On screen", "In the background"]});

// Playwright tells every page that it has the focus, and sends keys directly to
// a page.  So this starts the app without Playwright, and presses a real key.
// Its window takes the focus.
test("the keyboard reaches the page that the user sees", async ({
    servers,
    user_data_directory,
    app_errors,
}) => {
    test.skip(process.platform === "darwin", "macOS asks the user before a program may press keys");
    test.setTimeout(240_000);
    app_errors.expect("The page of an organization stopped working (");
    const [server, hidden_server] = [servers[0]!, servers[1]!];
    server.page_html = PAGE;
    hidden_server.page_html = PAGE;
    hidden_server.status = 503;
    const app = spawn(
        String(createRequire(import.meta.url)("electron")),
        [
            "--require",
            path.join(import.meta.dirname, "lib/crash_on_request.ts"),
            ...test_switches(user_data_directory).filter((item) => item !== "--hidden"),
            REPOSITORY_ROOT,
        ],
        {stdio: "inherit"},
    );
    let presses: ChildProcess | undefined;
    async function wait_for_request(to_server: FakeZulipServer, url: string): Promise<void> {
        to_server.user_agents.delete(url);
        await expect
            .poll(() => to_server.user_agents.has(url), {message: url, timeout: 50_000})
            .toBe(true);
    }
    // The page loads again five seconds after a crash.
    async function crash(at_server: FakeZulipServer, title: string): Promise<void> {
        at_server.files.set("/title", title);
        await wait_for_request(at_server, "/title");
        at_server.files.delete("/title");
        await wait_for_request(at_server, "/loaded");
    }
    try {
        // Windows lets no new window come to the front while somebody types.
        await wait_for_request(server, "/loaded");
        presses = start_pressing();
        await wait_for_request(server, `/key/${KEY}/`);
        // A page that loads in the background must not take the keyboard.
        hidden_server.status = 200;
        await wait_for_request(hidden_server, "/loaded");
        await wait_for_request(server, `/key/${KEY}/`);
        // The shell and the page must not take it from each other all the time.
        expect(server.user_agents.has("/too-many-focus-events")).toBe(false);

        await crash(hidden_server, "Crash");
        await wait_for_request(server, `/key/${KEY}/`);

        // Nobody wants to type a password for another program into Zulip.
        await crash(server, "Crash behind another window");
        await wait_for_request(server, `/key/${KEY}/other-window`);
        await crash(hidden_server, "Crash");
        await wait_for_request(server, `/key/${KEY}/other-window`);
    } finally {
        if (presses !== undefined) {
            await end(presses);
        }
        await end(app);
    }
});
