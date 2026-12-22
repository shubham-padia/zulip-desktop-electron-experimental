import type {ElectronBridge} from "./electron_bridge.ts";
import {send} from "./page_messages.ts";
import {page_state} from "./page_state.ts";

const EVENT_TYPES = ["click", "close", "error", "show"];

export const new_notification: ElectronBridge["new_notification"] = (title, options, dispatch) => {
    const {account_name} = page_state;
    const full_title = account_name === null ? title : `${title} (${account_name})`;
    // The web app plays a sound itself.
    const notification = new Notification(full_title, {...options, silent: true});
    for (const type of EVENT_TYPES) {
        notification.addEventListener(type, (event) => {
            if (type === "click") {
                send("notification_clicked");
            }
            // Only plain values can cross into the web app's world.
            const {bubbles, cancelable} = event;
            if (!dispatch(type, {bubbles, cancelable})) {
                event.preventDefault();
            }
        });
    }
    const {body, dir, icon, lang, tag} = notification;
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
