import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import fs from "node:fs";
import path from "node:path";
import {type TestContext, test} from "node:test";

import type {Rectangle} from "electron/main";

import {JsonFile} from "../../src/main/json_file.ts";
import {remember_window_state} from "../../src/main/window_state.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

const WORK_AREA = {x: 0, y: 25, width: 1440, height: 875};
const FIRST_BOUNDS = {x: 170, y: 90, width: 1100, height: 720};
const BOUNDS = {x: 300, y: 200, width: 800, height: 500};

class FakeWindow extends EventEmitter {
    bounds: Rectangle = FIRST_BOUNDS;
    bounds_before_full_screen: Rectangle = FIRST_BOUNDS;
    is_maximized = false;
    is_full_screen = false;
    is_minimized = false;
    // Whether a page in the window shows a video.
    is_page_full_screen = false;

    getBounds(): Rectangle {
        return this.bounds;
    }

    setBounds(bounds: Rectangle): void {
        const {x, y, width, height} = this.bounds;
        this.bounds = bounds;
        if (bounds.x !== x || bounds.y !== y) {
            this.emit("move");
        }
        if (bounds.width !== width || bounds.height !== height) {
            this.emit("resize");
        }
    }

    isMaximized(): boolean {
        // As on macOS.
        return this.is_maximized && !this.is_minimized;
    }

    isFullScreen(): boolean {
        return this.is_full_screen;
    }

    isMinimized(): boolean {
        return this.is_minimized;
    }

    maximize(): void {
        this.is_maximized = true;
        this.setBounds(WORK_AREA);
    }

    setFullScreen(is_full_screen: boolean): void {
        this.is_full_screen = is_full_screen;
        if (is_full_screen) {
            this.bounds_before_full_screen = this.bounds;
            this.setBounds({x: 0, y: 0, width: 1440, height: 900});
        } else {
            this.setBounds(this.bounds_before_full_screen);
        }
    }
}

function set_up(t: TestContext): {file: JsonFile; start_app: () => FakeWindow} {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const file = new JsonFile(path.join(make_temporary_directory(t), "window.json"));
    return {
        file,
        start_app() {
            const window = new FakeWindow();
            remember_window_state(
                window,
                file,
                () => WORK_AREA,
                () => window.is_page_full_screen,
            );
            return window;
        },
    };
}

test("saves where the window is once it stops moving", (t) => {
    const {file, start_app} = set_up(t);
    const window = start_app();
    window.emit("show");
    window.setBounds(WORK_AREA);
    t.mock.timers.tick(400);
    window.setBounds(BOUNDS);
    t.mock.timers.tick(400);
    assert.equal(file.read(), undefined);
    t.mock.timers.tick(100);
    assert.deepEqual(file.read(), {bounds: BOUNDS, is_maximized: false, is_full_screen: false});
});

for (const [name, change_window, expected_state] of [
    [
        "a maximized window",
        (window: FakeWindow) => {
            window.maximize();
        },
        {is_maximized: true, is_full_screen: false},
    ],
    [
        "a window in full screen",
        (window: FakeWindow) => {
            window.setFullScreen(true);
        },
        {is_maximized: false, is_full_screen: true},
    ],
] as const) {
    test(`restores ${name}, and its normal size`, (t) => {
        const {file, start_app} = set_up(t);
        const window = start_app();
        window.emit("show");
        window.setBounds(BOUNDS);
        t.mock.timers.tick(500);
        change_window(window);
        window.emit("close");
        assert.deepEqual(file.read(), {bounds: BOUNDS, ...expected_state});

        const next_window = start_app();
        assert.deepEqual(next_window.bounds, BOUNDS);
        // Either of them would show the window.
        assert.equal(next_window.is_maximized || next_window.is_full_screen, false);
        next_window.emit("show");
        assert.equal(next_window.is_maximized, expected_state.is_maximized);
        assert.equal(next_window.is_full_screen, expected_state.is_full_screen);
    });
}

test("keeps the state from before the window was minimized", (t) => {
    const {file, start_app} = set_up(t);
    const window = start_app();
    window.emit("show");
    window.setBounds(BOUNDS);
    t.mock.timers.tick(500);
    window.maximize();
    t.mock.timers.tick(500);
    window.is_minimized = true;
    window.emit("close");
    assert.deepEqual(file.read(), {bounds: BOUNDS, is_maximized: true, is_full_screen: false});
});

