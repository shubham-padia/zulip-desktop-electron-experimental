import assert from "node:assert/strict";
import {test} from "node:test";

import {default_settings} from "../../src/shared/settings.ts";
import {PendingSettings} from "../../src/shell/pending_settings.ts";

test("shows a change until there is an answer", async () => {
    const pending = new PendingSettings();
    const answer = Promise.withResolvers<undefined>();
    const saved = pending.wait_for({theme: "dark"}, answer.promise);
    assert.equal(pending.apply(default_settings).theme, "dark");
    answer.resolve(undefined);
    await saved;
    assert.deepEqual(pending.apply(default_settings), default_settings);
});

test("forgets a change that failed", async () => {
    const pending = new PendingSettings();
    const request = Promise.reject(new Error("The disk is full."));
    await assert.rejects(pending.wait_for({theme: "dark"}, request));
    assert.deepEqual(pending.apply(default_settings), default_settings);
});

test("the last of several changes counts", async () => {
    const pending = new PendingSettings();
    const answer = Promise.withResolvers<undefined>();
    const saved = [
        pending.wait_for({theme: "dark", quit_on_close: true}, answer.promise),
        pending.wait_for({theme: "light"}, answer.promise),
    ];
    const {theme, quit_on_close} = pending.apply(default_settings);
    assert.deepEqual({theme, quit_on_close}, {theme: "light", quit_on_close: true});
    answer.resolve(undefined);
    await Promise.all(saved);
});
