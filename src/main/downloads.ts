import fs from "node:fs";
import path from "node:path";

import {shell} from "electron/common";
import {type DownloadItem, type WebContents, app} from "electron/main";

import {$t, isolate} from "../shared/i18n.ts";
import {may_notify, may_play_notification_sounds} from "../shared/settings.ts";

import {BurstLimiter} from "./burst_limiter.ts";
import * as download_path from "./download_path.ts";
import {DownloadQuestionLimiter} from "./download_question_limiter.ts";
import {get_error_code} from "./error_code.ts";
import * as folder_test from "./folder_test.ts";
import * as links from "./links.ts";
import {mark_as_downloaded} from "./mark_as_downloaded.ts";
import type {SettingsStore} from "./settings_store.ts";
import {show_system_notification} from "./system_notifications.ts";

// A page could start downloads without end while the user is elsewhere.
const REFUSAL_INTERVAL_MILLISECONDS = 10_000;

// How many files a page can save in this time without a question.  Otherwise a
// server could fill the folder with files, and some of them could be programs.
const MAXIMUM_UNASKED_DOWNLOADS = 10;
const UNASKED_INTERVAL_MILLISECONDS = 60_000;

// Saves the files that web pages download, and tells the user about them.
export function handle_downloads(
    settings: SettingsStore,
    find_organization: (
        contents: WebContents,
    ) => {url: string; was_just_in_use: boolean} | undefined,
    play_sound: () => void,
): void {
    // A file only appears on the disk some time after its download starts.
    const paths_in_use = new Set<string>();
    const question_limiter = new DownloadQuestionLimiter();
    // When the app last told the user about a refused file, like
    // performance.now().
    const refused_at = new WeakMap<WebContents, number>();
    const unasked_limiters = new WeakMap<WebContents, BurstLimiter>();
    function may_save_unasked(contents: WebContents): boolean {
        const limiter =
            unasked_limiters.get(contents) ??
            new BurstLimiter(MAXIMUM_UNASKED_DOWNLOADS, UNASKED_INTERVAL_MILLISECONDS);
        unasked_limiters.set(contents, limiter);
        return limiter.try_next();
    }

    // The user may have clicked, and then left a slow server.
    function report_refusal(file_name: string, contents: WebContents): void {
        const is_reported_already =
            performance.now() - (refused_at.get(contents) ?? -Infinity) <
            REFUSAL_INTERVAL_MILLISECONDS;
        if (!is_reported_already && may_notify(settings.current)) {
            refused_at.set(contents, performance.now());
            show_download_failure(file_name);
        }
    }

    // Returns false if the page must not save the file.
    function choose_where_to_save(
        item: DownloadItem,
        contents: WebContents,
        {is_expected}: {is_expected: boolean},
    ): boolean {
        const file_path = download_path.choose_download_path(
            get_download_directory(settings),
            // Chromium has already removed any folder from this name.
            item.getFilename(),
            (candidate) =>
                paths_in_use.has(download_path.get_path_key(candidate)) || fs.existsSync(candidate),
        );
        if (
            is_expected &&
            !settings.current.ask_where_to_save_downloads &&
            is_usable_directory(path.dirname(file_path)) &&
            may_save_unasked(contents)
        ) {
            item.setSavePath(file_path);
            paths_in_use.add(download_path.get_path_key(file_path));
            item.once("done", () => {
                paths_in_use.delete(download_path.get_path_key(file_path));
            });
            return true;
        }
        if (!question_limiter.may_ask(contents)) {
            return false;
        }
        // Electron asks where to save a file that has no path.
        item.setSaveDialogOptions({
            // Otherwise, the title is the address of the file.  That can contain
            // secrets, such as the key of a bot.
            title: $t({defaultMessage: "Select download location"}),
            defaultPath: file_path,
        });
        question_limiter.watch_question(contents, item);
        return true;
    }

    // Organizations can share a session, so this must not be done once for
    // each organization.
    app.on("session-created", (session) => {
        session.on("will-download", (event, item, contents) => {
            const organization = find_organization(contents);
            const is_expected =
                organization !== undefined && is_own_upload(item, contents, organization.url);
            const [first_url = item.getURL()] = item.getURLChain();
            const is_login_page =
                organization !== undefined &&
                links.leads_from_upload_to_login(organization.url, item.getURLChain());
            const file_name = is_login_page
                ? links.get_file_name_from_url(first_url)
                : item.getFilename();
            if (organization?.was_just_in_use !== true) {
                console.error("Ignoring a download that nobody clicked.");
                event.preventDefault();
                // Other sites must not cause notifications.
                if (is_expected) {
                    report_refusal(file_name, contents);
                }
                return;
            }
            if (is_login_page) {
                console.error("Ignoring a login page that came instead of a file.");
                event.preventDefault();
                if (is_expected) {
                    report_refusal(file_name, contents);
                }
                return;
            }
            if (!choose_where_to_save(item, contents, {is_expected})) {
                console.error("Ignoring a download, because the page asks for too many.");
                event.preventDefault();
                return;
            }
            void report_download(item, () => {
                if (may_play_notification_sounds(settings.current)) {
                    play_sound();
                }
            });
        });
    });
}

