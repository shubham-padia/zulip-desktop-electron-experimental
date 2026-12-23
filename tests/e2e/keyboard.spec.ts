import {type ChildProcess, spawn} from "node:child_process";
import {once} from "node:events";
import {createRequire} from "node:module";
import path from "node:path";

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
    addEventListener("keydown", (event) => fetch("/key/" + event.key));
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

test.use({organization_names: ["Example"]});

// Playwright tells every page that it has the focus, and sends keys directly to
// a page.  So this starts the app without Playwright, and presses a real key.
// Its window takes the focus.
test("the keyboard reaches the page that the user sees", async ({servers, user_data_directory}) => {
    test.skip(process.platform === "darwin", "macOS asks the user before a program may press keys");
    const server = servers[0]!;
    server.page_html = PAGE;
    const app = spawn(
        String(createRequire(import.meta.url)("electron")),
        [
            ...test_switches(user_data_directory).filter((item) => item !== "--hidden"),
            REPOSITORY_ROOT,
        ],
        {stdio: "inherit"},
    );
    const presses = start_pressing();
    try {
        await expect
            .poll(() => server.user_agents.has(`/key/${KEY}`), {timeout: 50_000})
            .toBe(true);
        // The shell and the page must not take it from each other all the time.
        expect(server.user_agents.has("/too-many-focus-events")).toBe(false);
    } finally {
        await end(presses);
        await end(app);
    }
});
