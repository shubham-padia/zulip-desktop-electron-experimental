import {html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";

import {$t} from "../../shared/i18n.ts";
import type {ShellState} from "../../shared/shell_ipc.ts";
import {redraw} from "../redraw.ts";
import * as requests from "../requests.ts";

import * as files from "./files.ts";
import * as setting_rows from "./setting_rows.ts";
import type {Row, Section} from "./setting_rows.ts";
import * as settings_state from "./settings_state.ts";

let logs_status: "none" | "saving" | "saved" | "failed" = "none";
let logs_visit: number | undefined;

export function build_advanced_section(state: ShellState): Section {
    return {
        section_id: "advanced",
        name: $t({defaultMessage: "Advanced"}),
        icon_name: "wrench",
        groups: [
            {title: $t({defaultMessage: "Custom CSS"}), rows: [build_custom_css_row(state)]},
            {title: $t({defaultMessage: "Troubleshooting"}), rows: [build_logs_row()]},
            {title: $t({defaultMessage: "Reset"}), rows: [build_reset_row()]},
        ],
    };
}

function build_custom_css_row(state: ShellState): Row {
    const id = "setting-custom_css_path";
    const {custom_css_path} = state.settings;
    const is_locked = state.locked_settings.includes("custom_css_path");
    const has_file = custom_css_path !== null;
    const error =
        files.check_chosen_files(state)?.can_read_custom_css === false
            ? $t({
                  defaultMessage: "Zulip can't read this file, so its styles aren't applied.",
              })
            : undefined;
    return setting_rows.build_setting_row({
        id,
        label: $t({defaultMessage: "CSS file for all organizations"}),
        is_locked,
        control: html`<span class="path" id="${id}-path"
                ><bdi>${custom_css_path ?? $t({defaultMessage: "No file"})}</bdi></span
            ><button
                type="button"
                class="button"
                id=${id}
                aria-label=${ifDefined(
                    has_file ? $t({defaultMessage: "Change the CSS file"}) : undefined,
                )}
                aria-describedby=${ifDefined(setting_rows.get_description_ids(id, {error, has_path: true, is_locked}))}
                ?disabled=${is_locked}
                @click=${() => {
                    requests.run_in_background(
                        files.check_after_choice(desktop_app.choose_custom_css()),
                    );
                }}
            >
                ${has_file ? $t({defaultMessage: "Change"}) : $t({defaultMessage: "Select file"})}</button
            >${
                has_file
                    ? html`<button
                          type="button"
                          class="button"
                          aria-label=${$t({defaultMessage: "Remove the CSS file"})}
                          ?disabled=${is_locked}
                          @click=${() => {
                              requests.change_settings({custom_css_path: null});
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

function build_logs_row(): Row {
    if (logs_visit !== settings_state.get_current_visit() && logs_status !== "saving") {
        logs_visit = settings_state.get_current_visit();
        logs_status = "none";
    }
    const texts = {
        none: "",
        saving: $t({defaultMessage: "Saving…"}),
        saved: $t({defaultMessage: "Saved to your downloads folder."}),
        failed: $t({
            defaultMessage: "Couldn't save the logs. Check that your disk isn't full.",
        }),
    };
    const is_saved = logs_status === "saved";
    const id = "app-logs";
    const hint = $t({
        defaultMessage:
            "Saves a zip file to your downloads folder. It includes your organizations' addresses and your app settings.",
    });
    return setting_rows.build_setting_row({
        id,
        label: $t({defaultMessage: "App logs"}),
        hint,
        control: html`<button
                type="button"
                class="button"
                aria-describedby=${ifDefined(setting_rows.get_description_ids(id, {hint, is_locked: false}))}
                aria-disabled=${ifDefined(logs_status === "saving" ? "true" : undefined)}
                @click=${() => {
                    if (is_saved) {
                        logs_status = "none";
                        requests.run_in_background(desktop_app.show_saved_logs());
                        redraw();
                    } else if (logs_status !== "saving") {
                        void save_logs();
                    }
                }}
            >
                ${
                    is_saved
                        ? $t({defaultMessage: "Show in folder"})
                        : $t({defaultMessage: "Save logs"})
                }</button
            >${setting_rows.render_result_text(texts[logs_status], {is_failed: logs_status === "failed"})}`,
    });
}

async function save_logs(): Promise<void> {
    logs_status = "saving";
    redraw();
    try {
        logs_status = (await desktop_app.save_logs()) ? "saved" : "failed";
    } catch (error) {
        console.error(error);
        logs_status = "failed";
    }
    redraw();
}

function build_reset_row(): Row {
    const id = "reset-app";
    const hint = $t({
        defaultMessage:
            "Removes all organizations and settings from this computer. Your Zulip accounts aren't affected.",
    });
    return setting_rows.build_setting_row({
        id,
        label: $t({defaultMessage: "Reset the app"}),
        hint,
        control: html`<button
            type="button"
            class="button is-danger"
            aria-describedby=${ifDefined(setting_rows.get_description_ids(id, {hint, is_locked: false}))}
            @click=${() => {
                requests.run_in_background(desktop_app.reset_app());
            }}
        >
            ${$t({defaultMessage: "Reset app"})}
        </button>`,
    });
}
