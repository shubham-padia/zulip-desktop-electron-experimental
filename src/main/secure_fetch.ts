import type {EventEmitter} from "node:events";

import type {ClientRequestConstructorOptions, IncomingMessage} from "electron/main";

type SentRequest = EventEmitter & {
    followRedirect: () => void;
    end: () => void;
    abort: () => void;
};

const STATUSES_WITHOUT_BODY = new Set([204, 205, 304]);

// Like fetch(), but fails if a server redirects from https to http, where
// anybody on the network could answer.  The fetch() of Electron does not say
// where an answer comes from.
export async function secure_fetch(
    make_request: (options: ClientRequestConstructorOptions) => SentRequest,
    url: string,
    {cache, redirect, signal}: RequestInit,
): Promise<Response> {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
        const request = make_request({
            url,
            credentials: "include",
            redirect: "manual",
            ...(cache !== undefined && {cache}),
        });
        let current_url = url;
        request.on("redirect", (_status: number, _method: string, new_url: string) => {
            const is_downgrade =
                new URL(current_url).protocol === "https:" &&
                new URL(new_url).protocol !== "https:";
            // The request fails if this does not follow the redirect.
            if (redirect !== "error" && !is_downgrade) {
                current_url = new_url;
                request.followRedirect();
            }
        });
        request.on("response", (response: IncomingMessage) => {
            try {
                resolve(
                    new Response(
                        STATUSES_WITHOUT_BODY.has(response.statusCode)
                            ? null
                            : read_body(request, response),
                        {status: response.statusCode},
                    ),
                );
            } catch (error) {
                request.abort();
                reject(new Error("A server sent an invalid answer.", {cause: error}));
            }
        });
        request.on("error", reject);
        signal?.addEventListener(
            "abort",
            () => {
                request.abort();
                reject(new Error("The request was cancelled.", {cause: signal.reason}));
            },
            {once: true},
        );
        request.end();
    });
}

function read_body(request: SentRequest, response: EventEmitter): ReadableStream<Uint8Array> {
    let is_open = true;
    return new ReadableStream({
        start(controller) {
            function fail(error?: Error): void {
                if (is_open) {
                    is_open = false;
                    controller.error(error ?? new Error("The answer of a server broke off."));
                }
            }
            response.on("data", (chunk: Uint8Array) => {
                if (is_open) {
                    controller.enqueue(chunk);
                }
            });
            response.on("end", () => {
                if (is_open) {
                    is_open = false;
                    controller.close();
                }
            });
            response.on("aborted", () => {
                fail();
            });
            response.on("error", fail);
            request.on("error", fail);
        },
        cancel() {
            is_open = false;
            request.abort();
        },
    });
}
