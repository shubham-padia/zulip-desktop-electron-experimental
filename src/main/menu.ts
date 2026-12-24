import {isDeepStrictEqual} from "node:util";

import {
    type BrowserWindow,
    Menu,
    type MenuItemConstructorOptions,
    type WebContents,
    app,
    clipboard,
} from "electron/main";

import {$t} from "../shared/i18n.ts";
import {MAX_NUMBERED_SHORTCUTS} from "../shared/limits.ts";
import type {WebAppCommand} from "../shared/organization_ipc.ts";

import type {ChangeSaver} from "./change_saver.ts";
import {open_in_browser} from "./external_browser.ts";
import {join_menu_groups} from "./menu_groups.ts";
import {escape_menu_label} from "./menu_label.ts";
import type {OrganizationPages} from "./organization_pages.ts";
import type {OrganizationStore} from "./organization_store.ts";
import * as page_zoom from "./page_zoom.ts";
import type {SettingsStore} from "./settings_store.ts";
import * as shell_ipc from "./shell_ipc.ts";
import type {UpdateMessages} from "./update_messages.ts";
import * as window_visibility from "./window_visibility.ts";

type MenuContext = {
    window: BrowserWindow;
    organizations: OrganizationStore;
    pages: OrganizationPages;
    settings: SettingsStore;
    changes: ChangeSaver;
    save_logs: () => void;
    // Undefined if this copy of the app does not know where its updates come
    // from.
    update_messages: UpdateMessages | undefined;
};

export function show_application_menu(context: MenuContext): void {
    const {window, organizations, pages, settings, changes} = context;
    let shown_state: unknown;

    function update(): void {
        const state = [
            organizations.organizations.map((organization) => [
                organization.organization_id,
                pages.display_name(organization),
            ]),
            organizations.active_organization?.organization_id,
            pages.open_page !== undefined,
            pages.page_in_window !== undefined,
            settings.current,
        ];
        // Pages change with each new message, and replacing the menu would
        // close it while the user is looking at it.
        if (!isDeepStrictEqual(state, shown_state)) {
            shown_state = state;
            Menu.setApplicationMenu(Menu.buildFromTemplate(build_menu_template(context)));
        }
    }

    function update_menu_bar(): void {
        const {auto_hide_menu_bar: is_hidden} = settings.current;
        // Alt shows a hidden menu bar.
        window.setAutoHideMenuBar(is_hidden);
        window.setMenuBarVisibility(!is_hidden && !window.isFullScreen());
    }

    update();
    update_menu_bar();
    organizations.on("change", update);
    pages.on("change", update);
    changes.on("change", () => {
        // A click changes the checkbox, even if the setting could not be saved.
        shown_state = undefined;
        update();
    });
    settings.on("change", () => {
        update();
        update_menu_bar();
    });
    window.on("leave-full-screen", () => {
        // After this event, Electron makes the menu bar what it was before, but
        // the setting may have changed since then.
        setImmediate(() => {
            if (!window.isDestroyed()) {
                update_menu_bar();
            }
        });
    });
}

function build_menu_template(context: MenuContext): MenuItemConstructorOptions[] {
    const is_macos = process.platform === "darwin";
    return [
        {
            label: is_macos ? "Zulip" : $t({defaultMessage: "File"}),
            submenu: join_menu_groups([
                get_app_items(context),
                get_organization_items(context),
                is_macos ? get_macos_items() : [],
                [
                    ...get_window_items(),
                    {
                        label: $t({defaultMessage: "Quit"}),
                        role: "quit",
                        accelerator: "CommandOrControl+Q",
                    },
                ],
            ]),
        },
        {label: $t({defaultMessage: "Edit"}), submenu: get_edit_items()},
        {
            label: $t({defaultMessage: "View"}),
            submenu: join_menu_groups([
                get_reload_items(context),
                [
                    {label: $t({defaultMessage: "Toggle full screen"}), role: "togglefullscreen"},
                    ...get_zoom_items(context),
                ],
                get_appearance_items(context),
            ]),
        },
        {label: $t({defaultMessage: "History"}), submenu: get_history_items(context)},
        {
            label: $t({defaultMessage: "Window"}),
            role: "window",
            submenu: join_menu_groups([
                get_window_items(),
                get_organization_list_items(context),
                get_next_organization_items(context),
            ]),
        },
        {label: $t({defaultMessage: "Tools"}), submenu: get_tools_items(context)},
        {
            label: $t({defaultMessage: "Help"}),
            role: "help",
            submenu: get_help_items(),
        },
    ];
}

