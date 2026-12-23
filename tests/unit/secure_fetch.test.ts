import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {test} from "node:test";

import {secure_fetch} from "../../src/main/secure_fetch.ts";

const URL_WITH_HTTPS = "https://chat.example.com/";

class FakeResponse extends EventEmitter {
    statusCode = 200;
    readonly #request: EventEmitter;

    constructor(request: EventEmitter) {
        super();
        this.#request = request;
    }

    start(): void {
        this.#request.emit("response", this);
    }
}

function send_answer(response: FakeResponse): void {
    response.start();
    response.emit("data", Buffer.from("the "));
    response.emit("data", Buffer.from("answer"));
    response.emit("end");
}

// Stands in for net.request(), and follows the redirects that it gets.
class FakeRequest extends EventEmitter {
    is_aborted = false;
    readonly #redirects: string[];
    readonly #answer: (response: FakeResponse, request: FakeRequest) => void;
    #is_followed = true;

    constructor(redirects: string[], answer = send_answer) {
        super();
        this.#redirects = redirects;
        this.#answer = answer;
    }

    followRedirect(): void {
        this.#is_followed = true;
    }

    abort(): void {
        this.is_aborted = true;
    }

    end(): void {
        setImmediate(() => {
            for (const url of this.#redirects) {
                this.#is_followed = false;
                this.emit("redirect", 302, "GET", url, {});
                if (!this.#is_followed) {
                    this.emit("error", new Error("Redirect was cancelled"));
                    return;
                }
            }
            this.#answer(new FakeResponse(this), this);
        });
    }
}

test("follows redirects, but not away from https", async () => {
    const cases = [
        {redirects: [], is_followed: true},
        {redirects: ["https://new.example.com/"], is_followed: true},
        {redirects: ["http://new.example.com/"], is_followed: false},
        {
            redirects: ["https://new.example.com/", "http://a.example/", "https://b.example/"],
            is_followed: false,
        },
    ];
    for (const {redirects, is_followed} of cases) {
        const answer = secure_fetch(() => new FakeRequest(redirects), URL_WITH_HTTPS, {});
        if (is_followed) {
            assert.equal(await (await answer).text(), "the answer");
        } else {
            await assert.rejects(answer, /Redirect was cancelled/);
        }
    }
    await assert.rejects(
        secure_fetch(
            () => new FakeRequest(["https://chat.example.com/", "http://a.example/"]),
            "http://chat.example.com/",
            {},
        ),
        /Redirect was cancelled/,
    );
    const answer_without_https = await secure_fetch(
        () => new FakeRequest(["http://new.example.com/"]),
        "http://chat.example.com/",
        {},
    );
    assert.equal(answer_without_https.status, 200);
});

test("follows no redirect if the caller wants none", async () => {
    await assert.rejects(
        secure_fetch(() => new FakeRequest(["https://new.example.com/"]), URL_WITH_HTTPS, {
            redirect: "error",
        }),
        /Redirect was cancelled/,
    );
});

test("asks with the user's login, and past the cache if the caller wants that", async (t) => {
    const make_request = t.mock.fn((_options: unknown) => new FakeRequest([]));
    await secure_fetch(make_request, URL_WITH_HTTPS, {});
    await secure_fetch(make_request, URL_WITH_HTTPS, {cache: "no-store"});
    const options = {url: URL_WITH_HTTPS, credentials: "include", redirect: "manual"};
    assert.deepEqual(
        make_request.mock.calls.map((call) => call.arguments),
        [[options], [{...options, cache: "no-store"}]],
    );
});

test("gets the status of an answer that has no content", async () => {
    const request = new FakeRequest([], (response) => {
        response.statusCode = 204;
        response.start();
    });
    const answer = await secure_fetch(() => request, URL_WITH_HTTPS, {});
    assert.equal(answer.status, 204);
    assert.equal(answer.body, null);
});

test("fails if a server sends a status that does not exist", async () => {
    const request = new FakeRequest([], (response) => {
        response.statusCode = 999;
        response.start();
    });
    await assert.rejects(
        secure_fetch(() => request, URL_WITH_HTTPS, {}),
        /invalid answer/,
    );
    assert.equal(request.is_aborted, true);
});

const WAYS_TO_BREAK_OFF = {
    "the server ends the connection": (response: FakeResponse) => response.emit("aborted"),
    "the answer has an error": (response: FakeResponse) =>
        response.emit("error", new Error("The answer of a server broke off.")),
    "the request has an error": (_response: FakeResponse, request: FakeRequest) =>
        request.emit("error", new Error("The answer of a server broke off.")),
};

for (const [name, break_off] of Object.entries(WAYS_TO_BREAK_OFF)) {
    test(`does not take a part for the whole answer if ${name}`, async () => {
        const request = new FakeRequest([], (response) => {
            response.start();
            response.emit("data", Buffer.from("the "));
            break_off(response, request);
            // Nothing after that may cause another error.
            response.emit("data", Buffer.from("answer"));
            response.emit("end");
        });
        const answer = await secure_fetch(() => request, URL_WITH_HTTPS, {});
        await assert.rejects(answer.text(), /broke off/);
    });
}

test("ends the request when nobody needs the answer", async (t) => {
    const abort_controller = new AbortController();
    const cancelled_request = new FakeRequest([]);
    const answer = secure_fetch(() => cancelled_request, URL_WITH_HTTPS, {
        signal: abort_controller.signal,
    });
    abort_controller.abort();
    await assert.rejects(answer, /cancelled/);
    assert.equal(cancelled_request.is_aborted, true);

    const make_request = t.mock.fn(() => new FakeRequest([]));
    await assert.rejects(
        secure_fetch(make_request, URL_WITH_HTTPS, {signal: AbortSignal.abort()}),
        {name: "AbortError"},
    );
    assert.equal(make_request.mock.callCount(), 0);

    const request = new FakeRequest([]);
    const {body} = await secure_fetch(() => request, URL_WITH_HTTPS, {});
    await body!.cancel();
    assert.equal(request.is_aborted, true);
});
