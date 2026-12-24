import type {Session} from "electron/main";

import {type Settings, may_notify} from "../shared/settings.ts";

import {BurstLimiter} from "./burst_limiter.ts";

// Showing a notification keeps the whole app busy, so a page that shows
// thousands of them would stop the other organizations too.
const MAXIMUM_NOTIFICATIONS = 60;
const NOTIFICATION_INTERVAL_MILLISECONDS = 10_000;

// Whether a page of this origin may use a permission, such as "notifications".
type PermissionPolicy = (permission: string, origin: string) => boolean;

// Chromium asks both questions: some features only check, and others also
// request.
export function set_permission_policy(session: Session, is_allowed: PermissionPolicy): void {
    session.setPermissionCheckHandler((_contents, permission, requesting_origin) =>
        is_allowed(permission, get_origin(requesting_origin)),
    );
    const notification_limiter = new BurstLimiter(
        MAXIMUM_NOTIFICATIONS,
        NOTIFICATION_INTERVAL_MILLISECONDS,
    );
    session.setPermissionRequestHandler((_contents, permission, callback, details) => {
        callback(
            is_allowed(permission, get_origin(details.requestingUrl)) &&
                // Electron requests this for each notification.
                (permission !== "notifications" || notification_limiter.try_next()),
        );
    });
}

function get_origin(url: string): string {
    return URL.parse(url)?.origin ?? "null";
}

export function can_organization_page_use(
    permission: string,
    {is_known_origin, settings}: {is_known_origin: boolean; settings: Settings},
): boolean {
    switch (permission) {
        case "fullscreen":
            // Embedded videos come from other sites, such as YouTube.  The web
            // app decides which of its frames may ask for this.
            return true;
        case "notifications":
            return is_known_origin && may_notify(settings);
        default:
            return false;
    }
}
