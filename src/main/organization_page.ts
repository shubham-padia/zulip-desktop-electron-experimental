import {EventEmitter} from "node:events";

import {WebContentsView, session} from "electron/main";

import type {Connection} from "../shared/connection.ts";

import {open_in_browser} from "./external_browser.ts";
import {LinkLimiter} from "./link_limiter.ts";
import {action_for_navigation} from "./links.ts";
import type {Organization} from "./organization_store.ts";
import {organization_page_may_use, set_permission_policy} from "./permissions.ts";

// Chromium reports this when something else replaces a navigation, such as a
// download.
const ERR_ABORTED = -3;

// The web app of one organization.  It keeps running while another
// organization is on screen, so that its notifications and unread count work.
// Emits "change" when the connection changes.
export class OrganizationPage extends EventEmitter<{change: []}> {
    readonly view: WebContentsView;
    connection: Connection = {status: "loading"};
    readonly #url: string;
    readonly #is_in_use: () => boolean;
    readonly #link_limiter = new LinkLimiter();

    constructor({
        organization,
        is_in_use,
    }: {
        organization: Organization;
        // Whether the user could be clicking in the page right now.
        is_in_use: () => boolean;
    }) {
        super();
        this.#url = organization.url;
        this.#is_in_use = is_in_use;
        const organization_session = session.fromPartition(organization.session_partition);
        set_permission_policy(organization_session, (permission, origin) =>
            organization_page_may_use(permission, {
                is_known_origin: origin === new URL(organization.url).origin,
            }),
        );
        this.view = new WebContentsView({webPreferences: {session: organization_session}});
        this.#handle_links(organization.url);
        this.#watch_connection();
        void this.#load(this.#url);
    }

    close(): void {
        this.removeAllListeners();
        this.view.webContents.close();
    }

    async #load(url: string): Promise<void> {
        try {
            await this.view.webContents.loadURL(url);
        } catch {
            // The "did-fail-load" event has the details.
        }
    }

    #watch_connection(): void {
        const contents = this.view.webContents;
        contents.on("did-navigate", (_event, _url, http_status) => {
            if (http_status >= 500) {
                this.#set_connection({status: "server_error", http_status});
            } else {
                this.#set_connection({status: "ready"});
            }
        });
        contents.on("did-fail-load", (_event, error_code, error, _url, is_main_frame) => {
            if (is_main_frame && error_code !== ERR_ABORTED) {
                this.#set_connection({status: "unreachable", error});
            }
        });
        contents.on("render-process-gone", (_event, {reason}) => {
            if (reason !== "clean-exit") {
                console.error(`The page of an organization stopped working (${reason}).`);
                this.#set_connection({status: "crashed"});
            }
        });
        contents.on("unresponsive", () => {
            this.#set_connection({status: "unresponsive"});
        });
        contents.on("responsive", () => {
            if (this.connection.status === "unresponsive") {
                this.#set_connection({status: "ready"});
            }
        });
    }

    #set_connection(connection: Connection): void {
        this.connection = connection;
        this.emit("change");
    }

    #handle_links(organization_url: string): void {
        const contents = this.view.webContents;
        contents.on("will-navigate", (event) => {
            const action = action_for_navigation({
                organization_url,
                current_url: contents.getURL(),
                target_url: event.url,
            });
            if (action === "open_in_browser") {
                event.preventDefault();
                this.#open_in_browser(event.url);
            }
        });
        contents.setWindowOpenHandler(({url}) => {
            this.#open_in_browser(url);
            return {action: "deny"};
        });
    }

    #open_in_browser(url: string): void {
        // Zulip's login page opens a link without a click, so this cannot ask
        // for one.
        if (this.#is_in_use() && this.#link_limiter.try_to_open()) {
            void open_in_browser(url);
        } else {
            console.error("Ignoring a link that nobody clicked.");
        }
    }
}
