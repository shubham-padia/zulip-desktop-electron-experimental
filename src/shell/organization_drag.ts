// Moves an organization in the rail while the user drags it.
//
// The page of an organization is a native view on top of this page.  So the
// dragged one never leaves the rail, and this does not use the drag and drop of
// HTML, because the page of the organization would accept the drop.

import assert from "minimalistic-assert";

import type {OrganizationSummary} from "../shared/shell_ipc.ts";

import {redraw} from "./redraw.ts";
import {run_in_background} from "./requests.ts";

// A press that moves less is a click.
const START_DISTANCE = 5;
// The list scrolls while the pointer is this close to its top or bottom edge.
const SCROLL_ZONE = 30;
const SCROLL_PIXELS_PER_MILLISECOND = 0.36;

type Move = (organization: OrganizationSummary, step_count: number) => Promise<void>;

type Drag = {
    organization: OrganizationSummary;
    organization_ids: readonly string[];
    index: number;
    list: Element;
    rows: readonly HTMLElement[];
    row_height: number;
    // Where the user pressed the button, counted from the top of the list.
    pressed_y: number;
    // In the window.
    pointer_y: number;
    step: "pressed" | "dragging" | "dropped";
    // Whether the page of the organization had the focus before the press.
    was_page_focused: boolean;
    move: Move;
    listeners: AbortController;
};

let drag: Drag | undefined;
// The browser also sends a click after a drag.
let is_click_from_drag = false;
// Whether the shell has just got the focus, and nothing else has happened since.
let is_focus_new = false;

// A press moves the focus from the page to the shell before the shell hears of
// the press.  So this tells who had the focus before.
export function initialize_organization_drag(): void {
    window.addEventListener("focus", () => {
        is_focus_new = true;
    });
    const forget_focus = (): void => {
        is_focus_new = false;
    };
    for (const type of ["keydown", "pointermove", "pointerup"]) {
        window.addEventListener(type, forget_focus, {capture: true});
    }
}

export function start_press(
    event: PointerEvent,
    organization: OrganizationSummary,
    {organizations, move}: {organizations: readonly OrganizationSummary[]; move: Move},
): void {
    end_drag();
    is_click_from_drag = false;
    // On macOS, a click with Ctrl opens the menu.
    if (!event.isPrimary || event.button !== 0 || event.ctrlKey) {
        return;
    }
    const index = organizations.indexOf(organization);
    const list = document.querySelector(".org-list")!;
    const rows = [...list.querySelectorAll<HTMLElement>(".org")];
    const row = rows[index]!;
    const listeners = new AbortController();
    drag = {
        organization,
        organization_ids: organizations.map(({organization_id}) => organization_id),
        index,
        list,
        rows,
        row_height: row.offsetHeight,
        pressed_y: event.clientY + list.scrollTop,
        pointer_y: event.clientY,
        step: "pressed",
        was_page_focused: is_focus_new || !document.hasFocus(),
        move,
        listeners,
    };
    // Otherwise, the events stop when the pointer leaves the rail.
    row.setPointerCapture(event.pointerId);
    const options = {signal: listeners.signal, capture: true};
    window.addEventListener("pointermove", follow_pointer, options);
    window.addEventListener("pointerup", drop_organization, options);
    window.addEventListener("pointercancel", end_drag, options);
    window.addEventListener("keydown", handle_key, options);
    list.addEventListener("scroll", place_rows, options);
}

export function is_dragging(): boolean {
    return drag !== undefined && drag.step !== "pressed";
}

export function is_dragged({organization_id}: OrganizationSummary): boolean {
    return is_dragging() && drag?.organization.organization_id === organization_id;
}

// A click of the keyboard has no detail.
export function is_end_of_drag(click: MouseEvent): boolean {
    return is_click_from_drag && click.detail > 0;
}

// Call this before the rail draws a list.  If it is not the one that the drag
// started with, the drag is over.
export function end_drag_if_list_changed(organizations: readonly OrganizationSummary[]): void {
    const is_same_list =
        drag?.organization_ids.length === organizations.length &&
        organizations.every(
            ({organization_id}, index) => organization_id === drag?.organization_ids[index],
        );
    if (!is_same_list) {
        forget_drag();
    }
}

