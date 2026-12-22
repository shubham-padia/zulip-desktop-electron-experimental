// Where the user is in the settings.  It stays the same until the app quits.

import {redraw} from "../redraw.ts";
import {show_view} from "../view.ts";

export type SectionId = "general" | "notifications" | "organizations";

let section_id: SectionId = "general";

export function current_section_id(): SectionId {
    return section_id;
}

export function show_section(new_section_id: SectionId): void {
    section_id = new_section_id;
    redraw();
}

// Settings open where the user left them.
export function open_settings(): void {
    show_view("settings");
}
