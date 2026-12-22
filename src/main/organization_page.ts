import {WebContentsView} from "electron/main";

import type {Organization} from "./organization_store.ts";

// The web app of one organization.  It keeps running while another
// organization is on screen, so that its notifications and unread count work.
export class OrganizationPage {
    readonly view: WebContentsView;

    constructor(organization: Organization) {
        this.view = new WebContentsView({
            webPreferences: {partition: organization.session_partition},
        });
        void this.view.webContents.loadURL(organization.url).catch(() => {
            // Electron logs the error.
        });
    }

    close(): void {
        this.view.webContents.close();
    }
}
