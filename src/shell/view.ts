import {redraw} from "./redraw.ts";

// What the window shows beside the rail.  Without an organization, the page to
// add one takes the place of "organization".
export type View = "organization" | "add_organization" | "settings";

let view: View = "organization";

export function current_view(): View {
    return view;
}

export function show_view(new_view: View): void {
    view = new_view;
    redraw();
}
