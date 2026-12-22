import {type TemplateResult, html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";
import {keyed} from "lit-html/directives/keyed.js";

import {$t} from "../../shared/i18n.ts";
import type {ShellState} from "../../shared/shell_ipc.ts";
import {show_view} from "../view.ts";

import {general_section} from "./general.ts";
import {settings_icon} from "./icons.ts";
import {notifications_section} from "./notifications.ts";
import {organizations_section} from "./organizations.ts";
import type {Group, Section} from "./rows.ts";
import {current_section_id, show_section} from "./state.ts";

export function settings_page(state: ShellState): TemplateResult {
    const sections = [
        general_section(state),
        notifications_section(state),
        organizations_section(state),
    ];
    const current = sections.find(({section_id}) => section_id === current_section_id())!;
    return html`<div class="settings">
        ${navigation(sections, current)}
        <header>
            <h2>${current.name}</h2>
        </header>
        ${keyed(
            // A new element starts at the top.
            current.section_id,
            html`<main tabindex="-1">${section_content(current)}</main>`,
        )}
    </div>`;
}

export function close_settings(): void {
    show_view("organization");
}

function navigation(sections: Section[], current: Section): TemplateResult {
    return html`<nav aria-label=${$t({defaultMessage: "App settings"})}>
        <h1>
            <button
                type="button"
                class="header-back"
                aria-label=${$t({defaultMessage: "Close settings"})}
                title=${$t({defaultMessage: "Close settings (Esc)"})}
                @click=${close_settings}
            >
                ${settings_icon("arrow-left")}</button
            ><span>${$t({defaultMessage: "App settings"})}</span>
        </h1>
        <ul @keydown=${move_between_sections}>
            ${sections.map(
                ({section_id, name, icon_name}) =>
                    html`<li>
                        <button
                            type="button"
                            title=${name}
                            aria-current=${ifDefined(
                                section_id === current.section_id ? "page" : undefined,
                            )}
                            @click=${() => {
                                show_section(section_id);
                            }}
                        >
                            ${settings_icon(icon_name)}<span>${name}</span>
                        </button>
                    </li>`,
            )}
        </ul>
    </nav>`;
}

function move_between_sections(event: KeyboardEvent): void {
    const {key, target} = event;
    if ((key !== "ArrowUp" && key !== "ArrowDown") || !(target instanceof Element)) {
        return;
    }
    event.preventDefault();
    const item = target.closest("li");
    const next = key === "ArrowUp" ? item?.previousElementSibling : item?.nextElementSibling;
    next?.querySelector("button")?.focus();
}

function section_content({groups}: Section): TemplateResult {
    return html`<section>${groups.map((group) => group_content(group))}</section>`;
}

function group_content({title, is_title_hidden = false, rows, note}: Group): TemplateResult {
    return html`<div class="settings-group" role="group" aria-label=${title}>
        ${is_title_hidden ? nothing : html`<h3>${title}</h3>`}${rows}
        ${note === undefined ? nothing : html`<p class="note">${note}</p>`}
    </div>`;
}
