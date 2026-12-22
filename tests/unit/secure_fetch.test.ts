import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {test} from "node:test";

import {secure_fetch} from "../../src/main/secure_fetch.ts";

const URL_WITH_HTTPS = "https://chat.example.com/";

// Stands in for net.request(), and follows the redirects that it gets.
class FakeRequest extends EventEmitter {
    is_aborted = false;
    readonly #redirects: string[];
    #is_followed = true;

    constructor(redirects: string[]) {
        super();
        this.#redirects = redirects;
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
            const response = Object.assign(new EventEmitter(), {statusCode: 200});
            this.emit("response", response);
            response.emit("data", Buffer.from("the "));
            response.emit("data", Buffer.from("answer"));
            response.emit("end");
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

test("ends the request when nobody needs the answer", async () => {
    const abort_controller = new AbortController();
    const cancelled_request = new FakeRequest([]);
    const answer = secure_fetch(() => cancelled_request, URL_WITH_HTTPS, {
        signal: abort_controller.signal,
    });
    abort_controller.abort();
    await assert.rejects(answer, /cancelled/);
    assert.equal(cancelled_request.is_aborted, true);

    const request = new FakeRequest([]);
    const {body} = await secure_fetch(() => request, URL_WITH_HTTPS, {});
    await body!.cancel();
    assert.equal(request.is_aborted, true);
});
