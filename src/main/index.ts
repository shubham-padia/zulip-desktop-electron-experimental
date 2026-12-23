import path from "node:path";

import {shell as file_manager} from "electron/common";
import {type BrowserWindow, app, dialog, net, powerMonitor, screen, session} from "electron/main";

import {$t, isolate} from "../shared/i18n.ts";
import type {SaveFailure} from "../shared/save_failure.ts";
import type {ShellState} from "../shared/shell_ipc.ts";

import {describe_account} from "./account_names.ts";
import {OrganizationFinder} from "./add_organization.ts";
import {show_unread_badge} from "./badge.ts";
import {ChangeSaver} from "./change_saver.ts";
import {choose_custom_css, choose_download_directory} from "./choose_path.ts";
import {check_chosen_files} from "./chosen_files.ts";
import {show_context_menus} from "./context_menu.ts";
import {handle_missing_css} from "./custom_css.ts";
import {handle_downloads} from "./downloads.ts";
import {flash_taskbar} from "./flash_taskbar.ts";
import {check_folder} from "./folder_test.ts";
import {JsonFile} from "./json_file.ts";
import {AppLanguage} from "./language.ts";
import {log_shell_problems, write_log_file} from "./log_file.ts";
import {managed_configuration_path, read_managed_configuration} from "./managed_configuration.ts";
import {ManagedOrganizations} from "./managed_organizations.ts";
import {show_application_menu} from "./menu.ts";
import {wait_for_focus} from "./message_dialog.ts";
import {OrganizationIcons} from "./organization_icons.ts";
import {
    confirm_disconnect,
    explain_damaged_managed_configuration,
    explain_managed_organization,
    show_organization_menu,
} from "./organization_menu.ts";
import {OrganizationPages} from "./organization_pages.ts";
import {OrganizationStore} from "./organization_store.ts";
import {ProxySwitch, find_unusable_field} from "./proxy.ts";
import {delete_removed_data} from "./removed_data.ts";
import {confirm_reset, reset_app, restart_this_app} from "./reset_app.ts";
import {is_other_copy_running} from "./running_copy.ts";
import {save_and_show_logs, save_logs} from "./save_logs.ts";
import {secure_fetch} from "./secure_fetch.ts";
import {type Fetch, UNKNOWN_VERSION, parse_invitation} from "./server_settings.ts";
import {SettingsStore} from "./settings_store.ts";
import {
    handle_shell_requests,
    send_organization_moved,
    send_shell_command,
    send_shell_state,
} from "./shell_ipc.ts";
import {icon_address, register_shell_scheme, serve_shell} from "./shell_protocol.ts";
import {create_shell_window} from "./shell_window.ts";
import {show_when_loaded} from "./show_when_loaded.ts";
import {check_spelling, list_spelling_languages} from "./spelling.ts";
import {start_at_login} from "./start_at_login.ts";
import {show_tray_icon} from "./tray.ts";
import {UnreadTotal} from "./unread_total.ts";
import {type Updater, make_update_request_handlers} from "./updater.ts";
import {start_updates} from "./updates.ts";
import {reset_user_data_if_requested} from "./user_data_reset.ts";
import {remember_window_state} from "./window_state.ts";
import {HIDDEN_SWITCH, starts_with_window} from "./window_switches.ts";
import {handle_closing, show_window} from "./window_visibility.ts";
import {
    find_zulip_desktop_directory,
    import_organizations,
    import_settings,
    import_window_state,
    record_import_report,
} from "./zulip_desktop_import.ts";

// The installer puts the same ID on the shortcut, and Windows uses it to match
// the app to its notifications and taskbar button.  This is "appId" in
// electron-builder.yml.
const WINDOWS_APP_ID = "org.zulip.zulip-electron";

const MANAGED_CONFIGURATION_SWITCH = "managed-configuration";

// zulip-desktop keeps its files in a folder named "config", which must stay as
// it is for people who go back to it.
function state_directory(): string {
    return path.join(app.getPath("userData"), "state");
}

function logs_directory(): string {
    return path.join(state_directory(), "logs");
}

