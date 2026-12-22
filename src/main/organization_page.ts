import {WebContentsView, session} from "electron/main";

import type {Organization} from "./organization_store.ts";
import {organization_page_may_use, set_permission_policy} from "./permissions.ts";

// The web app of one organization.  It keeps running while another
// organization is on screen, so that its notifications and unread count work.
export class OrganizationPage {
    readonly view: WebContentsView;

    constructor(organization: Organization) {
        const organization_session = session.fromPartition(organization.session_partition);
        set_permission_policy(organization_session, (permission, origin) =>
            organization_page_may_use(permission, {
                is_known_origin: origin === new URL(organization.url).origin,
            }),
        );
        this.view = new WebContentsView({webPreferences: {session: organization_session}});
        void this.view.webContents.loadURL(organization.url).catch(() => {
            // Electron logs the error.
        });
    }

    close(): void {
        this.view.webContents.close();
    }
}
