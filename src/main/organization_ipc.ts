import type {WebContents, WebFrameMain} from "electron/main";

import {
    LOGIN_TOKEN_CHANNEL,
    PAGE_STATE_CHANNEL,
    type PageMessageName,
    type PageMessages,
    type PageState,
    WEB_APP_COMMAND_CHANNEL,
    type WebAppCommand,
    login_token_key_schema,
    page_message_channel,
    page_message_schemas,
} from "../shared/organization_ipc.ts";

type PageMessageHandlers = {
    [Name in PageMessageName]: (value: PageMessages[Name]) => void;
};

export function handle_page_messages(
    contents: WebContents,
    organization_origin: string,
    handlers: PageMessageHandlers,
): void {
    function handle<Name extends PageMessageName>(
        name: Name,
        handler: PageMessageHandlers[Name],
    ): void {
        contents.ipc.on(page_message_channel(name), (event, value: unknown) => {
            if (!is_from_organization(event.senderFrame, organization_origin)) {
                return;
            }
            const result = page_message_schemas[name].safeParse(value);
            if (result.success) {
                handler(result.data);
            } else {
                console.error(`A page sent an invalid ${name}.`);
            }
        });
    }

    handle("unread_count", handlers.unread_count);
    handle("organization_changed", handlers.organization_changed);
    handle("user", handlers.user);
    handle("notification_clicked", handlers.notification_clicked);
    handle("preload_started", handlers.preload_started);
}

export function handle_login_token_requests(
    contents: WebContents,
    organization_origin: string,
    handler: (key: Uint8Array) => Promise<string | undefined>,
): void {
    contents.ipc.handle(LOGIN_TOKEN_CHANNEL, async (event, key: unknown) => {
        if (!is_from_organization(event.senderFrame, organization_origin)) {
            throw new Error("This page may not send requests.");
        }
        return handler(login_token_key_schema.parse(key));
    });
}

function is_from_organization(frame: WebFrameMain | null, organization_origin: string): boolean {
    return frame?.parent === null && frame.origin === organization_origin;
}

export function send_page_state(contents: WebContents, state: PageState): void {
    contents.send(PAGE_STATE_CHANNEL, state);
}

export function send_web_app_command(contents: WebContents, command: WebAppCommand): void {
    contents.send(WEB_APP_COMMAND_CHANNEL, command);
}
