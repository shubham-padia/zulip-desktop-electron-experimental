import assert from "node:assert/strict";
import {test} from "node:test";
import {setImmediate} from "node:timers/promises";

import {LoadQueue} from "../../src/main/load_queue.ts";

function make_queue(): {
    queue: LoadQueue;
    started: string[];
    load: (name: string) => () => Promise<void>;
    finish: (name: string) => Promise<void>;
} {
    const queue = new LoadQueue({maximum_wait_milliseconds: 1000});
    const started: string[] = [];
    const finishers = new Map<string, () => void>();
    return {
        queue,
        started,
        load: (name) => async () => {
            started.push(name);
            const {promise, resolve} = Promise.withResolvers<undefined>();
            finishers.set(name, () => {
                resolve(undefined);
            });
            await promise;
        },
        async finish(name) {
            finishers.get(name)!();
            await setImmediate();
        },
    };
}

test("loads the other pages in order, without waiting for each other", () => {
    const {queue, started, load} = make_queue();
    for (const name of ["a", "b", "c"]) {
        queue.add(name, load(name));
    }
    queue.load_others();
    assert.deepEqual(started, ["a", "b", "c"]);
    queue.load_others();
    assert.deepEqual(started, ["a", "b", "c"]);
});

test("starts no other page before the one that the user is waiting for", async () => {
    const {queue, started, load, finish} = make_queue();
    queue.add("a", load("a"));
    queue.add("active", load("active"));
    queue.add("b", load("b"));
    void queue.load_first(queue.remove("active")!);
    queue.load_others();
    assert.deepEqual(started, ["active"]);
    await finish("active");
    assert.deepEqual(started, ["active", "a", "b"]);
});

test("does not wait for ever for a server that never answers", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const {queue, started, load} = make_queue();
    void queue.load_first(load("hanging"));
    queue.add("a", load("a"));
    queue.load_others();
    t.mock.timers.tick(999);
    await setImmediate();
    assert.deepEqual(started, ["hanging"]);
    t.mock.timers.tick(1);
    await setImmediate();
    assert.deepEqual(started, ["hanging", "a"]);
});

test("forgets a page that is gone", () => {
    const {queue, started, load} = make_queue();
    queue.add("a", load("a"));
    queue.remove("a");
    queue.load_others();
    assert.deepEqual(started, []);
    assert.equal(queue.remove("a"), undefined);
});
