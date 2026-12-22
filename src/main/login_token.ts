import {setTimeout} from "node:timers/promises";

import {type WebContents, clipboard} from "electron/main";

import {decrypt_token} from "./encrypted_token.ts";

const CHECK_INTERVAL_MILLISECONDS = 1000;

// Waits until the user has logged in with the browser and copied the token for
// this key from there.  Returns undefined if the page goes away first.
//
// Only reads the clipboard while the user is on the page that asks for it.
export async function wait_for_login_token(
    contents: WebContents,
    key: Uint8Array,
    signal: AbortSignal,
): Promise<string | undefined> {
    while (!signal.aborted) {
        if (contents.isFocused()) {
            const token = decrypt_token(key, await clipboard.readText());
            if (token !== undefined) {
                return token;
            }
        }
        await setTimeout(CHECK_INTERVAL_MILLISECONDS);
    }
    return undefined;
}
