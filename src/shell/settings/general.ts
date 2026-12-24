import {type TemplateResult, html, nothing} from "lit-html";
import {live} from "lit-html/directives/live.js";
import {repeat} from "lit-html/directives/repeat.js";

import {$t} from "../../shared/i18n.ts";
import * as language_name from "../../shared/language_name.ts";
import {MAX_SPELLING_LANGUAGES} from "../../shared/limits.ts";
import type {Theme} from "../../shared/settings.ts";
import type {ShellState} from "../../shared/shell_ipc.ts";
import {get_platform} from "../platform.ts";
import * as requests from "../requests.ts";

import {Answer} from "./answer.ts";
import {type SettingsIconName, render_settings_icon} from "./icons.ts";
import * as setting_rows from "./setting_rows.ts";
import type {Row, Section} from "./setting_rows.ts";

export function build_general_section(state: ShellState): Section {
    const is_macos = get_platform() === "macos";
    return {
        section_id: "general",
        name: $t({defaultMessage: "General"}),
        icon_name: "settings",
        groups: [
            {
                title: $t({defaultMessage: "Appearance"}),
                rows: [build_language_row(state), build_theme_row(state)],
            },
            {
                title: $t({defaultMessage: "Startup"}),
                rows: [
                    setting_rows.build_checkbox_row(state, "start_at_login", {
                        label: $t({
                            defaultMessage: "Start Zulip when you log in to your computer",
                        }),
                    }),
                    setting_rows.build_checkbox_row(state, "start_hidden", {
                        label: $t({defaultMessage: "Start with the window hidden"}),
                    }),
                ],
            },
            {
                title: $t({defaultMessage: "Window"}),
                rows: [
                    setting_rows.build_checkbox_row(state, "show_organization_list", {
                        label: $t({defaultMessage: "Show the organization list"}),
                    }),
                    setting_rows.build_checkbox_row(state, "show_tray_icon", {
                        label: is_macos
                            ? $t({defaultMessage: "Show Zulip in the menu bar"})
                            : $t({defaultMessage: "Show Zulip in the system tray"}),
                    }),
                    ...(is_macos
                        ? []
                        : [
                              setting_rows.build_checkbox_row(state, "auto_hide_menu_bar", {
                                  label: $t({
                                      defaultMessage: "Hide the menu bar until you press Alt",
                                  }),
                              }),
                          ]),
                    setting_rows.build_checkbox_row(state, "quit_on_close", {
                        label: $t({defaultMessage: "Quit when you close the window"}),
                        hint: state.settings.quit_on_close
                            ? $t({
                                  defaultMessage:
                                      "You won't get notifications while Zulip is closed.",
                              })
                            : undefined,
                    }),
                ],
            },
            {title: $t({defaultMessage: "Spelling"}), rows: build_spelling_rows(state)},
        ],
    };
}

const languages = new Answer(async () => desktop_app.get_languages());

function build_language_row({settings, locked_settings}: ShellState): Row {
    const id = "setting-language";
    const is_locked = locked_settings.includes("language");
    const locale = settings.language ?? "";
    const options = (languages.get("") ?? []).map((language) => ({
        value: language.locale,
        name: language.name,
    }));
    // An administrator may have chosen a variant, such as "de-AT".
    if (locale !== "" && options.every(({value}) => value !== locale)) {
        options.push({value: locale, name: language_name.get_language_display_name(locale)});
    }
    return setting_rows.build_setting_row({
        id,
        label: $t({defaultMessage: "Language"}),
        is_field: true,
        is_locked,
        control: setting_rows.render_picker({
            id,
            options: [
                {value: "", name: $t({defaultMessage: "System default"})},
                ...options.toSorted((a, b) => a.name.localeCompare(b.name)),
            ],
            value: locale,
            is_disabled: is_locked,
            described_by: setting_rows.get_description_ids(id, {is_locked}),
            on_choose(new_locale) {
                requests.change_settings({language: new_locale === "" ? null : new_locale});
            },
        }),
    });
}