function get_app_items(context: MenuContext): MenuItemConstructorOptions[] {
    const {window} = context;
    return [
        {
            label: $t({defaultMessage: "Add organization"}),
            accelerator: "CommandOrControl+Shift+N",
            click() {
                window_visibility.show_window(window);
                shell_ipc.send_shell_command(window.webContents, "add_organization");
            },
        },
        {
            label: $t({defaultMessage: "Do not disturb"}),
            accelerator: "CommandOrControl+Shift+M",
            ...build_setting_checkbox(context, "do_not_disturb"),
        },
        {
            label: $t({defaultMessage: "App settings"}),
            accelerator: "CommandOrControl+,",
            click() {
                window_visibility.show_window(window);
                shell_ipc.send_shell_command(window.webContents, "open_settings");
            },
        },
        {
            ...build_web_app_item(
                context,
                $t({defaultMessage: "Keyboard shortcuts"}),
                "show-keyboard-shortcuts",
            ),
            accelerator: "CommandOrControl+Shift+K",
        },
    ];
}

function get_organization_items(context: MenuContext): MenuItemConstructorOptions[] {
    return [
        {
            label: $t({defaultMessage: "Copy Zulip URL"}),
            accelerator: "CommandOrControl+Shift+C",
            // This also works, and helps, when the page cannot load.
            enabled: context.pages.page_in_window !== undefined,
            click() {
                const organization = context.organizations.active_organization;
                if (organization !== undefined) {
                    void clipboard.writeText(organization.url);
                }
            },
        },
        build_web_app_item(context, $t({defaultMessage: "Log out of organization"}), "logout"),
    ];
}

function build_web_app_item(
    {window, pages}: MenuContext,
    label: string,
    command: WebAppCommand,
): MenuItemConstructorOptions {
    return {
        label,
        enabled: pages.open_page !== undefined,
        click() {
            window_visibility.show_window(window);
            shell_ipc.send_shell_command(window.webContents, "show_organization");
            pages.open_page?.send_command(command);
        },
    };
}

function get_window_items(): MenuItemConstructorOptions[] {
    return [
        {label: $t({defaultMessage: "Minimize"}), role: "minimize"},
        {label: $t({defaultMessage: "Close"}), role: "close"},
    ];
}

function get_macos_items(): MenuItemConstructorOptions[] {
    return join_menu_groups([
        [{label: $t({defaultMessage: "Services"}), role: "services"}],
        [
            {label: $t({defaultMessage: "Hide"}), role: "hide"},
            {label: $t({defaultMessage: "Hide others"}), role: "hideOthers"},
            {label: $t({defaultMessage: "Unhide"}), role: "unhide"},
        ],
    ]);
}

function get_edit_items(): MenuItemConstructorOptions[] {
    return join_menu_groups([
        [
            {label: $t({defaultMessage: "Undo"}), role: "undo"},
            {label: $t({defaultMessage: "Redo"}), role: "redo"},
        ],
        [
            {label: $t({defaultMessage: "Cut"}), role: "cut"},
            {label: $t({defaultMessage: "Copy"}), role: "copy"},
            {label: $t({defaultMessage: "Paste"}), role: "paste"},
            {label: $t({defaultMessage: "Paste and match style"}), role: "pasteAndMatchStyle"},
            {label: $t({defaultMessage: "Select all"}), role: "selectAll"},
        ],
    ]);
}

function get_reload_items(context: MenuContext): MenuItemConstructorOptions[] {
    const {window, pages} = context;
    function reload_everything(): void {
        window.webContents.reloadIgnoringCache();
        pages.reload_all_without_cache();
    }
    return [
        {
            label: $t({defaultMessage: "Reload"}),
            accelerator: "CommandOrControl+R",
            enabled: pages.page_in_window !== undefined,
            click() {
                pages.page_in_window?.reload();
            },
        },
        ...add_extra_shortcuts(
            {
                label: $t({defaultMessage: "Hard reload"}),
                accelerator: "CommandOrControl+Shift+R",
                click: reload_everything,
            },
            ["F5"],
        ),
    ];
}

