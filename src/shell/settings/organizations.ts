import {type TemplateResult, html, nothing} from "lit-html";
import {repeat} from "lit-html/directives/repeat.js";

import {$t, isolate} from "../../shared/i18n.ts";
import type {OrganizationSummary, ShellState} from "../../shared/shell_ipc.ts";
import * as add_organization_page from "../add_organization_page.ts";
import {get_connection_mark} from "../connection_mark.ts";
import * as organization_ui from "../organization_ui.ts";
import * as requests from "../requests.ts";

import {render_settings_icon} from "./icons.ts";
import type {Section} from "./setting_rows.ts";

export function build_organizations_section({organizations}: ShellState): Section {
    const title = $t({defaultMessage: "Connected organizations"});
    return {
        section_id: "organizations",
        name: $t({defaultMessage: "Organizations"}),
        icon_name: "building-2",
        groups: [
            {
                title,
                rows: [
                    {
                        label: title,
                        search_text: organizations
                            .map(({name, url, account}) => `${name} ${url} ${account?.email ?? ""}`)
                            .join(" "),
                        content: render_organization_list(organizations),
                    },
                ],
            },
        ],
    };
}

// The row whose button the user pressed to disconnect.
let pressed: {organization_id: string; index: number} | undefined;

async function disconnect_organization(organization_id: string, index: number): Promise<void> {
    pressed = {organization_id, index};
    try {
        await desktop_app.disconnect_organization({organization_id});
    } finally {
        // The user may have chosen to keep it.
        pressed = undefined;
    }
}

function follow_disconnect(organizations: readonly OrganizationSummary[]): void {
    if (
        pressed === undefined ||
        organizations.some(({organization_id}) => organization_id === pressed?.organization_id)
    ) {
        return;
    }
    const {index} = pressed;
    pressed = undefined;
    // The button with the focus goes away when this page has been drawn.
    queueMicrotask(() => {
        const rows = document.querySelectorAll(".organizations li");
        const button =
            rows.item(index)?.querySelector("button") ??
            rows.item(index - 1)?.querySelector("button") ??
            document.querySelector<HTMLElement>("#settings-add-organization");
        button?.focus();
    });
}

function render_organization_list(organizations: readonly OrganizationSummary[]): TemplateResult {
    follow_disconnect(organizations);
    return html`${
            organizations.length === 0
                ? html`<p>${$t({defaultMessage: "No organizations yet."})}</p>`
                : html`<ul class="organizations">
                      ${repeat(
                          organizations,
                          ({organization_id}) => organization_id,
                          render_organization_item,
                      )}
                  </ul>`
        }
        <div class="actions">
            <button
                type="button"
                class="button is-primary"
                id="settings-add-organization"
                @click=${() => {
                    add_organization_page.open_add_organization_page();
                }}
            >
                ${$t({defaultMessage: "Add organization"})}
            </button>
        </div>`;
}

function render_organization_item(
    organization: OrganizationSummary,
    index: number,
): TemplateResult {
    const {name, url, account, can_disconnect} = organization;
    return html`<li>
        ${organization_ui.render_organization_icon(organization)}
        <div class="who">
            <b><bdi>${name}</bdi></b
            ><small>${organization_ui.get_display_url(url)}</small
            >${account === null ? nothing : html`<small><bdi>${account.email}</bdi></small>`}${render_problem_line(organization)}
        </div>
        ${
            can_disconnect
                ? render_disconnect_button(organization, index)
                : html`<span class="lock"
                      >${render_settings_icon("lock")}${$t({defaultMessage: "Added by your administrator"})}</span
                  >`
        }
    </li>`;
}

function render_disconnect_button(
    {organization_id, name}: OrganizationSummary,
    index: number,
): TemplateResult {
    return html`<button
        type="button"
        class="button"
        aria-label=${$t({defaultMessage: "Disconnect {name}"}, {name: isolate(name)})}
        @click=${() => {
            requests.run_in_background(disconnect_organization(organization_id, index));
        }}
    >
        ${$t({defaultMessage: "Disconnect"})}
    </button>`;
}

function render_problem_line(organization: OrganizationSummary): TemplateResult | typeof nothing {
    const mark = get_connection_mark(organization);
    if (mark === undefined) {
        return nothing;
    }
    const is_logged_out = mark.kind === "logged_out";
    return html`<small class="problem ${is_logged_out ? "is-mild" : ""}"
        >${render_settings_icon(is_logged_out ? "log-in" : "circle-alert")}${mark.title}</small
    >`;
}