// The user may be giving the computer to someone else.
function report_incomplete_reset(errors: unknown[]): void {
    if (errors.length === 0) {
        return;
    }
    console.error("Could not delete everything during a reset.", errors);
    if (!app.commandLine.hasSwitch(HIDDEN_SWITCH)) {
        dialog.showErrorBox(
            $t({defaultMessage: "Zulip could not delete everything"}),
            $t(
                {
                    defaultMessage:
                        "Some logins may still be on this computer. To remove them, quit Zulip and delete this folder: {folder}",
                },
                {folder: isolate(app.getPath("userData"))},
            ),
        );
    }
}

// The answer decides which address the app adds.
const fetch_from_server: Fetch = async (url, options) =>
    secure_fetch((request_options) => net.request(request_options), url, options);

async function run_app(): Promise<void> {
    register_shell_scheme();
    // Zulip servers look for this name and version.  They refuse old versions,
    // and use a login page that works with the desktop app.
    app.userAgentFallback = `ZulipElectron/${app.getVersion()} ${app.userAgentFallback}`;
    if (app.isPackaged) {
        app.setAppUserModelId(WINDOWS_APP_ID);
    }
    await app.whenReady();

    const managed_configuration = read_managed_configuration(find_managed_configuration());
    const zulip_desktop_directory = find_zulip_desktop_directory(app.getPath("userData"));
    const settings_file = new JsonFile(path.join(state_directory(), "settings.json"));
    const settings_import = import_settings(zulip_desktop_directory, settings_file);
    const settings = new SettingsStore(
        settings_file,
        managed_configuration.settings,
        settings_import.unsaved_settings,
    );

    const app_language = new AppLanguage(settings);
    const proxy_switch = new ProxySwitch(settings);
    handle_downloads(
        settings,
        (contents) => pages.find_by_contents(contents),
        () => {
            send_shell_command(window.webContents, "play_download_sound");
        },
    );
    check_spelling(settings);
    const icons_directory = path.join(app.getPath("userData"), "organization-icons");
    serve_shell({
        bundle_directory: path.join(import.meta.dirname, "../shell"),
        icons_directory,
    });
    const window = create_shell_window(settings);
    log_shell_problems(window.webContents);
    const window_file = new JsonFile(path.join(state_directory(), "window.json"));
    import_window_state(zulip_desktop_directory, window_file, window.getBounds());
    remember_window_state(
        window,
        window_file,
        (point) => screen.getDisplayNearestPoint(point).workArea,
        () => pages.is_any_full_screen,
    );
    show_context_menus(window.webContents, window, () => ({x: 0, y: 0}));
    const organizations_file = new JsonFile(path.join(state_directory(), "organizations.json"));
    const import_file = new JsonFile(path.join(state_directory(), "import.json"));
    const is_something_missing = import_organizations({
        zulip_desktop_directory,
        organizations_file,
        import_file,
    });
    const organizations = new OrganizationStore(organizations_file);
    const settings_damage = settings_file.damage;
    show_start_problems(window, [
        ...(managed_configuration.is_damaged ? [managed_configuration_problem] : []),
        ...(settings_damage === "none"
            ? []
            : [
                  () => {
                      replace_damaged_file(() => {
                          settings.update({});
                      });
                      return damaged_settings_problem(settings_damage, state_directory());
                  },
              ]),
        ...(settings_import.is_damaged
            ? [
                  () => {
                      replace_damaged_file(() => {
                          settings.update({});
                      });
                      return damaged_settings_problem("lost", zulip_desktop_directory);
                  },
              ]
            : []),
        ...(organizations.is_incomplete
            ? [
                  () => {
                      replace_damaged_file(() => {
                          organizations.forget_unreadable();
                      });
                      return lost_list_problem(state_directory());
                  },
              ]
            : []),
        ...(is_something_missing
            ? [
                  () => {
                      record_import_report(import_file);
                      return import_problem(zulip_desktop_directory);
                  },
              ]
            : []),
    ]);
    const icons = new OrganizationIcons({
        directory: icons_directory,
        organizations,
        fetch: async (url, options) => net.fetch(url, options),
    });
    const pages = new OrganizationPages(window, organizations, settings);
    handle_closing(window, pages, settings);
    // A shell that loads again takes the focus from the page.
    window.webContents.on("dom-ready", () => {
        pages.focus_active_page();
    });
    app.on("will-quit", () => {
        organizations.save_users();
    });
    // When the user logs out of Windows or shuts it down, Electron sends no other
    // event, and ends the app right after this one.
    window.on("session-end", () => {
        organizations.save_users();
        pages.save_drafts_now();
    });
    delete_removed_data({
        organizations,
        get_session: (partition) => session.fromPartition(partition),
        report_failure() {
            void report_undeleted_data(window);
        },
    });
    handle_missing_css(pages, settings, window, async (options) =>
        dialog.showMessageBox(window, options),
    );
    pages.on("notification_clicked", () => {
        show_window(window);
    });
    const unread_total = new UnreadTotal(pages);
    show_unread_badge(window, unread_total, settings);
    flash_taskbar(window, pages, settings);
    show_tray_icon(window, unread_total, settings);
    const changes = new ChangeSaver();
    const updates = start_updates({window, pages, settings, state_directory: state_directory()});
    show_application_menu({
        window,
        organizations,
        pages,
        settings,
        changes,
        save_logs() {
            save_and_show_logs(logs_directory(), settings);
        },
        update_messages: updates?.messages,
    });
    proxy_switch.on("change", () => {
        pages.reload_all();
    });
    start_at_login(settings);
    pages.on("recovered", ({icon_url}) => {
        icons.retry(icon_url);
    });
    powerMonitor.on("resume", () => {
        pages.retry_failed_connections();
    });
    const managed_organizations = new ManagedOrganizations(
        fetch_from_server,
        organizations,
        managed_configuration.organization_addresses,
    );
    void managed_organizations.add_missing();
    connect_shell({
        window,
        settings,
        organizations,
        managed_organizations,
        icons,
        pages,
        updater: updates?.updater,
        is_managed_configuration_damaged: managed_configuration.is_damaged,
        changes,
        unread_total,
        app_language,
    });
    if (starts_with_window((name) => app.commandLine.hasSwitch(name), settings.current)) {
        show_when_loaded(window);
    }
    app.on("second-instance", (_event, command_line) => {
        if (!command_line.includes(`--${HIDDEN_SWITCH}`)) {
            show_window(window);
        }
    });
    // macOS sends this when the user clicks the Dock icon.
    app.on("activate", () => {
        show_window(window);
    });
    app.on("window-all-closed", () => {
        app.quit();
    });
}

