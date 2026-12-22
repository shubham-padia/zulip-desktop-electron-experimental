import {ipcRenderer} from "electron/renderer";
import * as z from "zod/mini";

import {LOGIN_TOKEN_CHANNEL, LOGIN_TOKEN_KEY_LENGTH} from "../shared/organization_ipc.ts";

import type {ClipboardDecrypter} from "./electron_bridge.ts";

// The login page sends this key to the browser, where the user logs in and
// copies a token that is encrypted with it.  The web app asks for a version,
// but there is only this one.
export function decrypt_clipboard(): ClipboardDecrypter {
    const key = crypto.getRandomValues(new Uint8Array(LOGIN_TOKEN_KEY_LENGTH));
    return {version: 1, key, pasted: wait_for_login_token(key)};
}

async function wait_for_login_token(key: Uint8Array): Promise<string> {
    const token = z.optional(z.string()).parse(await ipcRenderer.invoke(LOGIN_TOKEN_CHANNEL, key));
    if (token === undefined) {
        throw new Error("The page asked for another login token.");
    }
    return token;
}
