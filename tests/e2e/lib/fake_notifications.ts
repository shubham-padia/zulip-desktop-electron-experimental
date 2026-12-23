import type {ElectronApplication} from "@playwright/test";

type FakeNotifications = {
    // Returns its title, text, tag and whether it is silent.
    last: () => Promise<unknown>;
    click_last: () => Promise<void>;
};

// A real notification would appear on the screen of the person who runs the
// tests, so this replaces the class that the preload script uses.  Loading the
// page brings the real one back.
export async function replace_notifications(
    app: ElectronApplication,
    organization_id: string,
): Promise<FakeNotifications> {
    async function run_in_preload_world(code: string): Promise<unknown> {
        return app.evaluate(
            async ({session, webContents}, options) => {
                const preload_world = 999;
                const organization_session = session.fromPartition(options.partition);
                const result: unknown = await webContents
                    .getAllWebContents()
                    .find((contents) => contents.session === organization_session)!
                    .executeJavaScriptInIsolatedWorld(preload_world, [{code: options.code}]);
                return result;
            },
            {partition: `persist:${organization_id}`, code},
        );
    }

    await run_in_preload_world(`
        globalThis.Notification = class extends EventTarget {
            constructor(title, options) {
                super();
                Object.assign(this, options);
                this.title = title;
                globalThis.last_notification = this;
            }
        };
        undefined;
    `);
    return {
        last: async () =>
            run_in_preload_world(
                "(({title, body, tag, silent}) => ({title, body, tag, silent}))(last_notification)",
            ),
        async click_last() {
            await run_in_preload_world('last_notification.dispatchEvent(new Event("click"))');
        },
    };
}