function build_theme_row({settings, locked_settings}: ShellState): Row {
    const label = $t({defaultMessage: "Theme"});
    const hint = $t({
        defaultMessage: "For the app's own screens. Each organization has its own theme setting.",
    });
    const is_locked = locked_settings.includes("theme");
    const theme_option = (
        theme: Theme,
        name: string,
        icon_name: SettingsIconName,
    ): TemplateResult =>
        html`<label
            ><input
                type="radio"
                name="theme"
                .checked=${live(settings.theme === theme)}
                ?disabled=${is_locked}
                @change=${() => {
                    requests.change_settings({theme});
                }}
            /><span>${render_settings_icon(icon_name)}${name}</span></label
        >`;
    return {
        label,
        search_text: hint,
        content: html`<div class="setting ${is_locked ? "is-off" : ""}">
            <div class="label" id="setting-theme">${label}</div>
            <small id="setting-theme-hint">${hint}</small>
            <div class="control">
                <div
                    class="segments"
                    role="radiogroup"
                    aria-labelledby="setting-theme"
                    aria-describedby="setting-theme-hint${is_locked ? " setting-theme-lock" : ""}"
                >
                    ${theme_option("automatic", $t({defaultMessage: "Automatic"}), "monitor")}
                    ${theme_option("light", $t({defaultMessage: "Light"}), "sun")}
                    ${theme_option("dark", $t({defaultMessage: "Dark"}), "moon")}
                </div>
            </div>
            ${is_locked ? setting_rows.render_locked_line("setting-theme-lock") : nothing}
        </div>`,
    };
}

const spelling_languages = new Answer(async () => desktop_app.get_spelling_languages());

// The languages before a change that the page does not show yet.
let languages_before_change: string | undefined;

function build_spelling_rows(state: ShellState): Row[] {
    const is_macos = get_platform() === "macos";
    const checkbox = setting_rows.build_checkbox_row(state, "check_spelling", {
        label: $t({defaultMessage: "Check spelling while you type"}),
        hint: is_macos
            ? $t({defaultMessage: "Uses the languages chosen in System Settings."})
            : undefined,
    });
    return is_macos ? [checkbox] : [checkbox, build_spelling_languages_row(state)];
}

// The control that the user changed the languages with can be gone.
function focus_spelling_languages(): void {
    const {activeElement: focused} = document;
    if (focused?.matches("body, main") === true) {
        const controls = document.querySelectorAll<HTMLElement>(
            ".chip button, #setting-spelling_languages",
        );
        [...controls].at(-1)?.focus();
    }
}

function build_spelling_languages_row({settings, locked_settings}: ShellState): Row {
    const id = "setting-spelling_languages";
    const hint = $t({defaultMessage: "Up to three."});
    const is_locked = locked_settings.includes("spelling_languages");
    const is_off = is_locked || !settings.check_spelling;
    const {available = [], chosen = []} =
        spelling_languages.get(JSON.stringify(settings.spelling_languages)) ?? {};
    const described_by = setting_rows.get_description_ids(id, {hint, is_locked});
    if (languages_before_change !== undefined && languages_before_change !== chosen.join(" ")) {
        languages_before_change = undefined;
        queueMicrotask(focus_spelling_languages);
    }
    const is_full = chosen.length >= MAX_SPELLING_LANGUAGES;

    function choose(new_languages: string[]): void {
        languages_before_change = chosen.join(" ");
        requests.change_settings({spelling_languages: new_languages});
    }

    // Each button belongs to its language, so that the focus does not move to
    // the button of another one.
    const chips = repeat(
        chosen,
        (locale) => locale,
        (locale) => {
            const name = available.find((language) => language.locale === locale)?.name ?? locale;
            return html`<span class="chip"
                >${name}<button
                    type="button"
                    aria-label=${$t({defaultMessage: "Remove {name}"}, {name})}
                    ?disabled=${is_off}
                    @click=${() => {
                        choose(chosen.filter((other) => other !== locale));
                    }}
                >
                    ${render_settings_icon("x")}
                </button></span
            >`;
        },
    );
    const menu = setting_rows.render_picker({
        id,
        options: [
            {value: "", name: $t({defaultMessage: "Add a language"})},
            ...available
                .filter(({locale}) => !chosen.includes(locale))
                .map(({locale, name}) => ({value: locale, name})),
        ],
        value: "",
        is_short: true,
        is_disabled: is_off,
        described_by,
        on_choose(locale) {
            choose([...chosen, locale]);
        },
    });
    return setting_rows.build_setting_row({
        id,
        label: $t({defaultMessage: "Spelling languages"}),
        hint,
        is_field: !is_full,
        is_locked,
        is_off,
        control: html`${chips}${is_full ? nothing : menu}`,
    });
}
