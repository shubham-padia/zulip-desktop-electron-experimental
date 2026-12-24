import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

const expected_images = new Map<string, {unread: string; read: string}>([
    ["darwin", {unread: "macosTemplate.png", read: "macosTemplate.png"}],
    ["linux", {unread: "drawn number", read: "linux.png"}],
    ["win32", {unread: "windows-unread.ico", read: "windows.ico"}],
]).get(process.platform);

test("the tray icon follows its setting and shows the window", async ({app, shell}) => {
    const is_window_shown = await stand_ins.record_window_shown(app);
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

test.describe("with an organization", () => {
    test.use({organization_names: ["Example"], saved_settings: {show_tray_icon: true}});

    test("the tray icon says how many messages are unread", async ({app, servers}) => {
        const page = await page_helpers.wait_for_page(app, servers[0]!.url);
        const record = await app.evaluateHandle(({Tray}) => {
            const new_record = {tool_tip: "", images: new Array<string>()};
            Tray.prototype.setToolTip = (tool_tip) => {
                new_record.tool_tip = tool_tip;
            };
            Tray.prototype.setImage = (image) => {
                new_record.images.push(
                    typeof image === "string" ? image.split(/[/\\]/).at(-1)! : "drawn number",
                );
            };
            return new_record;
        });
        const set_unread_count = async (unread_count: number): Promise<void> =>
            page.evaluate((count) => {
                electron_bridge.send_event("total_unread_count", count);
            }, unread_count);
        const tool_tip = async (): Promise<string> => record.evaluate((tray) => tray.tool_tip);
        const image = async (): Promise<string | undefined> =>
            record.evaluate(({images}) => images.at(-1));

        await set_unread_count(3);
        await expect.poll(tool_tip).toBe("3 unread messages");
        await expect.poll(image).toBe(expected_images?.unread);
        await set_unread_count(0);
        await expect.poll(tool_tip).toBe("No unread messages");
        await expect.poll(image).toBe(expected_images?.read);
    });
});