function follow_pointer(event: PointerEvent): void {
    assert(drag !== undefined);
    const {step, pointer_y} = drag;
    const is_main_button_pressed = event.buttons % 2 === 1;
    if (!is_main_button_pressed) {
        // The system did not tell when the user released the button.
        drop_organization();
        return;
    }
    if (step === "pressed") {
        if (Math.abs(event.clientY - pointer_y) <= START_DISTANCE) {
            return;
        }
        drag.step = "dragging";
        is_click_from_drag = true;
        // Not every system does this after a press, and Escape has to arrive.
        drag.rows[drag.index]!.focus({preventScroll: true});
        run_in_background(desktop_app.focus_shell());
        redraw();
        scroll_near_edge(performance.now());
        // The list can have changed since the press.
        if (drag === undefined) {
            return;
        }
    }
    drag.pointer_y = event.clientY;
    place_rows();
}

// Screens differ in how many frames they show, so the speed depends on the time.
function scroll_near_edge(scrolled_at: number): void {
    requestAnimationFrame((now) => {
        if (drag?.step !== "dragging") {
            return;
        }
        const {list, pointer_y} = drag;
        const {top, bottom} = list.getBoundingClientRect();
        const distance = Math.max(0, now - scrolled_at) * SCROLL_PIXELS_PER_MILLISECOND;
        if (pointer_y < top + SCROLL_ZONE) {
            list.scrollTop -= distance;
        } else if (pointer_y > bottom - SCROLL_ZONE) {
            list.scrollTop += distance;
        }
        scroll_near_edge(now);
    });
}

function handle_key(event: KeyboardEvent): void {
    if (event.key === "Escape" && is_dragging()) {
        event.preventDefault();
        // Escape also closes the settings.
        event.stopPropagation();
        end_drag();
    }
}

function drop_organization(): void {
    assert(drag !== undefined);
    const dropped = drag;
    dropped.listeners.abort();
    const step_count = get_moved_steps(dropped);
    if (dropped.step === "pressed" || step_count === 0) {
        end_drag();
        return;
    }
    dropped.step = "dropped";
    place_rows();
    void save_order(dropped, step_count);
}

// The rows stay where they are until the new list arrives.
async function save_order(dropped: Drag, step_count: number): Promise<void> {
    try {
        await dropped.move(dropped.organization, step_count);
    } catch (error) {
        console.error(error);
    }
    if (drag === dropped) {
        // The app could not save the new order.
        end_drag();
    }
}

function end_drag(): void {
    if (drag !== undefined) {
        forget_drag();
        redraw();
    }
}

function forget_drag(): void {
    drag?.listeners.abort();
    const rows = drag?.rows ?? [];
    if (is_dragging() && drag?.was_page_focused === true) {
        run_in_background(desktop_app.focus_page());
    }
    drag = undefined;
    for (const row of rows) {
        row.style.translate = "";
    }
}

function place_rows(): void {
    if (drag === undefined || drag.step === "pressed") {
        return;
    }
    const {index, rows, row_height, step} = drag;
    const step_count = get_moved_steps(drag);
    for (const [other_index, row] of rows.entries()) {
        let offset = 0;
        if (other_index === index) {
            offset = step === "dropped" ? step_count * row_height : get_moved_distance(drag);
        } else if (other_index > index && other_index <= index + step_count) {
            offset = -row_height;
        } else if (other_index < index && other_index >= index + step_count) {
            offset = row_height;
        }
        row.style.translate = offset === 0 ? "" : `0 ${offset}px`;
    }
}

function get_moved_steps(moved: Drag): number {
    return Math.round(get_moved_distance(moved) / moved.row_height);
}

// The dragged row stops at the ends of the list.
function get_moved_distance({
    organization_ids,
    index,
    list,
    row_height,
    pressed_y,
    pointer_y,
}: Drag): number {
    const distance = pointer_y + list.scrollTop - pressed_y;
    const to_top = -index * row_height;
    const to_bottom = (organization_ids.length - 1 - index) * row_height;
    return Math.max(to_top, Math.min(distance, to_bottom));
}
