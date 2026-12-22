// The list of organizations, and a button to add one.

import {type TemplateResult, html, render} from "lit-html";
import {repeat} from "lit-html/directives/repeat.js";

import {$t} from "../shared/i18n.ts";
import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";

import {run} from "./requests.ts";
import {current_view, show_view} from "./view.ts";

export const rail_element = document.createElement("nav");

export function render_rail(state: ShellState): void {
    rail_element.ariaLabel = $t({defaultMessage: "Organizations"});
    render(rail_template(state), rail_element);
}

function rail_template(state: ShellState): TemplateResult {
    const {organizations, active_organization_id} = state;
    const view = current_view();
    const active = organizations.find(
        ({organization_id}) =>
            view === "organization" && organization_id === active_organization_id,
    );
    return html`${repeat(
            organizations,
            ({organization_id}) => organization_id,
            (organization) => organization_button(organization, organization === active),
        )}
        <button
            type="button"
            @click=${() => {
                show_view("add_organization");
            }}
        >
            ${$t({defaultMessage: "Add organization"})}
        </button>`;
}

function organization_button(
    organization: OrganizationSummary,
    is_current: boolean,
): TemplateResult {
    const {organization_id} = organization;
    return html`<button
        type="button"
        aria-current=${String(is_current)}
        @click=${() => {
            run(desktop_app.set_active_organization({organization_id}));
        }}
    >
        ${organization_label(organization)}
    </button>`;
}

function organization_label({name, unread_count}: OrganizationSummary): string {
    return unread_count > 0
        ? $t(
              {
                  defaultMessage:
                      "{name} ({count, plural, one {# unread message} other {# unread messages}})",
              },
              {name, count: unread_count},
          )
        : name;
}
