import type {SaveFailure} from "../shared/save_failure.ts";
import type {FindOrganizationResult} from "../shared/shell_ipc.ts";

import {describe_failure} from "./change_saver.ts";
import type {OrganizationIcons} from "./organization_icons.ts";
import type {Organization, OrganizationStore} from "./organization_store.ts";
import {
    type Fetch,
    type ServerSettings,
    fetch_server_settings,
    parse_organization_address,
} from "./server_settings.ts";
import {icon_address} from "./shell_protocol.ts";

// Finds organizations by their address, and adds one of those that it found.
export class OrganizationFinder {
    readonly #organizations: OrganizationStore;
    // The answers of servers, by the URL of the organization.
    readonly #found = new Map<string, ServerSettings>();

    readonly #icons: OrganizationIcons;
    readonly #fetch: Fetch;

    constructor(organizations: OrganizationStore, icons: OrganizationIcons, fetch: Fetch) {
        this.#fetch = fetch;
        this.#icons = icons;
        this.#organizations = organizations;
    }

    async find({address}: {address: string}): Promise<FindOrganizationResult> {
        const server_url = parse_organization_address(address);
        if (server_url === undefined) {
            return {status: "invalid_address"};
        }

        const result = await fetch_server_settings(this.#fetch, server_url);
        if (result.status !== "ok") {
            return {...result, url: server_url};
        }

        const {server_settings} = result;
        const existing_organization = this.#get_existing(server_settings.url);
        if (existing_organization !== undefined) {
            const {organization_id} = existing_organization;
            return {status: "already_added", organization_id};
        }
        const icon_name = await this.#icons.fetch_file_name(server_settings.icon_url);
        this.#found.set(server_settings.url, server_settings);
        return {
            status: "found",
            url: server_settings.url,
            name: server_settings.name,
            icon_url: icon_name && icon_address(icon_name),
        };
    }

    add({url}: {url: string}): SaveFailure | null {
        const server_settings = this.#found.get(url);
        if (server_settings === undefined || this.#get_existing(url) !== undefined) {
            throw new Error("This organization cannot be added.");
        }
        return this.#activate(() => this.#organizations.add(server_settings));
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
    #get_existing(url: string): Organization | undefined {
        return this.#organizations.organizations.find((organization) => organization.url === url);
    }
}
