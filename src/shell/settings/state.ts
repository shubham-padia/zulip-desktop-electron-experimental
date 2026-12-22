// Where the user is in the settings.  It stays the same until the app quits.

import {redraw} from "../redraw.ts";
import {show_view} from "../view.ts";

export type SectionId = "general" | "notifications" | "organizations";

let section_id: SectionId = "general";
let query = "";

export function current_section_id(): SectionId {
    return section_id;
}

export function current_query(): string {
    return query;
}

export function show_section(new_section_id: SectionId): void {
    section_id = new_section_id;
    query = "";
    redraw();
}

export function search_settings(new_query: string): void {
    query = new_query;
    redraw();
}

// Settings open where the user left them.
export function open_settings(): void {
    query = "";
    show_view("settings");
}
