import {execFileSync} from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type {ElectronApplication, Page} from "@playwright/test";

import {isolate} from "../../src/shared/i18n.ts";

import {test as base, delete_directory, expect} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

const test = base.extend<{download_directory: string}>({
    // eslint-disable-next-line no-empty-pattern -- Playwright needs this.
    async download_directory({}, use) {
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), "zulip-downloads-test-"));
        await use(directory);
        await delete_directory(directory);
    },
    async saved_settings({download_directory}, use) {
        await use({download_directory});
    },
    async app({app}, use) {
        await stand_ins.pretend_window_is_focused(app);
        await use(app);
    },
});

test.use({organization_names: ["Example"]});

const UPLOAD_PATH = "/user_uploads/1/report.txt";
const OTHER_UPLOAD_PATH = "/user_uploads/2/report.txt";

async function open_uploads(page: Page, upload_paths: string[]): Promise<void> {
    await page.evaluate((paths) => {
        for (const upload_path of paths) {
            window.open(upload_path);
        }
    }, upload_paths);
}

// Chooses a path for each download that has none, because the dialog would need
// a person.  A test must call this before any download that the app asks about.
async function answer_download_questions(
    app: ElectronApplication,
    organization_url: string,
): Promise<{default_paths: () => Promise<string[]>; titles: () => Promise<string[]>}> {
    const web_contents = await page_helpers.get_web_contents(app, organization_url);
    const record = await web_contents.evaluateHandle((contents) => {
        const questions: {default_path: string; title: string}[] = [];
        contents.session.on("will-download", (event, item) => {
            if (item.getSavePath() === "" && !event.defaultPrevented) {
                const {defaultPath: default_path, title} = item.getSaveDialogOptions();
                questions.push({default_path: default_path!, title: title!});
                item.setSavePath(`${default_path!}.chosen`);
            }
        });
        return questions;
    });
    return {
        async default_paths() {
            const questions = await record.jsonValue();
            return questions.map(({default_path}) => default_path);
        },
        async titles() {
            const questions = await record.jsonValue();
            return questions.map(({title}) => title);
        },
    };
}

async function read_files(directory: string): Promise<string[]> {
    const all_names = await fs.readdir(directory);
    // Chromium gives a file such a name until its download has finished.
    const names = all_names.filter((name) => !name.startsWith("."));
    const contents = await Promise.all(
        names.map(async (name) => fs.readFile(path.join(directory, name), "utf8")),
    );
    return contents.toSorted((a, b) => a.localeCompare(b));
}

test("downloads files with the same name at the same time", async ({
    app,
    servers,
    download_directory,
}) => {
    const [server] = servers;
    server!.files.set(UPLOAD_PATH, "first");
    server!.files.set(OTHER_UPLOAD_PATH, "second");
    await stand_ins.record_system_notifications(app);
    const page = await page_helpers.wait_for_shown_page(app, server!.url);
    await open_uploads(page, [UPLOAD_PATH, OTHER_UPLOAD_PATH]);
    await expect.poll(async () => read_files(download_directory)).toEqual(["first", "second"]);
});

test("keeps files whose names only differ in case apart", async ({
    app,
    servers,
    download_directory,
}) => {
    const [server] = servers;
    server!.files.set(UPLOAD_PATH, "first");
    server!.files.set(OTHER_UPLOAD_PATH, "second");
    server!.file_names.set(OTHER_UPLOAD_PATH, "REPORT.txt");
    await stand_ins.record_system_notifications(app);
    const page = await page_helpers.wait_for_shown_page(app, server!.url);
    await open_uploads(page, [UPLOAD_PATH, OTHER_UPLOAD_PATH]);
    await expect.poll(async () => read_files(download_directory)).toEqual(["first", "second"]);
});