// Any page can start a download without a click, and so can a page in a frame.
// Only the web app is trusted to do that for files that the user wants.
function is_own_upload(
    item: DownloadItem,
    contents: WebContents,
    organization_url: string,
): boolean {
    // An organization can keep its uploads on another server, and redirect
    // there.
    const [first_url = item.getURL()] = item.getURLChain();
    const {origin} = new URL(organization_url);
    const initiator_origin = item.getInitiatorOrigin();
    const is_own_request =
        initiator_origin === ""
            ? // The app itself started this for a link that opens a new window.
              // Electron does not say which frame had the link.
              contents.mainFrame.framesInSubtree.every((frame) => frame.origin === origin)
            : initiator_origin === origin;
    return is_own_request && links.is_uploaded_file(organization_url, first_url);
}

export function get_download_directory(settings: SettingsStore): string {
    const {download_directory: directory} = settings.current;
    if (directory !== null && is_usable_directory(directory)) {
        return directory;
    }
    const system_directory = app.getPath("downloads");
    try {
        // Linux names this folder even if it does not exist.
        fs.mkdirSync(system_directory, {recursive: true});
    } catch (error) {
        console.error("Could not make the downloads folder.", error);
    }
    return system_directory;
}

// The folder may be on a disk that is not connected, or that is read-only.
function is_usable_directory(directory: string): boolean {
    try {
        folder_test.check_folder(directory);
        return true;
    } catch {
        return false;
    }
}

// Do Not Disturb silences these but does not hide them, because the user has
// just asked for the file.
async function report_download(item: DownloadItem, play_sound: () => void): Promise<void> {
    const result = await finish_download(item);
    switch (result) {
        case "completed": {
            const file_path = item.getSavePath();
            show_system_notification({
                title: $t({defaultMessage: "Download complete"}),
                body: $t(
                    {defaultMessage: "Click to show {file_name} in its folder."},
                    {file_name: isolate(path.basename(file_path))},
                ),
                on_click() {
                    // Opening the file itself could run a program.
                    shell.showItemInFolder(file_path);
                },
            });
            play_sound();
            break;
        }
        case "failed":
            show_download_failure(item.getFilename());
            break;
        case "cancelled":
            break;
    }
}

function show_download_failure(file_name: string): void {
    show_system_notification({
        title: $t({defaultMessage: "Download failed"}),
        body: file_name,
    });
}

type DownloadResult = "completed" | "cancelled" | "failed";

async function finish_download(item: DownloadItem): Promise<DownloadResult> {
    const state = await wait_until_done(item);
    if (state !== "completed") {
        return state;
    }
    const file_path = item.getSavePath();
    try {
        await mark_as_downloaded(file_path, app.getName());
        return "completed";
    } catch (error) {
        // The message of the error has the name of the file, which is private.
        console.error("Deleting a download that could not be marked as unsafe.", {
            code: get_error_code(error),
        });
        fs.rmSync(file_path, {force: true});
        return "failed";
    }
}

async function wait_until_done(item: DownloadItem): Promise<DownloadResult> {
    return new Promise((resolve) => {
        item.on("updated", (_event, state) => {
            // Chromium would wait forever for the app to resume the download.
            if (state === "interrupted") {
                resolve("failed");
                // Chromium does not allow this while it reports an update.
                setImmediate(() => {
                    item.cancel();
                });
            }
        });
        item.once("done", (_event, state) => {
            resolve(state === "interrupted" ? "failed" : state);
        });
    });
}
