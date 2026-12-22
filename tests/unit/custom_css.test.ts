import assert from "node:assert/strict";
import {EventEmitter, once} from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {type TestContext, test} from "node:test";
import {setTimeout} from "node:timers/promises";

import {handle_missing_css} from "../../src/main/custom_css.ts";
import {JsonFile} from "../../src/main/json_file.ts";
import {SettingsStore} from "../../src/main/settings_store.ts";
import {isolate} from "../../src/shared/i18n.ts";

class FakePages extends EventEmitter<{custom_css_missing: []}> {
    update_count = 0;

    update_custom_css(): void {
        this.update_count += 1;
    }
}

class FakeWindow extends EventEmitter {
    isFocused(): boolean {
        return true;
    }
}

// Starts with the window in front, and a CSS file that does not exist.
function start(t: TestContext): {
    pages: FakePages;
    settings: SettingsStore;
    css_path: string;
    dialogs: (string | undefined)[];
} {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "zulip-custom-css-test-"));
    t.after(() => {
        fs.rmSync(directory, {recursive: true});
    });
    const settings = new SettingsStore(new JsonFile(path.join(directory, "settings.json")), {});
    const css_path = path.join(directory, "missing.css");
    settings.update({custom_css_path: css_path});
    const pages = new FakePages();
    const dialogs: (string | undefined)[] = [];
    handle_missing_css(pages, settings, new FakeWindow(), async ({detail}) => {
        dialogs.push(detail);
    });
    return {pages, settings, css_path, dialogs};
}

test("shows one dialog when several pages miss the file at the same time", async (t) => {
    const {pages, settings, css_path, dialogs} = start(t);
    const changed = once(settings, "change");
    for (let count = 0; count < 5; count += 1) {
        pages.emit("custom_css_missing");
        // Lets the last report start its own check.
        await Promise.resolve();
        await Promise.resolve();
    }
    await changed;
    // Enough time for the other checks to finish.
    await setTimeout(50);
    assert.equal(settings.current.custom_css_path, null);
    assert.deepEqual(dialogs, [`Zulip stopped using ${isolate(css_path)}.`]);
});

test("keeps a file that the user chooses during the check", async (t) => {
    const {pages, settings, css_path, dialogs} = start(t);
    pages.emit("custom_css_missing");
    await Promise.resolve();
    const new_path = `${css_path}.new`;
    settings.update({custom_css_path: new_path});
    await setTimeout(50);
    assert.equal(settings.current.custom_css_path, new_path);
    assert.deepEqual(dialogs, []);
});
