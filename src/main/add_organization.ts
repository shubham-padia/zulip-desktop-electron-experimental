import type {SaveFailure} from "../shared/save_failure.ts";
import type {FindOrganizationResult} from "../shared/shell_ipc.ts";

import {describe_failure} from "./change_saver.ts";
import type {OrganizationIcons} from "./organization_icons.ts";
import type {Organization, OrganizationStore} from "./organization_store.ts";
import * as server_address from "./server_address.ts";
import {type Fetch, type ServerSettings, fetch_server_settings} from "./server_settings.ts";
import * as shell_protocol from "./shell_protocol.ts";

// Finds organizations by their address, and adds one of those that it found.
export class OrganizationFinder {
    readonly #organizations: OrganizationStore;
    // The answers of servers, by the URL of the organization.
    readonly #found = new Map<string, ServerSettings>();

    readonly #icons: OrganizationIcons;
    readonly #fetch: Fetch;
    readonly #last_used: (organization_ids: readonly string[]) => string | undefined;

    constructor({
        organizations,
        icons,
        fetch,
        last_used,
    }: {
        organizations: OrganizationStore;
        icons: OrganizationIcons;
        fetch: Fetch;
        // Chooses one of several accounts on a server.
        last_used: (organization_ids: readonly string[]) => string | undefined;
    }) {
        this.#fetch = fetch;
        this.#last_used = last_used;
        this.#icons = icons;
        this.#organizations = organizations;
    }

    async find({address}: {address: string}): Promise<FindOrganizationResult> {
        const server_url = server_address.parse_organization_address(address);
        if (server_url === undefined) {
            return {status: "invalid_address"};
        }

        const result = await fetch_server_settings(this.#fetch, server_url);
        if (result.status !== "ok") {
            return {...result, url: server_url};
        }

        const {server_settings} = result;
        const organization_id = this.#last_used(this.#existing_ids(server_settings.url));
        if (organization_id !== undefined) {
            return {status: "already_added", organization_id};
        }
        const icon_name = await this.#icons.fetch_file_name(server_settings.icon_url);
        this.#found.set(server_settings.url, server_settings);
        return {
            status: "found",
            url: server_settings.url,
            name: server_settings.name,
            icon_url: icon_name && shell_protocol.get_icon_address(icon_name),
        };
    }

    add({url}: {url: string}): SaveFailure | null {
        const server_settings = this.#found.get(url);
        if (server_settings === undefined || this.#existing_ids(url).length > 0) {
            throw new Error("This organization cannot be added.");
        }
        return this.#activate(() => this.#organizations.add(server_settings));
    }

    // The new one gets a session of its own, so the user can log in again.
    add_account({organization_id}: {organization_id: string}): SaveFailure | null {
        const organization = this.#organizations.get(organization_id);
        if (organization === undefined) {
            throw new Error("There is no organization with this ID.");
        }
        return this.#activate(() => this.#organizations.add_account(organization));
    }

    #activate(add: () => Organization): SaveFailure | null {
        try {
            const {organization_id} = add();
            this.#organizations.set_active(organization_id);
        } catch (error) {
            console.error("Could not save an organization.", error);
            return describe_failure(error);
        }
        return null;
    }

    // Compares what the server calls itself, because people can type the same
    // address in several ways.
    #existing_ids(url: string): string[] {
        return this.#organizations.organizations
            .filter((organization) => organization.url === url)
            .map(({organization_id}) => organization_id);
    }
}
