import fs from "node:fs";
import path from "node:path";

import {type DownloadItem, type WebContents, app} from "electron/main";

import {choose_download_path, path_key} from "./download_path.ts";
import {DownloadQuestionLimiter} from "./download_question_limiter.ts";
import {folder_test_path} from "./folder_test.ts";
import {is_uploaded_file} from "./links.ts";
import {mark_as_downloaded} from "./mark_as_downloaded.ts";
import type {SettingsStore} from "./settings_store.ts";

// Saves the files that web pages download.
export function handle_downloads(
    settings: SettingsStore,
    // Returns nothing for a page that the user cannot have clicked in recently.
    get_url_of_organization_in_use: (contents: WebContents) => string | undefined,
): void {
    // A file only appears on the disk some time after its download starts.
    const paths_in_use = new Set<string>();
    const question_limiter = new DownloadQuestionLimiter();

    // Organizations can share a session, so this must not be done once for
    // each organization.
    app.on("session-created", (session) => {
        session.on("will-download", (event, item, contents) => {
            const organization_url = get_url_of_organization_in_use(contents);
            if (organization_url === undefined) {
                console.error("Ignoring a download that nobody clicked.");
                event.preventDefault();
                return;
            }
            const directory = download_directory(settings);
            // Chromium has already removed any folder from this name.
            const file_name = item.getFilename();
            const is_expected = is_own_upload(item, contents, organization_url);
            if (is_expected && !settings.current.ask_where_to_save_downloads) {
                const file_path = choose_download_path(
                    directory,
                    file_name,
                    (candidate) =>
                        paths_in_use.has(path_key(candidate)) || fs.existsSync(candidate),
                );
                item.setSavePath(file_path);
                paths_in_use.add(path_key(file_path));
                item.once("done", () => {
                    paths_in_use.delete(path_key(file_path));
                });
            } else if (!question_limiter.may_ask(contents)) {
                console.error("Ignoring a download, because the page asks for too many.");
                event.preventDefault();
                return;
            } else {
                // Electron asks where to save a file that has no path.
                item.setSaveDialogOptions({defaultPath: path.join(directory, file_name)});
                question_limiter.watch_question(contents, item);
            }
            void finish_download(item);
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
    return is_own_request && is_uploaded_file(organization_url, first_url);
}

function download_directory(settings: SettingsStore): string {
    const {download_directory: directory} = settings.current;
    return directory !== null && is_usable_directory(directory)
        ? directory
        : app.getPath("downloads");
}

// The folder may be on a disk that is not connected, or that is read-only.
function is_usable_directory(directory: string): boolean {
    try {
        const test_path = folder_test_path(directory);
        fs.writeFileSync(test_path, "", {flag: "wx"});
        fs.rmSync(test_path, {force: true});
        return true;
    } catch {
        return false;
    }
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
        const code = error instanceof Error && "code" in error ? error.code : undefined;
        console.error("Deleting a download that could not be marked as unsafe.", {code});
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