function get_zoom_items(context: MenuContext): MenuItemConstructorOptions[] {
    function zoom_item(
        label: string,
        accelerator: string,
        zoom: (contents: WebContents) => void,
    ): MenuItemConstructorOptions {
        return {
            label,
            accelerator,
            enabled: context.pages.open_page !== undefined,
            click() {
                const {open_page} = context.pages;
                if (open_page !== undefined) {
                    zoom(open_page.view.webContents);
                }
            },
        };
    }
    return [
        ...add_extra_shortcuts(
            zoom_item($t({defaultMessage: "Zoom in"}), "CommandOrControl+=", page_zoom.zoom_in),
            ["CommandOrControl+Plus", "CommandOrControl+numadd"],
        ),
        ...add_extra_shortcuts(
            zoom_item($t({defaultMessage: "Zoom out"}), "CommandOrControl+-", page_zoom.zoom_out),
            ["CommandOrControl+numsub"],
        ),
        ...add_extra_shortcuts(
            zoom_item(
                $t({defaultMessage: "Actual size"}),
                "CommandOrControl+0",
                page_zoom.reset_zoom,
            ),
            ["CommandOrControl+num0"],
        ),
    ];
}

function get_appearance_items(context: MenuContext): MenuItemConstructorOptions[] {
    return [
        {
            label: $t({defaultMessage: "Show tray icon"}),
            ...build_setting_checkbox(context, "show_tray_icon"),
        },
        {
            label: $t({defaultMessage: "Show organization list"}),
            accelerator: "CommandOrControl+Shift+S",
            ...build_setting_checkbox(context, "show_organization_list"),
        },
        {
            // The Tab key never leaves the page of an organization.  The web
            // app does not use this key, and browsers use it for the same.  Nobody
            // sees the label, but Electron asks for one.
            label: "F6",
            accelerator: "F6",
            visible: false,
            click() {
                shell_ipc.send_shell_command(context.window.webContents, "switch_area");
            },
        },
        ...(process.platform === "darwin"
            ? []
            : [
                  {
                      label: $t({defaultMessage: "Auto hide menu bar"}),
                      ...build_setting_checkbox(context, "auto_hide_menu_bar"),
                  },
              ]),
    ];
}

function get_tools_items(context: MenuContext): MenuItemConstructorOptions[] {
    return join_menu_groups([
        [
            {
                label: $t({defaultMessage: "Check for updates"}),
                enabled: context.update_messages !== undefined,
                click() {
                    window_visibility.show_window(context.window);
                    void context.update_messages?.check();
                },
            },
            {
                label: $t({defaultMessage: "Release notes"}),
                click() {
                    void open_in_browser(
                        `https://github.com/zulip/zulip-desktop/releases/tag/v${app.getVersion()}`,
                    );
                },
            },
        ],
        [
            {
                label: $t({defaultMessage: "Download app logs"}),
                click() {
                    context.save_logs();
                },
            },
        ],
        get_developer_items(context),
    ]);
}

function get_developer_items({window, pages}: MenuContext): MenuItemConstructorOptions[] {
    const is_macos = process.platform === "darwin";
    return [
        {
            label: $t({defaultMessage: "Toggle DevTools for Zulip app"}),
            accelerator: is_macos ? "Alt+Command+I" : "Ctrl+Shift+I",
            click() {
                toggle_developer_tools(window.webContents);
            },
        },
        {
            label: $t({defaultMessage: "Toggle DevTools for active tab"}),
            accelerator: is_macos ? "Alt+Command+U" : "Ctrl+Shift+U",
            enabled: pages.page_in_window !== undefined,
            click() {
                const {page_in_window} = pages;
                if (page_in_window !== undefined) {
                    toggle_developer_tools(page_in_window.view.webContents);
                }
            },
        },
    ];
}