test.describe("without a usable folder", () => {
    const usable_test = test.extend<{default_directory: string}>({
        async default_directory({app, user_data_directory}, use) {
            const default_directory = path.join(user_data_directory, "downloads");
            await fs.mkdir(default_directory);
            await app.evaluate(({app}, directory) => {
                app.setPath("downloads", directory);
            }, default_directory);
            await use(default_directory);
        },
    });

    usable_test(
        "saves files elsewhere when it cannot write to the folder",
        async ({app, servers, download_directory, default_directory}) => {
            test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
            const [server] = servers;
            server!.files.set(UPLOAD_PATH, "content");
            await fs.chmod(download_directory, 0o500);
            await stand_ins.record_system_notifications(app);
            const page = await page_helpers.wait_for_shown_page(app, server!.url);
            await open_uploads(page, [UPLOAD_PATH]);
            await expect.poll(async () => read_files(default_directory)).toEqual(["content"]);
        },
    );

    usable_test(
        "saves files elsewhere when the path is not absolute",
        async ({app, servers, shell, default_directory}) => {
            const [server] = servers;
            server!.files.set(UPLOAD_PATH, "content");
            await shell.evaluate(async () =>
                desktop_app.update_settings({download_directory: "."}),
            );
            await stand_ins.record_system_notifications(app);
            const page = await page_helpers.wait_for_shown_page(app, server!.url);
            await open_uploads(page, [UPLOAD_PATH]);
            await expect.poll(async () => read_files(default_directory)).toEqual(["content"]);
        },
    );
});

test("macOS checks downloaded programs", async ({app, servers, download_directory}) => {
    test.skip(process.platform !== "darwin");
    const [server] = servers;
    server!.files.set(UPLOAD_PATH, "content");
    await stand_ins.record_system_notifications(app);
    const page = await page_helpers.wait_for_shown_page(app, server!.url);
    await open_uploads(page, [UPLOAD_PATH]);
    await expect.poll(async () => read_files(download_directory)).toEqual(["content"]);
    await expect
        .poll(() => execFileSync("/usr/bin/xattr", ["-r", download_directory], {encoding: "utf8"}))
        .toContain("com.apple.quarantine");
});

test("Windows checks downloaded programs", async ({app, servers, download_directory}) => {
    test.skip(process.platform !== "win32");
    const [server] = servers;
    server!.files.set(UPLOAD_PATH, "content");
    const notifications = await stand_ins.record_system_notifications(app);
    const page = await page_helpers.wait_for_shown_page(app, server!.url);
    await open_uploads(page, [UPLOAD_PATH]);
    // Windows adds the mark after the content, so wait for the whole download.
    await expect.poll(notifications.shown).toMatchObject([{title: "Download complete"}]);
    const [file_name] = await fs.readdir(download_directory);
    // Windows keeps the origin of a file in this stream, and 3 is the internet.
    const stream_path = path.join(download_directory, `${file_name}:Zone.Identifier`);
    expect(await fs.readFile(stream_path, "utf8")).toContain("ZoneId=3");
});

test("asks where to save a file", async ({app, servers, shell, download_directory}) => {
    await shell.evaluate(async () =>
        desktop_app.update_settings({ask_where_to_save_downloads: true}),
    );
    const [server] = servers;
    server!.files.set(UPLOAD_PATH, "content");
    const page = await page_helpers.wait_for_shown_page(app, server!.url);
    const questions = await answer_download_questions(app, server!.url);
    await stand_ins.record_system_notifications(app);
    await open_uploads(page, [UPLOAD_PATH]);
    await expect.poll(async () => read_files(download_directory)).toEqual(["content"]);
    const [default_path] = await questions.default_paths();
    expect(path.dirname(default_path!)).toBe(download_directory);
});

test("shows a downloaded file in its folder", async ({app, servers, download_directory}) => {
    const [server] = servers;
    server!.files.set(UPLOAD_PATH, "content");
    const notifications = await stand_ins.record_system_notifications(app);
    const revealed_files = await app.evaluateHandle(({shell}) => {
        const file_paths: string[] = [];
        shell.showItemInFolder = (file_path) => {
            file_paths.push(file_path);
        };
        return file_paths;
    });
    const page = await page_helpers.wait_for_shown_page(app, server!.url);
    await open_uploads(page, [UPLOAD_PATH]);
    await expect.poll(notifications.shown).toHaveLength(1);
    const [file_name] = await fs.readdir(download_directory);
    expect(await notifications.shown()).toEqual([
        {
            title: "Download complete",
            body: `Click to show ${isolate(file_name!)} in its folder.`,
        },
    ]);
    await notifications.click_all();
    expect(await revealed_files.jsonValue()).toEqual([path.join(download_directory, file_name!)]);
});

