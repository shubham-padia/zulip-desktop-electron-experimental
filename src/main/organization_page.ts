import {EventEmitter, once} from "node:events";
import path from "node:path";

import {WebContentsView, session} from "electron/main";

import type {Connection, PageFailure} from "../shared/connection.ts";
import {failure_from_error, is_failure} from "../shared/connection.ts";
import {$t} from "../shared/i18n.ts";
import {
    ORGANIZATION_ID_SWITCH,
    ORGANIZATION_ORIGIN_SWITCH,
    type User,
    type WebAppCommand,
} from "../shared/organization_ipc.ts";
import {may_play_notification_sounds} from "../shared/settings.ts";

import {background_color} from "./background_color.ts";
import {BurstLimiter} from "./burst_limiter.ts";
import {apply_custom_css} from "./custom_css.ts";
import {open_in_browser} from "./external_browser.ts";
import type {IdleMonitor} from "./idle_monitor.ts";
import {
    action_for_navigation,
    action_for_new_window,
    has_nothing_to_lose,
    is_browser_login_link,
    is_login_page,
    is_waiting_for_email,
} from "./links.ts";
import {wait_for_login_token} from "./login_token.ts";
import {
    handle_login_token_requests,
    handle_page_messages,
    send_page_state,
    send_web_app_command,
} from "./organization_ipc.ts";
import type {Organization} from "./organization_store.ts";
import {zoom_with_mouse_wheel} from "./page_zoom.ts";
import {organization_page_may_use, set_permission_policy} from "./permissions.ts";
import {PRESS_EVENT_TYPES} from "./press_events.ts";
import {retry_delay} from "./retry_delay.ts";
import {fetch_server_settings, parse_invitation} from "./server_settings.ts";
import type {SettingsStore} from "./settings_store.ts";

// Chromium reports this when something else replaces a navigation, such as a
// download.
const ERR_ABORTED = -3;

// A page that has run for this long works.
const STABLE_AFTER_MILLISECONDS = 60_000;

// How many links a page can open in this time.
const MAXIMUM_LINKS = 5;
const LINK_INTERVAL_MILLISECONDS = 10_000;

