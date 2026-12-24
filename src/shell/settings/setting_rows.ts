// The parts that the sections of the settings consist of.

import {type TemplateResult, html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";
import {live} from "lit-html/directives/live.js";

import {$t} from "../../shared/i18n.ts";
import type {Settings, SettingsChanges} from "../../shared/settings.ts";
import type {ShellState} from "../../shared/shell_ipc.ts";
import {redraw} from "../redraw.ts";
import * as requests from "../requests.ts";

import {type SettingsIconName, render_settings_icon} from "./icons.ts";
import type {SectionId} from "./settings_state.ts";

export type Row = {
    label: string;
    // What the search finds, besides the label.
    search_text?: string;
    content: TemplateResult;
};

export type Group = {
    title: string;
    // A title that only repeats another one is for screen readers.
    is_title_hidden?: boolean;
    rows: Row[];
    // Buttons for all rows together.
    actions?: TemplateResult | undefined;
    note?: string;
};

export type Section = {
    section_id: SectionId;
    name: string;
    icon_name: SettingsIconName;
    groups: Group[];
};

type BooleanSetting = {
    [Name in keyof Settings]: Settings[Name] extends boolean ? Name : never;
}[keyof Settings];

export function render_locked_line(id: string): TemplateResult {
    return html`<p class="lock" id=${id}>
        ${render_settings_icon("lock")}${$t({defaultMessage: "Set by your administrator"})}
    </p>`;
}

// The ids of the lines that explain a control, for screen readers.
export function get_description_ids(
    id: string,
    {
        hint,
        error,
        has_path = false,
        is_locked,
    }: {hint?: unknown; error?: unknown; has_path?: boolean; is_locked: boolean},
): string | undefined {
    const ids = [
        ...(hint === undefined ? [] : [`${id}-hint`]),
        ...(error === undefined ? [] : [`${id}-error`]),
        ...(has_path ? [`${id}-path`] : []),
        ...(is_locked ? [`${id}-lock`] : []),
    ];
    return ids.length === 0 ? undefined : ids.join(" ");
}

// A setting with its name above the control.
export function build_setting_row({
    id,
    label,
    hint,
    is_locked = false,
    is_off = is_locked,
    is_field = false,
    control,
    error,
    below,
}: {
    id: string;
    label: string;
    hint?: string | undefined;
    is_locked?: boolean;
    is_off?: boolean;
    // Whether the control has the id.  Otherwise, it consists of several.
    is_field?: boolean;
    control: unknown;
    error?: string | undefined;
    below?: TemplateResult | undefined;
}): Row {
    return {
        label,
        search_text: hint ?? "",
        content: html`<div class="setting ${is_off ? "is-off" : ""}">
            ${
                is_field
                    ? html`<label class="label" for=${id}>${label}</label>`
                    : html`<div class="label" id="${id}-label">${label}</div>`
            }${hint === undefined ? nothing : html`<small id="${id}-hint">${hint}</small>`}
            <div class="control">${control}</div>
            ${
                error === undefined
                    ? nothing
                    : html`<p class="field-error" id="${id}-error">
                          ${render_settings_icon("circle-alert")}${error}
                      </p>`
            }${below ?? nothing}${is_locked ? render_locked_line(`${id}-lock`) : nothing}
        </div>`,
    };
}

// Says how something went that the user started with a button.
export function render_result_text(
    text: string,
    {is_failed}: {is_failed: boolean},
): TemplateResult {
    return html`<span class=${is_failed ? "field-error" : "result"} role="status"
        >${is_failed ? render_settings_icon("circle-alert") : nothing}${text}</span
    >`;
}

type Option = {value: string; name: string};

export function render_picker({
    id,
    options,
    value,
    is_short = false,
    is_disabled,
    described_by,
    on_choose,
}: {
    id: string;
    options: readonly Option[];
    value: string;
    is_short?: boolean;
    is_disabled: boolean;
    described_by?: string | undefined;
    on_choose: (value: string) => void;
}): TemplateResult {
    return html`<span class="picker ${is_short ? "is-short" : ""}"
        ><select
            id=${id}
            ?disabled=${is_disabled}
            aria-describedby=${ifDefined(described_by)}
            @change=${({currentTarget: select}: Event) => {
                if (select instanceof HTMLSelectElement) {
                    on_choose(select.value);
                    redraw();
                }
            }}
        >
            ${options.map(
                (option) =>
                    html`<option value=${option.value} .selected=${live(option.value === value)}>
                        ${option.name}
                    </option>`,
            )}</select
        >${render_settings_icon("chevron-down")}</span
    >`;
}

export function build_checkbox_row(
    {settings, locked_settings}: ShellState,
    name: BooleanSetting,
    {
        label,
        hint,
        is_inverted = false,
        is_available = true,
        other_changes,
        value_while_do_not_disturb,
    }: {
        label: string;
        hint?: string | undefined;
        // Whether a checked box means that the setting is off.
        is_inverted?: boolean;
        // Some settings only matter while another one is on.
        is_available?: boolean;
        // What else changes with this setting.
        other_changes?: (value: boolean) => SettingsChanges;
        // Do not disturb decides about some settings while it is on.
        value_while_do_not_disturb?: boolean;
    },
): Row {
    const id = `setting-${name}`;
    const is_locked = locked_settings.includes(name);
    const is_quiet = settings.do_not_disturb && value_while_do_not_disturb !== undefined;
    const is_disabled = is_locked || is_quiet || !is_available;
    const value = is_quiet ? value_while_do_not_disturb : is_available && settings[name];
    const shown_hint =
        is_quiet && !is_locked ? $t({defaultMessage: "Set by Do not disturb."}) : hint;
    const described_by = get_description_ids(id, {hint: shown_hint, is_locked});

    return {
        label,
        search_text: hint ?? "",
        content: html`<div class="setting is-check ${is_disabled ? "is-off" : ""}">
            <label class="checkbox"
                ><input
                    type="checkbox"
                    id=${id}
                    .checked=${live(value !== is_inverted)}
                    ?disabled=${is_disabled}
                    aria-labelledby="${id}-label"
                    aria-describedby=${ifDefined(described_by)}
                    @change=${({currentTarget: input}: Event) => {
                        if (input instanceof HTMLInputElement) {
                            const new_value = input.checked !== is_inverted;
                            requests.change_settings({
                                ...other_changes?.(new_value),
                                [name]: new_value,
                            });
                        }
                    }}
                /><i>${render_settings_icon("check")}</i
                ><span
                    ><span id="${id}-label">${label}</span>${
                        shown_hint === undefined
                            ? nothing
                            : html`<small id="${id}-hint">${shown_hint}</small>`
                    }</span
                ></label
            >${is_locked ? render_locked_line(`${id}-lock`) : nothing}
        </div>`,
    };
}
