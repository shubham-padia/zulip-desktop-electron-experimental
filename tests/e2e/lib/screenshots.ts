import type {ElectronApplication, TestInfo} from "@playwright/test";

const TIMEOUT_MILLISECONDS = 2000;

// Saves what the app showed when a test failed, in test-results/.  Playwright
// only does this by itself for pages in a browser.
export async function save_screenshots(
    app: ElectronApplication,
    test_info: TestInfo,
): Promise<void> {
    await Promise.all(
        app.windows().map(async (page, index) => {
            const name = page.url().startsWith("app://shell") ? "shell" : `organization-${index}`;
            try {
                await page.screenshot({
                    path: test_info.outputPath(`${name}.png`),
                    timeout: TIMEOUT_MILLISECONDS,
                });
            } catch {
                // The page is not on the screen, or it hangs.
            }
        }),
    );
}
