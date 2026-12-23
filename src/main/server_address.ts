// The paths that Zulip puts in the invitations that it sends, and in those that
// people share.  Its keys have 24 characters, and once had 40.
const INVITATION_PATH = /^\/(?:accounts\/do_confirm|join)\/(?:[\da-z]{24}|[\da-z]{40})\/?$/;

// Like parse_server_address, but also understands the name of an organization on
// Zulip Cloud.
export function parse_organization_address(address: string): string | undefined {
    return parse_typed_address(address)?.origin;
}

// Returns the invitation to an organization in the address that the user typed,
// without anything else that a link can have.
export function parse_invitation(address: string, organization_url: string): string | undefined {
    const url = parse_typed_address(address);
    return url?.origin === organization_url && INVITATION_PATH.test(url.pathname)
        ? `${url.origin}${url.pathname}`
        : undefined;
}

function parse_typed_address(address: string): URL | undefined {
    // "https//chat.zulip.org" would lead to a server with the name "https".
    const trimmed_address = address.trim().replace(/^(https?):?\/+/i, "$1://");
    // Every Zulip Cloud organization has an address of this form.
    const is_cloud_name =
        /^[\da-z-]+$/i.test(trimmed_address) && trimmed_address.toLowerCase() !== "localhost";
    return parse_url(is_cloud_name ? `${trimmed_address}.zulipchat.com` : trimmed_address);
}

// Turns an address such as "chat.zulip.org" into the origin of a server.
// Returns undefined if that is not possible.
export function parse_server_address(address: string): string | undefined {
    return parse_url(address)?.origin;
}

function parse_url(address: string): URL | undefined {
    const trimmed_address = address.trim();
    const has_scheme = /^[a-z][\d+.a-z-]*:\/\//i.test(trimmed_address);
    const default_scheme = /^localhost(?::|\/|$)/i.test(trimmed_address) ? "http" : "https";
    const url = URL.parse(has_scheme ? trimmed_address : `${default_scheme}://${trimmed_address}`);
    if (
        url === null ||
        !["http:", "https:"].includes(url.protocol) ||
        // This is an email address, or has a password that nobody asked for.
        url.username !== "" ||
        url.password !== ""
    ) {
        return undefined;
    }
    return url;
}
