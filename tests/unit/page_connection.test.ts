import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {type TestContext, test} from "node:test";

import {PageConnection} from "../../src/main/page_connection.ts";
import type {LoadFailure} from "../../src/shared/connection.ts";

const ORGANIZATION_URL = "https://chat.example.com";
const CONVERSATION_URL = `${ORGANIZATION_URL}/#narrow/is/starred`;
const ERR_ABORTED = -3;

const SERVER_SETTINGS = {
    realm_uri: ORGANIZATION_URL,
    realm_name: "Example",
    realm_icon: "/icon.png",
};

// A page whose server the test plays.
class FakePage extends EventEmitter {
    url = "";
    readonly loaded_urls: string[] = [];
    reload_count = 0;
    crash_count = 0;
    // 0 if the page has no process.
    process_id = 1234;
    stop_count = 0;
    question_count = 0;
    is_server_up = true;
    readonly session = {
        fetch: async (): Promise<Response> => {
            this.question_count += 1;
            if (!this.is_server_up) {
                throw new Error("net::ERR_CONNECTION_REFUSED");
            }
            return Response.json(SERVER_SETTINGS);
        },
    };

    getURL(): string {
        return this.url;
    }

    async loadURL(url: string): Promise<void> {
        this.url = url;
        this.loaded_urls.push(url);
        if (!this.is_server_up) {
            throw new Error("ERR_CONNECTION_REFUSED (-102)");
        }
    }

    reload(): void {
        this.reload_count += 1;
    }

    stop(): void {
        this.stop_count += 1;
    }

    forcefullyCrashRenderer(): void {
        this.crash_count += 1;
    }

    getOSProcessId(): number {
        return this.process_id;
    }

    arrive(url: string, http_status = 200): void {
        this.url = url;
        this.emit("did-navigate", {}, url, http_status);
    }

    fail_to_load({
        code = -102,
        error = "ERR_CONNECTION_REFUSED",
        is_main_frame = true,
    }: {code?: number; error?: string; is_main_frame?: boolean} = {}): void {
        this.emit("did-fail-load", {}, code, error, this.url, is_main_frame);
    }

    crash(reason = "crashed"): void {
        this.emit("render-process-gone", {}, {reason});
    }
}

function follow_page(t: TestContext): {
    page: FakePage;
    connection: PageConnection;
    // Lets the time pass, and then the question to the server finish.
    wait: (milliseconds: number) => Promise<void>;
} {
    t.mock.timers.enable({apis: ["setTimeout", "Date"], now: Date.UTC(2026, 0, 1)});
    const page = new FakePage();
    const connection = new PageConnection(page, ORGANIZATION_URL);
    async function wait(milliseconds: number): Promise<void> {
        t.mock.timers.tick(milliseconds);
        await new Promise(setImmediate);
    }
    return {page, connection, wait};
}

test("goes back to the conversation when the server is back", async (t) => {
    const {page, connection, wait} = follow_page(t);
    const on_loaded = t.mock.fn();
    const on_recovered = t.mock.fn();
    connection.on("loaded", on_loaded);
    connection.on("recovered", on_recovered);
    assert.deepEqual(connection.current, {status: "loading"});
    page.arrive(CONVERSATION_URL);
    assert.deepEqual(connection.current, {status: "ready"});
    assert.equal(on_loaded.mock.callCount(), 1);
    assert.equal(on_recovered.mock.callCount(), 0);

    page.is_server_up = false;
    page.fail_to_load();
    assert.deepEqual(connection.current, {
        status: "unreachable",
        error: "ERR_CONNECTION_REFUSED",
    });
    assert.equal(connection.next_try_at, Date.now() + 5000);
    await wait(5000);
    assert.equal(connection.next_try_at, Date.now() + 5000);
    await wait(5000);
    assert.equal(connection.next_try_at, Date.now() + 10_000);
    // The page would show an error of the browser.
    assert.deepEqual(page.loaded_urls, []);

    page.is_server_up = true;
    await wait(10_000);
    assert.deepEqual(connection.current, {status: "loading"});
    assert.equal(connection.next_try_at, null);
    assert.deepEqual(page.loaded_urls, [CONVERSATION_URL]);
    page.arrive(CONVERSATION_URL);
    assert.deepEqual(connection.current, {status: "ready"});
    assert.equal(on_recovered.mock.callCount(), 1);
    page.arrive(ORGANIZATION_URL);
    assert.equal(on_recovered.mock.callCount(), 1);
});

