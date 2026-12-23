import {Notification} from "electron/main";

import {notification_text} from "../shared/notification_text.ts";

// Electron forgets the click handler of a notification that JavaScript no
// longer refers to, even while the notification is on the screen.
const open_notifications = new Set<Notification>();

// Shows a notification from the app itself, not from an organization.
export function show_system_notification({
    title,
    body,
    on_click,
}: {
    title: string;
    body: string;
    on_click?: () => void;
}): void {
    const notification = new Notification({
        title,
        // This can have the name of a file, and that can have an "&".
        body: notification_text(body, process),
        silent: true,
    });
    notification.on("click", () => {
        open_notifications.delete(notification);
        on_click?.();
    });
    notification.on("close", () => {
        open_notifications.delete(notification);
    });
    open_notifications.add(notification);
    notification.show();
}
