import type {BrowserWindow, Rectangle} from "electron/main";

import {OrganizationPage} from "./organization_page.ts";
import type {OrganizationStore} from "./organization_store.ts";

// Keeps one page for each organization in the store, and shows the page of the
// active one in the area that the shell leaves free.
export class OrganizationPages {
    readonly #window: BrowserWindow;
    readonly #organizations: OrganizationStore;
    readonly #pages = new Map<string, OrganizationPage>();
    #content_bounds: Rectangle | null = null;

    constructor(window: BrowserWindow, organizations: OrganizationStore) {
        this.#window = window;
        this.#organizations = organizations;
        this.#update();
        organizations.on("change", () => {
            this.#update();
        });
        // Lets the user type at once after coming back to the window.
        window.on("focus", () => {
            const page = this.active_page;
            if (page !== undefined && this.#is_shown(page)) {
                page.view.webContents.focus();
            }
        });
    }

    get active_page(): OrganizationPage | undefined {
        const {active_organization} = this.#organizations;
        return active_organization && this.#pages.get(active_organization.organization_id);
    }

    // Null hides every organization, because the shell needs the whole window.
    set_content_bounds(content_bounds: Rectangle | null): void {
        this.#content_bounds = content_bounds;
        this.#update();
    }

    #update(): void {
        const {organizations, active_organization} = this.#organizations;
        for (const organization of organizations) {
            const {organization_id} = organization;
            if (!this.#pages.has(organization_id)) {
                this.#pages.set(organization_id, new OrganizationPage(organization));
            }
        }
        for (const [organization_id, page] of this.#pages) {
            if (this.#organizations.get(organization_id) === undefined) {
                this.#hide(page);
                this.#pages.delete(organization_id);
                page.close();
            } else if (organization_id === active_organization?.organization_id) {
                this.#show(page);
            } else {
                this.#hide(page);
            }
        }
    }

    #hide(page: OrganizationPage): void {
        // Without this, the keyboard would do nothing after the page goes away.
        if (page.view.webContents.isFocused()) {
            this.#window.webContents.focus();
        }
        this.#window.contentView.removeChildView(page.view);
    }

    #is_shown(page: OrganizationPage): boolean {
        return this.#window.contentView.children.includes(page.view);
    }

    #show(page: OrganizationPage): void {
        if (this.#content_bounds === null) {
            this.#hide(page);
            return;
        }
        page.view.setBounds(this.#content_bounds);
        if (!this.#is_shown(page)) {
            this.#window.contentView.addChildView(page.view);
            // This would also bring the window to the front.
            if (this.#window.isFocused()) {
                page.view.webContents.focus();
            }
        }
    }
}
