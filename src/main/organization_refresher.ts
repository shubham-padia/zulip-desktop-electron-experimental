import {isDeepStrictEqual} from "node:util";

import type {OrganizationStore} from "./organization_store.ts";
import {type Fetch, fetch_server_settings} from "./server_settings.ts";

// A page can ask for this as often as it likes, but must not keep the disk or
// its server busy.
const TIME_BETWEEN_REFRESHES_MILLISECONDS = 3000;

// Follows changes to the name, icon and version of one organization.
export class OrganizationRefresher {
    readonly #organization_id: string;
    readonly #organizations: OrganizationStore;
    readonly #fetch: Fetch;
    #timer: NodeJS.Timeout | undefined;
    #is_refresh_needed = false;
    #abort_controller = new AbortController();

    constructor({
        organization_id,
        organizations,
        fetch,
    }: {
        organization_id: string;
        organizations: OrganizationStore;
        fetch: Fetch;
    }) {
        this.#organization_id = organization_id;
        this.#organizations = organizations;
        this.#fetch = fetch;
    }

    // Asks the server now, or a little later if the app has just done so.
    refresh(): void {
        if (this.#timer !== undefined) {
            this.#is_refresh_needed = true;
            return;
        }
        this.#is_refresh_needed = false;
        this.#timer = setTimeout(() => {
            this.#timer = undefined;
            if (this.#is_refresh_needed) {
                this.refresh();
            }
        }, TIME_BETWEEN_REFRESHES_MILLISECONDS);
        void this.#ask_server();
    }

    async #ask_server(): Promise<void> {
        const url = this.#organizations.get(this.#organization_id)?.url;
        if (url === undefined) {
            return;
        }
        // An older answer must not replace a newer one.
        this.#abort_controller.abort();
        this.#abort_controller = new AbortController();
        const {signal} = this.#abort_controller;
        const result = await fetch_server_settings(this.#fetch, url, signal);
        // The user may have removed the organization in the meantime.
        const organization = this.#organizations.get(this.#organization_id);
        if (signal.aborted || result.status !== "ok" || organization === undefined) {
            return;
        }
        const server_settings = {...result.server_settings, url};
        if (isDeepStrictEqual({...organization, ...server_settings}, organization)) {
            return;
        }
        try {
            this.#organizations.update(this.#organization_id, server_settings);
        } catch (error) {
            // The app asks again when the page loads the next time.
            console.error("Could not save the new settings of an organization.", error);
        }
    }
}
