import {once} from "node:events";

import type {MessageBoxOptions, MessageBoxReturnValue} from "electron/main";

import {isolate, remove_isolation} from "../shared/i18n.ts";

import type {ShowDialog} from "./update_messages.ts";

// This part of Electron has a fake in the tests.
type MessageBoxes<Window> = {
    showMessageBox: ((
        window: Window,
        options: MessageBoxOptions,
    ) => Promise<MessageBoxReturnValue>) &
        ((options: MessageBoxOptions) => Promise<MessageBoxReturnValue>);
};

type Question = Omit<MessageBoxOptions, "buttons" | "cancelId" | "defaultId" | "noLink"> & {
    // The last one refuses, and Escape does the same.
    buttons: string[];
    default_button: number;
};

// Use this instead of isolate() for a name in a dialog.  The dialogs of Windows draw
// the invisible characters around it as boxes.
export function isolate_in_dialog(name: string, platform = process.platform): string {
    return platform === "win32" ? remove_isolation(name) : isolate(name);
}

// Shows a dialog and returns the position of the button that the user pressed.
export async function ask_user(
    show: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>,
    {buttons, default_button, ...question}: Question,
    platform = process.platform,
): Promise<number> {
    const last = buttons.length - 1;
    // On Linux, the button that refuses comes first.  Electron moves the
    // buttons only on macOS.
    const is_reversed = platform === "linux";
    const place = (index: number): number => (is_reversed ? last - index : index);
    const {response} = await show({
        ...question,
        buttons: is_reversed ? buttons.toReversed() : buttons,
        defaultId: place(default_button),
        cancelId: place(last),
        // Otherwise, Windows draws some buttons as large links.
        noLink: true,
    });
    return place(response);
}

// Makes a function that shows a dialog on the window.
export function make_message_dialog<Window extends {isVisible: () => boolean}>(
    window: Window,
    dialog: MessageBoxes<Window>,
    platform = process.platform,
): ShowDialog {
    return async ({message, detail, buttons, is_expected}) =>
        ask_user(
            // People can use the menu on macOS while the window is closed.
            async (options) =>
                window.isVisible()
                    ? dialog.showMessageBox(window, options)
                    : dialog.showMessageBox(options),
            {
                message,
                detail,
                buttons,
                default_button: is_expected ? 0 : buttons.length - 1,
            },
            platform,
        );
}

// Resolves when the user looks at the window.
export async function wait_for_focus(
    window: NodeJS.EventEmitter & {isFocused: () => boolean},
): Promise<void> {
    if (!window.isFocused()) {
        await once(window, "focus");
    }
}
