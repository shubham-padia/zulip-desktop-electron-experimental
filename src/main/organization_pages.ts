import {EventEmitter} from "node:events";
import {setTimeout} from "node:timers/promises";

import {
    type BrowserWindow,
    type Rectangle,
    type Session,
    type WebContents,
    app,
    nativeTheme,
    net,
} from "electron/main";

import {is_failure} from "../shared/connection.ts";
import {get_text_direction} from "../shared/text_direction.ts";

import * as account_names from "./account_names.ts";
import {show_context_menus} from "./context_menu.ts";
import {IdleMonitor} from "./idle_monitor.ts";
import * as links from "./links.ts";
import {LoadQueue} from "./load_queue.ts";
import {had_same_address} from "./organization_addresses.ts";
import {OrganizationPage} from "./organization_page.ts";
import {OrganizationRefresher} from "./organization_refresher.ts";
import type {Organization, OrganizationStore} from "./organization_store.ts";
import {pause} from "./pause.ts";
import {RateLimiter} from "./rate_limiter.ts";
import {secure_fetch} from "./secure_fetch.ts";
import type {SettingsStore} from "./settings_store.ts";

const JUST_LEFT_MS = 10_000;

// A page that closed itself may do so again at once.
const TIME_BEFORE_REOPENING_MS = 5000;

// A page can send its name as often as it likes, and the app shows it in many
// places.
const TIME_BETWEEN_NAMES_MS = 3000;

// Saving a draft takes a few milliseconds, but a page can hang.
const UNLOAD_LIMIT_MS = 1000;

// Windows lets an app take five seconds before it offers to end it by force.
const SAVE_MS = 500;

// How long the other pages wait for the one on screen. Their notifications wait
// too.
const MAX_WAIT_MS = 5000;

