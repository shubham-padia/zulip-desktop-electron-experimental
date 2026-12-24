import {type TemplateResult, html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";
import {keyed} from "lit-html/directives/keyed.js";
import {live} from "lit-html/directives/live.js";
import assert from "minimalistic-assert";

import {$t, isolate, without_isolation} from "../../shared/i18n.ts";
import type {OrganizationSummary, ShellState} from "../../shared/shell_ipc.ts";
import {run} from "../requests.ts";
import {show_view, view_behind_settings} from "../view.ts";

import {advanced_section} from "./advanced.ts";
import {files_section} from "./files.ts";
import {general_section} from "./general.ts";
import {settings_icon} from "./icons.ts";
import {network_section} from "./network.ts";
import {notifications_section} from "./notifications.ts";
import {organizations_section} from "./organizations.ts";
import type {Group, Section} from "./rows.ts";
import {shortcuts_section} from "./shortcuts.ts";
import {current_query, current_section_id, search_settings, show_section} from "./state.ts";
import {updates_section} from "./updates.ts";

function all_sections(state: ShellState): Section[] {
    return [
        general_section(state),
        notifications_section(state),
        organizations_section(state),
        files_section(state),
        network_section(state),
        shortcuts_section(),
        updates_section(state),
        advanced_section(state),
    ];
}

export function settings_page(state: ShellState): TemplateResult {
    const sections = all_sections(state);
    const query = current_query().trim();
    const is_searching = query !== "";
    const current = sections.find(({section_id}) => section_id === current_section_id());
    assert(current !== undefined);
    const active_organization = state.organizations.find(
        ({organization_id}) => organization_id === state.active_organization_id,
    );
    // The list of shortcuts has nothing that takes the focus, so the keyboard
    // could not scroll it.
    const has_tab_stop = is_searching || current.section_id === "shortcuts";
    return html`<div class="settings">
        ${navigation(sections, is_searching ? undefined : current, active_organization)}
        <header>
            <h2 id="settings-heading">
                ${is_searching ? $t({defaultMessage: "Search results"}) : current.name}
            </h2>
        </header>
        ${keyed(
            // A new element starts at the top.
            is_searching ? "search" : current.section_id,
            html`<main tabindex=${has_tab_stop ? "0" : "-1"} aria-labelledby="settings-heading">
                ${is_searching ? search_results(sections, query) : section_content(current)}
            </main>`,
        )}
    </div>`;
}

// How many settings a search has found, for screen readers.
export function search_announcement(state: ShellState): string {
    const query = current_query().trim();
    if (query === "") {
        return "";
    }
    const count = matching_sections(all_sections(state), query)
        .flatMap(({groups}) => groups)
        .flatMap(({rows}) => rows).length;
    return count === 0
        ? no_results_text(query)
        : $t(
              {defaultMessage: "{count, plural, one {# setting found} other {# settings found}}"},
              {count},
          );
}

function no_results_text(query: string): string {
    return $t({defaultMessage: "No settings match “{query}”."}, {query});
}

function close_settings(): void {
    show_view(view_behind_settings());
}

// The first Escape ends a search.
export function handle_escape(): void {
    if (current_query() === "") {
        close_settings();
    } else {
        search_settings("");
    }
}

function navigation(
    sections: Section[],
    current: Section | undefined,
    active_organization: OrganizationSummary | undefined,
): TemplateResult {
    return html`<nav aria-label=${$t({defaultMessage: "App settings"})}>
        <header>
            <button
                type="button"
                class="header-back"
                aria-label=${$t({defaultMessage: "Close settings"})}
                title=${$t({defaultMessage: "Close settings (Esc)"})}
                @click=${close_settings}
            >
                ${settings_icon("arrow-left")}
            </button>
            <h1>${$t({defaultMessage: "App settings"})}</h1>
        </header>
        <label class="settings-search"
            >${settings_icon("search")}<span class="visually-hidden"
                >${$t({defaultMessage: "Search settings"})}</span
            ><input
                type="text"
                placeholder=${$t({defaultMessage: "Search"})}
                autocomplete="off"
                spellcheck="false"
                .value=${live(current_query())}
                @input=${({currentTarget: input}: Event) => {
                    if (input instanceof HTMLInputElement) {
                        search_settings(input.value);
                    }
                }}
        /></label>
        <ul @keydown=${move_between_sections}>
            ${sections.map(
                ({section_id, name, icon_name}) =>
                    html`<li>
                        <button
                            type="button"
                            title=${name}
                            aria-current=${ifDefined(
                                section_id === current?.section_id ? "page" : undefined,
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
        ${
            active_organization === undefined
                ? nothing
                : organization_settings_link(active_organization)
        }
    </nav>`;
}

function organization_settings_link({name, organization_id}: OrganizationSummary): TemplateResult {
    const label = $t({defaultMessage: "{name} settings"}, {name: isolate(name)});
    return html`<footer>
        <button
            type="button"
            title=${label}
            @click=${() => {
                // Not the page to add an organization, which can be behind the
                // settings.
                show_view("organization");
                run(desktop_app.open_organization_settings({organization_id}));
            }}
        >
            ${settings_icon("external-link")}<span>${label}</span>
        </button>
    </footer>`;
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

function search_results(sections: Section[], query: string): TemplateResult {
    const results = matching_sections(sections, query);
    if (results.length === 0) {
        return html`<section>
            <p>${no_results_text(query)}</p>
        </section>`;
    }
    return html`${results.map(
        ({name, groups}) =>
            html`<section aria-label=${name}>
                <h2>${name}</h2>
                ${groups.map((group) => group_content(group))}
            </section>`,
    )}`;
}

function matching_sections(sections: Section[], query: string): Section[] {
    const wanted_words = without_isolation(query).toLowerCase().split(/\s+/);
    const results = [];
    for (const section of sections) {
        const groups = section.groups
            .map(({title, is_title_hidden = false, rows, actions}) => ({
                title,
                is_title_hidden,
                actions,
                rows: rows.filter(({label, search_text = ""}) => {
                    const text = without_isolation(
                        [label, search_text, title, section.name].join(" "),
                    ).toLowerCase();
                    return wanted_words.every((word) => text.includes(word));
                }),
            }))
            .filter(({rows}) => rows.length > 0);
        if (groups.length > 0) {
            results.push({...section, groups});
        }
    }
    return results;
}

function section_content({groups}: Section): TemplateResult {
    return html`<section>${groups.map((group) => group_content(group))}</section>`;
}

function group_content({
    title,
    is_title_hidden = false,
    rows,
    actions,
    note,
}: Group): TemplateResult {
    return html`<div class="settings-group" role="group" aria-label=${title}>
        ${is_title_hidden ? nothing : html`<h3>${title}</h3>`}${rows.map(({content}) => content)}
        ${actions ?? nothing}${note === undefined ? nothing : html`<p class="note">${note}</p>`}
    </div>`;
}
