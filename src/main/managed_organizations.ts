import {had_same_address} from "./organization_addresses.ts";
import type {Organization, OrganizationStore} from "./organization_store.ts";
import * as server_address from "./server_address.ts";
import {
    type Fetch,
    type ServerSettings,
    build_unknown_server,
    fetch_server_settings,
} from "./server_settings.ts";

const MAXIMUM_WAIT_MILLISECONDS = 5000;

// The organizations that the administrator of the computer has chosen.  The
// app adds them for the user, who has to keep at least one account on each.
export class ManagedOrganizations {
    readonly #fetch: Fetch;
    readonly #organizations: OrganizationStore;
    readonly #urls: ReadonlySet<string>;

    constructor(fetch: Fetch, organizations: OrganizationStore, addresses: readonly string[]) {
        this.#fetch = fetch;
        this.#organizations = organizations;
        this.#urls = new Set(
            addresses.flatMap((address) => {
                // The name of a server in the company's network can look like that
                // of an organization on Zulip Cloud.
                const url = server_address.parse_server_address(address);
                if (url === undefined) {
                    console.error("The administrator chose an address that is not valid.");
                    return [];
                }
                return url;
            }),
        );
    }

    is_managed(organization: Organization): boolean {
        return get_known_addresses(organization).some((address) => this.#urls.has(address));
    }

    // The user can disconnect all but the last of several accounts on a server.
    can_disconnect(organization: Organization): boolean {
        const others = this.#organizations.organizations.filter((other) => other !== organization);
        return get_known_addresses(organization)
            .filter((address) => this.#urls.has(address))
            .every((address) =>
                others.some((other) => get_known_addresses(other).includes(address)),
            );
    }

    // Asks the servers first, because one can call itself something else.  One
    // that does not answer is in the list all the same, so that the user can see
    // what is wrong.
    async add_missing(): Promise<void> {
        const missing_urls = [...this.#urls].filter((url) => !this.#is_added(url));
        const signal = AbortSignal.timeout(MAXIMUM_WAIT_MILLISECONDS);
        // Ask all servers at once, but add them in the order of the file.
        const results = await Promise.all(
            missing_urls.map(async (url) => ({
                url,
                result: await fetch_server_settings(this.#fetch, url, signal),
            })),
        );
        for (const {url, result} of results) {
            // This can also be the login page of a hotel's network.
            if (result.status === "not_zulip") {
                console.error("A server that the administrator chose does not answer like Zulip.");
            }
            try {
                this.#add(
                    result.status === "ok" ? result.server_settings : build_unknown_server(url),
                    url,
                );
            } catch (error) {
                // The disk may be full.  The next start tries again.
                console.error("Could not save an organization of the administrator.", error);
            }
        }
    }

    #add(server_settings: ServerSettings, administrator_address: string): void {
        const organization =
            this.#organizations.organizations.find(({url}) => url === server_settings.url) ??
            this.#organizations.add(server_settings);
        // The server may call itself something else.  Without this, the user could
        // remove the organization until the server answers again.  The other
        // accounts there need it too, so that the user can choose which one stays.
        for (const account of this.#organizations.organizations) {
            if (had_same_address(account, organization) && !this.is_managed(account)) {
                this.#organizations.update(account.organization_id, {administrator_address});
            }
        }
    }

    #is_added(address: string): boolean {
        return this.#organizations.organizations.some((organization) =>
            get_known_addresses(organization).includes(address),
        );
    }
}

function get_known_addresses({
    url,
    administrator_address = url,
    earlier_urls = [],
}: Organization): string[] {
    return [url, administrator_address, ...earlier_urls];
}