test("waits longer again only after a page has worked for a while", async (t) => {
    const {page, connection, wait} = follow_page(t);
    for (const delay of [5000, 5000, 10_000]) {
        page.arrive(ORGANIZATION_URL);
        page.fail_to_load();
        assert.equal(connection.next_try_at, Date.now() + delay);
    }
    page.arrive(ORGANIZATION_URL);
    await wait(60_000);
    page.fail_to_load();
    assert.equal(connection.next_try_at, Date.now() + 5000);
});

test("does not insist on a page that the server cannot show", async (t) => {
    const {page, connection, wait} = follow_page(t);
    page.arrive(CONVERSATION_URL, 500);
    assert.deepEqual(connection.current, {status: "server_error", http_status: 500});
    await wait(5000);
    page.arrive(CONVERSATION_URL, 500);
    await wait(5000);
    assert.deepEqual(page.loaded_urls, [CONVERSATION_URL, ORGANIZATION_URL]);
});

test("leaves a site to log in that has a problem to the user", async (t) => {
    const {page, connection, wait} = follow_page(t);
    const login_url = "https://login.example.net/start";
    async function check_failure(failure: LoadFailure): Promise<void> {
        assert.deepEqual(connection.current, {
            status: "login_site_failure",
            failure,
            is_retried: false,
        });
        assert.equal(connection.next_try_at, null);
        await wait(60_000);
        assert.deepEqual(page.loaded_urls, []);
    }
    page.arrive(`${ORGANIZATION_URL}/login/`);
    page.arrive(login_url);
    page.fail_to_load();
    await check_failure({status: "unreachable", error: "ERR_CONNECTION_REFUSED"});
    const error = "ERR_CERT_DATE_INVALID";
    page.emit("certificate-error", {}, login_url, error, {validStart: Date.now() / 1000 + 3600});
    page.fail_to_load({code: -201, error});
    await check_failure({status: "untrusted_certificate", error, is_not_yet_valid: true});

    connection.retry_now();
    await wait(0);
    assert.deepEqual(page.loaded_urls, [ORGANIZATION_URL]);
});

test("tries a site to log in again until it answers", async (t) => {
    const {page, connection, wait} = follow_page(t);
    const login_url = "https://login.example.net/start";
    page.arrive(`${ORGANIZATION_URL}/login/`);
    page.is_server_up = false;
    page.url = login_url;
    // The shell counts down to this.
    let last_told_try: number | null = null;
    connection.on("change", () => {
        last_told_try = connection.next_try_at;
    });
    for (const delay of [5000, 5000, 10_000]) {
        page.fail_to_load();
        assert.deepEqual(connection.current, {
            status: "login_site_failure",
            failure: {status: "unreachable", error: "ERR_CONNECTION_REFUSED"},
            is_retried: true,
        });
        assert.equal(connection.next_try_at, Date.now() + delay);
        assert.equal(last_told_try, connection.next_try_at);
        await wait(delay);
        assert.equal(connection.next_try_at, null);
        assert.equal(last_told_try, null);
        assert.equal(connection.current.status, "login_site_failure");
    }
    assert.deepEqual(page.loaded_urls, [login_url, login_url, login_url]);
    page.arrive(login_url);
    assert.deepEqual(connection.current, {status: "ready"});
    await wait(60_000);
    assert.equal(page.loaded_urls.length, 3);
});

test("does not try a site to log in with a bad certificate again", (t) => {
    const {page, connection} = follow_page(t);
    page.arrive(`${ORGANIZATION_URL}/login/`);
    page.url = "https://login.example.net/start";
    page.fail_to_load({code: -202, error: "ERR_CERT_AUTHORITY_INVALID"});
    assert.equal(connection.current.status, "login_site_failure");
    assert.equal(connection.next_try_at, null);
});

test("tries a site to log in again after the user has left it", async (t) => {
    const {page, connection, wait} = follow_page(t);
    const login_url = "https://login.example.net/start";
    page.arrive(login_url);
    page.fail_to_load();
    assert.equal(connection.next_try_at, null);
    connection.retry_now();
    await wait(0);
    page.url = login_url;
    page.fail_to_load();
    assert.equal(connection.next_try_at, Date.now() + 5000);
});

test("opens the organization again while a site to log in is loading", async (t) => {
    const {page, connection, wait} = follow_page(t);
    page.arrive(`${ORGANIZATION_URL}/login/`);
    page.url = "https://login.example.net/start";
    page.fail_to_load();
    await wait(5000);
    connection.retry_now();
    assert.equal(page.stop_count, 1);
    await wait(0);
    assert.deepEqual(connection.current, {status: "loading"});
    assert.deepEqual(page.loaded_urls, ["https://login.example.net/start", ORGANIZATION_URL]);
});

