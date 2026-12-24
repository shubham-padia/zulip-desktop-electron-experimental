import {type TemplateResult, html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";
import {live} from "lit-html/directives/live.js";

import {$t} from "../../shared/i18n.ts";
import {type UnusableProxyField, get_schemes_without_proxy} from "../../shared/proxy_rules.ts";
import type {Settings} from "../../shared/settings.ts";
import type {ShellState} from "../../shared/shell_ipc.ts";
import {redraw} from "../redraw.ts";
import * as requests from "../requests.ts";

import * as setting_rows from "./setting_rows.ts";
import type {Row, Section} from "./setting_rows.ts";
import * as settings_state from "./settings_state.ts";

type ProxySettings = Pick<
    Settings,
    "proxy_mode" | "proxy_pac_url" | "proxy_rules" | "proxy_bypass_rules"
>;
type FieldName = Exclude<keyof ProxySettings, "proxy_mode">;

const FIELD_NAMES: readonly FieldName[] = ["proxy_pac_url", "proxy_rules", "proxy_bypass_rules"];

// What the user has changed and not saved yet.  A proxy that is only half
// typed would cut the connection to every organization.
let draft: Partial<ProxySettings> = {};
// Why the main process has not accepted the draft.
let unusable_field: UnusableProxyField | null = null;
let is_saving = false;
// The main process has accepted the draft, but it may not be on the disk yet.
let is_save_expected = false;
let is_saved = false;
let visit: number | undefined;

export function build_network_section(state: ShellState): Section {
    if (visit !== settings_state.get_current_visit()) {
        visit = settings_state.get_current_visit();
        discard_changes();
    }
    const {locked_settings, is_proxy_left_to_user} = state;
    const saved = {
        ...get_proxy_settings(state.settings),
        ...(is_proxy_left_to_user && {proxy_mode: "manual" as const}),
    };
    if (is_save_expected && !has_changes({...saved, ...draft}, saved)) {
        discard_changes();
        is_saved = true;
    }
    // Nobody else may add to the proxy of an administrator.
    const is_locked =
        !is_proxy_left_to_user &&
        [...FIELD_NAMES, "proxy_mode" as const].some((name) => locked_settings.includes(name));
    const shown = is_locked ? saved : {...saved, ...draft};
    const is_manual = shown.proxy_mode === "manual";
    const saved_unusable_field = has_changes(shown, saved) ? null : state.unusable_proxy_field;
    return {
        section_id: "network",
        name: $t({defaultMessage: "Network"}),
        icon_name: "globe",
        groups: [
            {
                title: $t({defaultMessage: "Proxy"}),
                is_title_hidden: true,
                rows: [
                    build_proxy_mode_row(shown, {
                        is_locked: is_locked || is_proxy_left_to_user,
                        warning: is_proxy_left_to_user
                            ? (describe_missing_proxy(saved) ?? describe_gap(saved))
                            : describe_gap(saved),
                    }),
                    ...(is_manual
                        ? build_field_rows({
                              shown,
                              saved,
                              locked_names: is_locked ? FIELD_NAMES : locked_settings,
                              wrong_field: unusable_field ?? saved_unusable_field,
                          })
                        : []),
                ],
                actions: is_manual && !is_locked ? render_save_buttons(shown, saved) : undefined,
            },
        ],
    };
}

function get_proxy_settings({
    proxy_mode,
    proxy_pac_url,
    proxy_rules,
    proxy_bypass_rules,
}: Settings): ProxySettings {
    return {proxy_mode, proxy_pac_url, proxy_rules, proxy_bypass_rules};
}

function build_proxy_mode_row(
    {proxy_mode}: ProxySettings,
    {is_locked, warning}: {is_locked: boolean; warning: string | undefined},
): Row {
    const id = "setting-proxy_mode";
    const error = proxy_mode === "manual" ? warning : undefined;
    const row = setting_rows.build_setting_row({
        id,
        label: $t({defaultMessage: "Proxy"}),
        is_field: true,
        is_locked,
        control: setting_rows.render_picker({
            id,
            options: get_proxy_mode_options(),
            value: proxy_mode,
            is_disabled: is_locked,
            described_by: setting_rows.get_description_ids(id, {error, is_locked}),
            on_choose: choose_mode,
        }),
        error,
    });
    return {...row, search_text: get_search_text()};
}

function get_proxy_mode_options(): {value: Settings["proxy_mode"]; name: string}[] {
    return [
        {value: "direct", name: $t({defaultMessage: "No proxy"})},
        {value: "system", name: $t({defaultMessage: "Use system settings"})},
        {value: "manual", name: $t({defaultMessage: "Set up manually"})},
    ];
}

function describe_missing_proxy({proxy_pac_url, proxy_rules}: ProxySettings): string | undefined {
    return proxy_pac_url === "" && proxy_rules === ""
        ? $t({defaultMessage: "Zulip connects without a proxy until you enter an address."})
        : undefined;
}

// The app never goes around a proxy without saying so.
function describe_gap({proxy_mode, proxy_pac_url, proxy_rules}: ProxySettings): string | undefined {
    if (proxy_mode !== "manual" || proxy_pac_url !== "") {
        return undefined;
    }
    const schemes = get_schemes_without_proxy(proxy_rules);
    if (schemes.length !== 1) {
        return undefined;
    }
    return schemes[0] === "https"
        ? $t({
              defaultMessage:
                  "These rules have no proxy server for https addresses. Zulip connects to those without a proxy.",
          })
        : $t({
              defaultMessage:
                  "These rules have no proxy server for http addresses. Zulip connects to those without a proxy.",
          });
}

function choose_mode(mode: string): void {
    discard_changes();
    if (mode === "manual") {
        // Nothing changes before the user has filled in the fields.
        draft = {proxy_mode: mode};
    } else if (mode === "direct" || mode === "system") {
        requests.change_settings({proxy_mode: mode});
    }
}

function get_field_name(name: FieldName): string {
    const names = {
        proxy_pac_url: $t({defaultMessage: "PAC script"}),
        proxy_rules: $t({defaultMessage: "Proxy rules"}),
        proxy_bypass_rules: $t({defaultMessage: "Addresses that skip the proxy"}),
    };
    return names[name];
}

// The buttons belong to all fields, so the search finds all rows or none.  It
// also finds the fields while they are not there.
function get_search_text(): string {
    return [
        ...get_proxy_mode_options().map(({name}) => name),
        ...FIELD_NAMES.map((name) => get_field_name(name)),
    ].join(" ");
}

function build_field_rows({
    shown,
    saved,
    locked_names,
    wrong_field,
}: {
    shown: ProxySettings;
    saved: ProxySettings;
    locked_names: readonly string[];
    wrong_field: UnusableProxyField | null;
}): Row[] {
    const placeholders = {
        proxy_pac_url: "https://proxy.example.com/proxy.pac",
        proxy_rules: "proxy.example.com:8080",
        proxy_bypass_rules: "localhost, *.example.com",
    };
    return FIELD_NAMES.map((name) => {
        const id = get_field_id(name);
        const is_locked = locked_names.includes(name);
        const is_unused = name !== "proxy_pac_url" && shown.proxy_pac_url.trim() !== "";
        const hint = is_unused ? $t({defaultMessage: "Not used with a PAC script."}) : undefined;
        const error = name === wrong_field ? describe_proxy_problem(name, shown) : undefined;
        // One line says for all fields that an administrator has set them.
        const described_by = [
            setting_rows.get_description_ids(id, {hint, error, is_locked: false}),
            is_locked ? "setting-proxy_mode-lock" : undefined,
        ].filter((ids) => ids !== undefined);
        const row = setting_rows.build_setting_row({
            id,
            label: get_field_name(name),
            hint,
            is_field: true,
            is_off: is_locked || is_unused,
            error,
            control: html`<input
                type="text"
                class="field"
                dir="ltr"
                id=${id}
                placeholder=${placeholders[name]}
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                .value=${live(shown[name])}
                ?disabled=${is_locked || is_unused}
                aria-invalid=${ifDefined(error === undefined ? undefined : "true")}
                aria-describedby=${ifDefined(described_by.length === 0 ? undefined : described_by.join(" "))}
                @input=${({currentTarget: input}: Event) => {
                    if (input instanceof HTMLInputElement) {
                        draft = {...draft, [name]: input.value};
                        is_saved = false;
                        unusable_field = null;
                        is_save_expected = false;
                        redraw();
                    }
                }}
                @keydown=${({key, isComposing: is_composing}: KeyboardEvent) => {
                    if (key === "Enter" && !is_composing && can_save(shown, saved)) {
                        void save_proxy(shown);
                    }
                }}
            />`,
        });
        return {...row, search_text: get_search_text()};
    });
}

function describe_proxy_problem(name: UnusableProxyField, {proxy_rules}: ProxySettings): string {
    if (name === "proxy_pac_url") {
        return $t({
            defaultMessage: "Enter a web address, starting with http:// or https://.",
        });
    }
    return proxy_rules.trim() === ""
        ? $t({defaultMessage: "Enter a PAC script or proxy rules."})
        : $t({
              defaultMessage: "Enter the address of a server, such as proxy.example.com:8080.",
          });
}

function get_field_id(name: FieldName): string {
    return `setting-${name}`;
}

function has_changes(shown: ProxySettings, saved: ProxySettings): boolean {
    return (
        shown.proxy_mode !== saved.proxy_mode ||
        FIELD_NAMES.some((name) => shown[name].trim() !== saved[name].trim())
    );
}

function can_save(shown: ProxySettings, saved: ProxySettings): boolean {
    // Right after the user has chosen to set up a proxy, there is nothing to
    // save yet, unless the fields are still filled in from an earlier time.
    const is_empty = FIELD_NAMES.every(
        (name) => shown[name].trim() === "" && saved[name].trim() === "",
    );
    return !is_empty && has_changes(shown, saved);
}

function render_save_buttons(shown: ProxySettings, saved: ProxySettings): TemplateResult {
    // A disabled button would lose the keyboard focus after saving.
    return html`<div class="actions">
        <button
            type="button"
            class="button is-primary"
            aria-disabled=${ifDefined(can_save(shown, saved) ? undefined : "true")}
            @click=${() => {
                if (can_save(shown, saved)) {
                    void save_proxy(shown);
                }
            }}
        >
            ${$t({defaultMessage: "Save changes"})}</button
        >${
            has_changes(shown, saved)
                ? html`<button
                      type="button"
                      class="button"
                      @click=${() => {
                          discard_changes();
                          redraw();
                          // This button is gone now.
                          focus_first_field();
                      }}
                  >
                      ${$t({defaultMessage: "Discard"})}
                  </button>`
                : nothing
        }<span class="result" role="status"
            >${is_saved ? $t({defaultMessage: "Saved. Your organizations are reloading."}) : ""}</span
        >
    </div>`;
}

// An administrator may have locked the first one.
function focus_first_field(): void {
    ["setting-proxy_mode", ...FIELD_NAMES.map((name) => get_field_id(name))]
        .map((id) => document.querySelector<HTMLElement>(`#${id}:enabled`))
        .find((field) => field !== null)
        ?.focus();
}

function discard_changes(): void {
    draft = {};
    unusable_field = null;
    is_save_expected = false;
    is_saved = false;
}

async function save_proxy({
    proxy_pac_url,
    proxy_rules,
    proxy_bypass_rules,
}: ProxySettings): Promise<void> {
    if (is_saving) {
        return;
    }
    const wanted = {
        proxy_pac_url: proxy_pac_url.trim(),
        proxy_rules: proxy_rules.trim(),
        proxy_bypass_rules: proxy_bypass_rules.trim(),
    };
    const saved_draft = draft;
    is_saving = true;
    try {
        const new_unusable_field = await desktop_app.set_up_proxy(wanted);
        // The user may have changed or discarded the text in the meantime.
        if (draft === saved_draft) {
            unusable_field = new_unusable_field;
            if (unusable_field === null) {
                draft = {proxy_mode: "manual", ...wanted};
                is_save_expected = true;
            }
        }
    } catch (error) {
        console.error(error);
    } finally {
        is_saving = false;
    }
    redraw();
    if (unusable_field !== null) {
        document.querySelector<HTMLElement>(`#${get_field_id(unusable_field)}`)?.focus();
    }
}
