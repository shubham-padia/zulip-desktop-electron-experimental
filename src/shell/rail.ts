// The rail on the left: the organizations, and buttons for the whole app.

import {type TemplateResult, html, nothing, render} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";
import {repeat} from "lit-html/directives/repeat.js";
import assert from "minimalistic-assert";

import {is_failure} from "../shared/connection.ts";
import {$t, isolate} from "../shared/i18n.ts";
import {MAX_NUMBERED_SHORTCUTS} from "../shared/limits.ts";
import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";

import * as add_organization_page from "./add_organization_page.ts";
import {type ConnectionMark, get_connection_mark} from "./connection_mark.ts";
import * as current_view from "./current_view.ts";
import {type IconName, render_icon} from "./icons.ts";
import * as organization_drag from "./organization_drag.ts";
import * as organization_ui from "./organization_ui.ts";
import {get_platform} from "./platform.ts";
import {redraw} from "./redraw.ts";
import * as requests from "./requests.ts";
import * as settings_state from "./settings/settings_state.ts";

const SCROLL_STEP = 3;

const element = document.createElement("nav");
element.className = "rail";

// The organizations that are at least half hidden below the list.
let below: readonly OrganizationSummary[] = [];
let shown_organization_id: string | null = null;
// False once the user has scrolled away from the open organization.
let is_open_organization_in_view = false;
let rail_height = 0;
let last_state: ShellState | undefined;
// What a screen reader says after an organization has moved.
let announcement = "";

export function initialize(): HTMLElement {
    new ResizeObserver(follow_size).observe(element);
    desktop_app.on_organization_moved(announce_move);
    organization_drag.initialize();
    return element;
}

export function update_rail(state: ShellState): void {
    last_state = state;
    element.ariaLabel = $t({defaultMessage: "Organizations"});
    const is_hidden = !state.settings.show_organization_list;
    const {activeElement: focused} = document;
    if (is_hidden && focused instanceof HTMLElement && element.contains(focused)) {
        // Otherwise, the browser would do this too late for the shell to move
        // the focus to the page.
        focused.blur();
    }
    element.hidden = is_hidden;
    organization_drag.end_drag_if_list_changed(is_hidden ? [] : state.organizations);
    element.classList.toggle("is-offline", !navigator.onLine);
    render(render_rail(state), element);
    if (
        !is_hidden &&
        focused instanceof HTMLElement &&
        focused !== document.activeElement &&
        element.contains(focused)
    ) {
        // A button that moves in the list loses the focus.
        focused.focus();
    }
    // The arrow makes the list shorter, so it has to be there before scrolling.
    update_below();
    const organization_id =
        current_view.get_current_view() === "organization" ? state.active_organization_id : null;
    if (organization_id !== shown_organization_id) {
        shown_organization_id = organization_id;
        scroll_to_open_organization();
        update_below();
        check_open_organization();
    }
}

function open_organization_button(): HTMLElement | null {
    return element.querySelector<HTMLElement>('.org[aria-current="page"]');
}

function scroll_to_open_organization(): void {
    open_organization_button()?.scrollIntoView({block: "nearest"});
}

function check_open_organization(): void {
    const button = open_organization_button();
    const list = element.querySelector(".org-list");
    // The position of the list can have a fraction, unlike the other numbers.
    is_open_organization_in_view =
        button !== null &&
        list !== null &&
        button.offsetTop >= list.scrollTop - 1 &&
        button.offsetTop + button.offsetHeight <= list.scrollTop + list.clientHeight + 1;
}

function follow_scrolling(): void {
    update_below();
    // The browser reports scrolling before a new size.  The window, and not the
    // user, may have hidden the organization then.
    if (element.clientHeight === rail_height) {
        check_open_organization();
    }
}

// A smaller window would otherwise cut off the open organization.
function follow_size(): void {
    rail_height = element.clientHeight;
    update_below();
    if (is_open_organization_in_view && !organization_drag.is_dragging()) {
        scroll_to_open_organization();
        update_below();
    }
}

