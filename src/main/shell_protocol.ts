import fs from "node:fs/promises";
import path from "node:path";

import {protocol} from "electron/main";

import {find_bundle_file} from "./bundle_file.ts";

const SCHEME = "app";

export const SHELL_ORIGIN = `${SCHEME}://shell`;

const ICONS_PATH = "/organization-icons/";

const CONTENT_SECURITY_POLICY = [
    "default-src 'none'",
    "font-src 'self'",
    "img-src 'self' data:",
    "media-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
].join("; ");

// Must be called before the app is ready.
export function register_shell_scheme(): void {
    protocol.registerSchemesAsPrivileged([
        {scheme: SCHEME, privileges: {standard: true, secure: true}},
    ]);
}

// Serves the shell and the icons of organizations from a scheme of our own.  A
// file: URL would give the shell access to every file that the user can read.
export function serve_shell({
    bundle_directory,
    icons_directory,
}: {
    bundle_directory: string;
    icons_directory: string;
}): void {
    protocol.handle(SCHEME, async (request) => {
        const url = new URL(request.url);
        let directory = bundle_directory;
        if (url.pathname.startsWith(ICONS_PATH)) {
            directory = icons_directory;
            url.pathname = url.pathname.slice(ICONS_PATH.length);
        }
        const file = find_bundle_file(directory, url);
        if (file === undefined) {
            return new Response(null, {status: 404});
        }
        let content;
        try {
            content = await fs.readFile(path.join(directory, file.relative_path));
        } catch {
            return new Response(null, {status: 404});
        }
        return new Response(new Uint8Array(content), {
            headers: {
                "Content-Security-Policy": CONTENT_SECURITY_POLICY,
                "Content-Type": file.content_type,
                "X-Content-Type-Options": "nosniff",
            },
        });
    });
}

export function get_icon_address(file_name: string): string {
    return `${SHELL_ORIGIN}${ICONS_PATH}${file_name}`;
}
