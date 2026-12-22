import {$t, isolate} from "../shared/i18n.ts";

import {had_same_address} from "./organization_addresses.ts";
import type {Organization} from "./organization_store.ts";

// Tells several accounts on one server apart.  People with only one account
// there see no difference.

export function has_other_account(
    organization: Organization,
    organizations: readonly Organization[],
): boolean {
    return other_accounts(organization, organizations).length > 0;
}

// Returns null if the app does not know who has logged in.
export function account_name(
    organization: Organization,
    organizations: readonly Organization[],
): string | null {
    const {user} = organization;
    if (user === undefined) {
        return null;
    }
    const is_name_used_twice = other_accounts(organization, organizations).some(
        (other) => other.user?.full_name === user.full_name,
    );
    return is_name_used_twice ? user.email : user.full_name;
}

export function is_named_as_logged_out(
    organization: Organization,
    organizations: readonly Organization[],
    {is_logged_out}: {is_logged_out: boolean},
): boolean {
    // Otherwise, the server may be down, so do not guess.
    return (
        is_logged_out &&
        organization.user === undefined &&
        has_other_account(organization, organizations)
    );
}

export function display_name(
    organization: Organization,
    organizations: readonly Organization[],
    state: {is_logged_out: boolean},
): string {
    if (!has_other_account(organization, organizations)) {
        return organization.name;
    }
    const name = isolate(organization.name);
    const user = account_name(organization, organizations);
    if (user !== null) {
        return $t({defaultMessage: "{name} ({user})"}, {name, user: isolate(user)});
    }
    return is_named_as_logged_out(organization, organizations, state)
        ? $t({defaultMessage: "{name} (not logged in)"}, {name})
        : organization.name;
}

function other_accounts(
    organization: Organization,
    organizations: readonly Organization[],
): Organization[] {
    return organizations.filter(
        (other) =>
            other.organization_id !== organization.organization_id &&
            had_same_address(other, organization),
    );
}