// Servers older than Zulip Server 4.0 do not work well with this app.
const MINIMUM_FEATURE_LEVEL = 65;

function find_managed_configuration(): string {
    // Only a build from source may use another file, for example in a test.
    const chosen_path = app.commandLine.getSwitchValue(MANAGED_CONFIGURATION_SWITCH);
    return !app.isPackaged && chosen_path !== ""
        ? chosen_path
        : managed_configuration_path(process.platform);
}

// The user may not be there when a login from an earlier run cannot be deleted.
async function report_undeleted_data(window: BrowserWindow): Promise<void> {
    await wait_for_focus(window);
    await dialog.showMessageBox(window, {
        type: "warning",
        message: $t({defaultMessage: "Zulip could not delete everything"}),
        detail: $t({
            defaultMessage:
                "Some logins may still be on this computer. Zulip will try again the next time it starts.",
        }),
    });
}

type StartProblem = {message: string; detail: string};

// Tells the user about these one after the other, when the window opens.  Each
// function runs just before its dialog appears.
function show_start_problems(window: BrowserWindow, problems: (() => StartProblem)[]): void {
    window.once("show", () => {
        void (async () => {
            for (const problem of problems) {
                await dialog.showMessageBox(window, {type: "warning", ...problem()});
            }
        })();
    });
}

function managed_configuration_problem(): StartProblem {
    return {
        message: $t({defaultMessage: "Error loading global_config"}),
        detail: $t({
            defaultMessage:
                "We encountered an error while reading global_config.json, please make sure the file contains valid JSON and valid values. Zulip won't connect to any server until this is fixed.",
        }),
    };
}

// Otherwise, each start would tell the user about it again.
function replace_damaged_file(save: () => void): void {
    try {
        save();
    } catch (error) {
        console.error("Could not replace a damaged file.", error);
    }
}

