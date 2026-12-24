import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {test} from "node:test";

import * as message_dialog from "../../src/main/message_dialog.ts";
import {isolate} from "../../src/shared/i18n.ts";

class FakeWindow extends EventEmitter {
    is_focused = false;
    is_visible = true;

    isFocused(): boolean {
        return this.is_focused;
    }

    isVisible(): boolean {
        return this.is_visible;
    }
}

test("Escape never agrees, and Enter only right after a click", async (t) => {
    const showMessageBox = t.mock.fn(async (..._args: unknown[]) => ({
        response: 1,
        checkboxChecked: false,
    }));
    const window = new FakeWindow();
    const show_dialog = message_dialog.make_message_dialog(window, {showMessageBox}, "win32");
    async function show(is_expected: boolean): Promise<number> {
        return show_dialog({message: "", detail: "", buttons: ["Install", "Later"], is_expected});
    }
    assert.equal(await show(true), 1);
    await show(false);
    window.is_visible = false;
    await show(false);
    assert.deepEqual(
        showMessageBox.mock.calls.map(({arguments: args}) => args.length),
        [2, 2, 1],
    );
    assert.partialDeepStrictEqual(
        showMessageBox.mock.calls.map(({arguments: args}) => args.at(-1)),
        [
            {defaultId: 0, cancelId: 1},
            {defaultId: 1, cancelId: 1},
            {defaultId: 1, cancelId: 1},
        ],
    );
});

test("the button that refuses comes first on Linux", async (t) => {
    // Presses the button on the left.
    const show = t.mock.fn(async (_options: unknown) => ({response: 0, checkboxChecked: false}));
    const question = {message: "", buttons: ["Disconnect", "Cancel"], default_button: 1};
    assert.equal(await message_dialog.ask_user(show, question, "linux"), 1);
    assert.equal(await message_dialog.ask_user(show, question, "win32"), 0);
    assert.partialDeepStrictEqual(
        show.mock.calls.map((call) => call.arguments[0]),
        [
            {buttons: ["Cancel", "Disconnect"], defaultId: 0, cancelId: 0},
            {buttons: ["Disconnect", "Cancel"], defaultId: 1, cancelId: 1},
        ],
    );
});

test("waits until the user is in the window", async () => {
    const window = new FakeWindow();
    const focused = message_dialog.wait_for_focus(window);
    assert.equal(window.listenerCount("focus"), 1);
    window.emit("focus");
    await focused;
    window.is_focused = true;
    await message_dialog.wait_for_focus(window);
});

test("a name in a dialog has no boxes around it on Windows", () => {
    const name = `${isolate("זוליפ")} (${isolate("Ada")})`;
    assert.equal(message_dialog.isolate_in_dialog(name, "win32"), "זוליפ (Ada)");
    assert.equal(message_dialog.isolate_in_dialog(name, "darwin"), isolate(name));
});