test("plays a sound after a download, unless sounds are off", async ({app, servers, shell}) => {
    const [server] = servers;
    server!.files.set(UPLOAD_PATH, "content");
    const notifications = await stand_ins.record_system_notifications(app);
    const played_sounds = await shell.evaluateHandle(() => {
        const urls: string[] = [];
        // eslint-disable-next-line @typescript-eslint/unbound-method -- It is called with a "this" below.
        const original_play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = async function (this: HTMLMediaElement) {
            await original_play.call(this);
            urls.push(this.currentSrc);
        };
        return urls;
    });
    const page = await page_helpers.wait_for_shown_page(app, server!.url);
    await open_uploads(page, [UPLOAD_PATH]);
    await expect
        .poll(async () => played_sounds.jsonValue())
        .toEqual([expect.stringMatching(/ding.*\.ogg$/)]);

    await shell.evaluate(async () => desktop_app.update_settings({do_not_disturb: true}));
    await open_uploads(page, [UPLOAD_PATH]);
    await expect.poll(notifications.shown).toHaveLength(2);
    expect(await played_sounds.jsonValue()).toHaveLength(1);
});

test("says when a download fails, and leaves no file", async ({
    app,
    servers,
    download_directory,
}) => {
    const [server] = servers;
    server!.files.set(UPLOAD_PATH, "content");
    server!.is_cutting_off_files = true;
    const notifications = await stand_ins.record_system_notifications(app);
    const page = await page_helpers.wait_for_shown_page(app, server!.url);
    await open_uploads(page, [UPLOAD_PATH]);
    await expect.poll(notifications.shown).toEqual([
        {
            title: "Download failed",
            body: expect.stringContaining("report.txt"),
        },
    ]);
    await expect.poll(async () => fs.readdir(download_directory)).toEqual([]);
});

test("does not save the login page instead of a file", async ({
    app,
    servers,
    download_directory,
    app_errors,
}) => {
    app_errors.expect("Ignoring a login page that came instead of a file.");
    const [server] = servers;
    server!.redirects.set(UPLOAD_PATH, "/login/");
    server!.files.set("/login/", "Log in");
    server!.redirects.set("/login/", server!.url.replace("localhost", "127.0.0.1") + "/sso");
    server!.files.set("/sso", "Log in");
    const notifications = await stand_ins.record_system_notifications(app);
    const page = await page_helpers.wait_for_shown_page(app, server!.url);
    await open_uploads(page, [UPLOAD_PATH]);
    await expect
        .poll(notifications.shown)
        .toEqual([{title: "Download failed", body: "report.txt"}]);
    expect(await fs.readdir(download_directory)).toEqual([]);
});

test("the user chooses the download folder in a dialog", async ({app, shell}) => {
    const chosen_directory = async (): Promise<string | null> => {
        await shell.evaluate(async () => desktop_app.choose_download_directory());
        const {settings} = await shell.evaluate(async () => desktop_app.get_state());
        return settings.download_directory;
    };
    await stand_ins.answer_file_dialogs(app, "/chosen");
    expect(await chosen_directory()).toBe("/chosen");
    await stand_ins.answer_file_dialogs(app, null);
    expect(await chosen_directory()).toBe("/chosen");
});

