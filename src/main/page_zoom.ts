import type {WebContents} from "electron/main";

// Chromium makes a page 1.2 times as large for each level.
const ZOOM_STEP = 0.5;

// Chromium shows a page at 25% to 500%, and these are the first levels that reach
// that.  It keeps counting after them, so the user would have to come back all
// the way before the page changes again.
const MINIMUM_ZOOM_LEVEL = -8;
const MAXIMUM_ZOOM_LEVEL = 9;

type Zoomable = Pick<WebContents, "getZoomLevel" | "setZoomLevel">;

function change_zoom(contents: Zoomable, step: number): void {
    const level = contents.getZoomLevel() + step;
    contents.setZoomLevel(Math.min(Math.max(level, MINIMUM_ZOOM_LEVEL), MAXIMUM_ZOOM_LEVEL));
}

export function zoom_in(contents: Zoomable): void {
    change_zoom(contents, ZOOM_STEP);
}

export function zoom_out(contents: Zoomable): void {
    change_zoom(contents, -ZOOM_STEP);
}

export function reset_zoom(contents: WebContents): void {
    contents.setZoomLevel(0);
}

// Lets the user zoom with the mouse wheel while they hold Ctrl.
export function zoom_with_mouse_wheel(contents: WebContents): void {
    contents.on("zoom-changed", (_event, direction) => {
        if (direction === "in") {
            zoom_in(contents);
        } else {
            zoom_out(contents);
        }
    });
}
