// The rail on the left: the organizations, and buttons for the whole app.

import {type TemplateResult, html, nothing, render} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";
import {repeat} from "lit-html/directives/repeat.js";

import {$t} from "../shared/i18n.ts";
import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";

import {type IconName, icon} from "./icons.ts";
import {organization_icon} from "./organization.ts";
import {run} from "./requests.ts";
import {current_view, show_view} from "./view.ts";

export const rail_element = document.createElement("nav");
rail_element.className = "rail";

let shown_organization_id: string | null = null;

export function render_rail(state: ShellState): void {
    rail_element.ariaLabel = $t({defaultMessage: "Organizations"});
    render(rail_template(state), rail_element);
    if (state.active_organization_id !== shown_organization_id) {
        shown_organization_id = state.active_organization_id;
        rail_element.querySelector('.org[aria-current="page"]')?.scrollIntoView({block: "nearest"});
    }
}

function rail_template(state: ShellState): TemplateResult {
    const {organizations, active_organization_id} = state;
    const view = current_view();
    const active = organizations.find(
        ({organization_id}) =>
            view === "organization" && organization_id === active_organization_id,
    );
    return html`<div class="org-list">
            ${repeat(
                organizations,
                ({organization_id}) => organization_id,
                (organization) => organization_button(organization, organization === active),
            )}
        </div>
        ${tool_button({
            icon_name: "plus",
            label: $t({defaultMessage: "Add organization"}),
            is_current: active === undefined,
            on_click() {
                show_view("add_organization");
            },
        })}`;
}

function organization_button(
    organization: OrganizationSummary,
    is_current: boolean,
): TemplateResult {
    const {organization_id, name, unread_count} = organization;
    return html`<button
        type="button"
        class="org"
        title=${name}
        aria-label=${organization_label(organization)}
        aria-current=${ifDefined(is_current ? "page" : undefined)}
        @click=${() => {
            run(desktop_app.set_active_organization({organization_id}));
        }}
    >
        <span class="org-cell">${organization_icon(organization)}</span
        >${unread_count > 0 ? html`<span class="count">${short_count(unread_count)}</span>` : nothing}
    </button>`;
}

function organization_label(organization: OrganizationSummary): string {
    const {name, unread_count} = organization;
    return unread_count > 0
        ? $t({defaultMessage: "{name}, {unread_count, number} unread"}, {name, unread_count})
        : name;
}

function short_count(count: number): string {
    return count > 999 ? `${Math.floor(count / 1000)}K+` : String(count);
}

function tool_button({
    icon_name,
    label,
    on_click,
    is_current = false,
}: {
    icon_name: IconName;
    label: string;
    on_click: () => void;
    is_current?: boolean;
}): TemplateResult {
    return html`<button
        type="button"
        class="tool"
        title=${label}
        aria-label=${label}
        aria-current=${ifDefined(is_current ? "page" : undefined)}
        @click=${on_click}
    >
        ${icon(icon_name)}
    </button>`;
}
