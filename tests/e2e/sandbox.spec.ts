import {expect, start_app, stop_app, test, test_switches} from "./lib/fixtures.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["Example"]});

test("an AppImage without the sandbox says so once", async ({user_data_directory}) => {
    test.skip(process.platform !== "linux");
    const switches = [
        ...test_switches(user_data_directory),
        // The script that starts an AppImage adds this on Ubuntu.
        "--no-sandbox",
    ];
    const environment = {APPIMAGE: "/home/me/Zulip.AppImage", APPDIR: "/"};
    const read_messages = async (): Promise<Electron.MessageBoxOptions[]> => {
        const app = await start_app(switches, environment);
        const messages = await stand_ins.read_start_messages(app);
        await stop_app(app);
        return messages;
    };
    expect(await read_messages()).toEqual([
        expect.objectContaining({message: "Zulip is running without a sandbox"}),
    ]);
    expect(await read_messages()).toEqual([]);
});

test.describe("without an AppImage", () => {
    test.use({extra_switches: ["--no-sandbox"]});

    test("the app does not talk about the sandbox", async ({app}) => {
        expect(await stand_ins.read_start_messages(app)).toEqual([]);
    });
});
