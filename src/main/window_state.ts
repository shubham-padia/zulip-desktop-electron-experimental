import type {EventEmitter} from "node:events";
import {isDeepStrictEqual} from "node:util";

import type {BrowserWindow, Point, Rectangle} from "electron/main";
import * as z from "zod/mini";

import {fit_in_area, get_title_bar_middle} from "./fit_in_area.ts";
import type {JsonFile} from "./json_file.ts";

// Moving, maximizing and full screen send many events until they are done.
const SAVE_DELAY_MS = 500;

export const window_bounds_schema = z.object({
    x: z.int(),
    y: z.int(),
    width: z.int().check(z.positive()),
    height: z.int().check(z.positive()),
});

const window_state_schema = z.object({
    // Where the window is when it is neither maximized nor full screen.
    bounds: window_bounds_schema,
    is_maximized: z.boolean(),
    is_full_screen: z.boolean(),
});

// The parts of a BrowserWindow that this uses, so that a test can replace it.
type RememberedWindow = Pick<
    BrowserWindow,
    | "getBounds"
    | "isFullScreen"
    | "isMaximized"
    | "isMinimized"
    | "maximize"
    | "setBounds"
    | "setFullScreen"
> &
    Pick<EventEmitter, "on" | "once">;

export type WindowState = z.infer<typeof window_state_schema>;

// Puts the window back where the user left it, and remembers where it goes.
//
// Electron's own `windowStatePersistence` is experimental, and makes the window
// grow with each start on Windows with some display scales:
// https://github.com/electron/electron/issues/55245
export function remember_window_state(
    window: RememberedWindow,
    file: JsonFile,
    // Returns the part of the nearest display that windows can use.
    find_work_area: (point: Point) => Rectangle,
    // Returns whether a page shows something in full screen, such as a video.
    is_page_full_screen: () => boolean,
): void {
    let saved_state = read_state(file);
    if (saved_state !== undefined) {
        restore_window_state(window, saved_state, find_work_area);
    }

    // On macOS, getNormalBounds() does not know where the user moved the window
    // before maximizing it.
    let normal_bounds = saved_state?.bounds ?? window.getBounds();
    // Whether the window is in full screen only because of a page.
    let is_full_screen_for_page = false;
    let timer: NodeJS.Timeout | undefined;

    function save(): void {
        clearTimeout(timer);
        if (window.isMinimized()) {
            // This hides whether the window is maximized.
            return;
        }
        const is_maximized = window.isMaximized();
        const is_full_screen = window.isFullScreen();
        if (!is_full_screen) {
            is_full_screen_for_page = false;
        } else if (is_page_full_screen() && saved_state?.is_full_screen !== true) {
            // Quitting the app closes the pages before the window.
            is_full_screen_for_page = true;
        }
        if (is_full_screen_for_page) {
            // The next start has no video to show.
            return;
        }
        if (!is_maximized && !is_full_screen) {
            normal_bounds = window.getBounds();
        }
        const state: WindowState = {bounds: normal_bounds, is_maximized, is_full_screen};
        if (isDeepStrictEqual(state, saved_state)) {
            return;
        }
        try {
            file.write(state);
            saved_state = state;
        } catch (error) {
            console.error("Could not save the position of the window.", error);
        }
    }

    function save_soon(): void {
        clearTimeout(timer);
        timer = setTimeout(save, SAVE_DELAY_MS);
    }

    // The window may not have its saved state until it is shown.
    window.once("show", () => {
        // Maximizing and full screen also change the size.
        window.on("resize", save_soon);
        window.on("move", save_soon);
        // Quitting the app also closes the window.
        window.on("close", save);
        window.once("closed", () => {
            clearTimeout(timer);
        });
    });
}

function read_state(file: JsonFile): WindowState | undefined {
    try {
        const value = file.read((stored) => window_state_schema.safeParse(stored).success);
        return window_state_schema.safeParse(value).data;
    } catch (error) {
        // The app can start without it.
        console.error("Could not read the position of the window.", error);
        return undefined;
    }
}

function restore_window_state(
    window: RememberedWindow,
    {bounds, is_maximized, is_full_screen}: WindowState,
    find_work_area: (point: Point) => Rectangle,
): void {
    window.setBounds(fit_in_area(bounds, find_work_area(get_title_bar_middle(bounds))));
    // Both of these would show a hidden window.
    window.once("show", () => {
        if (is_maximized) {
            window.maximize();
        }
        if (is_full_screen) {
            window.setFullScreen(true);
        }
    });
}