test("forgets the full screen of a video", (t) => {
    const {file, start_app} = set_up(t);
    const window = start_app();
    window.emit("show");
    window.setBounds(BOUNDS);
    t.mock.timers.tick(500);
    window.maximize();
    t.mock.timers.tick(500);
    const state = {bounds: BOUNDS, is_maximized: true, is_full_screen: false};

    window.is_page_full_screen = true;
    window.setFullScreen(true);
    t.mock.timers.tick(500);
    assert.deepEqual(file.read(), state);
    // The pages close before the window.
    window.is_page_full_screen = false;
    window.emit("close");
    assert.deepEqual(file.read(), state);

    window.setFullScreen(false);
    t.mock.timers.tick(500);
    window.setFullScreen(true);
    t.mock.timers.tick(500);
    assert.deepEqual(file.read(), {...state, is_full_screen: true});
    // This video does not change what the user chose.
    window.is_page_full_screen = true;
    window.emit("close");
    assert.deepEqual(file.read(), {...state, is_full_screen: true});
});

test("opens the window where the user can reach it", (t) => {
    const {file, start_app} = set_up(t);
    file.write({
        bounds: {x: 2000, y: 200, width: 800, height: 500},
        is_maximized: false,
        is_full_screen: false,
    });
    assert.deepEqual(start_app().bounds, {x: 640, y: 200, width: 800, height: 500});
});

for (const [name, bounds] of [
    ["moves", {...FIRST_BOUNDS, x: 300}],
    ["resizes", {...FIRST_BOUNDS, width: 900}],
] as const) {
    test(`saves the window after the user only ${name} it`, (t) => {
        const {file, start_app} = set_up(t);
        const window = start_app();
        window.emit("show");
        window.setBounds(bounds);
        t.mock.timers.tick(500);
        assert.deepEqual(file.read()?.["bounds"], bounds);
    });
}

test("tries again after it could not save the state", (t) => {
    const {file, start_app} = set_up(t);
    const log_error = t.mock.method(console, "error", () => undefined);
    const window = start_app();
    window.emit("show");
    t.mock.method(file, "write").mock.mockImplementationOnce(() => {
        throw new Error("The disk is full.");
    });
    window.setBounds(BOUNDS);
    t.mock.timers.tick(500);
    assert.equal(log_error.mock.callCount(), 1);
    window.emit("close");
    assert.deepEqual(file.read()?.["bounds"], BOUNDS);
});

test("writes to the disk only when the state has changed", (t) => {
    const {file, start_app} = set_up(t);
    const write = t.mock.method(file, "write");
    const window = start_app();
    window.emit("show");
    window.setBounds(BOUNDS);
    t.mock.timers.tick(500);
    window.emit("move");
    t.mock.timers.tick(500);
    window.emit("close");
    assert.equal(write.mock.callCount(), 1);
});

test("leaves a closed window alone", (t) => {
    const {start_app} = set_up(t);
    const window = start_app();
    window.emit("show");
    window.emit("close");
    // Windows can still move a window while it closes.
    window.emit("move");
    window.emit("closed");
    // Electron throws for every use of a window that is gone.
    window.isMinimized = () => assert.fail("Object has been destroyed");
    t.mock.timers.tick(500);
});

test("starts without the state if it cannot be read", (t) => {
    const {file, start_app} = set_up(t);
    const log_error = t.mock.method(console, "error", () => undefined);
    // Reading a folder fails.
    fs.mkdirSync(file.file_path);
    assert.deepEqual(start_app().bounds, FIRST_BOUNDS);
    assert.equal(log_error.mock.callCount(), 1);
});

test("uses the backup if the state is damaged", (t) => {
    const {file, start_app} = set_up(t);
    t.mock.method(console, "error", () => undefined);
    file.write({bounds: BOUNDS, is_maximized: false, is_full_screen: false});
    start_app();
    fs.writeFileSync(file.file_path, JSON.stringify({bounds: {x: "left"}}));
    assert.deepEqual(start_app().bounds, BOUNDS);
});
