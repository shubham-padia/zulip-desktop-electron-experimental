import type {Point, Rectangle} from "electron/main";

// Returns a place where the user can reach the window and see all of its size.
// The display that the window was on may be gone, or smaller than before.
export function fit_in_area(window_bounds: Rectangle, area: Rectangle): Rectangle {
    const width = Math.min(window_bounds.width, area.width);
    const height = Math.min(window_bounds.height, area.height);
    const has_room = width === window_bounds.width && height === window_bounds.height;
    if (has_room && is_in_area(get_title_bar_middle(window_bounds), area)) {
        // Some people keep a part of the window outside the display.
        return window_bounds;
    }
    return {
        x: clamp(window_bounds.x, area.x, area.x + area.width - width),
        y: clamp(window_bounds.y, area.y, area.y + area.height - height),
        width,
        height,
    };
}

// The user moves the window with this part.
export function get_title_bar_middle({x, y, width}: Rectangle): Point {
    return {x: x + Math.round(width / 2), y: y + 10};
}

function is_in_area({x, y}: Point, area: Rectangle): boolean {
    return x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}
