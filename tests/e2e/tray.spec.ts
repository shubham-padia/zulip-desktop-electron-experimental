import {expect, record_window_shown, test} from "./lib/fixtures.ts";

test("the tray icon follows its setting and shows the window", async ({app, shell}) => {
    const is_window_shown = await record_window_shown(app);
    const record = await app.evaluateHandle(({Tray}) => {
        const new_record: {tray?: Electron.Tray; menu?: Electron.Menu} = {};
        Tray.prototype.setContextMenu = function set_context_menu(this: Electron.Tray, menu) {
            new_record.tray = this;
            new_record.menu = menu!;
        };
        return new_record;
    });
    const is_on_screen = async (): Promise<boolean> =>
        record.evaluate(({tray}) => tray?.isDestroyed() === false);

    await shell.evaluate(async () => desktop_app.update_settings({show_tray_icon: true}));
    await expect.poll(is_on_screen).toBe(true);
    await record.evaluate(({menu}) => {
        const item = menu!.items.find(({label}) => label === "Zulip")!;
        Reflect.apply(item.click, item, []);
    });
    await expect.poll(is_window_shown).toBe(true);

    await shell.evaluate(async () => desktop_app.update_settings({show_tray_icon: false}));
    await expect.poll(is_on_screen).toBe(false);
});
