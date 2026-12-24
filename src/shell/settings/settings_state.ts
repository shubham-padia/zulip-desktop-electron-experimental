// Where the user is in the settings.  It stays the same until the app quits.

import * as current_view from "../current_view.ts";
import {redraw} from "../redraw.ts";

export type SectionId =
    | "general"
    | "notifications"
    | "organizations"
    | "files"
    | "network"
    | "shortcuts"
    | "updates"
    | "advanced";

let section_id: SectionId = "general";
let query = "";
let visit = 0;

export function get_current_section_id(): SectionId {
    return section_id;
}

export function get_current_query(): string {
    return query;
}

// Changes each time that the user opens a section.
export function get_current_visit(): number {
    return visit;
}

export function show_section(new_section_id: SectionId): void {
    section_id = new_section_id;
    query = "";
    visit += 1;
    redraw();
}

export function search_settings(new_query: string): void {
    query = new_query;
    redraw();
}

// Settings open where the user left them, unless there is a reason for another
// section.  If they are already open, this must not discard what the user has
// typed.
export function open_settings(new_section_id = section_id): void {
    if (current_view.get_current_view() === "settings" && new_section_id === section_id) {
        return;
    }
    section_id = new_section_id;
    query = "";
    visit += 1;
    current_view.show_view("settings");
}
