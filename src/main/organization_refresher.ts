import {isDeepStrictEqual} from "node:util";

import {had_same_address} from "./organization_addresses.ts";
import type {OrganizationStore} from "./organization_store.ts";
import {type Fetch, fetch_server_settings} from "./server_settings.ts";

// A page can ask for this as often as it likes, but must not keep the disk or
// its server busy.
const TIME_BETWEEN_REFRESHES_MILLISECONDS = 3000;

// Follows changes to the name, icon, version and address of one organization.
export class OrganizationRefresher {
    readonly #organization_id: string;
    readonly #organizations: OrganizationStore;
    readonly #fetch: Fetch;
    readonly #may_move: () => boolean;
    #timer: NodeJS.Timeout | undefined;
    #is_refresh_needed = false;
    // Two addresses can name each other, so follow only one move until the next
    // start.
    #has_moved = false;
    #abort_controller = new AbortController();

    constructor({
        organization_id,
        organizations,
        fetch,
        may_move,
    }: {
        organization_id: string;
        organizations: OrganizationStore;
        fetch: Fetch;
        // Following a server to a new address closes the page.  This says whether
        // that is possible without losing what the user has written in it.
        may_move: () => boolean;
    }) {
        this.#organization_id = organization_id;
        this.#organizations = organizations;
        this.#fetch = fetch;
        this.#may_move = may_move;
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
        const is_moving =
            !this.#has_moved &&
            result.status === "ok" &&
            result.server_settings.url !== url &&
            (await this.#has_moved_to(result.server_settings.url, signal)) &&
            // Both answers can take a while, and the user may have added the new
            // address in the meantime.
            this.#can_move_to(result.server_settings.url) &&
            this.#may_move();
        // The user may have removed the organization in the meantime.
        const organization = this.#organizations.get(this.#organization_id);
        if (signal.aborted || result.status !== "ok" || organization === undefined) {
            return;
        }
        const new_url = is_moving ? result.server_settings.url : url;
        const server_settings = {
            ...result.server_settings,
            url: new_url,
            ...(is_moving && {
                earlier_urls: [...new Set([...(organization.earlier_urls ?? []), url])].filter(
                    (earlier_url) => earlier_url !== new_url,
                ),
            }),
        };
        if (isDeepStrictEqual({...organization, ...server_settings}, organization)) {
            return;
        }
        try {
            if (is_moving) {
                // The new page asks the server again while this saves.
                this.#has_moved = true;
                console.log("Following an organization to the new address of its server.");
            }
            this.#organizations.update(this.#organization_id, server_settings);
        } catch (error) {
            // The app asks again when the page loads the next time.
            if (is_moving) {
                this.#has_moved = false;
            }
            console.error("Could not save the new settings of an organization.", error);
        }
    }

    // Two accounts on one server move together.  But an organization that the
    // user already has at the new address is a different one.
    #can_move_to(new_url: string): boolean {
        const organization = this.#organizations.get(this.#organization_id);
        return (
            organization !== undefined &&
            this.#organizations.organizations.every(
                (other) => other.url !== new_url || had_same_address(other, organization),
            )
        );
    }

    // The user has to log in again there, so make sure that Zulip answers.
    async #has_moved_to(new_url: string, signal: AbortSignal): Promise<boolean> {
        // An address that only leads back to the old one is not a new address.
        const fetch: Fetch = async (url, options) =>
            this.#fetch(url, {...options, redirect: "error"});
        const result = await fetch_server_settings(fetch, new_url, signal);
        return result.status === "ok" && result.server_settings.url === new_url;
    }
}
