import type {Page} from "@playwright/test";

import {replace_notifications} from "./lib/fake_notifications.ts";
import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["First", "Second"]});

// Only call this while notifications are denied, or a real one appears on the
// screen of the person who runs the tests.
async function send_denied_notification(page: Page): Promise<unknown> {
    return page.evaluate(
        async () =>
            new Promise((resolve) => {
                const {title} = electron_bridge.new_notification(
                    "Title",
                    {body: "Body"},
                    (type) => {
                        resolve({title, type});
                        return true;
                    },
                );
            }),
    );
}

test("Do Not Disturb stops notifications without changing the setting", async ({
    app,
    shell,
    servers,
}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    const permission = async (): Promise<string> => page.evaluate(() => Notification.permission);
    expect(await permission()).toBe("granted");

    await shell.evaluate(async () => desktop_app.update_settings({do_not_disturb: true}));
    expect(await permission()).toBe("denied");
    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    expect(settings.show_notifications).toBe(true);
    // The web app hears that this notification was not shown.
    expect(await send_denied_notification(page)).toEqual({title: "Title", type: "error"});

    await shell.evaluate(async () => desktop_app.update_settings({do_not_disturb: false}));
    expect(await permission()).toBe("granted");
});

test("clicking a silent notification shows its organization", async ({app, shell, servers}) => {
    await page_helpers.wait_for_page(app, servers[0]!.url);
    const page = await page_helpers.wait_for_page(app, servers[1]!.url);
    const is_window_shown = await stand_ins.record_window_shown(app);
    await shell.getByRole("button", {name: "Add organization"}).click();

    const notifications = await replace_notifications(app, "id-of-Second");
    const events = await page.evaluateHandle(() => {
        const types: string[] = [];
        electron_bridge.new_notification("Title", {body: "Body"}, (type) => {
            types.push(type);
            return true;
        });
        return types;
    });
    // The web app plays the sound.
    expect(await notifications.last()).toMatchObject({silent: true});
    await notifications.click_last();

    await expect(shell.getByRole("button", {name: "Second"})).toHaveAttribute(
        "aria-current",
        "page",
    );
    await expect(shell.getByLabel("Organization URL")).toBeHidden();
    expect(await is_window_shown()).toBe(true);
    expect(await events.jsonValue()).toEqual(["click"]);
});

test("people see the text of a notification as it is", async ({app, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    const notifications = await replace_notifications(app, "id-of-First");
    const text = "a < b <b>c</b>";
    const body = await page.evaluate(
        (sent_text) =>
            electron_bridge.new_notification("Title", {body: sent_text}, () => true).body,
        text,
    );
    expect(body).toBe(text);
    expect(await notifications.last()).toMatchObject({
        // Linux desktops read this as HTML.
        body: process.platform === "linux" ? "a &lt; b &lt;b&gt;c&lt;/b&gt;" : text,
    });
});

test("a page cannot flood the desktop with notifications", async ({app, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    const other_page = await page_helpers.wait_for_page(app, servers[1]!.url);
    // The app gets the same request for each notification, but this shows
    // nothing on the screen of the person who runs the tests.
    const answers = await page.evaluate(async () => {
        const requests = Array.from({length: 61}, async () => Notification.requestPermission());
        return Promise.all(requests);
    });
    expect(answers.slice(0, 60)).toEqual(Array.from({length: 60}, () => "granted"));
    expect(answers.at(-1)).toBe("denied");
    // The other organizations go on as before.
    expect(await other_page.evaluate(async () => Notification.requestPermission())).toBe("granted");
});

test("muting affects notification sounds and not videos", async ({app, shell, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    // The fake server has no sounds, so a play() that is not skipped fails.
    async function try_to_play(path: string): Promise<string> {
        return page.evaluate(async (src) => {
            try {
                await new Audio(src).play();
                return "skipped";
            } catch {
                return "played";
            }
        }, path);
    }
    const sound = "/static/audio/notification_sounds/ding.ogg";
    await expect.poll(async () => try_to_play(sound)).toBe("played");

    await shell.evaluate(async () =>
        desktop_app.update_settings({play_notification_sounds: false}),
    );
    await expect.poll(async () => try_to_play(sound)).toBe("skipped");
    // The browser has not chosen the source of this element yet.
    expect(
        await page.evaluate(async (src) => {
            const audio = document.createElement("audio");
            const source = document.createElement("source");
            source.src = src;
            audio.append(source);
            try {
                await audio.play();
                return "skipped";
            } catch {
                return "played";
            }
        }, sound),
    ).toBe("skipped");
    expect(await try_to_play("/user_uploads/video.mp4")).toBe("played");
    expect(await try_to_play(`${servers[1]!.url}/static/audio/notification_sounds/a.ogg`)).toBe(
        "played",
    );

    await shell.evaluate(async () => desktop_app.update_settings({play_notification_sounds: true}));
    await expect.poll(async () => try_to_play(sound)).toBe("played");
    await shell.evaluate(async () => desktop_app.update_settings({do_not_disturb: true}));
    await expect.poll(async () => try_to_play(sound)).toBe("skipped");
});
