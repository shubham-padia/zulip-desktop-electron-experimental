import {$t} from "../../shared/i18n.ts";
import type {ShellState} from "../../shared/shell_ipc.ts";

import {type Section, checkbox_row} from "./rows.ts";

export function notifications_section(state: ShellState): Section {
    return {
        section_id: "notifications",
        name: $t({defaultMessage: "Notifications"}),
        icon_name: "bell",
        groups: [
            {
                title: $t({defaultMessage: "Do not disturb"}),
                is_title_hidden: true,
                rows: [
                    checkbox_row(state, "do_not_disturb", {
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
                    checkbox_row(state, "show_notifications", {
                        label: $t({defaultMessage: "Show desktop notifications"}),
                        value_while_do_not_disturb: false,
                    }),
                    checkbox_row(state, "play_notification_sounds", {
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
        ],
    };
}
