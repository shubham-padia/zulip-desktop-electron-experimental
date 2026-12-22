import {WebContentsView, session} from "electron/main";

import {open_in_browser} from "./external_browser.ts";
import {LinkLimiter} from "./link_limiter.ts";
import {action_for_navigation} from "./links.ts";
import type {Organization} from "./organization_store.ts";
import {organization_page_may_use, set_permission_policy} from "./permissions.ts";

// The web app of one organization.  It keeps running while another
// organization is on screen, so that its notifications and unread count work.
export class OrganizationPage {
    readonly view: WebContentsView;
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
        this.#is_in_use = is_in_use;
        const organization_session = session.fromPartition(organization.session_partition);
        set_permission_policy(organization_session, (permission, origin) =>
            organization_page_may_use(permission, {
                is_known_origin: origin === new URL(organization.url).origin,
            }),
        );
        this.view = new WebContentsView({webPreferences: {session: organization_session}});
        this.#handle_links(organization.url);
        void this.view.webContents.loadURL(organization.url).catch(() => {
            // Electron logs the error.
        });
    }

    close(): void {
        this.view.webContents.close();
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
