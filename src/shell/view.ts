import {redraw} from "./redraw.ts";

// What the window shows beside the rail.  Without an organization, the page to
// add one takes the place of "organization".
export type View = "organization" | "add_organization" | "settings";

let view: View = "organization";
let behind_settings: View = "organization";

export function get_current_view(): View {
    return view;
}

// Where the user came from, for when they close the settings.
export function get_view_behind_settings(): View {
    return behind_settings;
}

export function show_view(new_view: View): void {
    if (new_view === "settings" && view !== "settings") {
        behind_settings = view;
    }
    view = new_view;
    redraw();
}
