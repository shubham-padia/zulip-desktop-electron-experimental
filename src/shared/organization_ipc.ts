import * as z from "zod/mini";

import {clean_text} from "./clean_text.ts";

export type User = {full_name: string; email: string};

// What an organization's page can tell the main process.  This is all that a
// server can do to the app, so keep it small, and treat every value as
// untrusted.
export type PageMessages = {
    unread_count: number;
    // There is a new name or icon.  Does not say which, because the app asks the
    // server, as it does when a page loads.
    organization_changed: undefined;
    // Who is logged in.
    user: User;
    notification_clicked: undefined;
    // Asks for the page state, now that the preload script can receive it.
    preload_started: undefined;
};

export type PageMessageName = keyof PageMessages;

export const page_message_schemas: {
    [Name in PageMessageName]: z.ZodMiniType<PageMessages[Name]>;
} = {
    unread_count: z.int().check(z.minimum(0)),
    organization_changed: z.undefined(),
    user: z.pipe(
        z.object({
            full_name: z.string(),
            // Before Zulip 7.0, only some users get this.
            delivery_email: z.nullish(z.string()),
            email: z.string(),
        }),
        z.transform((user, context): User => {
            const email = clean_text(user.delivery_email ?? "") ?? clean_text(user.email);
            if (email === undefined) {
                context.issues.push({
                    code: "custom",
                    input: user,
                    message: "Nobody has this email.",
                });
                return z.NEVER;
            }
            return {full_name: clean_text(user.full_name) ?? email, email};
        }),
    ),
    notification_clicked: z.undefined(),
    preload_started: z.undefined(),
};

export const page_message_names = Object.keys(page_message_schemas).filter(
    (name): name is PageMessageName => Object.hasOwn(page_message_schemas, name),
);

export function get_page_message_channel(name: PageMessageName): string {
    return `page-message:${name}`;
}

// What the app can ask of the web app.  The web app chose these names.
export type WebAppCommand = "logout" | "show-keyboard-shortcuts" | "show-notification-settings";

export const WEB_APP_COMMAND_CHANNEL = "web-app-command";

// The page sends its key, and gets the decrypted token or undefined.
export const LOGIN_TOKEN_CHANNEL = "page-request:login_token";

export const login_token_key_schema = z
    .instanceof(Uint8Array)
    .check(z.refine((key) => key.length === LOGIN_TOKEN_KEY_LENGTH));

export const LOGIN_TOKEN_KEY_LENGTH = 32;

export type IdleState = {
    is_idle: boolean;
    // In milliseconds, like Date.now().
    last_active_at: number;
};

// What the web app can ask about without waiting for an answer.  The main
// process sends it again whenever it changes.
export type PageState = IdleState & {
    may_play_notification_sounds: boolean;
    // The user's name, if there is another account on the same server.
    account_name: string | null;
};

export const PAGE_STATE_CHANNEL = "page-state";

// The preload script finds these in the command line, before the page starts.
export const ORGANIZATION_ID_SWITCH = "--organization-id=";
export const ORGANIZATION_ORIGIN_SWITCH = "--organization-origin=";