test.describe("asks before it saves a file", () => {
    test.use({organization_names: ["Shown", "Hidden"]});

    async function click_link(page: Page, url: string): Promise<void> {
        await page.evaluate((href) => {
            const link = document.createElement("a");
            link.href = href;
            link.click();
        }, url);
    }

    test("that is not an upload", async ({app, servers}) => {
        const [server] = servers;
        server!.files.set("/other/report.txt", "content");
        const page = await page_helpers.wait_for_shown_page(app, server!.url);
        const questions = await answer_download_questions(app, server!.url);
        await stand_ins.record_system_notifications(app);
        await click_link(page, "/other/report.txt");
        await expect.poll(questions.default_paths).toHaveLength(1);
    });

    // The web app offers the settings of a bot, with its key, as such a link.
    test("without showing the secrets in its address", async ({app, servers}) => {
        const [server] = servers;
        const page = await page_helpers.wait_for_shown_page(app, server!.url);
        const questions = await answer_download_questions(app, server!.url);
        await stand_ins.record_system_notifications(app);
        await page.evaluate(() => {
            const link = document.createElement("a");
            link.href = "data:application/octet-stream,key=secret";
            link.download = "zuliprc";
            link.click();
        });
        await expect.poll(questions.titles).toEqual(["Select download location"]);
    });

    test("and suggests a name that is free and not too long", async ({
        app,
        servers,
        download_directory,
    }) => {
        await fs.writeFile(path.join(download_directory, `${"a".repeat(251)}.pdf`), "old");
        const [server] = servers;
        server!.files.set("/other/long", "content");
        server!.file_names.set("/other/long", `${"a".repeat(280)}.pdf`);
        const page = await page_helpers.wait_for_shown_page(app, server!.url);
        const questions = await answer_download_questions(app, server!.url);
        await stand_ins.record_system_notifications(app);
        await click_link(page, "/other/long");
        await expect.poll(questions.default_paths).toHaveLength(1);
        const [default_path] = await questions.default_paths();
        expect(path.basename(default_path!)).toBe(`${"a".repeat(247)} (1).pdf`);
    });

    test("when no folder can be used", async ({
        app,
        servers,
        download_directory,
        user_data_directory,
        app_errors,
    }) => {
        app_errors.expect("Could not make the downloads folder.");
        const [server] = servers;
        server!.files.set(UPLOAD_PATH, "content");
        await fs.rmdir(download_directory);
        const not_a_folder = path.join(user_data_directory, "downloads");
        await fs.writeFile(not_a_folder, "");
        await app.evaluate(({app}, file_path) => {
            app.setPath("downloads", file_path);
        }, not_a_folder);
        const page = await page_helpers.wait_for_shown_page(app, server!.url);
        const questions = await answer_download_questions(app, server!.url);
        await stand_ins.record_system_notifications(app);
        await open_uploads(page, [UPLOAD_PATH]);
        await expect
            .poll(questions.default_paths)
            .toEqual([path.join(not_a_folder, "_report.txt")]);
    });

    test("after a page has saved many without a question", async ({
        app,
        servers,
        download_directory,
    }) => {
        const [server] = servers;
        const paths = Array.from({length: 11}, (_, index) => `/user_uploads/${index}/report.txt`);
        for (const upload_path of paths) {
            server!.files.set(upload_path, "content");
        }
        const page = await page_helpers.wait_for_shown_page(app, server!.url);
        const questions = await answer_download_questions(app, server!.url);
        await stand_ins.record_system_notifications(app);
        await open_uploads(page, paths);
        await expect.poll(questions.default_paths).toHaveLength(1);
        await expect.poll(async () => read_files(download_directory)).toHaveLength(11);
    });

    test("but only asks one question at a time", async ({app, servers, app_errors}) => {
        app_errors.expect("Ignoring a download, because the page asks for too many.");
        const server = servers[0]!;
        const {promise: answer, resolve: give_answer} = Promise.withResolvers<undefined>();
        // Chromium reads this much of a file before it starts the download.
        server.files.set("/first.txt", "content".repeat(1000));
        server.files_gate = answer;
        const page = await page_helpers.wait_for_shown_page(app, server.url);
        // Acts like a dialog for the first file that stays open.
        const web_contents = await page_helpers.get_web_contents(app, server.url);
        const record = await web_contents.evaluateHandle((contents) => {
            const new_record = {ignored_count: 0, question_count: 0};
            contents.session.on("will-download", (event, item) => {
                if (event.defaultPrevented) {
                    new_record.ignored_count += 1;
                } else {
                    new_record.question_count += 1;
                    item.setSavePath(item.getSaveDialogOptions().defaultPath!);
                    const get_save_path = item.getSavePath.bind(item);
                    item.getSavePath = () => "";
                    // The user has chosen a path by then.
                    item.once("done", () => {
                        item.getSavePath = get_save_path;
                    });
                }
            });
            return new_record;
        });
        await stand_ins.record_system_notifications(app);
        const download_small_file = async (): Promise<void> =>
            page.evaluate(() => {
                const link = document.createElement("a");
                link.href = URL.createObjectURL(new Blob(["content"]));
                link.download = "small.txt";
                link.click();
            });

        await click_link(page, "/first.txt");
        await expect.poll(async () => record.jsonValue()).toMatchObject({question_count: 1});
        await download_small_file();
        await expect
            .poll(async () => record.jsonValue())
            .toEqual({question_count: 1, ignored_count: 1});
        give_answer(undefined);
        await expect(async () => {
            await download_small_file();
            const {question_count} = await record.jsonValue();
            expect(question_count).toBeGreaterThan(1);
        }).toPass();
    });

    test("but not again after the user cancels, until they click in the page", async ({
        app,
        servers,
        app_errors,
    }) => {
        app_errors.expect("Ignoring a download, because the page asks for too many.");
        const [server] = servers;
        server!.files.set("/other/report.txt", "content");
        const page = await page_helpers.wait_for_shown_page(app, server!.url);
        // Acts like a dialog that the user cancels.
        const web_contents = await page_helpers.get_web_contents(app, server!.url);
        const record = await web_contents.evaluateHandle((contents) => {
            const new_record = {ignored_count: 0, question_count: 0};
            contents.session.on("will-download", (event, item) => {
                if (event.defaultPrevented) {
                    new_record.ignored_count += 1;
                } else {
                    new_record.question_count += 1;
                    item.cancel();
                }
            });
            return new_record;
        });
        await click_link(page, "/other/report.txt");
        await expect
            .poll(async () => record.jsonValue())
            .toEqual({question_count: 1, ignored_count: 0});
        await click_link(page, "/other/report.txt");
        await expect
            .poll(async () => record.jsonValue())
            .toEqual({question_count: 1, ignored_count: 1});
        await page.locator("body").click();
        await click_link(page, "/other/report.txt");
        await expect
            .poll(async () => record.jsonValue())
            .toEqual({question_count: 2, ignored_count: 1});
    });

    test("that another site in the page asks for", async ({app, servers, start_server}) => {
        const [server] = servers;
        const other_site = await start_server("Other");
        server!.files.set(UPLOAD_PATH, "content");
        other_site.page_html = `<script>
            const link = document.createElement("a");
            link.href = "${server!.url}${UPLOAD_PATH}";
            link.click();
        </script>`;
        const page = await page_helpers.wait_for_shown_page(app, server!.url);
        const questions = await answer_download_questions(app, server!.url);
        await stand_ins.record_system_notifications(app);
        await page.evaluate((url) => {
            const frame = document.createElement("iframe");
            frame.src = url;
            document.body.append(frame);
        }, other_site.url);
        await expect.poll(questions.default_paths).toHaveLength(1);
    });
});

