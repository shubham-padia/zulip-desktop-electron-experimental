import type {Session} from "electron/main";

import {type Settings, may_notify} from "../shared/settings.ts";

// Whether a page of this origin may use a permission, such as "notifications".
type PermissionPolicy = (permission: string, origin: string) => boolean;

// Chromium asks both questions: some features only check, and others also
// request.
export function set_permission_policy(session: Session, is_allowed: PermissionPolicy): void {
    session.setPermissionCheckHandler((_contents, permission, requesting_origin) =>
        is_allowed(permission, origin_of(requesting_origin)),
    );
    session.setPermissionRequestHandler((_contents, permission, callback, details) => {
        callback(is_allowed(permission, origin_of(details.requestingUrl)));
    });
}

function origin_of(url: string): string {
    return URL.parse(url)?.origin ?? "null";
}

export function organization_page_may_use(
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
