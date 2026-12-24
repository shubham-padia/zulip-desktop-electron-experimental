import {html} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";

import {$t} from "../../shared/i18n.ts";
import type {ChosenFiles, ShellState} from "../../shared/shell_ipc.ts";
import {redraw} from "../redraw.ts";
import * as requests from "../requests.ts";

import {Answer} from "./answer.ts";
import * as setting_rows from "./setting_rows.ts";
import type {Row, Section} from "./setting_rows.ts";
import * as settings_state from "./settings_state.ts";

const chosen_files = new Answer(async () => desktop_app.check_chosen_files());

// Checks again on each visit, because the files can disappear.
export function check_chosen_files({
    settings: {download_directory, custom_css_path},
}: ShellState): ChosenFiles | undefined {
    return chosen_files.get(
        JSON.stringify([settings_state.get_current_visit(), download_directory, custom_css_path]),
    );
}

// Takes a request that lets the user choose a file or folder.  They may choose
// the same one again, for example after creating it.
export async function check_after_choice(request: Promise<void>): Promise<void> {
    await request;
    chosen_files.forget();
    redraw();
}

export function build_files_section(state: ShellState): Section {
    return {
        section_id: "files",
        name: $t({defaultMessage: "Files"}),
        icon_name: "download",
        groups: [
            {
                title: $t({defaultMessage: "Downloads"}),
                rows: [
                    build_download_directory_row(state),
                    setting_rows.build_checkbox_row(state, "ask_where_to_save_downloads", {
                        label: $t({defaultMessage: "Ask where to save each file"}),
                    }),
                ],
            },
        ],
    };
}

function describe_folder_problem({is_locked}: {is_locked: boolean}): string {
    return is_locked
        ? $t({
              defaultMessage:
                  "Zulip can't save to this folder, so files are saved to your downloads folder.",
          })
        : $t({
              defaultMessage:
                  "Zulip can't save to this folder. Files are saved to your downloads folder until you choose another.",
          });
}

function build_download_directory_row(state: ShellState): Row {
    const id = "setting-download_directory";
    const {settings, locked_settings} = state;
    const files = check_chosen_files(state);
    const is_locked = locked_settings.includes("download_directory");
    const error =
        files?.can_save_downloads === false ? describe_folder_problem({is_locked}) : undefined;
    const button_label = $t({defaultMessage: "Change the downloads folder"});
    const row = setting_rows.build_setting_row({
        id,
        label: $t({defaultMessage: "Save files to"}),
        is_locked,
        control: html`<span class="path" id="${id}-path"
                ><bdi
                    >${settings.download_directory ?? files?.system_download_directory ?? ""}</bdi
                ></span
            ><button
                type="button"
                class="button"
                aria-label=${button_label}
                aria-describedby=${ifDefined(setting_rows.get_description_ids(id, {error, has_path: true, is_locked}))}
                ?disabled=${is_locked}
                @click=${() => {
                    requests.run_in_background(
                        check_after_choice(desktop_app.choose_download_directory()),
                    );
                }}
            >
                ${$t({defaultMessage: "Change"})}
            </button>`,
        error,
    });
    // Nothing else in the row says "folder".
    return {...row, search_text: button_label};
}