function damaged_settings_problem(damage: "restored" | "lost", directory: string): StartProblem {
    if (damage === "restored") {
        // Somebody may have changed the file by hand since the app saved it.
        return {
            message: $t({defaultMessage: "Check your settings"}),
            detail: $t(
                {
                    defaultMessage:
                        "Your settings are damaged, so Zulip uses the last ones that it saved. Check them, above all the proxy. The damaged settings are still in {directory}.",
                },
                {directory: isolate(directory)},
            ),
        };
    }
    return {
        message: $t({defaultMessage: "Some of your settings are lost"}),
        detail: $t(
            {
                defaultMessage:
                    "Your settings are damaged, so Zulip uses the default for those that it can't read. Check them, above all the proxy. The damaged settings are still in {directory}.",
            },
            {directory: isolate(directory)},
        ),
    };
}

function lost_list_problem(directory: string): StartProblem {
    return {
        message: $t({defaultMessage: "Some of your organizations are missing"}),
        detail: $t(
            {
                defaultMessage:
                    "The list of your organizations is damaged. You may have to add your previous organizations again. The damaged list is still in {directory}.",
            },
            {directory: isolate(directory)},
        ),
    };
}

function import_problem(zulip_desktop_directory: string): StartProblem {
    return {
        message: $t({defaultMessage: "Some of your organizations are missing"}),
        detail: $t(
            {
                defaultMessage:
                    "Zulip could not import everything from its previous version. You can add the missing organizations again. The old list is still in {directory}.",
            },
            {directory: isolate(zulip_desktop_directory)},
        ),
    };
}

