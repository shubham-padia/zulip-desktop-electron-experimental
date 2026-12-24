import {notification_text} from "../shared/notification_text.ts";
import {ORGANIZATION_ID_SWITCH} from "../shared/organization_ipc.ts";

import type {ElectronBridge} from "./electron_bridge.ts";
import {send_page_message} from "./page_messages.ts";
import {page_state} from "./page_state.ts";
import {get_switch_value} from "./switch_value.ts";

const EVENT_TYPES = ["click", "close", "error", "show"];

export const new_notification: ElectronBridge["new_notification"] = (title, options, dispatch) => {
    const {account_name} = page_state;
    const full_title = account_name === null ? title : `${title} (${account_name})`;
    const {body = "", tag = ""} = options;
    const notification = new Notification(full_title, {
        ...options,
        body: notification_text(body, process),
        // A new notification replaces the one with the same tag, also if it
        // comes from another session.  Two accounts on one server get the same
        // messages, and the web app uses the ID of the message.
        tag: tag === "" ? "" : `${get_switch_value(ORGANIZATION_ID_SWITCH)}:${tag}`,
        // The web app plays a sound itself.
        silent: true,
    });
    for (const type of EVENT_TYPES) {
        notification.addEventListener(type, (event) => {
            if (type === "click") {
                send_page_message("notification_clicked");
            }
            // Only plain values can cross into the web app's world.
            const {bubbles, cancelable} = event;
            if (!dispatch(type, {bubbles, cancelable})) {
                event.preventDefault();
            }
        });
    }
    const {dir, icon, lang} = notification;
    return {
        body,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- This belongs to the web app.
        data: notification.data,
        dir,
        icon,
        lang,
        tag,
        // Not the full one.  A server must not learn about the other account.
        title,
        close() {
            notification.close();
        },
    };
};
