import {type TemplateResult, html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";
import {keyed} from "lit-html/directives/keyed.js";
import {live} from "lit-html/directives/live.js";
import assert from "minimalistic-assert";

import {$t, isolate, remove_isolation} from "../../shared/i18n.ts";
import type {OrganizationSummary, ShellState} from "../../shared/shell_ipc.ts";
import * as current_view from "../current_view.ts";
import * as requests from "../requests.ts";

import {build_advanced_section} from "./advanced.ts";
import * as files from "./files.ts";
import {build_general_section} from "./general.ts";
import {render_settings_icon} from "./icons.ts";
import {build_network_section} from "./network.ts";
import {build_notifications_section} from "./notifications.ts";
import {build_organizations_section} from "./organizations.ts";
import type {Group, Section} from "./setting_rows.ts";
import * as settings_state from "./settings_state.ts";
import {build_shortcuts_section} from "./shortcuts.ts";
import {build_updates_section} from "./updates.ts";

function get_all_sections(state: ShellState): Section[] {
    return [
        build_general_section(state),
        build_notifications_section(state),
        build_organizations_section(state),
        files.build_files_section(state),
        build_network_section(state),
        build_shortcuts_section(),
        build_updates_section(state),
        build_advanced_section(state),
    ];
}

export function render_settings_page(state: ShellState): TemplateResult {
    const sections = get_all_sections(state);
    const query = settings_state.get_current_query().trim();
    const is_searching = query !== "";
    const current = sections.find(
        ({section_id}) => section_id === settings_state.get_current_section_id(),
    );
    assert(current !== undefined);
    const active_organization = state.organizations.find(
        ({organization_id}) => organization_id === state.active_organization_id,
    );
    // The list of shortcuts has nothing that takes the focus, so the keyboard
    // could not scroll it.
    const has_tab_stop = is_searching || current.section_id === "shortcuts";
    return html`<div class="settings">
        ${render_navigation(sections, is_searching ? undefined : current, active_organization)}
        <header>
            <h2 id="settings-heading">
                ${is_searching ? $t({defaultMessage: "Search results"}) : current.name}
            </h2>
        </header>
        ${keyed(
            // A new element starts at the top.
            is_searching ? "search" : current.section_id,
            html`<main tabindex=${has_tab_stop ? "0" : "-1"} aria-labelledby="settings-heading">
                ${is_searching ? render_search_results(sections, query) : render_section_content(current)}
            </main>`,
        )}
    </div>`;
}

// How many settings a search has found, for screen readers.
export function get_search_announcement(state: ShellState): string {
    const query = settings_state.get_current_query().trim();
    if (query === "") {
        return "";
    }
    const count = get_matching_sections(get_all_sections(state), query)
        .flatMap(({groups}) => groups)
        .flatMap(({rows}) => rows).length;
    return count === 0
        ? get_no_results_text(query)
        : $t(
              {defaultMessage: "{count, plural, one {# setting found} other {# settings found}}"},
              {count},
          );
}

function get_no_results_text(query: string): string {
    return $t({defaultMessage: "No settings match “{query}”."}, {query});
}

function close_settings(): void {
    current_view.show_view(current_view.get_view_behind_settings());
}

// The first Escape ends a search.
export function handle_escape(): void {
    if (settings_state.get_current_query() === "") {
        close_settings();
    } else {
        settings_state.search_settings("");
    }
}

function render_navigation(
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
                ${render_settings_icon("arrow-left")}
            </button>
            <h1>${$t({defaultMessage: "App settings"})}</h1>
        </header>
        <label class="settings-search"
            >${render_settings_icon("search")}<span class="visually-hidden"
                >${$t({defaultMessage: "Search settings"})}</span
            ><input
                type="text"
                placeholder=${$t({defaultMessage: "Search"})}
                autocomplete="off"
                spellcheck="false"
                .value=${live(settings_state.get_current_query())}
                @input=${({currentTarget: input}: Event) => {
                    if (input instanceof HTMLInputElement) {
                        settings_state.search_settings(input.value);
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
                                settings_state.show_section(section_id);
                            }}
                        >
                            ${render_settings_icon(icon_name)}<span>${name}</span>
                        </button>
                    </li>`,
            )}
        </ul>
        ${
            active_organization === undefined
                ? nothing
                : render_organization_settings_link(active_organization)
        }
    </nav>`;
}

function render_organization_settings_link({
    name,
    organization_id,
}: OrganizationSummary): TemplateResult {
    const label = $t({defaultMessage: "{name} settings"}, {name: isolate(name)});
    return html`<footer>
        <button
            type="button"
            title=${label}
            @click=${() => {
                // Not the page to add an organization, which can be behind the
                // settings.
                current_view.show_view("organization");
                requests.run_in_background(
                    desktop_app.open_organization_settings({organization_id}),
                );
            }}
        >
            ${render_settings_icon("external-link")}<span>${label}</span>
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

function render_search_results(sections: Section[], query: string): TemplateResult {
    const results = get_matching_sections(sections, query);
    if (results.length === 0) {
        return html`<section>
            <p>${get_no_results_text(query)}</p>
        </section>`;
    }
    return html`${results.map(
        ({name, groups}) =>
            html`<section aria-label=${name}>
                <h2>${name}</h2>
                ${groups.map((group) => render_group_content(group))}
            </section>`,
    )}`;
}

function get_matching_sections(sections: Section[], query: string): Section[] {
    const wanted_words = remove_isolation(query).toLowerCase().split(/\s+/);
    const results = [];
    for (const section of sections) {
        const groups = section.groups
            .map(({title, is_title_hidden = false, rows, actions}) => ({
                title,
                is_title_hidden,
                actions,
                rows: rows.filter(({label, search_text = ""}) => {
                    const text = remove_isolation(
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

function render_section_content({groups}: Section): TemplateResult {
    return html`<section>${groups.map((group) => render_group_content(group))}</section>`;
}

function render_group_content({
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