// This needs the layout, so it runs after the list is drawn.
function update_below(): void {
    const list = element.querySelector(".org-list");
    if (list === null || last_state === undefined) {
        return;
    }
    const buttons = [...list.querySelectorAll<HTMLElement>(".org")];
    const bottom = list.scrollTop + list.clientHeight;
    const now_below = last_state.organizations.filter((_, index) => {
        const {offsetTop, offsetHeight} = buttons[index]!;
        return offsetTop + offsetHeight / 2 > bottom;
    });
    const has_changed =
        now_below.length !== below.length ||
        now_below.some((organization, index) => organization !== below[index]);
    if (has_changed) {
        below = now_below;
        render(render_rail(last_state), element);
        // The arrow has just appeared or disappeared, which can change the
        // answer once more.
        if (list.scrollTop + list.clientHeight !== bottom) {
            update_below();
        }
    }
}

function render_rail(state: ShellState): TemplateResult {
    const {organizations, active_organization_id} = state;
    const view = current_view.get_current_view();
    const active = organizations.find(
        ({organization_id}) =>
            view === "organization" && organization_id === active_organization_id,
    );
    const list_class = `org-list ${below.length > 0 ? "has-more" : ""} ${organization_drag.is_dragging() ? "is-reordering" : ""}`;
    return html`<div class=${list_class} @scroll=${follow_scrolling}>
            ${repeat(
                organizations,
                ({organization_id}) => organization_id,
                (organization, index) =>
                    render_organization_button(organization, {
                        is_current: organization === active,
                        shortcut_digit: index < MAX_NUMBERED_SHORTCUTS ? index + 1 : undefined,
                        organizations,
                    }),
            )}
        </div>
        ${render_more_button()}
        ${render_tool_button({
            icon_name: "plus",
            label: $t({defaultMessage: "Add organization"}),
            is_current:
                view === "add_organization" || (view === "organization" && active === undefined),
            on_click() {
                add_organization_page.open_add_organization_page();
            },
        })}
        ${render_tools(state, active)}
        <p class="visually-hidden" aria-live="polite">${announcement}</p>`;
}

function render_tools(
    {settings, locked_settings}: ShellState,
    active: OrganizationSummary | undefined,
): TemplateResult {
    const {do_not_disturb} = settings;
    const is_loading =
        active !== undefined && (active.is_loading || active.connection.status === "loading");
    return html`<div class="rail-tools">
        ${render_tool_button({
            icon_name: do_not_disturb ? "mute" : "inherit",
            label: $t({defaultMessage: "Do not disturb"}),
            is_pressed: do_not_disturb,
            is_disabled: locked_settings.includes("do_not_disturb"),
            on_click() {
                requests.change_settings({do_not_disturb: !do_not_disturb});
            },
            is_page_next: true,
        })}
        ${render_tool_button({
            icon_name: "rotate-cw",
            label: is_loading ? $t({defaultMessage: "Loading"}) : $t({defaultMessage: "Reload"}),
            is_spinning: is_loading,
            is_disabled: active === undefined,
            on_click() {
                assert(active !== undefined);
                requests.run_in_background(
                    desktop_app.reload({organization_id: active.organization_id}),
                );
            },
            is_page_next: true,
        })}
        ${render_tool_button({
            icon_name: "arrow-left",
            label: $t({defaultMessage: "Go back"}),
            // While the shell draws the page, there is nothing to go back in.
            is_disabled: !(active?.can_go_back === true && active.connection.status === "ready"),
            on_click() {
                assert(active !== undefined);
                requests.run_in_background(
                    desktop_app.go_back({organization_id: active.organization_id}),
                );
            },
            is_page_next: true,
        })}
        ${render_tool_button({
            icon_name: "gear",
            label: $t({defaultMessage: "Settings"}),
            is_current: current_view.get_current_view() === "settings",
            on_click() {
                settings_state.open_settings();
            },
        })}
    </div>`;
}

