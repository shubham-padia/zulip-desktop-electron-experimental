// One line above whatever the window shows.

import {type TemplateResult, html, nothing} from "lit-html";

import {is_failure} from "../shared/connection.ts";
import {$t, isolate} from "../shared/i18n.ts";
import type {SaveFailure} from "../shared/save_failure.ts";
import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";

import * as current_view from "./current_view.ts";
import {render_icon} from "./icons.ts";
import * as organization_ui from "./organization_ui.ts";
import {get_platform} from "./platform.ts";
import {redraw} from "./redraw.ts";
import * as requests from "./requests.ts";
import {describe_save_failure} from "./save_failure.ts";

const FULL_SCREEN_NOTICE_MS = 3000;

// The window can take this long to leave the full screen after a video.
const LEAVING_FULL_SCREEN_MS = 1000;

// These come back the next time that the app starts.
const dismissed_organization_ids = new Set<string>();

type StatusNotice = {text: string; close: () => void};

let was_full_screen = false;
let was_page_full_screen = false;
let is_full_screen_notice_shown = false;
// Whether the user has seen the notice since the window went to full screen.
let is_full_screen_explained = false;
let full_screen_timer: ReturnType<typeof setTimeout> | undefined;

export function render_notice(
    {save_failure, is_full_screen, is_page_full_screen}: ShellState,
    active: OrganizationSummary | undefined,
): TemplateResult | typeof nothing {
    follow_full_screen(is_full_screen, is_page_full_screen);
    if (save_failure !== null) {
        return render_save_failure_notice(save_failure);
    }
    const status = get_status_notice(active);
    return status === undefined ? nothing : render_status_notice(status);
}

// What a screen reader says about a notice that is no alert.
export function get_notice_announcement(
    {save_failure}: ShellState,
    active: OrganizationSummary | undefined,
): string {
    return save_failure === null ? (get_status_notice(active)?.text ?? "") : "";
}

function get_status_notice(active: OrganizationSummary | undefined): StatusNotice | undefined {
    if (is_full_screen_notice_shown) {
        return get_full_screen_notice();
    }
    return active !== undefined && should_show_outdated_server_notice(active)
        ? get_outdated_server_notice(active)
        : undefined;
}

function render_status_notice({text, close}: StatusNotice): TemplateResult {
    return html`<div class="notice">
        <p>${text}</p>
        ${render_close_button(close)}
    </div>`;
}

function render_save_failure_notice(failure: SaveFailure): TemplateResult {
    return html`<div class="notice is-error" role="alert">
        ${render_icon("exclamation-circle")}
        <p>${describe_save_failure(failure)}</p>
        <button
            type="button"
            class="button"
            @click=${() => {
                requests.run_in_background(desktop_app.retry_save());
            }}
        >
            ${$t({defaultMessage: "Try again"})}
        </button>
        ${render_close_button(() => {
            requests.run_in_background(desktop_app.dismiss_save_failure());
        })}
    </div>`;
}

function should_show_outdated_server_notice(active: OrganizationSummary): boolean {
    return (
        current_view.get_current_view() === "organization" &&
        active.outdated_version !== null &&
        active.connection.status !== "loading" &&
        !is_failure(active.connection) &&
        !dismissed_organization_ids.has(active.organization_id)
    );
}

function get_outdated_server_notice({
    organization_id,
    url,
    outdated_version,
}: OrganizationSummary): StatusNotice {
    return {
        text: $t(
            {
                defaultMessage:
                    "{address} runs an outdated Zulip Server version {version}. It may not fully work in this app.",
            },
            {address: isolate(organization_ui.get_display_url(url)), version: outdated_version!},
        ),
        close() {
            dismissed_organization_ids.add(organization_id);
            redraw();
        },
    };
}

function follow_full_screen(is_full_screen: boolean, is_page_full_screen: boolean): void {
    if (is_full_screen === was_full_screen && is_page_full_screen === was_page_full_screen) {
        return;
    }
    const has_video_ended = was_full_screen && was_page_full_screen;
    was_full_screen = is_full_screen;
    was_page_full_screen = is_page_full_screen;
    clearTimeout(full_screen_timer);
    is_full_screen_notice_shown = false;
    if (!is_full_screen) {
        is_full_screen_explained = false;
        return;
    }
    if (is_page_full_screen || is_full_screen_explained) {
        return;
    }
    if (has_video_ended) {
        full_screen_timer = setTimeout(() => {
            show_full_screen_notice();
            redraw();
        }, LEAVING_FULL_SCREEN_MS);
    } else {
        show_full_screen_notice();
    }
}

function show_full_screen_notice(): void {
    is_full_screen_notice_shown = true;
    is_full_screen_explained = true;
    full_screen_timer = setTimeout(hide_full_screen_notice, FULL_SCREEN_NOTICE_MS);
}

function hide_full_screen_notice(): void {
    is_full_screen_notice_shown = false;
    redraw();
}

function get_full_screen_notice(): StatusNotice {
    const shortcut = get_platform() === "macos" ? "⌃⌘F" : "F11";
    return {
        text: $t(
            {defaultMessage: "Press {shortcut} to exit full screen."},
            {shortcut: isolate(shortcut)},
        ),
        close: hide_full_screen_notice,
    };
}

function render_close_button(on_click: () => void): TemplateResult {
    const label = $t({defaultMessage: "Close"});
    return html`<button
        type="button"
        class="notice-close"
        title=${label}
        aria-label=${label}
        @click=${on_click}
    >
        ${render_icon("close")}
    </button>`;
}