test.describe("ignores a download", () => {
    test.use({organization_names: ["Shown", "Hidden"]});

    // Returns the number of downloads that the app has ignored.
    async function record_ignored_downloads(
        app: ElectronApplication,
        organization_url: string,
    ): Promise<() => Promise<number>> {
        const web_contents = await page_helpers.get_web_contents(app, organization_url);
        const record = await web_contents.evaluateHandle((contents) => {
            const new_record = {ignored_count: 0};
            contents.session.on("will-download", (event) => {
                new_record.ignored_count += event.defaultPrevented ? 1 : 0;
            });
            return new_record;
        });
        return async () => record.evaluate(({ignored_count}) => ignored_count);
    }

    test("from an organization that is not on the screen", async ({app, servers, app_errors}) => {
        app_errors.expect("Ignoring a download that nobody clicked.");
        const server = servers[1]!;
        server.files.set(UPLOAD_PATH, "content");
        server.files.set("/advertisement", "content");
        const page = await page_helpers.wait_for_page(app, server.url);
        const ignored_count = await record_ignored_downloads(app, server.url);
        const notifications = await stand_ins.record_system_notifications(app);
        await page.evaluate(() => {
            window.location.assign("/advertisement");
        });
        await expect.poll(ignored_count).toBe(1);
        // The user may have clicked this before they left.
        await open_uploads(page, [UPLOAD_PATH, UPLOAD_PATH]);
        await expect.poll(ignored_count).toBe(3);
        await expect
            .poll(notifications.shown)
            .toEqual([{title: "Download failed", body: expect.stringContaining("report.txt")}]);
    });

    test("that starts while the user is elsewhere", async ({
        app,
        servers,
        download_directory,
        app_errors,
    }) => {
        app_errors.expect("Ignoring a download that nobody clicked.");
        const [server] = servers;
        server!.files.set(UPLOAD_PATH, "content");
        const page = await page_helpers.wait_for_shown_page(app, server!.url);
        const ignored_count = await record_ignored_downloads(app, server!.url);
        await stand_ins.record_system_notifications(app);
        await app.evaluate(({BrowserWindow}) => {
            BrowserWindow.getAllWindows()[0]!.isFocused = () => false;
        });
        await open_uploads(page, [UPLOAD_PATH]);
        await expect.poll(ignored_count).toBe(1);

        // The user has just left, so they may have clicked before that.
        await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]!.emit("blur"));
        await open_uploads(page, [UPLOAD_PATH]);
        await expect.poll(async () => read_files(download_directory)).toEqual(["content"]);
        expect(await ignored_count()).toBe(1);
    });
});