function render_organization_button(
    organization: OrganizationSummary,
    {
        is_current,
        shortcut_digit,
        organizations,
    }: {
        is_current: boolean;
        // Only the first organizations have a shortcut.
        shortcut_digit: number | undefined;
        organizations: readonly OrganizationSummary[];
    },
): TemplateResult {
    const {organization_id, name, unread_count, connection} = organization;
    return html`<button
        type="button"
        class="org ${is_failure(connection) ? "has-problem" : ""} ${
            organization_drag.is_dragged(organization) ? "is-dragged" : ""
        }"
        title=${ifDefined(organization_drag.is_dragging() ? undefined : name)}
        aria-label=${get_organization_label(organization)}
        aria-current=${ifDefined(is_current ? "page" : undefined)}
        aria-keyshortcuts=${ifDefined(shortcut_digit && get_aria_shortcut(shortcut_digit))}
        @pointerdown=${(event: PointerEvent) => {
            organization_drag.start_press(event, organization, {
                organizations,
                move: move_organization,
            });
        }}
        @click=${(event: MouseEvent) => {
            if (!organization_drag.is_end_of_drag(event) && !is_menu_shortcut(event)) {
                requests.run_in_background(desktop_app.set_active_organization({organization_id}));
            }
        }}
        @keydown=${(event: KeyboardEvent) => {
            handle_move_key(event, organization);
        }}
        @contextmenu=${(event: MouseEvent) => {
            event.preventDefault();
            if (!organization_drag.is_dragging()) {
                requests.run_in_background(open_organization_menu(event, organization));
            }
        }}
    >
        <span class="org-cell"
            >${organization_ui.render_organization_icon(organization)}${render_account_mark(organization)}${render_problem_mark(organization)}</span
        >${unread_count > 0 ? html`<span class="count">${format_count(unread_count)}</span>` : nothing}<span
            class="org-shortcut"
            >${shortcut_digit === undefined ? "" : get_shortcut_text(shortcut_digit)}</span
        >
    </button>`;
}

async function open_organization_menu(
    {clientX: x, clientY: y, button}: MouseEvent,
    {organization_id}: OrganizationSummary,
): Promise<void> {
    await desktop_app.open_organization_menu({organization_id, x, y});
    // The menu key has no button.  Whoever uses it is still in the rail.
    if (button !== -1) {
        await desktop_app.focus_page();
    }
}

// On macOS, Control+Return opens the menu.  The button gets a click from it too.
function is_menu_shortcut({ctrlKey}: MouseEvent): boolean {
    return get_platform() === "macos" && ctrlKey;
}

function handle_move_key(event: KeyboardEvent, organization: OrganizationSummary): void {
    const {key, altKey, ctrlKey, metaKey, shiftKey} = event;
    if (!altKey || ctrlKey || metaKey || shiftKey || (key !== "ArrowUp" && key !== "ArrowDown")) {
        return;
    }
    // This would also scroll the list, but only on macOS.  Elsewhere, Electron has
    // to see the key.  Otherwise, it takes Alt for the key of the menu bar, which
    // then gets the focus.
    if (get_platform() === "macos") {
        event.preventDefault();
    }
    requests.run_in_background(move_organization(organization, key === "ArrowUp" ? -1 : 1));
}

async function move_organization(
    {organization_id}: OrganizationSummary,
    step_count: number,
): Promise<void> {
    await desktop_app.move_organization({organization_id, step_count});
}

// The new state arrives before this.
function announce_move(moved_organization_id: string): void {
    assert(last_state !== undefined);
    const {organizations} = last_state;
    const index = organizations.findIndex(
        ({organization_id}) => organization_id === moved_organization_id,
    );
    const organization = organizations[index];
    assert(organization !== undefined);
    announcement = $t(
        {defaultMessage: "{name}: position {position, number} of {total, number}"},
        {
            name: isolate(organization.name),
            position: index + 1,
            total: organizations.length,
        },
    );
    redraw();
}

// The menu has the same shortcuts.
function get_shortcut_text(digit: number): string {
    return get_platform() === "macos" ? `⌘${digit}` : `Ctrl+${digit}`;
}

// The label of the button hides the text above from screen readers.  This has
// the names of the keys that ARIA defines.
function get_aria_shortcut(digit: number): string {
    return get_platform() === "macos" ? `Meta+${digit}` : `Control+${digit}`;
}

