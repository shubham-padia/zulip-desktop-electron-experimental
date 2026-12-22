import type {DownloadItem, WebContents} from "electron/main";

import {PRESS_EVENT_TYPES} from "./press_events.ts";

// Stops a page from asking where to save files again and again.  It has to wait
// for the answer to its last question.  If the user did not want that file, it
// also has to wait until they click or type something in the page.
export class DownloadQuestionLimiter {
    readonly #waiting_contents = new Set<WebContents>();

    may_ask(contents: WebContents): boolean {
        return !this.#waiting_contents.has(contents);
    }

    // Call this for an item that Electron asks about.
    watch_question(contents: WebContents, item: DownloadItem): void {
        this.#waiting_contents.add(contents);
        item.on("updated", () => {
            if (item.getSavePath() !== "") {
                this.#waiting_contents.delete(contents);
            }
        });
        item.once("done", (_event, state) => {
            if (state === "cancelled" && !contents.isDestroyed()) {
                this.#wait_for_press(contents);
            } else {
                this.#waiting_contents.delete(contents);
            }
        });
    }

    #wait_for_press(contents: WebContents): void {
        const stop_waiting = (): void => {
            contents.off("input-event", handle_input);
            this.#waiting_contents.delete(contents);
        };
        function handle_input(_event: unknown, {type}: {type: string}): void {
            if (PRESS_EVENT_TYPES.has(type)) {
                stop_waiting();
            }
        }
        contents.on("input-event", handle_input);
        contents.once("destroyed", stop_waiting);
    }
}