// The web app of one organization.  It keeps running while another
// organization is on screen, so that its notifications and unread count work.
// Emits "change" when one of its public fields changes, and "new_messages" when
// the unread count grows.
export class OrganizationPage extends EventEmitter<{
    change: [];
    // The server may have a new name, icon, version or address for the
    // organization.
    outdated: [];
    // The page loads again after a failure.
    recovered: [];
    // The page has closed itself, and its view is of no use any more.
    closed: [];
    // Who is logged in.
    user: [User];
    notification_clicked: [];
    new_messages: [];
    custom_css_missing: [];
}> {
    // A server that moves gets a new page.
    readonly url: string;
    readonly view: WebContentsView;
    // Whether the user could have written something since the page loaded.
    was_used = false;
    // Reads the file again.
    readonly update_custom_css: () => void;
    connection: Connection = {status: "loading"};
    unread_count = 0;
    is_logged_out = false;
    // Whether the user watches a video of the page in full screen.
    is_full_screen = false;
    // From a crash until the page has loaded again.
    is_process_gone = false;
    // In milliseconds, like Date.now().  Null while no try is planned, or while
    // the app is trying.
    next_try_at: number | null = null;
    #has_started_loading = false;
    // The web app sends a count while it loads, which is not news.  It sends
    // none if there are no unread messages.
    #has_loaded = false;
    // The last count of the web app, also after it has reloaded itself.  Then it
    // may only send its first count when it has loaded.
    #known_unread_count = 0;
    readonly #settings: SettingsStore;
    readonly #idle_monitor: IdleMonitor;
    readonly #is_in_use: () => boolean;
    readonly #open_in_app: (url: string) => boolean;
    readonly #get_account_name: () => string | null;
    #sent_account_name: string | null = null;
    readonly #link_limiter = new BurstLimiter(MAXIMUM_LINKS, LINK_INTERVAL_MILLISECONDS);
    // Ends the wait for a login token when the page no longer needs it.
    #login_abort_controller = new AbortController();
    // What the login page wanted to open while the user was elsewhere.
    #waiting_login_link: string | undefined;
    // Whether the user has done anything since the page last opened such a link.
    #may_open_login_link = true;
    #failed_attempts = 0;
    #has_failed = false;
    #retry_timer: NodeJS.Timeout | undefined;
    // Aborted when it is too late for the answer of a server check to matter.
    #check_abort_controller = new AbortController();
    // Where to go when the connection works again.
    #return_url: string | undefined;
    // The address of the last crash, until a page has worked for some time.
    #crashed_url: string | undefined;
    // In milliseconds, from the last certificate that Chromium did not accept.
    #certificate_starts_at = 0;
    #stable_timer: NodeJS.Timeout | undefined;
    #is_closing = false;

    constructor({
        organization,
        settings,
        idle_monitor,
        is_in_use,
        is_known_origin,
        open_in_app,
        get_account_name,
    }: {
        organization: Organization;
        settings: SettingsStore;
        idle_monitor: IdleMonitor;
        // Whether the user could be clicking in the page right now.
        is_in_use: () => boolean;
        // A session has a single permission policy.  Organizations can share
        // one, so this has to accept the origins of all of them.
        is_known_origin: (origin: string) => boolean;
        // Shows a link in the organization that it leads to.  Returns false if
        // it does not lead to one in the app.
        open_in_app: (url: string) => boolean;
        // Returns null unless there is another account on the same server.
        get_account_name: () => string | null;
    }) {
        super();
        this.url = organization.url;
        this.#settings = settings;
        this.#idle_monitor = idle_monitor;
        this.#is_in_use = is_in_use;
        this.#open_in_app = open_in_app;
        this.#get_account_name = get_account_name;
        const {origin} = new URL(organization.url);
        const organization_session = session.fromPartition(organization.session_partition);
        set_permission_policy(organization_session, (permission, requesting_origin) =>
            organization_page_may_use(permission, {
                is_known_origin: is_known_origin(requesting_origin),
                settings: settings.current,
            }),
        );
        this.view = new WebContentsView({
            webPreferences: {
                session: organization_session,
                // Otherwise, Chromium only keeps the compiled scripts of the web app
                // from the second time that it loads them.
                v8CacheOptions: "bypassHeatCheck",
                preload: path.join(import.meta.dirname, "../preload/organization.cjs"),
                // Another organization that loads must not take the keyboard away.
                focusOnNavigation: false,
                // A dialog of a page covers the window, also while another
                // organization is on screen.  With this, the user can stop a page
                // that opens one after another.
                safeDialogs: true,
                safeDialogsMessage: $t({
                    defaultMessage: "Don't let this organization open more dialogs",
                }),
                additionalArguments: [
                    `${ORGANIZATION_ID_SWITCH}${organization.organization_id}`,
                    `${ORGANIZATION_ORIGIN_SWITCH}${origin}`,
                ],
            },
        });
        this.update_background_color();
        this.#handle_links(organization.url);
        handle_page_messages(this.view.webContents, origin, {
            unread_count: (unread_count) => {
                const has_new_messages =
                    this.#has_loaded && unread_count > this.#known_unread_count;
                this.#known_unread_count = unread_count;
                this.#set_unread_count(unread_count);
                if (has_new_messages) {
                    this.emit("new_messages");
                }
            },
            organization_changed: () => {
                this.emit("outdated");
            },
            user: (user) => {
                this.emit("user", user);
            },
            notification_clicked: () => {
                this.emit("notification_clicked");
            },
            preload_started: () => {
                this.send_state();
            },
        });
        handle_login_token_requests(this.view.webContents, origin, async (key) => {
            this.#login_abort_controller.abort();
            this.#login_abort_controller = new AbortController();
            return wait_for_login_token(
                this.view.webContents,
                key,
                this.#login_abort_controller.signal,
            );
        });
        zoom_with_mouse_wheel(this.view.webContents);
        this.update_custom_css = apply_custom_css(this.view.webContents, settings, () => {
            this.emit("custom_css_missing");
        });
        this.#watch_page();
        this.#watch_connection();
        this.#watch_loading();
        this.#watch_full_screen();
    }

    get can_go_back(): boolean {
        return this.#is_at_invitation || this.view.webContents.navigationHistory.canGoBack();
    }

    // Also true while a page that the user can see loads again.
    get is_loading(): boolean {
        return this.view.webContents.isLoadingMainFrame();
    }

    // Whether nobody is logged in, and nothing is lost when this page goes away.
    get is_replaceable(): boolean {
        return (
            this.connection.status === "ready" &&
            !this.is_loading &&
            has_nothing_to_lose({
                organization_url: this.url,
                page_url: this.view.webContents.getURL(),
            })
        );
    }

    get is_waiting_for_email(): boolean {
        return is_waiting_for_email({
            organization_url: this.url,
            page_url: this.view.webContents.getURL(),
        });
    }

    get #is_at_invitation(): boolean {
        return parse_invitation(this.view.webContents.getURL(), this.url) !== undefined;
    }

    // What the user sees until the page has something to show.
    update_background_color(): void {
        this.view.setBackgroundColor(background_color("organization", this.#settings.current));
    }

    update_account_name(): void {
        if (this.#get_account_name() !== this.#sent_account_name) {
            this.send_state();
        }
    }

    send_state(): void {
        const account_name = this.#get_account_name();
        this.#sent_account_name = account_name;
        send_page_state(this.view.webContents, {
            ...this.#idle_monitor.state,
            may_play_notification_sounds: may_play_notification_sounds(this.#settings.current),
            account_name,
        });
    }

    // Does nothing while the user is logged out, because no web app listens.
    send_command(command: WebAppCommand): void {
        send_web_app_command(this.view.webContents, command);
    }

    // An invitation can be the first page.  If it has expired, it has no link to
    // the login page.
    go_back(): void {
        if (this.#is_at_invitation) {
            this.#open_login_page();
        } else {
            this.view.webContents.navigationHistory.goBack();
        }
    }

    go_forward(): void {
        this.view.webContents.navigationHistory.goForward();
    }

    // Call this when the user comes back to the page.
    open_waiting_login_link(): void {
        this.#may_open_login_link = true;
        const url = this.#waiting_login_link;
        if (url !== undefined && this.#is_in_use()) {
            this.#open_link(url);
        }
    }

    // Opens the web app's own settings.
    open_settings(): void {
        this.open_view(new URL("#settings", this.url).href);
    }

    // Shows a view of the web app.  If the web app is already there, this does
    // not load it again.
    open_view(url: string): void {
        if (this.connection.status === "unresponsive") {
            // The page may still recover, with the user's work.
            return;
        }
        if (is_failure(this.connection)) {
            this.#stop_retrying();
            this.#set_connection({status: "loading"});
        }
        void this.#load(url);
    }

    // For a user who does not want to wait any longer.
    retry_now(): void {
        if (this.connection.status === "unresponsive") {
            // Nothing else stops such a page.  It loads again after the crash.
            this.view.webContents.forcefullyCrashRenderer();
        } else {
            this.retry_failed_connection();
        }
    }

    retry_failed_connection(): void {
        // An unresponsive page may still recover, with the user's work.
        if (is_failure(this.connection) && this.connection.status !== "unresponsive") {
            this.#failed_attempts = 0;
            void this.#retry();
        }
    }

    reload(): void {
        this.#may_open_login_link = true;
        if (is_failure(this.connection)) {
            this.retry_now();
        } else if (!this.#leave_finished_sign_up()) {
            this.view.webContents.reload();
        }
    }

    reload_without_cache(): void {
        this.#may_open_login_link = true;
        if (is_failure(this.connection)) {
            this.retry_now();
        } else if (!this.#leave_finished_sign_up()) {
            this.view.webContents.reloadIgnoringCache();
        }
    }

    // Call this once, unless the user has already opened something in the page.
    // Returns when the page has loaded, or could not load.
    async load_first_page(): Promise<void> {
        if (!this.#has_started_loading) {
            await this.#load(this.url);
        }
    }

    close(): void {
        this.#stop();
        this.view.webContents.close();
    }

    // Call this when the window has left the full screen.  Electron does not tell
    // the page, which would go on to show only its video.
    async leave_full_screen(): Promise<void> {
        if (!this.is_full_screen) {
            return;
        }
        // The page may not answer, and it must not go on covering the window.
        this.is_full_screen = false;
        this.emit("change");
        try {
            await this.view.webContents.executeJavaScript("document.exitFullscreen()");
        } catch (error) {
            console.error("Could not end the full screen of a page.", error);
        }
    }

    // Lets the web app save what the user is typing before it goes away.
    async unload_and_close(): Promise<void> {
        const destroyed = once(this.view.webContents, "destroyed");
        this.start_unloading();
        await destroyed;
    }

    // Does the same without waiting for the web app.
    start_unloading(): void {
        this.#stop();
        const contents = this.view.webContents;
        contents.on("will-prevent-unload", (event) => {
            // Without this, a page could stop the app from quitting.
            event.preventDefault();
        });
        contents.close({waitForBeforeUnload: true});
    }

    #stop(): void {
        this.#is_closing = true;
        this.#login_abort_controller.abort();
        this.#stop_retrying();
        this.removeAllListeners();
    }

    // The link in Zulip's email opens in the browser, and the user signs up there.
    // This page doesn't notice that, and has no way to the login page.
    #leave_finished_sign_up(): boolean {
        const {is_waiting_for_email: must_leave} = this;
        if (must_leave) {
            this.#open_login_page();
        }
        return must_leave;
    }

    #open_login_page(): void {
        void this.#load(new URL("/login/", this.url).href);
    }

    async #load(url: string): Promise<void> {
        this.#has_started_loading = true;
        try {
            await this.view.webContents.loadURL(url);
        } catch {
            // The "did-fail-load" event has the details.
        }
    }

    // Forgets what belonged to the last page.  This comes before the connection
    // tells anybody that there is a new one.
    #watch_page(): void {
        const contents = this.view.webContents;
        contents.on("did-navigate", () => {
            this.is_process_gone = false;
            this.#login_abort_controller.abort();
            this.#waiting_login_link = undefined;
            // The new page may be a login page, which has no unread messages.
            this.#set_unread_count(0);
            this.is_logged_out = is_login_page({
                organization_url: this.url,
                page_url: contents.getURL(),
            });
            this.#has_loaded = false;
            this.was_used = false;
            // The web app adds this when it reloads itself.  Any other page sends
            // its first count while it loads, or none if everything was read.
            const search_parameters = URL.parse(contents.getURL())?.searchParams;
            if (search_parameters?.get("state_data") !== "deferred") {
                this.#known_unread_count = 0;
            }
        });
        contents.on("did-finish-load", () => {
            this.#has_loaded = true;
        });
        // A script can close its page like a window.
        contents.once("destroyed", () => {
            if (!this.#is_closing) {
                console.error("The page of an organization has closed itself.");
                this.emit("closed");
                this.#stop();
            }
        });
    }

    #watch_connection(): void {
        const contents = this.view.webContents;
        contents.on("did-navigate", (_event, _url, http_status) => {
            const previous_return_url = this.#return_url;
            if (http_status >= 500) {
                this.#fail({status: "server_error", http_status});
                if (contents.getURL() === previous_return_url) {
                    // Only this page may be broken, so do not insist on it.
                    this.#return_url = undefined;
                }
            } else {
                this.#return_url = undefined;
                this.#stop_retrying();
                this.#stable_timer = setTimeout(() => {
                    this.#failed_attempts = 0;
                    this.#crashed_url = undefined;
                }, STABLE_AFTER_MILLISECONDS);
                this.#set_connection({status: "ready"});
                if (this.#has_failed) {
                    this.#has_failed = false;
                    this.emit("recovered");
                }
                // Also on another site, which can be the new address of the server.
                this.emit("outdated");
            }
        });
        contents.on("did-navigate-in-page", (_event, _url, is_main_frame) => {
            if (is_main_frame && this.connection.status === "loading") {
                // Only the part after the "#" has changed, so this is still the
                // error page of the server.
                contents.reload();
            }
        });
        contents.on("certificate-error", (_event, _url, _error, certificate) => {
            this.#certificate_starts_at = certificate.validStart * 1000;
        });
        contents.on("did-fail-load", (_event, error_code, error, _url, is_main_frame) => {
            if (is_main_frame && error_code !== ERR_ABORTED) {
                this.#fail(failure_from_error(error));
            }
        });
        contents.on("render-process-gone", (_event, {reason}) => {
            this.is_process_gone = true;
            if (reason !== "clean-exit") {
                console.error(`The page of an organization stopped working (${reason}).`);
                const url = contents.getURL();
                this.#fail({status: "crashed"});
                if (url === this.#crashed_url) {
                    // Something on this page may cause the crash.
                    this.#return_url = undefined;
                }
                this.#crashed_url = url;
            }
        });
        contents.on("unresponsive", () => {
            this.#set_connection({status: "unresponsive"});
        });
        contents.on("responsive", () => {
            if (this.connection.status === "unresponsive") {
                this.#set_connection({status: "ready"});
            }
        });
    }

    // Tells the shell about is_loading and can_go_back.
    #watch_loading(): void {
        const contents = this.view.webContents;
        const emit_change = (): void => {
            this.emit("change");
        };
        contents.on("did-start-loading", emit_change);
        contents.on("did-stop-loading", emit_change);
        contents.on("did-navigate-in-page", (_event, _url, is_main_frame) => {
            if (is_main_frame) {
                emit_change();
            }
        });
    }

    // Electron makes the window go to full screen, but not the view in it.
    #watch_full_screen(): void {
        const set_full_screen = (is_full_screen: boolean): void => {
            this.is_full_screen = is_full_screen;
            this.emit("change");
        };
        this.view.webContents.on("enter-html-full-screen", () => {
            set_full_screen(true);
        });
        this.view.webContents.on("leave-html-full-screen", () => {
            set_full_screen(false);
        });
    }

    #fail(failure: PageFailure): void {
        if (this.#is_closing) {
            // Nothing is left to load again.
            return;
        }
        this.#stop_retrying();
        this.#has_failed = true;
        this.#failed_attempts += 1;
        const delay = retry_delay(this.#failed_attempts);
        this.next_try_at = Date.now() + delay;
        this.#retry_timer = setTimeout(() => {
            void this.#retry();
        }, delay);
        // Go back to the conversation that the user was reading.
        const failed_url = this.view.webContents.getURL();
        if (URL.parse(failed_url)?.origin === new URL(this.url).origin) {
            this.#return_url = failed_url;
        }
        this.#set_connection(
            failure.status === "untrusted_certificate"
                ? {...failure, is_not_yet_valid: Date.now() < this.#certificate_starts_at}
                : failure,
        );
    }

    #stop_retrying(): void {
        clearTimeout(this.#retry_timer);
        clearTimeout(this.#stable_timer);
        this.next_try_at = null;
        this.#check_abort_controller.abort();
    }

    // Asks the server first, because loading the page again would hide the
    // explanation of what is wrong.
    async #retry(): Promise<void> {
        this.#stop_retrying();
        this.#check_abort_controller = new AbortController();
        const {signal} = this.#check_abort_controller;
        this.emit("change");
        const {session: page_session} = this.view.webContents;
        const result = await fetch_server_settings(
            async (url, options) => page_session.fetch(url, options),
            this.url,
            signal,
        );
        if (signal.aborted) {
            return;
        }
        if (result.status !== "ok" && result.status !== "not_zulip") {
            this.#fail(result);
            return;
        }
        this.#set_connection({status: "loading"});
        await this.#load(this.#return_url ?? this.url);
    }

    #set_unread_count(unread_count: number): void {
        this.unread_count = unread_count;
        this.emit("change");
    }

    #set_connection(connection: Connection): void {
        this.connection = connection;
        this.emit("change");
    }

    #handle_links(organization_url: string): void {
        const contents = this.view.webContents;
        contents.on("input-event", (_event, {type}) => {
            if (PRESS_EVENT_TYPES.has(type)) {
                this.was_used = true;
            }
            if (type === "mouseDown" || type === "rawKeyDown") {
                this.#may_open_login_link = true;
            }
        });
        contents.on("will-navigate", (event) => {
            const action = action_for_navigation({
                organization_url,
                current_url: contents.getURL(),
                target_url: event.url,
            });
            if (action === "open_in_browser") {
                event.preventDefault();
                this.#open_link(event.url);
            }
        });
        contents.setWindowOpenHandler(({url}) => {
            const action = action_for_new_window({
                organization_url,
                current_url: contents.getURL(),
                target_url: url,
            });
            if (action === "download") {
                contents.downloadURL(url);
            } else {
                this.#open_link(url);
            }
            return {action: "deny"};
        });
    }

    #open_link(url: string): void {
        // Zulip's login page opens a link without a click, so this cannot ask
        // for one.  The page may have loaded slowly, and says that the user has
        // to go on in the browser.
        if (
            is_browser_login_link({
                organization_url: this.url,
                current_url: this.view.webContents.getURL(),
                target_url: url,
            })
        ) {
            if (!this.#is_in_use() || !this.#may_open_login_link) {
                this.#waiting_login_link = url;
                return;
            }
            this.#may_open_login_link = false;
            this.#waiting_login_link = undefined;
        }
        if (!this.#is_in_use() || !this.#link_limiter.try_next()) {
            console.error("Ignoring a link that nobody clicked.");
            return;
        }
        if (!this.#open_in_app(url)) {
            void open_in_browser(url);
        }
    }
}
