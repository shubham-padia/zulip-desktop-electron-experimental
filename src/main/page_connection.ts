import {EventEmitter} from "node:events";

import type {Certificate, RenderProcessGoneDetails, Session, WebContents} from "electron/main";

import type {Connection, LoadFailure, PageFailure} from "../shared/connection.ts";
import {get_failure_from_error, is_failure} from "../shared/connection.ts";

import * as links from "./links.ts";
import {get_retry_delay} from "./retry_delay.ts";
import {fetch_server_settings} from "./server_settings.ts";

// Chromium reports this when something else replaces a navigation, such as a
// download.
const ERR_ABORTED = -3;

// A page that has run for this long works.
const STABLE_AFTER_MS = 60_000;

type PageEvents = {
    "did-navigate": [event: unknown, url: string, http_status: number];
    "did-navigate-in-page": [event: unknown, url: string, is_main_frame: boolean];
    "certificate-error": [
        event: unknown,
        url: string,
        error: string,
        certificate: Pick<Certificate, "validStart">,
    ];
    "did-fail-load": [
        event: unknown,
        error_code: number,
        error: string,
        url: string,
        is_main_frame: boolean,
    ];
    "render-process-gone": [event: unknown, details: Pick<RenderProcessGoneDetails, "reason">];
    unresponsive: [];
    responsive: [];
};

// The parts of a WebContents that this uses, so that a test can replace it.
type PageContents = Pick<
    WebContents,
    "forcefullyCrashRenderer" | "getOSProcessId" | "getURL" | "loadURL" | "reload" | "stop"
> & {
    session: Pick<Session, "fetch">;
    on: <Name extends keyof PageEvents>(
        name: Name,
        listener: (...details: PageEvents[Name]) => void,
    ) => unknown;
};

