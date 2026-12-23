import {parse_invitation} from "./server_settings.ts";

type LinkAction = "open_here" | "open_in_browser";

// Decides what to do when a page itself navigates somewhere else, for example
// because the user clicked a link.
//
// Redirects from a server are not decided here.  Some servers sit behind a
// login page on another site, and send the user there with a redirect.  On
// that site, let the user move around until it sends them back.
export function action_for_navigation({
    organization_url,
    current_url,
    target_url,
}: {
    organization_url: string;
    current_url: string;
    target_url: string;
}): LinkAction {
    const {origin} = new URL(organization_url);
    const is_leaving = URL.parse(current_url)?.origin === origin;
    const target = URL.parse(target_url);
    if (target?.origin === origin) {
        return "open_here";
    }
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
    const url = URL.parse(page_url);
    return (
        url?.origin !== new URL(organization_url).origin ||
        LOGIN_PATHS.some((login_path) => url.pathname.startsWith(login_path))
    );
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
    const url = URL.parse(page_url);
    return (
        url?.origin === new URL(organization_url).origin &&
        url.pathname === "/accounts/send_confirm/"
    );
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
    const url = URL.parse(page_url);
    return (
        url?.origin === new URL(organization_url).origin &&
        (url.pathname === "/login/" ||
            // This only asks for an email address, as an invitation does.
            url.pathname === "/register/" ||
            is_waiting_for_email({organization_url, page_url}) ||
            // These stay when an invitation has expired.
            parse_invitation(page_url, organization_url) !== undefined)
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
    const {origin} = new URL(organization_url);
    const target = URL.parse(target_url);
    return (
        URL.parse(current_url)?.origin === origin &&
        target?.origin === origin &&
        target.searchParams.has("desktop_flow_otp")
    );
}

type NewWindowAction = "download" | "open_in_browser";

// Decides what to do when a page asks for a new window.  The browser may not be
// logged in to the organization, so the app itself downloads uploaded files.
export function action_for_new_window({
    organization_url,
    current_url,
    target_url,
}: {
    organization_url: string;
    current_url: string;
    target_url: string;
}): NewWindowAction {
    const is_own_page = URL.parse(current_url)?.origin === new URL(organization_url).origin;
    return is_own_page && is_uploaded_file(organization_url, target_url)
        ? "download"
        : "open_in_browser";
}

export function is_uploaded_file(organization_url: string, target_url: string): boolean {
    const target = URL.parse(target_url);
    return (
        target?.origin === new URL(organization_url).origin &&
        target.pathname.startsWith("/user_uploads/")
    );
}
