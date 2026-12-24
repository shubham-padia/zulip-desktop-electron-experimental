import {type TemplateResult, html, render} from "lit-html";
import {keyed} from "lit-html/directives/keyed.js";
import assert from "minimalistic-assert";

import {is_failure} from "../shared/connection.ts";
import {$t, set_language} from "../shared/i18n.ts";
import {get_managed_configuration_problem_title} from "../shared/managed_configuration_problem.ts";
import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";
import {get_text_direction} from "../shared/text_direction.ts";

import {
    close_add_organization_page,
    focus_address,
    get_add_organization_announcement,
    open_add_organization_page,
    render_add_organization_page,
    reset_add_organization_page,
} from "./add_organization_page.ts";
import {announce_live_regions} from "./announcer.ts";
import {
    follow_connections,
    get_connection_problem_title,
    get_usual_loading_time_left,
    render_connection_problem_page,
    render_loading_page,
    render_managed_configuration_problem_page,
} from "./connection_page.ts";
import {get_current_view, show_view} from "./current_view.ts";
import {get_notice_announcement, render_notice} from "./notice.ts";
import {retry_failed_icons} from "./organization_ui.ts";
import {get_platform} from "./platform.ts";
import {initialize_rail, update_rail} from "./rail.ts";
import {set_draw} from "./redraw.ts";
import {apply_unsaved_settings, run_in_background} from "./requests.ts";
import {
    get_search_announcement,
    handle_escape,
    render_settings_page,
} from "./settings/settings_page.ts";
import {open_settings} from "./settings/settings_state.ts";
import {draw_unread_image} from "./unread_image.ts";
import {follow_web_area, report_content_bounds} from "./web_area.ts";

type Page = "add_organization" | "organization" | "settings" | "welcome";

const pane = document.createElement("div");
pane.className = "pane";
document.body.replaceChildren(initialize_rail(), pane);
if (get_platform() === "linux") {
    announce_live_regions(document.body);
}

// Only made for the first download, because Chromium starts two more processes
// for it.
let download_sound: HTMLAudioElement | undefined;
// The user can use the menu before the first drawing, which then shows the
// result.
desktop_app.on_command((command) => {
    switch (command) {
        case "add_organization":
            open_add_organization_page();
            break;
        case "open_settings":
            forget_focus();
            open_settings();
            break;
        case "play_download_sound":
            download_sound ??= new Audio(new URL("sounds/ding.ogg", import.meta.url).href);
            void download_sound.play();
            break;
        case "show_organization":
            show_view("organization");
            break;
        case "switch_area":
            switch_area();
            break;
    }
});

let saved_state = await desktop_app.get_state();
let shown_locale: string | undefined;
let shown_page: Page | undefined;
let countdown: ReturnType<typeof setTimeout> | undefined;
let shown_problem: {organization_id: string; title: string; announcement: string} | undefined;

async function load_translation(): Promise<void> {
    const {locale, messages} = await desktop_app.get_translation();
    set_language(locale, messages);
    document.documentElement.lang = locale;
    document.documentElement.dir = get_text_direction(locale);
    shown_locale = locale;
}

async function follow_locale(): Promise<void> {
    await load_translation();
    draw();
    // The other direction moves the area without a change of its size, which the
    // observer does not notice.
    report_content_bounds();
}

function send_unread_image(): void {
    const unread_count = saved_state.wanted_unread_image;
    if (unread_count !== null) {
        run_in_background(
            desktop_app.set_unread_image({unread_count, png_url: draw_unread_image(unread_count)}),
        );
    }
}

function draw(): void {
    clearTimeout(countdown);
    const state = apply_unsaved_settings(saved_state);
    const had_focus = document.activeElement !== document.body;
    show_theme(state);
    document.body.hidden = false;
    follow_connections(state.organizations);
    const active = state.organizations.find(
        ({organization_id}) => organization_id === state.active_organization_id,
    );
    const page = get_current_page(active);
    document.title = get_window_title(page, active);
    update_rail(state);
    // This also starts and ends the notice about the full screen.
    const shown_notice = render_notice(state, active);
    render(
        html`<p class="visually-hidden" aria-live="polite">
                ${get_page_announcement(page, state, active)}
            </p>
            <p class="visually-hidden" aria-live="polite">
                ${get_notice_announcement(state, active)}
            </p>
            ${shown_notice}${render_page(page, state, active)}`,
        pane,
    );
    follow_web_area(pane);
    follow_page(page);
    if (had_focus && document.activeElement === document.body) {
        focus_page();
    } else {
        focus_problem();
    }
}

// Lets a screen reader say what is wrong with the organization that the user just
// opened.
function focus_problem(): void {
    if (document.hasFocus() && document.activeElement === document.body) {
        pane.querySelector<HTMLElement>("main.is-problem")?.focus();
    }
}

// The page about a new problem gets the focus, and a screen reader then says what
// is wrong.  It would begin twice if this also returned the title.  But the focus
// stays on a control outside of that page, and if the page only changes.
function get_problem_announcement({organization_id}: OrganizationSummary, title: string): string {
    if (title === "") {
        shown_problem = undefined;
        return "";
    }
    const is_same_page = shown_problem?.organization_id === organization_id;
    if (!is_same_page || shown_problem?.title !== title) {
        const {activeElement: focused} = document;
        const keeps_focus =
            is_same_page || (focused !== document.body && focused?.closest("main") === null);
        shown_problem = {organization_id, title, announcement: keeps_focus ? title : ""};
    }
    return shown_problem.announcement;
}

