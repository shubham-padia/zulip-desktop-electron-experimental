import {$t} from "../../shared/i18n.ts";
import type {ShellState} from "../../shared/shell_ipc.ts";
import {get_platform} from "../platform.ts";

import * as setting_rows from "./setting_rows.ts";
import type {Row, Section} from "./setting_rows.ts";

export function build_notifications_section(state: ShellState): Section {
    return {
        section_id: "notifications",
        name: $t({defaultMessage: "Notifications"}),
        icon_name: "bell",
        groups: [
            {
                title: $t({defaultMessage: "Do not disturb"}),
                is_title_hidden: true,
                rows: [
                    setting_rows.build_checkbox_row(state, "do_not_disturb", {
                        label: $t({defaultMessage: "Do not disturb"}),
                        hint: $t({
                            defaultMessage:
                                "Stops notifications and their sounds from all organizations until you turn it off.",
                        }),
                    }),
                ],
            },
            {
                title: $t({defaultMessage: "Alerts"}),
                rows: [
                    setting_rows.build_checkbox_row(state, "show_notifications", {
                        label: $t({defaultMessage: "Show desktop notifications"}),
                        value_while_do_not_disturb: false,
                    }),
                    setting_rows.build_checkbox_row(state, "play_notification_sounds", {
                        label: $t({defaultMessage: "Mute notification sounds"}),
                        is_inverted: true,
                        value_while_do_not_disturb: false,
                    }),
                ],
                note: $t({
                    defaultMessage:
                        "Choose which messages notify you in each organization's own settings.",
                }),
            },
            {title: $t({defaultMessage: "Unread messages"}), rows: build_unread_rows(state)},
        ],
    };
}

function build_unread_rows(state: ShellState): Row[] {
    const labels = {
        macos: $t({defaultMessage: "Show the unread count on the Dock icon"}),
        windows: $t({defaultMessage: "Show the unread count on the taskbar icon"}),
        linux: $t({defaultMessage: "Show the unread count on the app icon"}),
    };
    const badge_row = setting_rows.build_checkbox_row(state, "show_badge", {
        label: labels[get_platform()],
    });
    if (get_platform() !== "windows") {
        return [badge_row];
    }
    return [
        badge_row,
        setting_rows.build_checkbox_row(state, "flash_taskbar", {
            label: $t({defaultMessage: "Flash the taskbar for new messages"}),
            value_while_do_not_disturb: false,
        }),
    ];
}
