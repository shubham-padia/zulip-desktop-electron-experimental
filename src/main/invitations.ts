import type {OrganizationPage} from "./organization_page.ts";
import type {OrganizationStore} from "./organization_store.ts";
import * as server_address from "./server_address.ts";

type InvitedPage = Pick<
    OrganizationPage,
    "is_replaceable" | "is_waiting_for_email" | "open_view" | "url"
>;

// The parts of OrganizationPages that this uses, so that a test can replace it.
type Pages = {
    readonly active_page: InvitedPage | undefined;
    get: (organization_id: string) => InvitedPage | undefined;
};

// Opens an invitation to an organization that the user has added already.
// Returns false if the address is no invitation, or if no page may give way to
// it.
export function open_invitation(
    address: string,
    organizations: OrganizationStore,
    pages: Pages,
): boolean {
    const invited = organizations.organizations.flatMap(({organization_id, url}) => {
        const invitation = server_address.parse_invitation(address, url);
        const page = pages.get(organization_id);
        return invitation !== undefined && page?.is_replaceable === true
            ? {organization_id, invitation, page}
            : [];
    });
    // The link in an email belongs to the page that waits for it.
    const target = invited.find(({page}) => page.is_waiting_for_email) ?? invited[0];
    if (target === undefined) {
        return false;
    }
    organizations.set_active(target.organization_id);
    target.page.open_view(target.invitation);
    return true;
}

// For an organization that the user has just added.  Does nothing if the address
// is no invitation.
export function open_invitation_in_new_page(address: string, pages: Pages): void {
    const {active_page} = pages;
    if (active_page === undefined) {
        return;
    }
    const invitation = server_address.parse_invitation(address, active_page.url);
    if (invitation !== undefined) {
        active_page.open_view(invitation);
    }
}