// Follows whether the page of an organization loads and runs, and tries again
// when it does not. Emits "change" when one of its public fields changes.
export class PageConnection extends EventEmitter<{
    change: [];
    // There is a new page, which can also be on another site.
    loaded: [];
    // The page loads again after a failure.
    recovered: [];
}> {
    current: Connection = {status: "loading"};
    // In milliseconds, like Date.now(). Null while no try is planned, or while
    // the app is trying.
    next_try_at: number | null = null;
    readonly #contents: PageContents;
    readonly #organization_url: string;
    #has_started_loading = false;
    #failed_attempts = 0;
    #has_failed = false;
    // Whether a site to log in has shown a page since the app last loaded one.
    #is_on_login_site = false;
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
    #is_stopped = false;

    constructor(contents: PageContents, organization_url: string) {
        super();
        this.#contents = contents;
        this.#organization_url = organization_url;
        this.#watch_contents();
    }

    // Returns when the page has loaded, or could not load. Does nothing if the
    // user has already opened something in the page.
    async load_first_page(): Promise<void> {
        if (!this.#has_started_loading) {
            await this.load(this.#organization_url);
        }
    }

    // Shows a view of the web app. If the web app is already there, this does
    // not load it again.
    open(url: string): void {
        if (this.current.status === "unresponsive") {
            // The page may still recover, with the user's work.
            return;
        }
        if (is_failure(this.current)) {
            this.#stop_retrying();
            this.#set_connection({status: "loading"});
        }
        void this.load(url);
    }

    // For a user who does not want to wait any longer.
    retry_now(): void {
        if (this.current.status === "unresponsive") {
            // Nothing else stops such a page. It loads again after the crash.
            this.#end_process();
        } else {
            this.retry_failed();
        }
    }

    retry_failed(): void {
        // An unresponsive page may still recover, with the user's work.
        if (is_failure(this.current) && this.current.status !== "unresponsive") {
            this.#failed_attempts = 0;
            // A site to log in may still be loading, and its failure would end this.
            this.#contents.stop();
            void this.#retry();
        }
    }

    // The "change" events tell how it went.
    async load(url: string): Promise<void> {
        this.#has_started_loading = true;
        this.#is_on_login_site = false;
        // Its answer would load another page over this one.
        this.#check_abort_controller.abort();
        try {
            await this.#contents.loadURL(url);
        } catch {
            // The "did-fail-load" event has the details.
        }
    }

    // Call this when the page is about to go away.
    stop(): void {
        this.#is_stopped = true;
        this.#stop_retrying();
        this.removeAllListeners();
    }

    #watch_contents(): void {
        const contents = this.#contents;
        contents.on("did-navigate", (_event, url, http_status) => {
            const previous_return_url = this.#return_url;
            this.#is_on_login_site = !this.#is_own_url(url);
            // Another site to log in can answer with an error while it checks the
            // browser, and the user may have to do something on that page.
            if (http_status >= 500 && this.#is_own_url(url)) {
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
                }, STABLE_AFTER_MS);
                this.#set_connection({status: "ready"});
                if (this.#has_failed) {
                    this.#has_failed = false;
                    this.emit("recovered");
                }
                this.emit("loaded");
            }
        });
        contents.on("did-navigate-in-page", (_event, _url, is_main_frame) => {
            if (is_main_frame && this.current.status === "loading") {
                // Only the part after the "#" has changed, so this is still the
                // error page of the server.
                contents.reload();
            }
        });
        contents.on("certificate-error", (_event, _url, _error, certificate) => {
            this.#certificate_starts_at = certificate.validStart * 1000;
        });
        contents.on("did-fail-load", (_event, error_code, error, url, is_main_frame) => {
            if (is_main_frame && error_code !== ERR_ABORTED) {
                this.#fail(this.#explain(get_failure_from_error(error), url), url);
            }
        });
        contents.on("render-process-gone", (_event, {reason}) => {
            if (reason !== "clean-exit") {
                console.error(`The page of an organization stopped working (${reason}).`);
                const url = contents.getURL();
                const was_ended_by_user = this.current.status === "unresponsive";
                this.#fail({status: "crashed"});
                if (url === this.#crashed_url) {
                    // Something on this page may cause the crash.
                    this.#return_url = undefined;
                }
                this.#crashed_url = url;
                if (was_ended_by_user && !this.#is_stopped) {
                    // They know what was wrong, and wait for the page.
                    this.#set_connection({status: "loading"});
                    void this.#retry();
                }
            }
        });
        contents.on("unresponsive", () => {
            this.#set_connection({status: "unresponsive"});
        });
        contents.on("responsive", () => {
            if (this.current.status === "unresponsive") {
                this.#set_connection({status: "ready"});
            }
        });
    }

    #end_process(): void {
        const process_id = this.#contents.getOSProcessId();
        // Without a process, this is 0, which would end the app itself.
        if (process_id !== 0) {
            try {
                process.kill(process_id, "SIGKILL");
                return;
            } catch (error) {
                console.warn(error);
            }
        }
        // On Linux, this can take minutes, because the system first saves the
        // memory of the page.
        this.#contents.forcefullyCrashRenderer();
    }

    #is_own_url(url: string): boolean {
        return links.is_own_url(this.#organization_url, url);
    }

    // Says more about a failure to load an address.
    #explain(failure: LoadFailure, url: string): PageFailure {
        const explained_failure =
            failure.status === "untrusted_certificate"
                ? {...failure, is_not_yet_valid: Date.now() < this.#certificate_starts_at}
                : failure;
        return this.#is_own_url(url)
            ? explained_failure
            : {
                  status: "login_site_failure",
                  failure: explained_failure,
                  // What the user sent from a page of that site is lost, so they
                  // have to begin again.
                  is_retried: failure.status === "unreachable" && !this.#is_on_login_site,
              };
    }

    #fail(failure: PageFailure, url = this.#organization_url): void {
        if (this.#is_stopped) {
            // Nothing is left to load again.
            return;
        }
        this.#stop_retrying();
        this.#has_failed = true;
        if (failure.status !== "login_site_failure" || failure.is_retried) {
            this.#failed_attempts += 1;
            const delay = get_retry_delay(this.#failed_attempts);
            this.next_try_at = Date.now() + delay;
            this.#retry_timer = setTimeout(() => {
                if (failure.status === "login_site_failure") {
                    void this.#retry_login_site(url);
                } else {
                    void this.#retry();
                }
            }, delay);
        }
        // Go back to the conversation that the user was reading.
        const failed_url = this.#contents.getURL();
        if (this.#is_own_url(failed_url)) {
            this.#return_url = failed_url;
        }
        this.#set_connection(failure);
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
        const {session: page_session} = this.#contents;
        const result = await fetch_server_settings(
            async (url, options) => page_session.fetch(url, options),
            this.#organization_url,
            signal,
        );
        if (signal.aborted) {
            return;
        }
        if (result.status !== "ok" && result.status !== "not_zulip") {
            this.#fail(
                result.status === "server_error"
                    ? result
                    : this.#explain(result, this.#organization_url),
            );
            return;
        }
        this.#set_connection({status: "loading"});
        await this.load(this.#return_url ?? this.#organization_url);
    }

    // The page stays hidden until the site answers. Loading the organization
    // instead would replace the explanation with the page before.
    async #retry_login_site(url: string): Promise<void> {
        this.#stop_retrying();
        this.emit("change");
        await this.load(url);
    }

    #set_connection(connection: Connection): void {
        this.current = connection;
        this.emit("change");
    }
}
