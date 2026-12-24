// What the shell shows in the place of an organization's page that cannot load.

import {type TemplateResult, html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";

import {type LoadFailure, type PageFailure, is_failure} from "../shared/connection.ts";
import {$t, isolate} from "../shared/i18n.ts";
import * as managed_configuration_problem from "../shared/managed_configuration_problem.ts";
import type {Settings} from "../shared/settings.ts";
import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";

import {render_icon} from "./icons.ts";
import * as organization_ui from "./organization_ui.ts";
import {redraw} from "./redraw.ts";
import * as requests from "./requests.ts";
import * as settings_state from "./settings/settings_state.ts";

type Explanation = {
    title: string;
    text: string;
    reason?: string | undefined;
};

const LONGEST_USUAL_LOADING_MILLISECONDS = 15_000;

// These times are from `performance.now`, because the user can change the clock.
// When the shell first drew each organization that is still loading.
const loading_since = new Map<string, number>();
type NextTry = {next_try_at: number; expected_at: number};
const next_tries = new Map<string, NextTry>();

export function follow_connections(organizations: readonly OrganizationSummary[]): void {
    follow_loading(organizations);
    follow_next_tries(organizations);
}

// Remembers when each next try comes, while the clock is still the one that the
// app used for `next_try_at`.
function follow_next_tries(organizations: readonly OrganizationSummary[]): void {
    for (const {organization_id, next_try_at} of organizations) {
        if (next_try_at === null) {
            next_tries.delete(organization_id);
        } else if (next_tries.get(organization_id)?.next_try_at !== next_try_at) {
            next_tries.set(organization_id, {
                next_try_at,
                expected_at: performance.now() + next_try_at - Date.now(),
            });
        }
    }
}

function follow_loading(organizations: readonly OrganizationSummary[]): void {
    for (const {organization_id, connection} of organizations) {
        if (connection.status !== "loading") {
            loading_since.delete(organization_id);
        } else if (!loading_since.has(organization_id)) {
            loading_since.set(organization_id, performance.now());
        }
    }
}

// How long until the page says that the organization is slow.
export function get_usual_loading_time_left({organization_id}: OrganizationSummary): number {
    const since = loading_since.get(organization_id) ?? performance.now();
    return Math.max(0, since + LONGEST_USUAL_LOADING_MILLISECONDS - performance.now());
}

export function render_loading_page(organization: OrganizationSummary): TemplateResult {
    const {organization_id, name} = organization;
    const is_slow = get_usual_loading_time_left(organization) === 0;
    const slow_text = is_slow ? $t({defaultMessage: "This is taking longer than usual."}) : nothing;
    return html`<main class="page is-loading" aria-labelledby="loading-title">
        ${render_icon("loader-circle", {is_spinning: true})}
        <p id="loading-title">${$t({defaultMessage: "Loading {name}"}, {name: isolate(name)})}</p>
        <div class="slow-loading">
            <p role="status">${slow_text}</p>
            ${
                is_slow
                    ? html`<button
                          type="button"
                          class="button"
                          @click=${() => {
                              loading_since.delete(organization_id);
                              requests.run_in_background(desktop_app.reload({organization_id}));
                              redraw();
                          }}
                      >
                          ${$t({defaultMessage: "Reload"})}
                      </button>`
                    : nothing
            }
        </div>
    </main>`;
}

// The app reads the file only when it starts.
export function render_managed_configuration_problem_page(
    organization: OrganizationSummary,
): TemplateResult {
    return html`<main
        class="page is-problem"
        tabindex="-1"
        aria-labelledby="organization-name problem-title"
        aria-describedby="problem-text"
    >
        ${render_page_header(organization)}
        <div class="card">
            <h1 id="problem-title">
                ${managed_configuration_problem.get_managed_configuration_problem_title()}
            </h1>
            <p id="problem-text">
                ${managed_configuration_problem.get_managed_configuration_problem_text()}
            </p>
            <div class="buttons">
                <button
                    type="button"
                    class="button is-primary"
                    @click=${() => {
                        requests.run_in_background(desktop_app.restart_app());
                    }}
                >
                    ${$t({defaultMessage: "Restart Zulip"})}
                </button>
            </div>
        </div>
    </main>`;
}

export function render_connection_problem_page(
    organization: OrganizationSummary,
    failure: PageFailure,
    {settings: {proxy_mode}}: ShellState,
): TemplateResult {
    const {organization_id, next_try_at} = organization;
    const {title, text, reason} = get_explanation(organization, failure, proxy_mode);
    const is_offline = is_about_connection(failure) && !navigator.onLine;
    // The app never gives up an unresponsive page by itself, because the user
    // could lose what they were writing.
    const only_user_retries =
        failure.status === "unresponsive" ||
        (failure.status === "login_site_failure" && !failure.is_retried);
    // The button then opens the organization again, also while the app is trying
    // to reach the site to log in.
    const can_reload = failure.status === "unresponsive" || failure.status === "login_site_failure";
    const is_trying = next_try_at === null && !can_reload;
    // Otherwise, a server has answered.
    const can_be_the_network =
        failure.status === "unreachable" ||
        (failure.status === "login_site_failure" && failure.failure.status === "unreachable") ||
        is_offline;
    return html`<main
        class="page is-problem"
        tabindex="-1"
        aria-labelledby="organization-name problem-title"
        aria-describedby="problem-text"
    >
        ${render_page_header(organization)}
        <div class="card">
            <h1 id="problem-title">${title}</h1>
            <p id="problem-text">${text}</p>
            ${reason === undefined ? nothing : html`<p class="soft links">${reason}</p>`}
            <p class="retry soft">
                ${only_user_retries ? nothing : get_next_try_text(organization_id)}
            </p>
            <div class="buttons">
                <button
                    type="button"
                    class="button is-primary"
                    aria-disabled=${ifDefined(is_trying ? "true" : undefined)}
                    @click=${() => {
                        if (!is_trying) {
                            requests.run_in_background(
                                desktop_app.retry_connection({organization_id}),
                            );
                        }
                    }}
                >
                    ${can_reload ? $t({defaultMessage: "Reload"}) : $t({defaultMessage: "Try now"})}</button
                >${can_be_the_network ? render_network_settings_button() : nothing}
            </div>
        </div>
    </main>`;
}

export function get_connection_problem_title(organization: OrganizationSummary): string {
    const {connection} = organization;
    return is_failure(connection) ? get_explanation(organization, connection).title : "";
}

function render_page_header(organization: OrganizationSummary): TemplateResult {
    return html`<header class="page-header">
        ${organization_ui.render_organization_icon(organization)}<b
            id="organization-name"
            dir="auto"
            >${organization.name}</b
        ><span class="address" dir="ltr">${organization_ui.get_display_url(organization.url)}</span>
    </header>`;
}

function render_network_settings_button(): TemplateResult {
    return html`<button
        type="button"
        class="button"
        @click=${() => {
            settings_state.open_settings("network");
        }}
    >
        ${$t({defaultMessage: "Network settings"})}
    </button>`;
}

function is_about_connection({status}: PageFailure): boolean {
    return status !== "crashed" && status !== "unresponsive";
}

function get_explanation(
    {name, url}: OrganizationSummary,
    failure: PageFailure,
    proxy_mode?: Settings["proxy_mode"],
): Explanation {
    if (is_about_connection(failure) && !navigator.onLine) {
        return {
            title: $t({defaultMessage: "You're offline"}),
            text: $t(
                {defaultMessage: "{name} will load when you're back online."},
                {name: isolate(name)},
            ),
        };
    }
    switch (failure.status) {
        case "unreachable":
            return {
                title: $t({defaultMessage: "Can't connect"}),
                text:
                    proxy_mode === "manual"
                        ? $t({
                              defaultMessage:
                                  "The server may be down for a short time, it may have moved, or your proxy settings may be wrong.",
                          })
                        : $t({
                              defaultMessage:
                                  "The server may be down for a short time, it may have moved, or your network may need a proxy.",
                          }),
            };
        case "login_site_failure":
            return explain_login_site(name, failure.failure);
        case "server_error":
            return {
                title: $t({defaultMessage: "Server error"}),
                text: $t({
                    defaultMessage: "The server answered, but Zulip isn't working there right now.",
                }),
            };
        case "untrusted_certificate":
            return {
                title: $t({defaultMessage: "Can't connect securely"}),
                text: $t(
                    {
                        defaultMessage:
                            "The certificate for {address} isn't valid, so Zulip didn't open it. Ask the server's administrator to fix this.",
                    },
                    {address: isolate(organization_ui.get_display_url(url))},
                ),
                reason: get_certificate_reason(failure),
            };
        case "crashed":
            return {
                title: $t({defaultMessage: "Stopped working"}),
                text: $t(
                    {defaultMessage: "The page of {name} stopped working."},
                    {name: isolate(name)},
                ),
            };
        case "unresponsive":
            return {
                title: $t({defaultMessage: "Not responding"}),
                text: $t(
                    {
                        defaultMessage:
                            "The page of {name} isn't responding. You can wait, or reload it and lose unsaved changes.",
                    },
                    {name: isolate(name)},
                ),
            };
    }
}

// Does not name the site, because the user may never have heard of it.
function explain_login_site(organization_name: string, failure: LoadFailure): Explanation {
    const title = $t({defaultMessage: "Can't open the login page"});
    const name = isolate(organization_name);
    switch (failure.status) {
        case "unreachable":
            return {
                title,
                text: $t(
                    {
                        defaultMessage:
                            "{name} uses another website to log in, and that website doesn't answer. It may be down for a short time, or it may only work in your organization's network.",
                    },
                    {name},
                ),
            };
        case "untrusted_certificate":
            return {
                title,
                text: $t(
                    {
                        defaultMessage:
                            "{name} uses another website to log in. The certificate of that website isn't valid, so Zulip didn't open it. Ask your organization's administrator to fix this.",
                    },
                    {name},
                ),
                reason: get_certificate_reason(failure),
            };
    }
}

// Takes a message from Chromium.  Its other certificate errors are too rare or
// too technical to explain.
function get_certificate_reason({
    error,
    is_not_yet_valid = false,
}: {
    error: string;
    is_not_yet_valid?: boolean;
}): string | undefined {
    const reasons = {
        ERR_CERT_DATE_INVALID: is_not_yet_valid
            ? $t({defaultMessage: "The certificate isn't valid yet."})
            : $t({defaultMessage: "The certificate has expired."}),
        ERR_CERT_COMMON_NAME_INVALID: $t({
            defaultMessage: "The certificate is for another address.",
        }),
        ERR_CERT_AUTHORITY_INVALID: $t({
            defaultMessage: "The certificate doesn't come from a trusted authority.",
        }),
        ERR_CERT_REVOKED: $t({defaultMessage: "The certificate has been revoked."}),
    };
    return Object.entries(reasons).find(([code]) => error.includes(code))?.[1];
}

function get_next_try_text(organization_id: string): string {
    const next_try = next_tries.get(organization_id);
    if (next_try === undefined) {
        return $t({defaultMessage: "Connecting…"});
    }
    const seconds = Math.max(1, Math.ceil((next_try.expected_at - performance.now()) / 1000));
    if (seconds > 90) {
        return $t(
            {
                defaultMessage:
                    "Trying again in {minutes, plural, one {# minute} other {# minutes}}.",
            },
            {minutes: Math.round(seconds / 60)},
        );
    }
    return $t(
        {defaultMessage: "Trying again in {seconds, plural, one {# second} other {# seconds}}."},
        {seconds},
    );
}