function connect_shell({
    window,
    settings,
    changes,
    organizations,
    managed_organizations,
    icons,
    pages,
    unread_total,
    app_language,
    updater,
    is_managed_configuration_damaged,
}: {
    window: BrowserWindow;
    settings: SettingsStore;
    changes: ChangeSaver;
    organizations: OrganizationStore;
    managed_organizations: ManagedOrganizations;
    icons: OrganizationIcons;
    pages: OrganizationPages;
    unread_total: UnreadTotal;
    app_language: AppLanguage;
    updater: Updater | undefined;
    is_managed_configuration_damaged: boolean;
}): void {
    const shell = window.webContents;
    const finder = new OrganizationFinder({
        organizations,
        icons,
        fetch: fetch_from_server,
        last_used: (organization_ids) => pages.last_used(organization_ids),
    });
    let saved_logs_path: string | null = null;

    function get_state(): ShellState {
        return {
            organizations: organizations.organizations.map((organization) => {
                const {organization_id, url, icon_url, server_version, feature_level} =
                    organization;
                const icon_name = icons.file_name(icon_url);
                const page = pages.get(organization_id);
                return {
                    organization_id,
                    name: pages.display_name(organization),
                    is_named_as_logged_out: pages.is_named_as_logged_out(organization),
                    url,
                    account: describe_account(organization, organizations.organizations),
                    icon_url: icon_name && icon_address(icon_name),
                    outdated_version:
                        feature_level < MINIMUM_FEATURE_LEVEL && server_version !== UNKNOWN_VERSION
                            ? server_version
                            : null,
                    connection: page?.connection ?? {status: "loading"},
                    next_try_at: page?.next_try_at ?? null,
                    unread_count: page?.unread_count ?? 0,
                    is_loading: page?.is_loading ?? false,
                    is_logged_out: page?.is_logged_out ?? false,
                    can_go_back: page?.can_go_back ?? false,
                    can_disconnect: managed_organizations.can_disconnect(organization),
                };
            }),
            active_organization_id: organizations.active_organization?.organization_id ?? null,
            wanted_unread_image: unread_total.wanted_image,
            locale: app_language.translation.locale,
            settings: settings.current,
            locked_settings: settings.locked_names,
            is_proxy_left_to_user: settings.is_proxy_left_to_user,
            is_managed_configuration_damaged,
            // A damaged file is no mistake in one of these fields.
            unusable_proxy_field:
                settings.current.proxy_mode === "manual" && !is_managed_configuration_damaged
                    ? find_unusable_field(settings.current)
                    : null,
            is_full_screen: window.isFullScreen(),
            is_page_full_screen: pages.active_page?.is_full_screen ?? false,
            save_failure: changes.failure,
            app_version: app.getVersion(),
            update: updater?.status ?? {status: "unavailable"},
            updated_by_package_manager: updater?.updated_by_package_manager ?? false,
        };
    }

    function send_state(): void {
        // The answer of a server can arrive while the app quits.
        if (!window.isDestroyed()) {
            send_shell_state(shell, get_state());
        }
    }

    function move_organization(organization_id: string, step_count: number): void {
        // Saving nothing says nothing about the disk, so an older problem stays.
        if (organizations.can_move_by(organization_id, step_count)) {
            changes.save(() => {
                organizations.move_by(organization_id, step_count);
                send_organization_moved(shell, organization_id);
            });
        }
    }

    // Takes the address that the user typed, which can be an invitation.
    function finish_adding(failure: SaveFailure | null, address: string): SaveFailure | null {
        if (failure !== null) {
            return failure;
        }
        // Saving works again, so an older problem is over.
        changes.dismiss();
        const {active_page} = pages;
        if (active_page === undefined) {
            return null;
        }
        const invitation = parse_invitation(address, active_page.url);
        if (invitation !== undefined) {
            active_page.open_view(invitation);
        }
        return null;
    }

    async function disconnect_organization(organization_id: string): Promise<void> {
        const organization = organizations.get(organization_id);
        if (organization === undefined) {
            return;
        }
        const name = pages.display_name(organization);
        if (is_managed_configuration_damaged) {
            await explain_damaged_managed_configuration(window);
        } else if (!managed_organizations.can_disconnect(organization)) {
            await explain_managed_organization(window, name);
        } else if (await confirm_disconnect(window, name)) {
            changes.save(() => {
                organizations.remove(organization_id);
            });
        }
    }

    async function ask_and_reset(): Promise<void> {
        const is_managed =
            settings.locked_names.length > 0 ||
            organizations.organizations.some((organization) =>
                managed_organizations.is_managed(organization),
            );
        if (await confirm_reset(window, {is_managed})) {
            changes.save(
                () => {
                    reset_app(settings, updater);
                },
                () => {
                    void ask_and_reset();
                },
            );
        }
    }

    handle_shell_requests(shell, {
        get_state,
        get_translation: () => app_language.translation,
        get_languages: () => app_language.languages,
        get_spelling_languages: () => list_spelling_languages(settings, shell.session),
        find_organization: async (params) => finder.find(params),
        add_organization: ({url, address}) => finish_adding(finder.add({url}), address),
        open_invitation({address}) {
            const invited = organizations.organizations.flatMap(({organization_id, url}) => {
                const invitation = parse_invitation(address, url);
                const page = pages.get(organization_id);
                return invitation !== undefined && page?.is_replaceable === true
                    ? {organization_id, invitation, page}
                    : [];
            });
            // The link in an email belongs to the page that waits for it.
            const target = invited.find(({page}) => page.is_waiting_for_email) ?? invited[0];
            if (target === undefined) {
                return false;
            }
            organizations.set_active(target.organization_id);
            target.page.open_view(target.invitation);
            return true;
        },
        add_account: ({organization_id, address}) =>
            finish_adding(finder.add_account({organization_id}), address),
        retry_failed_connections() {
            pages.retry_failed_connections();
            updater?.retry_failed_check();
        },
        retry_connection({organization_id}) {
            pages.get(organization_id)?.retry_now();
        },
        set_active_organization({organization_id}) {
            organizations.set_active(organization_id);
            // After the new state, so that the old organization does not appear.
            send_shell_command(shell, "show_organization");
            pages.focus_active_page();
        },
        set_content_bounds(content_bounds) {
            pages.set_content_bounds(content_bounds);
        },
        set_organization_shown(is_organization_shown) {
            pages.set_organization_shown(is_organization_shown);
        },
        async open_organization_menu({organization_id, x, y}) {
            const organization = organizations.get(organization_id);
            const page = pages.get(organization_id);
            if (organization === undefined || page === undefined) {
                return;
            }
            await show_organization_menu(window, {
                organization,
                position: organizations.organizations.indexOf(organization),
                organization_count: organizations.organizations.length,
                x,
                y,
                are_notification_settings_available:
                    page.connection.status === "ready" && !page.is_logged_out && !page.is_loading,
                open_notification_settings() {
                    organizations.set_active(organization_id);
                    send_shell_command(shell, "show_organization");
                    page.send_command("show-notification-settings");
                },
                disconnect() {
                    void disconnect_organization(organization_id);
                },
                move_by(step_count) {
                    move_organization(organization_id, step_count);
                },
            });
        },
        move_organization({organization_id, step_count}) {
            move_organization(organization_id, step_count);
        },
        focus_shell() {
            // Otherwise, this would bring the window to the front.
            if (window.isFocused()) {
                shell.focus();
            }
        },
        focus_page() {
            pages.focus_active_page();
        },
        open_organization_settings({organization_id}) {
            pages.get(organization_id)?.open_settings();
        },
        async disconnect_organization({organization_id}) {
            await disconnect_organization(organization_id);
        },
        reload({organization_id}) {
            pages.get(organization_id)?.reload();
        },
        go_back({organization_id}) {
            pages.get(organization_id)?.go_back();
        },
        retry_save() {
            changes.retry();
        },
        dismiss_save_failure() {
            changes.dismiss();
        },
        update_settings(new_settings) {
            changes.save(() => {
                settings.update(new_settings);
            });
        },
        set_up_proxy(proxy) {
            const is_optional = settings.is_proxy_left_to_user;
            const is_empty = proxy.proxy_pac_url === "" && proxy.proxy_rules === "";
            const unusable_field = is_optional && is_empty ? null : find_unusable_field(proxy);
            if (unusable_field === null) {
                changes.save(() => {
                    settings.update({proxy_mode: "manual", ...proxy});
                });
            }
            return unusable_field;
        },
        check_chosen_files: async () => check_chosen_files(settings),
        async choose_download_directory() {
            const download_directory = await choose_download_directory(window);
            if (download_directory !== null) {
                changes.save(() => {
                    settings.update({download_directory});
                });
            }
        },
        async choose_custom_css() {
            const custom_css_path = await choose_custom_css(window);
            if (custom_css_path !== null) {
                changes.save(() => {
                    settings.update({custom_css_path});
                });
            }
        },
        save_logs() {
            saved_logs_path = save_logs(logs_directory(), settings);
            return saved_logs_path !== null;
        },
        show_saved_logs() {
            if (saved_logs_path !== null) {
                file_manager.showItemInFolder(saved_logs_path);
            }
        },
        async restart_app() {
            await restart_this_app(updater);
        },
        async reset_app() {
            await ask_and_reset();
        },
        set_unread_image(image) {
            unread_total.set_image(image);
        },
        ...make_update_request_handlers(updater),
    });
    organizations.on("change", send_state);
    icons.on("change", send_state);
    pages.on("change", send_state);
    pages.on("notification_clicked", () => {
        send_shell_command(shell, "show_organization");
    });
    unread_total.on("change", send_state);
    settings.on("change", send_state);
    changes.on("change", send_state);
    updater?.on("change", send_state);
    window.on("enter-full-screen", () => {
        // On Linux, a page says only just after this that it shows a video.
        setImmediate(send_state);
    });
    window.on("leave-full-screen", send_state);
}