// Keeps one page for each organization in the store, and shows the page of the
// active one in the area that the shell leaves free.
// Emits "change" when something changes in one of the pages, and
// "notification_clicked" after making the page that sent it active. Passes on
// "new_messages" and "custom_css_missing" from every page.
export class OrganizationPages extends EventEmitter<{
    change: [];
    notification_clicked: [];
    new_messages: [];
    custom_css_missing: [];
    // The page of this organization loads again after a failure.
    recovered: [Organization];
}> {
    readonly #window: BrowserWindow;
    readonly #organizations: OrganizationStore;
    readonly #settings: SettingsStore;
    readonly #idle_monitor = new IdleMonitor();
    readonly #pages = new Map<string, OrganizationPage>();
    readonly #load_queue = new LoadQueue({
        maximum_wait_milliseconds: MAX_WAIT_MS,
    });
    // The IDs of the organizations whose page has closed itself. They get a new
    // one after a while.
    readonly #closed_ids = new Set<string>();
    // These stay when a server moves and gets a new page.
    readonly #refreshers = new Map<string, OrganizationRefresher>();
    // When the user stopped using each page, like performance.now().
    readonly #left_at = new WeakMap<OrganizationPage, number>();
    // The IDs of the organizations that were active since the start. The last
    // one is active now.
    readonly #used_organization_ids = new Set<string>();
    #content_bounds: Rectangle | null = null;
    #is_organization_shown = false;
    // Set once the pages may go away, because the app is about to quit.
    #closing: Promise<void> | undefined;

    constructor(window: BrowserWindow, organizations: OrganizationStore, settings: SettingsStore) {
        super();
        this.#window = window;
        this.#organizations = organizations;
        this.#settings = settings;
        this.#update();
        organizations.on("change", () => {
            this.#update();
        });
        // Lets the user type at once after coming back to the window.
        window.on("focus", () => {
            this.focus_active_page();
            this.active_page?.open_waiting_login_link();
        });
        window.on("blur", () => {
            const page = this.active_page;
            if (page !== undefined && this.#is_shown(page)) {
                this.#left_at.set(page, performance.now());
            }
        });
        window.on("leave-full-screen", () => {
            for (const page of this.#pages.values()) {
                void page.leave_full_screen();
            }
        });
        const send_state = (): void => {
            for (const page of this.#pages.values()) {
                page.send_state();
            }
        };
        const update_background_colors = (): void => {
            for (const page of this.#pages.values()) {
                page.update_background_color();
            }
        };
        settings.on("change", send_state);
        // The user may have added another account, or logged in.
        organizations.on("change", () => {
            for (const page of this.#pages.values()) {
                page.update_account_name();
            }
        });
        settings.on("change", update_background_colors);
        nativeTheme.on("updated", update_background_colors);
        this.#idle_monitor.on("change", send_state);
    }

    get active_page(): OrganizationPage | undefined {
        const {active_organization} = this.#organizations;
        return active_organization && this.#pages.get(active_organization.organization_id);
    }

    get is_any_full_screen(): boolean {
        return this.#pages.values().some((page) => page.is_full_screen);
    }

    // The page that the user is working with. There is none while the shell needs
    // the whole window, for example to add an organization.
    get open_page(): OrganizationPage | undefined {
        return this.#content_bounds === null ? undefined : this.active_page;
    }

    // The page whose place the window shows. If the page has nothing to show, the
    // shell takes that place, to explain what is wrong.
    get page_in_window(): OrganizationPage | undefined {
        return this.#is_organization_shown ? this.active_page : undefined;
    }

    get total_unread_count(): number {
        let total = 0;
        for (const {unread_count} of this.#pages.values()) {
            total += unread_count;
        }
        return total;
    }

    // Returns nothing for contents that are not the page of an organization.
    find_by_contents(contents: WebContents): {url: string; was_just_in_use: boolean} | undefined {
        for (const [organization_id, page] of this.#pages) {
            const organization = this.#organizations.get(organization_id);
            if (page.view.webContents === contents && organization !== undefined) {
                return {url: organization.url, was_just_in_use: this.#was_just_in_use(page)};
            }
        }
        return undefined;
    }

    get(organization_id: string): OrganizationPage | undefined {
        return this.#pages.get(organization_id);
    }

    // Returns the one that the user worked with last since the start, or else the
    // first one.
    last_used(organization_ids: readonly string[]): string | undefined {
        return (
            [...this.#used_organization_ids].findLast((used_id) =>
                organization_ids.includes(used_id),
            ) ?? organization_ids[0]
        );
    }

    // Tells two accounts on one server apart.
    display_name(organization: Organization): string {
        return account_names.get_display_name(organization, this.#organizations.organizations, {
            is_logged_out: this.get(organization.organization_id)?.is_logged_out ?? false,
        });
    }

    // Whether get_display_name() already says that nobody is logged in.
    is_named_as_logged_out(organization: Organization): boolean {
        return account_names.is_named_as_logged_out(
            organization,
            this.#organizations.organizations,
            {
                is_logged_out: this.get(organization.organization_id)?.is_logged_out ?? false,
            },
        );
    }

    retry_failed_connections(): void {
        for (const page of this.#pages.values()) {
            page.retry_failed_connection();
        }
    }

    reload_all(): void {
        for (const page of this.#pages.values()) {
            page.reload();
        }
    }

    reload_all_without_cache(): void {
        for (const page of this.#pages.values()) {
            page.reload_without_cache();
        }
    }

    update_custom_css(): void {
        for (const page of this.#pages.values()) {
            page.update_custom_css();
        }
    }

    // Call this before the app quits. The web app saves a draft only once in a
    // while and when its page goes away, and Electron does not tell the pages.
    async close_all(): Promise<void> {
        this.#closing ??= this.#close_all();
        await this.#closing;
    }

    // Call this when the app has to end as soon as this returns. Until then,
    // the app cannot hear from the pages, so this can only give them some time.
    save_drafts_now(): void {
        const pages = this.#pages.values().toArray();
        const sessions = new Set(pages.map(({view}) => view.webContents.session));
        for (const page of pages) {
            page.start_unloading();
        }
        pause(SAVE_MS);
        // Otherwise, Chromium keeps what the pages saved in memory for some
        // seconds before it writes it to the disk.
        for (const session of sessions) {
            session.flushStorageData();
        }
        pause(SAVE_MS);
    }

    // For when the app does not quit after all.
    open_all(): void {
        this.#closing = undefined;
        this.#update();
        this.emit("change");
    }

    // Lets the user type at once after they used a button of the shell.
    focus_active_page(): void {
        const page = this.active_page;
        // Without the first check, this would bring the window to the front.
        if (this.#window.isFocused() && page !== undefined && this.#is_shown(page)) {
            page.view.webContents.focus();
        }
    }

    set_organization_shown(is_organization_shown: boolean): void {
        this.#is_organization_shown = is_organization_shown;
        this.emit("change");
    }

    // Null hides every organization, because the shell needs the whole window.
    set_content_bounds(content_bounds: Rectangle | null): void {
        const has_changed_visibility =
            (content_bounds === null) !== (this.#content_bounds === null);
        this.#content_bounds = content_bounds;
        this.#update();
        if (has_changed_visibility) {
            this.emit("change");
        }
    }

    async #close_all(): Promise<void> {
        const pages = this.#pages.values().toArray();
        for (const organization_id of this.#pages.keys()) {
            this.#load_queue.remove(organization_id);
        }
        this.#pages.clear();
        await Promise.race([
            Promise.all(pages.map(async (page) => page.unload_and_close())),
            setTimeout(UNLOAD_LIMIT_MS),
        ]);
        for (const {view} of pages) {
            this.#window.contentView.removeChildView(view);
        }
    }

    #update(): void {
        if (this.#closing !== undefined) {
            return;
        }
        const {organizations, active_organization} = this.#organizations;
        if (active_organization !== undefined) {
            this.#used_organization_ids.delete(active_organization.organization_id);
            this.#used_organization_ids.add(active_organization.organization_id);
        }
        for (const organization of organizations) {
            const {organization_id} = organization;
            const current_page = this.#pages.get(organization_id);
            if (current_page !== undefined && current_page.url !== organization.url) {
                this.#remove(organization_id, current_page);
            }
            if (!this.#pages.has(organization_id) && !this.#closed_ids.has(organization_id)) {
                const page = this.#make_page(organization);
                this.#pages.set(organization_id, page);
                this.#load_queue.add(organization_id, async () => page.load_first_page());
            }
        }
        for (const [organization_id, page] of this.#pages) {
            if (this.#organizations.get(organization_id) === undefined) {
                this.#remove(organization_id, page);
                this.#refreshers.delete(organization_id);
                this.emit("change");
            } else if (organization_id === active_organization?.organization_id) {
                this.#load_first(organization_id);
                this.#show(page);
            } else {
                this.#hide(page);
            }
        }
        this.#load_queue.load_others();
    }

    #load_first(organization_id: string): void {
        const load = this.#load_queue.remove(organization_id);
        if (load !== undefined) {
            void this.#load_queue.load_first(load);
        }
    }

    #make_page(organization: Organization): OrganizationPage {
        const {organization_id} = organization;
        const page: OrganizationPage = new OrganizationPage({
            organization,
            settings: this.#settings,
            idle_monitor: this.#idle_monitor,
            is_in_use: () => this.#is_in_use(page),
            is_known_origin: (origin) =>
                this.#is_origin_in_session(origin, organization.session_partition),
            open_in_app: (url) => this.#open_in_app(url, organization_id),
            get_account_name: () => this.#get_account_name(organization_id),
        });
        page.view.setVisible(false);
        page.on("change", () => {
            this.#update();
            this.emit("change");
        });
        page.on("closed", () => {
            this.#replace_closed_page(organization_id, page);
        });
        const refresher = this.#get_refresher(organization_id, page.view.webContents.session);
        page.on("outdated", () => {
            refresher.refresh();
        });
        const name_limiter = new RateLimiter(TIME_BETWEEN_NAMES_MS);
        page.on("user", (user) => {
            name_limiter.run(() => {
                this.#organizations.set_user(organization_id, user);
            });
        });
        page.on("new_messages", () => {
            this.emit("new_messages");
        });
        page.on("custom_css_missing", () => {
            this.emit("custom_css_missing");
        });
        page.on("recovered", () => {
            const recovered_organization = this.#organizations.get(organization_id);
            if (recovered_organization !== undefined) {
                this.emit("recovered", recovered_organization);
            }
        });
        page.on("notification_clicked", () => {
            this.#organizations.set_active(organization_id);
            this.emit("notification_clicked");
            // The window did not have the focus before.
            page.view.webContents.focus();
        });
        show_context_menus(page.view.webContents, this.#window, () =>
            this.#mirror(page.view.getBounds()),
        );
        return page;
    }

    #get_refresher(organization_id: string, session: Session): OrganizationRefresher {
        return this.#refreshers.getOrInsertComputed(
            organization_id,
            () =>
                new OrganizationRefresher({
                    organization_id,
                    organizations: this.#organizations,
                    may_move: () => this.#pages.get(organization_id)?.was_used === false,
                    fetch: async (url, options) =>
                        secure_fetch(
                            (request_options) => net.request({...request_options, session}),
                            url,
                            options,
                        ),
                }),
        );
    }

    #remove(organization_id: string, page: OrganizationPage): void {
        this.#load_queue.remove(organization_id);
        this.#hide(page);
        this.#window.contentView.removeChildView(page.view);
        this.#pages.delete(organization_id);
        page.close();
    }

    #replace_closed_page(organization_id: string, page: OrganizationPage): void {
        // The keyboard would do nothing without this. Electron already calls the
        // view of such a page hidden.
        if (this.#window.isFocused() && page === this.active_page) {
            this.#window.webContents.focus();
        }
        this.#window.contentView.removeChildView(page.view);
        this.#pages.delete(organization_id);
        this.#closed_ids.add(organization_id);
        this.emit("change");
        void this.#reopen_page_later(organization_id);
    }

    async #reopen_page_later(organization_id: string): Promise<void> {
        await setTimeout(TIME_BEFORE_REOPENING_MS);
        this.#closed_ids.delete(organization_id);
        this.#update();
        this.emit("change");
    }

    #get_account_name(organization_id: string): string | null {
        const {organizations} = this.#organizations;
        const organization = this.#organizations.get(organization_id);
        return organization !== undefined &&
            account_names.has_other_account(organization, organizations)
            ? account_names.get_account_name(organization, organizations)
            : null;
    }

    // The user can have several accounts on the server of a link.
    #open_in_app(link: string, from_organization_id: string): boolean {
        const possible_organizations = this.#organizations.organizations.filter(({url}) =>
            links.is_web_app_link(url, link),
        );
        const from_organization = this.#organizations.get(from_organization_id);
        // While only one of two accounts has followed a server to its new address,
        // a link can have the address of the other account.
        const is_same_server =
            from_organization !== undefined &&
            possible_organizations.some((organization) =>
                had_same_address(organization, from_organization),
            );
        const possible_ids = possible_organizations.map(({organization_id}) => organization_id);
        const logged_in_ids = possible_ids.filter(
            (organization_id) => this.get(organization_id)?.is_logged_out !== true,
        );
        const organization = is_same_server
            ? from_organization
            : this.#organizations.get(
                  this.last_used(logged_in_ids.length > 0 ? logged_in_ids : possible_ids) ?? null,
              );
        if (organization === undefined) {
            return false;
        }
        const {organization_id, url} = organization;
        this.#organizations.set_active(organization_id);
        this.#pages.get(organization_id)?.open_view(new URL(new URL(link).hash, url).href);
        return true;
    }

    #is_origin_in_session(origin: string, session_partition: string): boolean {
        return this.#organizations.organizations.some(
            (organization) =>
                organization.session_partition === session_partition &&
                new URL(organization.url).origin === origin,
        );
    }

    #is_in_use(page: OrganizationPage): boolean {
        return this.#window.isFocused() && this.#is_shown(page);
    }

    // A server can need a moment to answer a click, and the user may do something
    // else in the meantime.
    #was_just_in_use(page: OrganizationPage): boolean {
        const left_at = this.#left_at.get(page) ?? -Infinity;
        return this.#is_in_use(page) || performance.now() - left_at < JUST_LEFT_MS;
    }

    #hide(page: OrganizationPage): void {
        if (this.#is_in_use(page)) {
            this.#left_at.set(page, performance.now());
        }
        // A page that crashed has lost the focus already.
        const {webContents: contents} = page.view;
        const has_keyboard =
            contents.isFocused() || (contents.isCrashed() && this.#is_in_use(page));
        page.view.setVisible(false);
        // On Linux, a page that prints ends the whole app if it is in no window.
        // But Chromium gives the keyboard to a page in a window that loads again
        // after a crash, even if the user is typing in another program.
        // On macOS, a screen reader reads every page in a window, also a hidden one.
        if (page.is_process_gone || process.platform === "darwin") {
            this.#window.contentView.removeChildView(page.view);
        } else {
            this.#add_to_window(page);
        }
        // The keyboard would do nothing without this. On macOS, Electron also says
        // that a hidden page has the focus when it loads again after a crash, so
        // the page on screen must keep it.
        if (has_keyboard) {
            const {active_page} = this;
            const is_page_shown = active_page !== undefined && this.#is_shown(active_page);
            (is_page_shown ? active_page.view : this.#window).webContents.focus();
        }
    }

    #add_to_window({view}: OrganizationPage): void {
        const {contentView: content_view} = this.#window;
        if (!content_view.children.includes(view)) {
            content_view.addChildView(view);
        }
    }

    #is_shown(page: OrganizationPage): boolean {
        return page.view.getVisible();
    }

    // On a system in Arabic or Hebrew, Electron counts the position of a view, but
    // not of a menu, from the right side of the window. This doesn't depend on the
    // language that the user chose for the app.
    #mirror(bounds: Rectangle): Rectangle {
        if (get_text_direction(app.getLocale()) === "ltr") {
            return bounds;
        }
        const {width} = this.#window.getContentBounds();
        return {...bounds, x: width - bounds.x - bounds.width};
    }

    #show(page: OrganizationPage): void {
        // The shell explains what is wrong when a connection fails.
        if (this.#content_bounds === null || is_failure(page.connection)) {
            this.#hide(page);
            return;
        }
        const {width, height} = this.#window.getContentBounds();
        const bounds = page.is_full_screen ? {x: 0, y: 0, width, height} : this.#content_bounds;
        page.view.setBounds(this.#mirror(bounds));
        if (!this.#is_shown(page)) {
            // The user can open a page that loads again after a crash. If it has
            // loaded before the shell hides it, nothing else adds it.
            this.#add_to_window(page);
            page.view.setVisible(true);
            // This would also bring the window to the front.
            if (this.#window.isFocused()) {
                page.view.webContents.focus();
                page.open_waiting_login_link();
            }
        }
    }
}
