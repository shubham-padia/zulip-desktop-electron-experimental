import type {WebContents} from "electron/main";

import {
    PAGE_STATE_CHANNEL,
    type PageMessageName,
    type PageMessages,
    type PageState,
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
            const {senderFrame: frame} = event;
            if (frame?.parent !== null || frame.origin !== organization_origin) {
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
    handle("notification_clicked", handlers.notification_clicked);
    handle("preload_started", handlers.preload_started);
}

export function send_page_state(contents: WebContents, state: PageState): void {
    contents.send(PAGE_STATE_CHANNEL, state);
}
