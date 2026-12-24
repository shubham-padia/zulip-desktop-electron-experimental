import {
    type BrowserWindow,
    type ContextMenuParams,
    Menu,
    type MenuItemConstructorOptions,
    type WebContents,
    clipboard,
} from "electron/main";

import {$t} from "../shared/i18n.ts";

import {get_email_address} from "./links.ts";
import {join_menu_groups} from "./menu_groups.ts";
import {escape_menu_label} from "./menu_label.ts";
import {add_to_dictionaries} from "./spelling.ts";

const MAX_LOOK_UP_LABEL_LENGTH = 30;

// Shows a menu when the user right-clicks in a page.  `get_page_position` says
// where the page is in the window.
export function show_context_menus(
    contents: WebContents,
    window: BrowserWindow,
    get_page_position: () => {x: number; y: number},
): void {
    contents.on("context-menu", (_event, params) => {
        const items = join_menu_groups([
            get_spelling_items(contents, params),
            get_look_up_items(contents, params),
            get_edit_items(contents, params),
            get_link_items(params),
            get_image_items(contents, params),
        ]);
        if (items.length === 0) {
            // Linux would show a menu that says "(empty)".
            return;
        }
        const menu = Menu.buildFromTemplate(items);
        const page_position = get_page_position();
        menu.popup({
            window,
            // macOS adds Writing Tools to the menu if it knows the frame.
            ...(params.frame !== null && {frame: params.frame}),
            sourceType: params.menuSourceType,
            // By default, the menu opens at the mouse, which can be somewhere
            // else when the user presses the menu key.
            ...(params.menuSourceType === "keyboard" && {
                x: Math.round(page_position.x + params.x),
                y: Math.round(page_position.y + params.y),
            }),
        });
    });
}

function get_spelling_items(
    contents: WebContents,
    {isEditable: is_editable, misspelledWord: word, dictionarySuggestions}: ContextMenuParams,
): MenuItemConstructorOptions[] {
    if (!is_editable || word === "") {
        return [];
    }
    const suggestions = dictionarySuggestions.map((suggestion) => ({
        label: escape_menu_label(suggestion),
        click() {
            contents.replaceMisspelling(suggestion);
        },
    }));
    const no_suggestions = {
        label: $t({defaultMessage: "No suggestions found"}),
        enabled: false,
    };
    return [
        ...(suggestions.length > 0 ? suggestions : [no_suggestions]),
        {
            label: $t({defaultMessage: "Add to dictionary"}),
            click() {
                add_to_dictionaries(word);
            },
        },
    ];
}

function get_look_up_items(
    contents: WebContents,
    {selectionText: selection}: ContextMenuParams,
): MenuItemConstructorOptions[] {
    if (process.platform !== "darwin" || selection.trim() === "") {
        return [];
    }
    const words = selection.trim();
    const text =
        words.length > MAX_LOOK_UP_LABEL_LENGTH
            ? `${words.slice(0, MAX_LOOK_UP_LABEL_LENGTH).toWellFormed()}…`
            : words;
    return [
        {
            label: escape_menu_label($t({defaultMessage: "Look up “{text}”"}, {text})),
            click() {
                contents.showDefinitionForSelection();
            },
        },
    ];
}

function get_edit_items(
    contents: WebContents,
    {isEditable: is_editable, editFlags: can, selectionText: selection}: ContextMenuParams,
): MenuItemConstructorOptions[] {
    const copy = {
        label: $t({defaultMessage: "Copy"}),
        accelerator: "CommandOrControl+C",
        enabled: can.canCopy,
        click() {
            contents.copy();
        },
    };
    if (!is_editable) {
        // An image can be copied too, but there is another item for that.
        return selection.trim() === "" ? [] : [copy];
    }
    return [
        {
            label: $t({defaultMessage: "Cut"}),
            accelerator: "CommandOrControl+X",
            enabled: can.canCut,
            click() {
                contents.cut();
            },
        },
        copy,
        {
            label: $t({defaultMessage: "Paste"}),
            accelerator: "CommandOrControl+V",
            enabled: can.canPaste,
            click() {
                contents.paste();
            },
        },
    ];
}

function get_link_items({linkURL: link}: ContextMenuParams): MenuItemConstructorOptions[] {
    if (link === "") {
        return [];
    }
    const email_address = get_email_address(link);
    if (email_address !== null) {
        return [
            {
                label: $t({defaultMessage: "Copy email address"}),
                click() {
                    void clipboard.writeText(email_address);
                },
            },
        ];
    }
    return [
        {
            label: $t({defaultMessage: "Copy link"}),
            click() {
                void clipboard.writeText(link);
            },
        },
    ];
}

function get_image_items(
    contents: WebContents,
    {mediaType: media_type, srcURL: image_url, x, y}: ContextMenuParams,
): MenuItemConstructorOptions[] {
    if (media_type !== "image") {
        return [];
    }
    return [
        {
            label: $t({defaultMessage: "Copy image"}),
            click() {
                contents.copyImageAt(x, y);
            },
        },
        {
            label: $t({defaultMessage: "Copy image link"}),
            click() {
                void clipboard.writeText(image_url);
            },
        },
    ];
}