test("shows an error page of a site to log in", async (t) => {
    const {page, connection, wait} = follow_page(t);
    const login_url = "https://login.example.net/start";
    page.arrive(`${ORGANIZATION_URL}/login/`);
    page.arrive(login_url, 503);
    assert.deepEqual(connection.current, {status: "ready"});
    assert.equal(connection.next_try_at, null);
    await wait(60_000);
    assert.deepEqual(page.loaded_urls, []);
});

test("does not insist on a page that crashes again", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const {page, connection, wait} = follow_page(t);
    page.arrive(CONVERSATION_URL);
    page.crash("clean-exit");
    assert.deepEqual(connection.current, {status: "ready"});
    page.crash();
    assert.deepEqual(connection.current, {status: "crashed"});
    await wait(5000);
    page.arrive(CONVERSATION_URL);
    page.crash();
    await wait(5000);
    assert.deepEqual(page.loaded_urls, [CONVERSATION_URL, ORGANIZATION_URL]);
});

test("a page that has worked for a while may crash again", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const {page, wait} = follow_page(t);
    for (let crash = 0; crash < 2; crash += 1) {
        page.arrive(CONVERSATION_URL);
        await wait(60_000);
        page.crash();
        await wait(5000);
    }
    assert.deepEqual(page.loaded_urls, [CONVERSATION_URL, CONVERSATION_URL]);
});

test("leaves a page that does not respond to the user", async (t) => {
    const {page, connection} = follow_page(t);
    page.arrive(CONVERSATION_URL);
    page.emit("responsive");
    assert.deepEqual(connection.current, {status: "ready"});
    page.emit("unresponsive");
    assert.deepEqual(connection.current, {status: "unresponsive"});
    connection.retry_failed();
    connection.open(ORGANIZATION_URL);
    assert.deepEqual(connection.current, {status: "unresponsive"});
    assert.deepEqual(page.loaded_urls, []);
    page.emit("responsive");
    assert.deepEqual(connection.current, {status: "ready"});

    page.emit("unresponsive");
    const kill = t.mock.method(process, "kill", () => true);
    connection.retry_now();
    assert.deepEqual(kill.mock.calls[0]!.arguments, [page.process_id, "SIGKILL"]);
    assert.equal(page.crash_count, 0);

    page.fail_to_load();
    page.emit("responsive");
    assert.equal(connection.current.status, "unreachable");
});

test("ends a page whose process the app cannot reach", (t) => {
    const {page, connection} = follow_page(t);
    page.arrive(CONVERSATION_URL);
    page.emit("unresponsive");
    const warn = t.mock.method(console, "warn", () => undefined);
    const kill = t.mock.method(process, "kill", () => {
        throw new Error("kill ESRCH");
    });
    connection.retry_now();
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(page.crash_count, 1);

    page.process_id = 0;
    connection.retry_now();
    assert.equal(kill.mock.callCount(), 1);
    assert.equal(page.crash_count, 2);
});

test("loads a page again at once that the user has ended", async (t) => {
    t.mock.method(console, "error", () => undefined);
    t.mock.method(process, "kill", () => true);
    const {page, connection, wait} = follow_page(t);
    page.arrive(CONVERSATION_URL);
    page.emit("unresponsive");
    connection.retry_now();
    page.crash("killed");
    assert.deepEqual(connection.current, {status: "loading"});
    await wait(0);
    assert.deepEqual(page.loaded_urls, [CONVERSATION_URL]);

    page.arrive(CONVERSATION_URL);
    page.emit("unresponsive");
    page.is_server_up = false;
    connection.retry_now();
    page.crash("killed");
    await wait(0);
    assert.equal(connection.current.status, "unreachable");
});

test("keeps what the user opens right after they have ended a page", async (t) => {
    t.mock.method(console, "error", () => undefined);
    t.mock.method(process, "kill", () => true);
    const {page, connection, wait} = follow_page(t);
    page.arrive(ORGANIZATION_URL);
    page.emit("unresponsive");
    connection.retry_now();
    page.crash("killed");
    connection.open(CONVERSATION_URL);
    await wait(0);
    assert.deepEqual(page.loaded_urls, [CONVERSATION_URL]);
});

test("does not load a page again that is going away while it hangs", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const {page, connection, wait} = follow_page(t);
    page.arrive(CONVERSATION_URL);
    page.emit("unresponsive");
    connection.stop();
    page.crash("killed");
    await wait(60_000);
    assert.equal(page.question_count, 0);
    assert.deepEqual(page.loaded_urls, []);
});