function toggle_developer_tools(contents: WebContents): void {
    if (contents.isDevToolsOpened()) {
        contents.closeDevTools();
    } else {
        contents.openDevTools({mode: "undocked"});
    }
}

function get_history_items({pages}: MenuContext): MenuItemConstructorOptions[] {
    const modifier = process.platform === "darwin" ? "Command" : "Alt";
    const enabled = pages.open_page !== undefined;
    return [
        {
            label: $t({defaultMessage: "Back"}),
            accelerator: `${modifier}+Left`,
            enabled,
            click() {
                pages.open_page?.go_back();
            },
        },
        {
            label: $t({defaultMessage: "Forward"}),
            accelerator: `${modifier}+Right`,
            enabled,
            click() {
                pages.open_page?.go_forward();
            },
        },
    ];
}

function get_organization_list_items(context: MenuContext): MenuItemConstructorOptions[] {
    const {organizations, active_organization} = context.organizations;
    const shown_organization =
        context.pages.page_in_window === undefined ? undefined : active_organization;
    return organizations.map((organization, index) => ({
        label: escape_menu_label(context.pages.display_name(organization)),
        type: "checkbox",
        checked: organization === shown_organization,
        ...(index < MAX_NUMBERED_SHORTCUTS && {accelerator: `CommandOrControl+${index + 1}`}),
        click(item) {
            // A click changes the check mark, also if the menu stays as it is.
            item.checked = organization === shown_organization;
            show_organization(context, organization.organization_id);
        },
    }));
}

function get_next_organization_items(context: MenuContext): MenuItemConstructorOptions[] {
    const {organizations} = context.organizations;
    function show_neighbor(distance: 1 | -1): void {
        const {organizations: list, active_organization} = context.organizations;
        const index = list.findIndex((organization) => organization === active_organization);
        const neighbor = list[(index + distance + list.length) % list.length];
        if (neighbor !== undefined) {
            show_organization(context, neighbor.organization_id);
        }
    }
    const enabled = organizations.length > 1;
    return [
        {
            label: $t({defaultMessage: "Switch to next organization"}),
            accelerator: "Ctrl+Tab",
            enabled,
            click() {
                show_neighbor(1);
            },
        },
        {
            label: $t({defaultMessage: "Switch to previous organization"}),
            accelerator: "Ctrl+Shift+Tab",
            enabled,
            click() {
                show_neighbor(-1);
            },
        },
    ];
}

function show_organization(
    {window, organizations, pages}: MenuContext,
    organization_id: string,
): void {
    organizations.set_active(organization_id);
    window_visibility.show_window(window);
    shell_ipc.send_shell_command(window.webContents, "show_organization");
    // It can be the one that is already open, while the rail has the keyboard.
    pages.focus_active_page();
}

function get_help_items(): MenuItemConstructorOptions[] {
    return [
        {label: `Zulip Desktop v${app.getVersion()}`, enabled: false},
        {label: $t({defaultMessage: "About Zulip"}), role: "about"},
        {
            label: $t({defaultMessage: "Help center"}),
            click() {
                void open_in_browser("https://zulip.com/help/");
            },
        },
        {
            label: $t({defaultMessage: "Report an issue"}),
            click() {
                void open_in_browser("https://zulip.com/help/contact-support");
            },
        },
    ];
}

type BooleanSetting =
    "auto_hide_menu_bar" | "do_not_disturb" | "show_organization_list" | "show_tray_icon";

function build_setting_checkbox(
    {settings, changes}: MenuContext,
    name: BooleanSetting,
): MenuItemConstructorOptions {
    return {
        type: "checkbox",
        checked: settings.current[name],
        enabled: !settings.locked_names.includes(name),
        click() {
            // "Try again" must not turn this around.
            const value = !settings.current[name];
            changes.save(() => {
                settings.update({[name]: value});
            });
        },
    };
}

// A menu item can only have one shortcut, so others need hidden copies of it.
function add_extra_shortcuts(
    item: MenuItemConstructorOptions,
    accelerators: readonly string[],
): MenuItemConstructorOptions[] {
    return [item, ...accelerators.map((accelerator) => ({...item, accelerator, visible: false}))];
}