async function main(): Promise<void> {
    // Two copies of the app would overwrite each other's files.
    if (!app.requestSingleInstanceLock()) {
        const user_data_directory = app.getPath("userData");
        // The copy that runs shows its window, also when the disk is full.
        if (!is_other_copy_running(user_data_directory)) {
            try {
                // Without this, the user would not learn why no window appears.
                check_folder(user_data_directory);
            } catch (error) {
                await exit_after_failure(error);
                return;
            }
        }
        app.quit();
        return;
    }

    try {
        // This comes first, because the log file is in the same folder.
        const reset_errors = reset_user_data_if_requested(app.getPath("userData"));
        write_log_file(logs_directory());
        console.log(
            `Starting Zulip ${app.getVersion()} on ${process.platform} ${process.getSystemVersion()}.`,
        );
        await run_app();
        report_incomplete_reset(reset_errors);
    } catch (error) {
        await exit_after_failure(error);
    }
}

async function exit_after_failure(error: unknown): Promise<void> {
    console.error(error);
    if (!app.commandLine.hasSwitch(HIDDEN_SWITCH)) {
        // Before that, Linux has no dialogs.
        await app.whenReady();
        dialog.showErrorBox($t({defaultMessage: "Zulip could not start"}), String(error));
    }
    app.exit(1);
}

// By default, Electron shows a dialog that blocks the app.
process.on("uncaughtException", (error) => {
    console.error(error);
});

// This cannot be awaited, because Electron is not ready until this module
// has been evaluated.
void main();