test("says when a certificate is not valid yet", (t) => {
    const {page, connection} = follow_page(t);
    page.url = ORGANIZATION_URL;
    const error = "ERR_CERT_DATE_INVALID";
    for (const [starts_at, is_not_yet_valid] of [
        [Date.UTC(2026, 0, 2), true],
        [Date.UTC(2025, 0, 1), false],
    ] as const) {
        page.emit("certificate-error", {}, ORGANIZATION_URL, error, {
            validStart: starts_at / 1000,
        });
        page.fail_to_load({code: -201, error});
        assert.deepEqual(connection.current, {
            status: "untrusted_certificate",
            error,
            is_not_yet_valid,
        });
    }
});

test("ignores what is no failure of the page", (t) => {
    const {page, connection} = follow_page(t);
    page.arrive(ORGANIZATION_URL);
    // A download takes the place of the page that would have loaded.
    page.fail_to_load({code: ERR_ABORTED, error: "ERR_ABORTED"});
    page.fail_to_load({is_main_frame: false});
    assert.deepEqual(connection.current, {status: "ready"});
});

test("loads the error page of a server again, not only its address", async (t) => {
    const {page, connection, wait} = follow_page(t);
    page.arrive(ORGANIZATION_URL);
    page.emit("did-navigate-in-page", {}, CONVERSATION_URL, true);
    assert.equal(page.reload_count, 0);
    page.arrive(CONVERSATION_URL, 502);
    await wait(5000);
    assert.deepEqual(connection.current, {status: "loading"});
    page.emit("did-navigate-in-page", {}, CONVERSATION_URL, false);
    assert.equal(page.reload_count, 0);
    page.emit("did-navigate-in-page", {}, CONVERSATION_URL, true);
    assert.equal(page.reload_count, 1);
});

test("tries again at once for the user", async (t) => {
    const {page, connection, wait} = follow_page(t);
    connection.retry_now();
    await wait(0);
    assert.deepEqual(page.loaded_urls, []);
    page.fail_to_load();
    connection.retry_now();
    assert.equal(connection.next_try_at, null);
    await wait(0);
    assert.deepEqual(page.loaded_urls, [ORGANIZATION_URL]);
});

test("starts with short waits again after the user tried", async (t) => {
    const {page, connection, wait} = follow_page(t);
    page.arrive(ORGANIZATION_URL);
    page.is_server_up = false;
    page.fail_to_load();
    await wait(5000);
    await wait(5000);
    assert.equal(connection.next_try_at, Date.now() + 10_000);

    const on_change = t.mock.fn();
    connection.on("change", on_change);
    connection.retry_now();
    // The page says that the app is trying.
    assert.equal(on_change.mock.callCount(), 1);
    await wait(0);
    assert.equal(connection.next_try_at, Date.now() + 5000);
});

test("waits again after another failure", async (t) => {
    const {page, wait} = follow_page(t);
    page.arrive(ORGANIZATION_URL);
    page.fail_to_load();
    await wait(3000);
    page.fail_to_load();
    await wait(2000);
    assert.deepEqual(page.loaded_urls, []);
    await wait(3000);
    assert.deepEqual(page.loaded_urls, [ORGANIZATION_URL]);
});

test("the user can open something else instead of waiting", async (t) => {
    const {page, connection, wait} = follow_page(t);
    page.fail_to_load();
    // The answer to this question comes too late.
    connection.retry_now();
    page.fail_to_load();
    connection.retry_now();
    connection.open(CONVERSATION_URL);
    assert.deepEqual(connection.current, {status: "loading"});
    await wait(5000);
    assert.deepEqual(page.loaded_urls, [CONVERSATION_URL]);
});

test("loads the first page only if the user has opened nothing", async (t) => {
    const {page, connection} = follow_page(t);
    page.is_server_up = false;
    await connection.load_first_page();
    await connection.load_first_page();
    assert.deepEqual(page.loaded_urls, [ORGANIZATION_URL]);
});

test("does not load a page that is going away", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const {page, connection, wait} = follow_page(t);
    const on_change = t.mock.fn();
    connection.on("change", on_change);
    page.fail_to_load();
    connection.stop();
    page.crash();
    await wait(60_000);
    assert.equal(connection.next_try_at, null);
    assert.deepEqual(page.loaded_urls, []);
    assert.equal(on_change.mock.callCount(), 1);
});
