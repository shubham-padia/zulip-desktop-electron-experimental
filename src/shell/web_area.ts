import * as requests from "./requests.ts";

// The main process puts the organization's page on top of this element.
let web_area: Element | null = null;
const web_area_observer = new ResizeObserver(report_content_bounds);

// Call this after each drawing, which can add or remove the element.
export function follow_web_area(pane: Element): void {
    const new_web_area = pane.querySelector(".web-area");
    if (new_web_area === web_area) {
        return;
    }
    web_area_observer.disconnect();
    web_area = new_web_area;
    if (web_area === null) {
        requests.run_in_background(desktop_app.set_content_bounds(null));
    } else {
        // This also reports the first size.
        web_area_observer.observe(web_area);
    }
}

export function report_content_bounds(): void {
    // The element can be gone by the time that the observer runs.
    if (web_area !== null) {
        const {x, y, width, height} = web_area.getBoundingClientRect();
        requests.run_in_background(desktop_app.set_content_bounds({x, y, width, height}));
    }
}
