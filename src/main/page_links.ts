import type {WebContents} from "electron/main";

import {BurstLimiter} from "./burst_limiter.ts";
import {open_in_browser} from "./external_browser.ts";
import {
    get_action_for_navigation,
    get_action_for_new_window,
    is_browser_login_link,
} from "./links.ts";

// How many links a page can open in this time.
const MAXIMUM_LINKS = 5;
const LINK_INTERVAL_MILLISECONDS = 10_000;

// Decides what happens to the links that the page of an organization opens.
export class PageLinks {
    readonly #contents: WebContents;
    readonly #organization_url: string;
    readonly #is_in_use: () => boolean;
    readonly #open_in_app: (url: string) => boolean;
    readonly #limiter = new BurstLimiter(MAXIMUM_LINKS, LINK_INTERVAL_MILLISECONDS);
    // What the login page wanted to open while the user was elsewhere.
    #waiting_login_link: string | undefined;
    // Whether the user has done anything since the page last opened such a link.
    #may_open_login_link = true;

    constructor({
        contents,
        organization_url,
        is_in_use,
        open_in_app,
    }: {
        contents: WebContents;
        organization_url: string;
        // Whether the user could be clicking in the page right now.
        is_in_use: () => boolean;
        // Shows a link in the organization that it leads to.  Returns false if
        // it does not lead to one in the app.
        open_in_app: (url: string) => boolean;
    }) {
        this.#contents = contents;
        this.#organization_url = organization_url;
        this.#is_in_use = is_in_use;
        this.#open_in_app = open_in_app;
        this.#handle_links();
    }

    // Call this when the user comes back to the page.
    open_waiting_login_link(): void {
        this.allow_login_link();
        const url = this.#waiting_login_link;
        if (url !== undefined && this.#is_in_use()) {
            this.#open_link(url);
        }
    }

    // Call this when the user has done something that can lead to such a link.
    allow_login_link(): void {
        this.#may_open_login_link = true;
    }

    #handle_links(): void {
        const contents = this.#contents;
        const organization_url = this.#organization_url;
        contents.on("input-event", (_event, {type}) => {
            if (type === "mouseDown" || type === "rawKeyDown") {
                this.#may_open_login_link = true;
            }
        });
        contents.on("did-navigate", () => {
            this.#waiting_login_link = undefined;
        });
        contents.on("will-navigate", (event) => {
            const action = get_action_for_navigation({
                organization_url,
                current_url: contents.getURL(),
                target_url: event.url,
            });
            if (action === "open_in_browser") {
                event.preventDefault();
                this.#open_link(event.url);
            }
        });
        contents.setWindowOpenHandler(({url}) => {
            const action = get_action_for_new_window({
                organization_url,
                current_url: contents.getURL(),
                target_url: url,
            });
            if (action === "download") {
                contents.downloadURL(url);
            } else {
                this.#open_link(url);
            }
            return {action: "deny"};
        });
    }

    #open_link(url: string): void {
        // Zulip's login page opens a link without a click, so this cannot ask
        // for one.  The page may have loaded slowly, and says that the user has
        // to go on in the browser.
        if (
            is_browser_login_link({
                organization_url: this.#organization_url,
                current_url: this.#contents.getURL(),
                target_url: url,
            })
        ) {
            if (!this.#is_in_use() || !this.#may_open_login_link) {
                this.#waiting_login_link = url;
                return;
            }
            this.#may_open_login_link = false;
            this.#waiting_login_link = undefined;
        }
        if (!this.#is_in_use() || !this.#limiter.try_next()) {
            console.error("Ignoring a link that nobody clicked.");
            return;
        }
        if (!this.#open_in_app(url)) {
            void open_in_browser(url);
        }
    }
}
