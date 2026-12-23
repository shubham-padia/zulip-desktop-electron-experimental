import {html} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";

import {$t} from "../../shared/i18n.ts";
import type {ChosenFiles, ShellState} from "../../shared/shell_ipc.ts";
import {redraw} from "../redraw.ts";
import {run} from "../requests.ts";

import {Answer} from "./answer.ts";
import {type Row, type Section, checkbox_row, description_ids, setting_row} from "./rows.ts";
import {current_visit} from "./state.ts";

const chosen_files = new Answer(async () => desktop_app.check_chosen_files());

// Checks again on each visit, because the files can disappear.
export function check_chosen_files({
    settings: {download_directory, custom_css_path},
}: ShellState): ChosenFiles | undefined {
    return chosen_files.get(JSON.stringify([current_visit(), download_directory, custom_css_path]));
}

// Takes a request that lets the user choose a file or folder.  They may choose
// the same one again, for example after creating it.
export async function check_after_choice(request: Promise<void>): Promise<void> {
    await request;
    chosen_files.forget();
    redraw();
}

export function files_section(state: ShellState): Section {
    return {
        section_id: "files",
        name: $t({defaultMessage: "Files"}),
        icon_name: "download",
        groups: [
            {
                title: $t({defaultMessage: "Downloads"}),
                rows: [
                    download_directory_row(state),
                    checkbox_row(state, "ask_where_to_save_downloads", {
                        label: $t({defaultMessage: "Ask where to save each file"}),
                    }),
                ],
            },
        ],
    };
}

function problem_text({is_locked}: {is_locked: boolean}): string {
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

function download_directory_row(state: ShellState): Row {
    const id = "setting-download_directory";
    const {settings, locked_settings} = state;
    const files = check_chosen_files(state);
    const is_locked = locked_settings.includes("download_directory");
    const error = files?.can_save_downloads === false ? problem_text({is_locked}) : undefined;
    const button_label = $t({defaultMessage: "Change the downloads folder"});
    const row = setting_row({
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
                aria-describedby=${ifDefined(description_ids(id, {error, has_path: true, is_locked}))}
                ?disabled=${is_locked}
                @click=${() => {
                    run(check_after_choice(desktop_app.choose_download_directory()));
                }}
            >
                ${$t({defaultMessage: "Change"})}
            </button>`,
        error,
    });
    // Nothing else in the row says "folder".
    return {...row, search_text: button_label};
}
