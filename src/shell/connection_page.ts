// What the shell shows in the place of an organization's page that cannot load.

import {type TemplateResult, html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";

import {type PageFailure, is_failure} from "../shared/connection.ts";
import {$t, isolate} from "../shared/i18n.ts";
import {
    managed_configuration_problem_text,
    managed_configuration_problem_title,
} from "../shared/managed_configuration_problem.ts";
import type {Settings} from "../shared/settings.ts";
import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";

import {icon} from "./icons.ts";
import {display_url, organization_icon} from "./organization.ts";
import {run} from "./requests.ts";
import {open_settings} from "./settings/state.ts";

type Explanation = {
    title: string;
    text: string;
    reason?: string | undefined;
};

export function loading_page({organization_id, name}: OrganizationSummary): TemplateResult {
    return html`<main class="page is-loading">
        ${icon("loader-circle", {is_spinning: true})}
        <p>${$t({defaultMessage: "Loading {name}"}, {name: isolate(name)})}</p>
        <div role="status">
            <div class="slow-loading">
                <p>${$t({defaultMessage: "This is taking longer than usual."})}</p>
                <button
                    type="button"
                    class="button"
                    @click=${() => {
                        run(desktop_app.reload({organization_id}));
                    }}
                >
                    ${$t({defaultMessage: "Reload"})}
                </button>
            </div>
        </div>
    </main>`;
}

// The app reads the file only when it starts.
export function managed_configuration_problem_page(
    organization: OrganizationSummary,
): TemplateResult {
    return html`<main class="page">
        ${page_header(organization)}
        <div class="card">
            <h1>${managed_configuration_problem_title()}</h1>
            <p>${managed_configuration_problem_text()}</p>
            <div class="buttons">
                <button
                    type="button"
                    class="button is-primary"
                    @click=${() => {
                        run(desktop_app.restart_app());
                    }}
                >
                    ${$t({defaultMessage: "Restart Zulip"})}
                </button>
            </div>
        </div>
    </main>`;
}

export function connection_problem_page(
    organization: OrganizationSummary,
    failure: PageFailure,
    {settings: {proxy_mode}}: ShellState,
): TemplateResult {
    const {organization_id, next_try_at} = organization;
    const {title, text, reason} = explain(organization, failure, proxy_mode);
    const is_offline = is_about_connection(failure) && !navigator.onLine;
    // The app never gives up such a page by itself, because the user could
    // lose what they were writing.
    const is_unresponsive = failure.status === "unresponsive";
    const is_trying = next_try_at === null && !is_unresponsive;
    // Otherwise, a server has answered.
    const can_be_the_network = failure.status === "unreachable" || is_offline;
    return html`<main class="page">
        ${page_header(organization)}
        <div class="card">
            <h1>${title}</h1>
            <p>${text}</p>
            ${reason === undefined ? nothing : html`<p class="soft links">${reason}</p>`}
            <p class="retry soft">${is_unresponsive ? nothing : next_try_text(next_try_at)}</p>
            <div class="buttons">
                <button
                    type="button"
                    class="button is-primary"
                    aria-disabled=${ifDefined(is_trying ? "true" : undefined)}
                    @click=${() => {
                        if (!is_trying) {
                            run(desktop_app.retry_connection({organization_id}));
                        }
                    }}
                >
                    ${is_unresponsive ? $t({defaultMessage: "Reload"}) : $t({defaultMessage: "Try now"})}</button
                >${can_be_the_network ? network_settings_button() : nothing}
            </div>
        </div>
    </main>`;
}

export function connection_problem_title(organization: OrganizationSummary): string {
    const {connection} = organization;
    return is_failure(connection) ? explain(organization, connection).title : "";
}

function page_header(organization: OrganizationSummary): TemplateResult {
    return html`<header class="page-header">
        ${organization_icon(organization)}<b dir="auto">${organization.name}</b
        ><span class="address" dir="ltr">${display_url(organization.url)}</span>
    </header>`;
}

function network_settings_button(): TemplateResult {
    return html`<button
        type="button"
        class="button"
        @click=${() => {
            open_settings("network");
        }}
    >
        ${$t({defaultMessage: "Network settings"})}
    </button>`;
}

function is_about_connection({status}: PageFailure): boolean {
    return status !== "crashed" && status !== "unresponsive";
}

function explain(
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
                    {address: isolate(display_url(url))},
                ),
                reason: certificate_reason(failure),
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

// Takes a message from Chromium.  Its other certificate errors are too rare or
// too technical to explain.
function certificate_reason({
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

function next_try_text(next_try_at: number | null): string {
    if (next_try_at === null) {
        return $t({defaultMessage: "Connecting…"});
    }
    const seconds = Math.max(1, Math.ceil((next_try_at - Date.now()) / 1000));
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