// Gives the focus to what is beside the rail.  What had it can be gone, such as
// a notice that the user has closed.
function focus_page(): void {
    const main = pane.querySelector("main");
    if (main === null) {
        // The main process knows which organization is active now.  The state
        // here can be older than that.
        run_in_background(desktop_app.focus_page());
    } else {
        if (!main.hasAttribute("tabindex")) {
            main.tabIndex = -1;
        }
        main.focus();
    }
}

// Without the rail, a notice can still have something to do.
function switch_area(): void {
    const area = document.querySelector(".rail:not([hidden])") ?? pane.querySelector(".notice");
    if (area === null) {
        return;
    }
    // The document only has the focus if no organization's page has it.
    if (document.hasFocus() && area.contains(document.activeElement)) {
        focus_page();
        return;
    }
    run_in_background(desktop_app.focus_shell());
    const button =
        area.querySelector<HTMLElement>('[aria-current="page"]') ?? area.querySelector("button");
    button?.focus({focusVisible: true});
}

// What had the focus before the user went to an organization's page still has it
// here.  Without this, the settings would open with the focus on that button in
// the rail.
function forget_focus(): void {
    const {activeElement: focused} = document;
    if (get_current_view() !== "settings" && focused instanceof HTMLElement) {
        focused.blur();
    }
}

function show_theme({settings: {theme}}: ShellState): void {
    if (theme === "automatic") {
        delete document.documentElement.dataset["theme"];
    } else {
        document.documentElement.dataset["theme"] = theme;
    }
}

function get_current_page(active: OrganizationSummary | undefined): Page {
    const view = get_current_view();
    return view !== "settings" && active === undefined ? "welcome" : view;
}

function get_window_title(page: Page, active: OrganizationSummary | undefined): string {
    const titles = {
        add_organization: $t({defaultMessage: "Add organization"}),
        organization: active?.name ?? "",
        settings: $t({defaultMessage: "Settings"}),
        welcome: $t({defaultMessage: "Add organization"}),
    };
    return `Zulip - ${titles[page]}`;
}

function render_page(
    page: Page,
    state: ShellState,
    active: OrganizationSummary | undefined,
): unknown {
    switch (page) {
        case "settings":
            return render_settings_page(state);
        case "add_organization":
        case "welcome":
            return render_add_organization_page(state);
        case "organization":
            assert(active !== undefined);
            // Another organization gets new elements, so that its loading page
            // also appears only after a moment.
            return keyed(active.organization_id, render_organization_page(state, active));
    }
}

// What a screen reader says when it changes.  It only notices a change inside an
// element that was already there, so all pages share this one.
function get_page_announcement(
    page: Page,
    state: ShellState,
    active: OrganizationSummary | undefined,
): string {
    if (page !== "organization") {
        shown_problem = undefined;
    }
    switch (page) {
        case "settings":
            return get_search_announcement(state);
        case "add_organization":
        case "welcome":
            return get_add_organization_announcement();
        case "organization":
            assert(active !== undefined);
            return get_problem_announcement(
                active,
                state.is_managed_configuration_damaged
                    ? get_managed_configuration_problem_title()
                    : get_connection_problem_title(active),
            );
    }
}

function render_organization_page(
    state: ShellState,
    organization: OrganizationSummary,
): TemplateResult {
    if (state.is_managed_configuration_damaged) {
        return render_managed_configuration_problem_page(organization);
    }
    const {connection, next_try_at} = organization;
    if (connection.status === "loading") {
        const time_left = get_usual_loading_time_left(organization);
        if (time_left > 0) {
            countdown = setTimeout(draw, time_left);
        }
        return render_loading_page(organization);
    }
    if (is_failure(connection)) {
        if (next_try_at !== null) {
            countdown = setTimeout(draw, 1000);
        }
        return render_connection_problem_page(organization, connection, state);
    }
    return html`<div class="web-area"></div>`;
}

function follow_page(page: Page): void {
    if (page === shown_page) {
        return;
    }
    shown_page = page;
    run_in_background(desktop_app.set_organization_shown(page === "organization"));
    if (page === "add_organization" || page === "welcome") {
        focus_address();
    } else if (page === "organization") {
        reset_add_organization_page();
    } else if (document.activeElement === document.body) {
        // The user came from the menu.
        pane.querySelector("main")!.focus();
    }
}

document.addEventListener("keydown", (event) => {
    // While an input method is active, this key belongs to it.
    if (event.key !== "Escape" || event.isComposing) {
        return;
    }
    if (shown_page === "settings") {
        handle_escape();
    } else if (shown_page === "add_organization") {
        close_add_organization_page();
    }
});
window.addEventListener("focus", focus_problem);
window.addEventListener("blur", () => {
    // An organization's page takes the keyboard.  Without this, the keyboard would
    // be on the same button of the rail again when that page has a problem.
    if (pane.querySelector(".web-area") !== null) {
        forget_focus();
    }
});
window.addEventListener("online", () => {
    run_in_background(desktop_app.retry_failed_connections());
    retry_failed_icons();
    draw();
});
window.addEventListener("offline", draw);
desktop_app.on_state((new_state) => {
    saved_state = new_state;
    if (saved_state.locale === shown_locale) {
        draw();
    } else {
        void follow_locale();
    }
    send_unread_image();
});
await load_translation();
set_draw(draw);
draw();
send_unread_image();
