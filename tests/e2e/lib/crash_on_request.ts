import {BrowserWindow, type WebContents, app} from "electron/main";

// The app loads this before its own code, for a test that runs without
// Playwright.  A page chooses a title to say what should happen.
app.on("web-contents-created", (_event, contents) => {
    let is_crashing = false;
    contents.on("page-title-updated", (_title_event, title) => {
        const is_behind_window = title === "Crash behind another window";
        if ((title === "Crash" || is_behind_window) && !is_crashing) {
            is_crashing = true;
            void crash(contents, is_behind_window);
        }
    });
    // Until then, a page that loads again keeps the title.
    contents.on("did-navigate", () => {
        is_crashing = false;
    });
});

async function crash(contents: WebContents, is_behind_window: boolean): Promise<void> {
    if (is_behind_window) {
        const window = new BrowserWindow({webPreferences: {session: contents.session}});
        await window.loadURL(new URL("/other-window", contents.getURL()).href);
        window.focus();
    }
    // Unlike forcefullyCrashRenderer(), this does not wait for a crash report.
    process.kill(contents.getOSProcessId(), "SIGKILL");
}
