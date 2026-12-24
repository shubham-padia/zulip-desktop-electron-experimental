import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {setTimeout} from "node:timers/promises";
import {pathToFileURL} from "node:url";

import {shell} from "electron/common";

// Long enough for a browser to start and read the file.
const REDIRECT_LIFETIME_MILLISECONDS = 60_000;

export async function open_in_browser(link: string): Promise<void> {
    const url = URL.parse(link);
    if (url === null) {
        return;
    }
    try {
        await open_url(url);
    } catch {
        // The error could contain the link, and links are private.
        console.error("Could not open a link in the browser.");
    }
}

async function open_url(url: URL): Promise<void> {
    if (["http:", "https:", "mailto:"].includes(url.protocol)) {
        await shell.openExternal(url.href);
        return;
    }

    // Any other scheme can start a program with an argument that the author of
    // the link chose, which is not safe for every program.  Browsers know which
    // schemes are dangerous and ask the user first, so send the link through
    // the browser.  See CVE-2020-10857.
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "zulip-redirect-"));
    try {
        const file_path = path.join(directory, "redirect.html");
        await fs.writeFile(file_path, build_redirect_page(url));
        await shell.openExternal(pathToFileURL(file_path).href);
        await setTimeout(REDIRECT_LIFETIME_MILLISECONDS, undefined, {ref: false});
    } finally {
        await fs.rm(directory, {recursive: true, force: true});
    }
}

function build_redirect_page(url: URL): string {
    const href = url.href
        .replaceAll("&", "&amp;")
        .replaceAll('"', "&quot;")
        .replaceAll("<", "&lt;");
    return `<!doctype html>
<html>
    <head>
        <meta charset="utf-8" />
        <meta http-equiv="refresh" content="0; url=${href}" />
        <title>Zulip</title>
    </head>
    <body>
        <a href="${href}">${href}</a>
    </body>
</html>
`;
}
