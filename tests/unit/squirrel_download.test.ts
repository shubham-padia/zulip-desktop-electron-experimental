import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {test} from "node:test";
import {setImmediate} from "node:timers/promises";

import {wait_for_squirrel} from "../../src/main/squirrel_download.ts";

test("waits until Squirrel has accepted the download", async () => {
    const squirrel = new EventEmitter();
    const finished = wait_for_squirrel(squirrel, Promise.resolve());
    assert.equal(await Promise.race([finished, setImmediate("still waiting")]), "still waiting");

    squirrel.emit("update-downloaded");
    await finished;
});

test("fails if Squirrel refuses the download", async () => {
    const squirrel = new EventEmitter();
    const finished = wait_for_squirrel(squirrel, Promise.resolve());
    squirrel.emit("error", new Error("wrong signature"));
    await assert.rejects(finished, /wrong signature/);
    assert.equal(squirrel.listenerCount("update-downloaded"), 0);
});

test("fails if the download fails", async () => {
    const squirrel = new EventEmitter();
    const download = Promise.reject(new Error("offline"));
    await assert.rejects(wait_for_squirrel(squirrel, download), /offline/);
    assert.equal(squirrel.listenerCount("update-downloaded"), 0);
});
