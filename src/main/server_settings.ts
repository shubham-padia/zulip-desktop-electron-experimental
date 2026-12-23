import * as z from "zod/mini";

import {clean_text} from "../shared/clean_text.ts";
import {type ServerFailure, failure_from_error} from "../shared/connection.ts";

import {read_response} from "./read_response.ts";

// What a Zulip server says about one of its organizations.
export type ServerSettings = {
    url: string;
    name: string;
    icon_url: string | null;
    server_version: string;
    feature_level: number;
};

export type ServerSettingsResult =
    | {status: "ok"; server_settings: ServerSettings}
    | ServerFailure
    // Something answered, but it is not a Zulip organization.
    | {status: "not_zulip"};

export type Fetch = (url: string, options: RequestInit) => Promise<Response>;

export const UNKNOWN_VERSION = "unknown";

const response_schema = z.pipe(
    z.object({
        // Servers before Zulip 9.0 only send realm_uri.
        realm_url: z.optional(z.url({protocol: /^https?$/})),
        realm_uri: z.url({protocol: /^https?$/}),
        // Missing if the address belongs to a server with several
        // organizations, and not to one of them.
        realm_name: z.string(),
        realm_icon: z.string(),
        zulip_version: z._default(z.string(), UNKNOWN_VERSION),
        zulip_feature_level: z._default(z.number(), 0),
    }),
    z.transform((response): ServerSettings => {
        const url = new URL(response.realm_url ?? response.realm_uri).origin;
        return {
            url,
            name: clean_text(response.realm_name) ?? new URL(url).host,
            icon_url: parse_icon_address(response.realm_icon, url),
            server_version: clean_text(response.zulip_version) ?? UNKNOWN_VERSION,
            feature_level: response.zulip_feature_level,
        };
    }),
);

const TIMEOUT_MILLISECONDS = 30_000;

// A real answer has a few kilobytes.
const MAXIMUM_BYTES = 1024 * 1024;

// The app fetches this address, so it must not name a file on this computer.
function parse_icon_address(address: string, server_url: string): string | null {
    const url = URL.parse(address, server_url);
    return url !== null && ["http:", "https:"].includes(url.protocol) ? url.href : null;
}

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

// For a server that has not answered yet.
export function unknown_server(url: string): ServerSettings {
    return {
        url,
        name: new URL(url).host,
        icon_url: null,
        server_version: UNKNOWN_VERSION,
        feature_level: 0,
    };
}

export async function fetch_server_settings(
    fetch: Fetch,
    server_url: string,
    abort_signal?: AbortSignal,
): Promise<ServerSettingsResult> {
    let response;
    let body: unknown;
    try {
        response = await fetch(new URL("/api/v1/server_settings", server_url).href, {
            // Chromium holds back a request while its cache waits for an
            // earlier one to the same address, which may be stuck.
            cache: "no-store",
            signal: AbortSignal.any([
                AbortSignal.timeout(TIMEOUT_MILLISECONDS),
                ...(abort_signal ? [abort_signal] : []),
            ]),
        });
        if (response.status >= 500) {
            return {status: "server_error", http_status: response.status};
        }
        const content = await read_response(response, MAXIMUM_BYTES);
        if (content === "too_large") {
            return {status: "not_zulip"};
        }
        body = JSON.parse(new TextDecoder().decode(content));
    } catch (error) {
        if (error instanceof SyntaxError) {
            return {status: "not_zulip"};
        }
        return failure_from_error(String(error));
    }

    const result = response_schema.safeParse(body);
    if (!result.success) {
        return {status: "not_zulip"};
    }
    const server_settings = result.data;
    if (server_url.startsWith("https:")) {
        // Never leave an encrypted connection because of what a server says.
        server_settings.url = server_settings.url.replace(/^http:/, "https:");
    }
    return {status: "ok", server_settings};
}
