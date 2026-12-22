// One line above whatever the window shows.

import {type TemplateResult, html, nothing} from "lit-html";

import {is_failure} from "../shared/connection.ts";
import {$t, isolate} from "../shared/i18n.ts";
import type {SaveFailure} from "../shared/save_failure.ts";
import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";

import {icon} from "./icons.ts";
import {display_url} from "./organization.ts";
import {redraw} from "./redraw.ts";
import {run} from "./requests.ts";
import {describe_save_failure} from "./save_failure.ts";
import {current_view} from "./view.ts";

// These come back the next time that the app starts.
const dismissed_organization_ids = new Set<string>();

export function notice(
    {save_failure}: ShellState,
    active: OrganizationSummary | undefined,
): TemplateResult | typeof nothing {
    if (save_failure !== null) {
        return save_failure_notice(save_failure);
    }
    if (active !== undefined && is_outdated_notice_wanted(active)) {
        return outdated_server_notice(active);
    }
    return nothing;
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
