import type {ElectronApplication, Page} from "@playwright/test";

const ANSWER_MILLISECONDS = 5000;

// Says what the app was doing, for a test whose shell stays empty.
export async function shell_report(app: ElectronApplication, shell: Page): Promise<string> {
    const [page, main_process] = await Promise.all([
        answer_of(
            shell.evaluate(() => ({
                ready_state: document.readyState,
                visibility_state: document.visibilityState,
                body: document.body.getHTML().slice(0, 500),
                milliseconds: Math.round(performance.now()),
            })),
        ),
        answer_of(
            app.evaluate(({app: electron_app, webContents}) => ({
                pages: webContents.getAllWebContents().map((contents) => ({
                    url: contents.getURL(),
                    is_loading: contents.isLoading(),
                    is_crashed: contents.isCrashed(),
                })),
                processes: electron_app
                    .getAppMetrics()
                    .map(({type, cpu}) => `${type}: ${cpu.cumulativeCPUUsage?.toFixed(1)} s`),
            })),
        ),
    ]);
    return JSON.stringify({page, main_process}, null, 4);
}

// A process that hangs never answers.
async function answer_of(question: Promise<unknown>): Promise<unknown> {
    const {promise: no_answer, resolve} = Promise.withResolvers<string>();
    const timer = setTimeout(() => {
        resolve("No answer");
    }, ANSWER_MILLISECONDS);
    try {
        return await Promise.race([question, no_answer]);
    } catch (error) {
        return String(error);
    } finally {
        clearTimeout(timer);
    }
}
