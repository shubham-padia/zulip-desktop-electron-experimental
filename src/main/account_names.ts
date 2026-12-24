import {$t, isolate} from "../shared/i18n.ts";

import {had_same_address} from "./organization_addresses.ts";
import type {Organization} from "./organization_store.ts";

// Some languages need characters that nobody can see, so a name can start with
// one.  Unicode counts the empty Braille pattern as a symbol.
const VISIBLE_CHARACTER = /[^\s\p{Control}\p{Default_Ignorable_Code_Point}\u{2800}]/u;

// Tells several accounts on one server apart.  People with only one account
// there see no difference.

export function has_other_account(
    organization: Organization,
    organizations: readonly Organization[],
): boolean {
    return get_other_accounts(organization, organizations).length > 0;
}

// Returns null if the app does not know who has logged in.
export function get_account_name(
    organization: Organization,
    organizations: readonly Organization[],
): string | null {
    const {user} = organization;
    if (user === undefined) {
        return null;
    }
    const is_name_used_twice = get_other_accounts(organization, organizations).some(
        (other) => other.user?.full_name === user.full_name,
    );
    return is_name_used_twice ? user.email : user.full_name;
}

// What the shell shows on and beside the icon.  The mark is the first letter of
// the name, or a number if two accounts have the same letter.
export function describe_account(
    organization: Organization,
    organizations: readonly Organization[],
): {mark: string; email: string} | null {
    const {user} = organization;
    const others = get_other_accounts(organization, organizations);
    if (user === undefined || others.length === 0) {
        return null;
    }
    const accounts = [organization, ...others];
    const letters = accounts
        .map((account) => get_account_name(account, organizations))
        .filter((name) => name !== null)
        .map((name) => get_first_letter(name));
    // The order of the IDs means nothing, but unlike the order of the list, it
    // never changes.
    const position = others.filter(
        (other) => other.organization_id < organization.organization_id,
    ).length;
    return {
        mark: new Set(letters).size === letters.length ? letters[0]! : String(position + 1),
        email: user.email,
    };
}

function get_first_letter(name: string): string {
    // A letter can be more than one character for the computer.
    const letters = [...new Intl.Segmenter().segment(name)].map(({segment}) => segment);
    const first = letters.find((letter) => VISIBLE_CHARACTER.test(letter));
    return first?.toLocaleUpperCase() ?? "";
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

export function get_display_name(
    organization: Organization,
    organizations: readonly Organization[],
    state: {is_logged_out: boolean},
): string {
    if (!has_other_account(organization, organizations)) {
        return organization.name;
    }
    const name = isolate(organization.name);
    const user = get_account_name(organization, organizations);
    if (user !== null) {
        return $t({defaultMessage: "{name} ({user})"}, {name, user: isolate(user)});
    }
    return is_named_as_logged_out(organization, organizations, state)
        ? $t({defaultMessage: "{name} (not logged in)"}, {name})
        : organization.name;
}

function get_other_accounts(
    organization: Organization,
    organizations: readonly Organization[],
): Organization[] {
    return organizations.filter(
        (other) =>
            other.organization_id !== organization.organization_id &&
            had_same_address(other, organization),
    );
}
