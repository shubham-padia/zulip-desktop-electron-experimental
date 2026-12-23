import {expect, test} from "./lib/fixtures.ts";

test("shell changes a setting and hears about it", async ({shell}) => {
    const next_state = shell.evaluate(
        async () =>
            new Promise((resolve) => {
                desktop_app.on_state(resolve);
            }),
    );
    await shell.evaluate(async () => desktop_app.update_settings({quit_on_close: true}));
    expect(await next_state).toMatchObject({settings: {quit_on_close: true}});
    expect(await shell.evaluate(async () => desktop_app.get_state())).toEqual(await next_state);
});

test("invalid requests are refused", async ({shell, app_errors}) => {
    app_errors.expect("Error occurred in handler for 'shell-request:update_settings'");
    const request = shell.evaluate(async () => {
        const invalid_changes: object = {quit_on_close: "yes"};
        return desktop_app.update_settings(invalid_changes);
    });
    await expect(request).rejects.toThrow(/Invalid input/);
    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    expect(settings.quit_on_close).toBe(false);
});
