import * as server_address from "./server_address.ts";

// Returns undefined for an address on any other server.
function parse_own_url(organization_url: string, url: string): URL | undefined {
    const parsed_url = URL.parse(url);
    return parsed_url?.origin === new URL(organization_url).origin ? parsed_url : undefined;
}

export function is_own_url(organization_url: string, url: string): boolean {
    return parse_own_url(organization_url, url) !== undefined;
}

type LinkAction = "open_here" | "open_in_browser";

// Decides what to do when a page itself navigates somewhere else, for example
// because the user clicked a link.
//
// Redirects from a server are not decided here. Some servers sit behind a
// login page on another site, and send the user there with a redirect. On
// that site, let the user move around until it sends them back.
export function get_action_for_navigation({
    organization_url,
    current_url,
    target_url,
}: {
    organization_url: string;
    current_url: string;
    target_url: string;
}): LinkAction {
    if (is_own_url(organization_url, target_url)) {
        return "open_here";
    }
    const is_leaving = is_own_url(organization_url, current_url);
    const target = URL.parse(target_url);
    const is_web_page = target?.protocol === "https:" || target?.protocol === "http:";
    return is_leaving || !is_web_page ? "open_in_browser" : "open_here";
}

// Whether a link leads to a view of an organization's web app, such as a
// message, and not to another page on its server.
export function is_web_app_link(organization_url: string, target_url: string): boolean {
    const {origin} = new URL(organization_url);
    const target = URL.parse(target_url);
    // Anything else in the address, even an empty query, would load the web app
    // again.
    return target !== null && target.hash !== "" && target.href === `${origin}/${target.hash}`;
}

// Zulip sends everyone who is not logged in to a page below one of these.
const LOGIN_PATHS = ["/login/", "/accounts/", "/join/", "/register/"];

// Also a page on another site, because an organization can log people in there.
export function is_login_page({
    organization_url,
    page_url,
}: {
    organization_url: string;
    page_url: string;
}): boolean {
    const url = parse_own_url(organization_url, page_url);
    return url === undefined || has_login_path(url);
}

function has_login_path({pathname}: URL): boolean {
    return LOGIN_PATHS.some((login_path) => pathname.startsWith(login_path));
}

// Whether a page tells the user to look for the email that Zulip sent, with the
// link that goes on.
export function is_waiting_for_email({
    organization_url,
    page_url,
}: {
    organization_url: string;
    page_url: string;
}): boolean {
    return parse_own_url(organization_url, page_url)?.pathname === "/accounts/send_confirm/";
}

// Whether an invitation can replace a page of somebody who is not logged in.
// Zulip's other pages can have the form for a new account.
export function has_nothing_to_lose({
    organization_url,
    page_url,
}: {
    organization_url: string;
    page_url: string;
}): boolean {
    const url = parse_own_url(organization_url, page_url);
    return (
        url !== undefined &&
        (url.pathname === "/login/" ||
            // This only asks for an email address, as an invitation does.
            url.pathname === "/register/" ||
            is_waiting_for_email({organization_url, page_url}) ||
            // These stay when an invitation has expired.
            server_address.parse_invitation(page_url, organization_url) !== undefined)
    );
}

// Whether this is the link that Zulip's login page opens by itself, so that the
// user can log in with the browser.
export function is_browser_login_link({
    organization_url,
    current_url,
    target_url,
}: {
    organization_url: string;
    current_url: string;
    target_url: string;
}): boolean {
    return (
        is_own_url(organization_url, current_url) &&
        parse_own_url(organization_url, target_url)?.searchParams.has("desktop_flow_otp") === true
    );
}

type NewWindowAction = "download" | "open_in_browser";

// Decides what to do when a page asks for a new window. The browser may not be
// logged in to the organization, so the app itself downloads uploaded files.
export function get_action_for_new_window({
    organization_url,
    current_url,
    target_url,
}: {
    organization_url: string;
    current_url: string;
    target_url: string;
}): NewWindowAction {
    const is_own_page = is_own_url(organization_url, current_url);
    return is_own_page && is_uploaded_file(organization_url, target_url)
        ? "download"
        : "open_in_browser";
}

// These only have a meaning inside the page that made them.
const PROTOCOLS_OF_PAGE = new Set(["about:", "blob:", "data:"]);

// Whether a link can mean something in the browser.
export function can_open_elsewhere(target_url: string): boolean {
    const target = URL.parse(target_url);
    return target !== null && !PROTOCOLS_OF_PAGE.has(target.protocol);
}

export function is_uploaded_file(organization_url: string, target_url: string): boolean {
    const target = parse_own_url(organization_url, target_url);
    return target?.pathname.startsWith("/user_uploads/") === true;
}

// If the user is no longer logged in, a server answers with its login page
// instead of an upload. That page can lead on to another site, where the
// organization logs people in. Any other address can have the file, because a
// server may keep its uploads elsewhere.
export function leads_from_upload_to_login(
    organization_url: string,
    redirect_chain: string[],
): boolean {
    const [first_url = ""] = redirect_chain;
    const last_own_url = redirect_chain
        .map((url) => parse_own_url(organization_url, url))
        .findLast((url) => url !== undefined);
    return (
        is_uploaded_file(organization_url, first_url) &&
        last_own_url !== undefined &&
        has_login_path(last_own_url)
    );
}

// Returns the name of a file as the user knows it.
export function get_file_name_from_url(url: string): string {
    const name = new URL(url).pathname.split("/").at(-1)!;
    try {
        return decodeURIComponent(name).replaceAll(/[\p{Cc}\p{Bidi_Control}]/gv, "_");
    } catch {
        return name;
    }
}

// Returns null if the link is not for an email.
export function get_email_address(link: string): string | null {
    const url = URL.parse(link);
    if (url?.protocol !== "mailto:") {
        return null;
    }
    try {
        const address = decodeURIComponent(url.pathname);
        // A line break could end a command where the user pastes this.
        return /\p{Cc}/v.test(address) ? url.pathname : address;
    } catch {
        return url.pathname;
    }
}
