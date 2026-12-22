import {net} from "electron/main";

import type {AddOrganizationResult} from "../shared/shell_ipc.ts";

import type {OrganizationStore} from "./organization_store.ts";
import {fetch_server_settings, parse_organization_address} from "./server_settings.ts";

export async function add_organization(
    organizations: OrganizationStore,
    {address}: {address: string},
): Promise<AddOrganizationResult> {
    const server_url = parse_organization_address(address);
    if (server_url === undefined) {
        return {status: "invalid_address"};
    }

    const result = await fetch_server_settings(
        async (url, options) => net.fetch(url, options),
        server_url,
    );
    if (result.status !== "ok") {
        return result;
    }

    // Compare what the server calls itself, because people can type the same
    // address in several ways.
    const existing_organization = organizations.organizations.find(
        (organization) => organization.url === result.server_settings.url,
    );
    if (existing_organization !== undefined) {
        organizations.set_active(existing_organization.organization_id);
        return {status: "already_added"};
    }

    const {organization_id} = organizations.add(result.server_settings);
    organizations.set_active(organization_id);
    return {status: "added"};
}
