import {type BrowserWindow, Menu, clipboard, dialog} from "electron/main";

import {$t} from "../shared/i18n.ts";
import * as managed_configuration_problem from "../shared/managed_configuration_problem.ts";

import * as message_dialog from "./message_dialog.ts";
import type {Organization} from "./organization_store.ts";

// Returns once the menu is closed.
export async function show_organization_menu(
    window: BrowserWindow,
    {
        organization,
        position,
        organization_count,
        x,
        y,
        are_notification_settings_available,
        open_notification_settings,
        disconnect,
        move_by,
    }: {
        organization: Organization;
        position: number;
        organization_count: number;
        x: number;
        y: number;
        are_notification_settings_available: boolean;
        open_notification_settings: () => void;
        disconnect: () => void;
        // Down the list, or up if this is negative.
        move_by: (step_count: number) => void;
    },
): Promise<void> {
    const menu = Menu.buildFromTemplate([
        {label: $t({defaultMessage: "Disconnect organization"}), click: disconnect},
        {
            label: $t({defaultMessage: "Notification settings"}),
            enabled: are_notification_settings_available,
            click: open_notification_settings,
        },
        {
            label: $t({defaultMessage: "Copy Zulip URL"}),
            click() {
                void clipboard.writeText(organization.url);
            },
        },
        {type: "separator"},
        {
            label: $t({defaultMessage: "Move up"}),
            enabled: position > 0,
            click() {
                move_by(-1);
            },
        },
        {
            label: $t({defaultMessage: "Move down"}),
            enabled: position < organization_count - 1,
            click() {
                move_by(1);
            },
        },
    ]);
    await new Promise<void>((resolve) => {
        menu.popup({window, x: Math.round(x), y: Math.round(y), callback: resolve});
    });
}

export async function confirm_disconnect(window: BrowserWindow, name: string): Promise<boolean> {
    const answer = await message_dialog.ask_user(
        async (options) => dialog.showMessageBox(window, options),
        {
            type: "warning",
            message: $t(
                {defaultMessage: "Disconnect {name}?"},
                {name: message_dialog.isolate_in_dialog(name)},
            ),
            detail: $t({
                defaultMessage:
                    "You'll be logged out on this computer, and any unsent drafts here will be lost. You can add it again later.",
            }),
            buttons: [$t({defaultMessage: "Disconnect"}), $t({defaultMessage: "Cancel"})],
            default_button: 1,
        },
    );
    return answer === 0;
}

// Nothing tells which organizations the administrator chose then.
export async function explain_damaged_managed_configuration(window: BrowserWindow): Promise<void> {
    await dialog.showMessageBox(window, {
        type: "warning",
        message: managed_configuration_problem.get_managed_configuration_problem_title(),
        detail: managed_configuration_problem.get_managed_configuration_problem_text(),
        buttons: [$t({defaultMessage: "OK"})],
    });
}

export async function explain_managed_organization(
    window: BrowserWindow,
    name: string,
): Promise<void> {
    await dialog.showMessageBox(window, {
        type: "info",
        message: $t(
            {defaultMessage: "{name} can't be disconnected."},
            {name: message_dialog.isolate_in_dialog(name)},
        ),
        detail: $t({
            defaultMessage: "Your administrator added it. Contact them to have it removed.",
        }),
        buttons: [$t({defaultMessage: "OK"})],
    });
}