function get_organization_label(organization: OrganizationSummary): string {
    const {unread_count} = organization;
    const name = isolate(organization.name);
    const mark = get_shown_mark(organization);
    const is_in_name = mark?.kind === "logged_out" && organization.is_named_as_logged_out;
    if (mark !== undefined && !is_in_name) {
        const problem = mark.description;
        return unread_count > 0
            ? $t(
                  {defaultMessage: "{name}, {problem}, {unread_count, number} unread"},
                  {name, problem, unread_count},
              )
            : $t({defaultMessage: "{name}, {problem}"}, {name, problem});
    }
    return unread_count > 0
        ? $t({defaultMessage: "{name}, {unread_count, number} unread"}, {name, unread_count})
        : organization.name;
}

// Without a network, every organization would have the same mark.
function get_shown_mark(organization: OrganizationSummary): ConnectionMark | undefined {
    return navigator.onLine ? get_connection_mark(organization) : undefined;
}

// Two accounts on one server have the same icon.
function render_account_mark({account}: OrganizationSummary): TemplateResult | typeof nothing {
    return account === null || account.mark === ""
        ? nothing
        : html`<span class="org-account" aria-hidden="true">${account.mark}</span>`;
}

function render_problem_mark(organization: OrganizationSummary): TemplateResult | typeof nothing {
    const mark = get_shown_mark(organization);
    if (mark === undefined) {
        return nothing;
    }
    const is_logged_out = mark.kind === "logged_out";
    return html`<span class="org-problem ${is_logged_out ? "is-logged-out" : ""}"
        >${render_icon(is_logged_out ? "log-in" : "exclamation-circle")}</span
    >`;
}

function format_count(count: number): string {
    return count > 999 ? `${Math.floor(count / 1000)}K+` : String(count);
}

function render_more_button(): TemplateResult {
    const count = below.length;
    let unread_count = 0;
    for (const organization of below) {
        unread_count += organization.unread_count;
    }
    const label =
        unread_count > 0
            ? $t(
                  {defaultMessage: "{count, number} more, {unread_count, number} unread"},
                  {count, unread_count},
              )
            : $t({defaultMessage: "{count, number} more"}, {count});
    return html`<button
        type="button"
        class="org-more"
        title=${label}
        aria-label=${label}
        ?hidden=${count === 0}
        @click=${scroll_down}
    >
        ${render_icon("chevron-down")}${
            unread_count > 0
                ? html`<span class="count">${format_count(unread_count)}</span>`
                : nothing
        }
    </button>`;
}

function scroll_down(): void {
    const list = element.querySelector(".org-list")!;
    const {clientHeight} = list.querySelector(".org")!;
    const is_still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollBy({
        top: SCROLL_STEP * clientHeight,
        behavior: is_still ? "instant" : "smooth",
    });
}

function render_tool_button({
    icon_name,
    label,
    on_click,
    is_spinning = false,
    is_disabled = false,
    is_current = false,
    is_pressed,
    is_page_next = false,
}: {
    icon_name: IconName;
    label: string;
    on_click: () => void;
    is_spinning?: boolean;
    is_disabled?: boolean;
    is_current?: boolean;
    is_pressed?: boolean;
    // Whether the user goes on in the page after a click.
    is_page_next?: boolean;
}): TemplateResult {
    return html`<button
        type="button"
        class="tool"
        title=${label}
        aria-label=${label}
        aria-current=${ifDefined(is_current ? "page" : undefined)}
        aria-pressed=${ifDefined(is_pressed)}
        aria-disabled=${ifDefined(is_disabled ? "true" : undefined)}
        @click=${({detail}: MouseEvent) => {
            if (is_disabled) {
                return;
            }
            on_click();
            // A key counts no clicks.  Whoever uses it is still in the rail.
            if (is_page_next && detail > 0) {
                requests.run_in_background(desktop_app.focus_page());
            }
        }}
    >
        ${render_icon(icon_name, {is_spinning})}
    </button>`;
}
