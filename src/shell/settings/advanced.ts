import {html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";

import {$t} from "../../shared/i18n.ts";
import type {ShellState} from "../../shared/shell_ipc.ts";
import {change_settings, run} from "../requests.ts";

import {check_after_choice, check_chosen_files} from "./files.ts";
import {type Row, type Section, description_ids, setting_row} from "./rows.ts";

export function advanced_section(state: ShellState): Section {
    return {
        section_id: "advanced",
        name: $t({defaultMessage: "Advanced"}),
        icon_name: "wrench",
        groups: [{title: $t({defaultMessage: "Custom CSS"}), rows: [custom_css_row(state)]}],
    };
}

function custom_css_row(state: ShellState): Row {
    const id = "setting-custom_css_path";
    const {custom_css_path} = state.settings;
    const is_locked = state.locked_settings.includes("custom_css_path");
    const has_file = custom_css_path !== null;
    const error =
        check_chosen_files(state)?.can_read_custom_css === false
            ? $t({
                  defaultMessage: "Zulip can't read this file, so its styles aren't applied.",
              })
            : undefined;
    return setting_row({
        id,
        label: $t({defaultMessage: "CSS file for all organizations"}),
        is_locked,
        control: html`<span class="path">${custom_css_path ?? $t({defaultMessage: "No file"})}</span
            ><button
                type="button"
                class="button"
                id=${id}
                aria-label=${ifDefined(
                    has_file ? $t({defaultMessage: "Change the CSS file"}) : undefined,
                )}
                aria-describedby=${ifDefined(description_ids(id, {error, is_locked}))}
                ?disabled=${is_locked}
                @click=${() => {
                    run(check_after_choice(desktop_app.choose_custom_css()));
                }}
            >
                ${has_file ? $t({defaultMessage: "Change"}) : $t({defaultMessage: "Choose file"})}</button
            >${
                has_file
                    ? html`<button
                          type="button"
                          class="button"
                          aria-label=${$t({defaultMessage: "Remove the CSS file"})}
                          ?disabled=${is_locked}
                          @click=${() => {
                              change_settings({custom_css_path: null});
                              // This button is about to disappear.
                              document.querySelector<HTMLElement>(`#${id}`)?.focus();
                          }}
                      >
                          ${$t({defaultMessage: "Remove"})}
                      </button>`
                    : nothing
            }`,
        error,
    });
}
