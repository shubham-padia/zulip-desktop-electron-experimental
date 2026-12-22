// One line above whatever the window shows.

import {type TemplateResult, html, nothing} from "lit-html";

import {is_failure} from "../shared/connection.ts";
import {$t, isolate} from "../shared/i18n.ts";
import type {SaveFailure} from "../shared/save_failure.ts";
import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";

import {icon} from "./icons.ts";
import {display_url} from "./organization.ts";
import {platform} from "./platform.ts";
import {redraw} from "./redraw.ts";
import {run} from "./requests.ts";
import {describe_save_failure} from "./save_failure.ts";
import {current_view} from "./view.ts";

const FULL_SCREEN_NOTICE_MS = 3000;

// These come back the next time that the app starts.
const dismissed_organization_ids = new Set<string>();

let was_full_screen = false;
let is_full_screen_notice_shown = false;
let full_screen_timer: ReturnType<typeof setTimeout> | undefined;

export function notice(
    {save_failure, is_full_screen}: ShellState,
    active: OrganizationSummary | undefined,
): TemplateResult | typeof nothing {
    follow_full_screen(is_full_screen);
    if (save_failure !== null) {
        return save_failure_notice(save_failure);
    }
    if (is_full_screen_notice_shown) {
        return full_screen_notice();
    }
    return active !== undefined && is_outdated_notice_wanted(active)
        ? outdated_server_notice(active)
        : nothing;
}

function save_failure_notice(failure: SaveFailure): TemplateResult {
    return html`<div class="notice is-error" role="alert">
        ${icon("exclamation-circle")}
        <p>${describe_save_failure(failure)}</p>
        <button
            type="button"
            class="button"
            @click=${() => {
                run(desktop_app.retry_save());
            }}
        >
            ${$t({defaultMessage: "Try again"})}
        </button>
        ${close_button(() => {
            run(desktop_app.dismiss_save_failure());
        })}
    </div>`;
}

function is_outdated_notice_wanted(active: OrganizationSummary): boolean {
    return (
        current_view() === "organization" &&
        active.outdated_version !== null &&
        active.connection.status !== "loading" &&
        !is_failure(active.connection) &&
        !dismissed_organization_ids.has(active.organization_id)
    );
}

function outdated_server_notice({
    organization_id,
    url,
    outdated_version,
}: OrganizationSummary): TemplateResult {
    return html`<div class="notice" role="status">
        <p>
            ${$t(
                {
                    defaultMessage:
                        "{address} runs an outdated Zulip Server version {version}. It may not fully work in this app.",
                },
                {address: isolate(display_url(url)), version: outdated_version!},
            )}
        </p>
        ${close_button(() => {
            dismissed_organization_ids.add(organization_id);
            redraw();
        })}
    </div>`;
}

function follow_full_screen(is_full_screen: boolean): void {
    if (is_full_screen === was_full_screen) {
        return;
    }
    was_full_screen = is_full_screen;
    is_full_screen_notice_shown = is_full_screen;
    clearTimeout(full_screen_timer);
    if (is_full_screen) {
        full_screen_timer = setTimeout(hide_full_screen_notice, FULL_SCREEN_NOTICE_MS);
    }
}

function hide_full_screen_notice(): void {
    is_full_screen_notice_shown = false;
    redraw();
}

function full_screen_notice(): TemplateResult {
    const shortcut = platform() === "macos" ? "^⌘F" : "F11";
    return html`<div class="notice" role="status">
        <p>${$t({defaultMessage: "Press {shortcut} to exit full screen."}, {shortcut})}</p>
        ${close_button(hide_full_screen_notice)}
    </div>`;
}

function close_button(on_click: () => void): TemplateResult {
    const label = $t({defaultMessage: "Close"});
    return html`<button
        type="button"
        class="notice-close"
        title=${label}
        aria-label=${label}
        @click=${on_click}
    >
        ${icon("close")}
    </button>`;
}
