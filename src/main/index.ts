import path from "node:path";

import {type BrowserWindow, app, dialog, net, powerMonitor, screen, session} from "electron/main";

import {$t} from "../shared/i18n.ts";

import {OrganizationFinder} from "./add_organization.ts";
import {find_app_image} from "./app_image.ts";
import {show_unread_badge} from "./badge.ts";
import {ChangeSaver} from "./change_saver.ts";
import {connect_shell} from "./connect_shell.ts";
import {show_context_menus} from "./context_menu.ts";
import * as custom_css from "./custom_css.ts";
import * as downloads from "./downloads.ts";
import {flash_taskbar} from "./flash_taskbar.ts";
import * as folder_test from "./folder_test.ts";
import {JsonFile} from "./json_file.ts";
import {AppLanguage} from "./language.ts";
import * as log_file from "./log_file.ts";
import {
    get_managed_configuration_path,
    read_managed_configuration,
} from "./managed_configuration.ts";
import {ManagedOrganizations} from "./managed_organizations.ts";
import {show_application_menu} from "./menu.ts";
import * as message_dialog from "./message_dialog.ts";
import {OrganizationIcons} from "./organization_icons.ts";
import {OrganizationPages} from "./organization_pages.ts";
import {OrganizationStore} from "./organization_store.ts";
import {ProxySwitch} from "./proxy.ts";
import {delete_removed_data} from "./removed_data.ts";
import {is_other_copy_running} from "./running_copy.ts";
import {SandboxReport} from "./sandbox_report.ts";
import {save_and_show_logs} from "./save_logs.ts";
import {secure_fetch} from "./secure_fetch.ts";
import type {Fetch} from "./server_settings.ts";
import {SettingsStore} from "./settings_store.ts";
import * as shell_ipc from "./shell_ipc.ts";
import * as shell_protocol from "./shell_protocol.ts";
import {create_shell_window} from "./shell_window.ts";
import {show_when_loaded} from "./show_when_loaded.ts";
import * as spelling from "./spelling.ts";
import {start_at_login} from "./start_at_login.ts";
import {show_start_problems} from "./start_problems.ts";
import {show_tray_icon} from "./tray.ts";
import {UnreadTotal} from "./unread_total.ts";
import {start_updates} from "./updates.ts";
import * as user_data_reset from "./user_data_reset.ts";
import {remember_window_state} from "./window_state.ts";
import * as window_switches from "./window_switches.ts";
import {HIDDEN_SWITCH} from "./window_switches.ts";
import * as window_visibility from "./window_visibility.ts";
import * as zulip_desktop_import from "./zulip_desktop_import.ts";

// The installer puts the same ID on the shortcut, and Windows uses it to match
// the app to its notifications and taskbar button. This is "appId" in
// electron-builder.yml.
const WINDOWS_APP_ID = "org.zulip.zulip-electron";

const MANAGED_CONFIGURATION_SWITCH = "managed-configuration";

// zulip-desktop keeps its files in a folder named "config", which must stay as
// it is for people who go back to it.
function get_state_directory(): string {
    return path.join(app.getPath("userData"), "state");
}

function get_logs_directory(): string {
    return path.join(get_state_directory(), "logs");
}

// The user may be giving the computer to someone else.
function report_incomplete_reset(errors: unknown[]): void {
    if (errors.length === 0) {
        return;
    }
    console.error("Could not delete everything during a reset.", errors);
    if (!app.commandLine.hasSwitch(HIDDEN_SWITCH)) {
        dialog.showErrorBox(
            $t({defaultMessage: "Zulip couldn't delete everything"}),
            $t(
                {
                    defaultMessage:
                        "Some logins may still be on this computer. To remove them, quit Zulip and delete this folder: {folder}",
                },
                {folder: message_dialog.isolate_in_dialog(app.getPath("userData"))},
            ),
        );
    }
}

// The answer decides which address the app adds.
const fetch_from_server: Fetch = async (url, options) =>
    secure_fetch((request_options) => net.request(request_options), url, options);

async function run_app(): Promise<void> {
    shell_protocol.register_shell_scheme();
    // Zulip servers look for this name and version. They refuse old versions,
    // and use a login page that works with the desktop app.
    app.userAgentFallback = `ZulipElectron/${app.getVersion()} ${app.userAgentFallback}`;
    if (app.isPackaged) {
        app.setAppUserModelId(WINDOWS_APP_ID);
    }
    await app.whenReady();

    const managed_configuration = read_managed_configuration(find_managed_configuration());
    const zulip_desktop_directory = zulip_desktop_import.find_zulip_desktop_directory(
        app.getPath("userData"),
    );
    const settings_file = new JsonFile(path.join(get_state_directory(), "settings.json"));
    const settings_import = zulip_desktop_import.import_settings(
        zulip_desktop_directory,
        settings_file,
    );
    const settings = new SettingsStore(
        settings_file,
        managed_configuration.settings,
        settings_import.unsaved_settings,
    );

    const app_language = new AppLanguage(settings);
    const proxy_switch = new ProxySwitch(settings);
    downloads.handle_downloads(
        settings,
        (contents) => pages.find_by_contents(contents),
        () => {
            shell_ipc.send_shell_command(window.webContents, "play_download_sound");
        },
    );
    spelling.check_spelling(settings);
    const icons_directory = path.join(app.getPath("userData"), "organization-icons");
    shell_protocol.serve_shell({
        bundle_directory: path.join(import.meta.dirname, "../shell"),
        icons_directory,
    });
    const window = create_shell_window(settings);
    log_file.log_shell_problems(window.webContents);
    const window_file = new JsonFile(path.join(get_state_directory(), "window.json"));
    zulip_desktop_import.import_window_state(
        zulip_desktop_directory,
        window_file,
        window.getBounds(),
    );
    remember_window_state(
        window,
        window_file,
        (point) => screen.getDisplayNearestPoint(point).workArea,
        () => pages.is_any_full_screen,
    );
    show_context_menus(window.webContents, window, () => ({x: 0, y: 0}));
    const organizations_file = new JsonFile(path.join(get_state_directory(), "organizations.json"));
    const import_file = new JsonFile(path.join(get_state_directory(), "import.json"));
    const is_something_missing = zulip_desktop_import.import_organizations({
        zulip_desktop_directory,
        organizations_file,
        import_file,
    });
    const organizations = new OrganizationStore(organizations_file);
    show_start_problems(window, {
        is_managed_configuration_damaged: managed_configuration.is_damaged,
        settings,
        settings_damage: settings_file.damage,
        are_old_settings_damaged: settings_import.is_damaged,
        organizations,
        is_something_missing,
        import_file,
        is_sandbox_missing: is_sandbox_missing(),
        sandbox_report: new SandboxReport(
            new JsonFile(path.join(get_state_directory(), "sandbox.json")),
        ),
        state_directory: get_state_directory(),
        zulip_desktop_directory,
    });
    const icons = new OrganizationIcons({
        directory: icons_directory,
        organizations,
        fetch: async (url, options) => net.fetch(url, options),
    });
    const pages = new OrganizationPages(window, organizations, settings);
    window_visibility.handle_closing(window, pages, settings);
    // A shell that loads again takes the focus from the page.
    window.webContents.on("dom-ready", () => {
        pages.focus_active_page();
    });
    app.on("will-quit", () => {
        organizations.save_unsaved();
    });
    // When the user logs out of Windows or shuts it down, Electron sends no other
    // event, and ends the app right after this one.
    window.on("session-end", () => {
        pages.save_drafts_now();
        // This matters less than the drafts, and a slow disk can take seconds.
        organizations.save_unsaved();
    });
    delete_removed_data({
        organizations,
        app_session: session.defaultSession,
        get_session: (partition) => session.fromPartition(partition),
        report_failure() {
            void report_undeleted_data(window);
        },
    });
    custom_css.handle_missing_css(pages, settings, window, async (options) =>
        dialog.showMessageBox(window, options),
    );
    pages.on("notification_clicked", () => {
        window_visibility.show_window(window);
    });
    const unread_total = new UnreadTotal(pages);
    show_unread_badge(window, unread_total, settings);
    flash_taskbar(window, pages, settings);
    show_tray_icon(window, unread_total, settings);
    const changes = new ChangeSaver();
    const updates = start_updates({
        window,
        pages,
        settings,
        state_directory: get_state_directory(),
    });
    show_application_menu({
        window,
        organizations,
        pages,
        settings,
        changes,
        save_logs() {
            save_and_show_logs(get_logs_directory(), settings);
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
    connect_shell(
        {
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
        },
        {
            finder: new OrganizationFinder({
                organizations,
                icons,
                fetch: fetch_from_server,
                last_used: (organization_ids) => pages.last_used(organization_ids),
            }),
            logs_directory: get_logs_directory(),
        },
    );
    if (
        window_switches.should_show_window(
            (name) => app.commandLine.hasSwitch(name),
            settings.current,
        )
    ) {
        show_when_loaded(window);
    }
    app.on("second-instance", (_event, command_line) => {
        if (!command_line.includes(`--${HIDDEN_SWITCH}`)) {
            window_visibility.show_window(window);
        }
    });
    // macOS sends this when the user clicks the Dock icon.
    app.on("activate", () => {
        window_visibility.show_window(window);
    });
    app.on("window-all-closed", () => {
        app.quit();
    });
}

// Ubuntu only lets installed programs use the sandbox of Chromium. Then the
// script that starts an AppImage turns it off, because the app would not start.
function is_sandbox_missing(): boolean {
    const {env: environment, execPath: executable_path} = process;
    return (
        app.commandLine.hasSwitch("no-sandbox") &&
        find_app_image({environment, executable_path}) !== undefined
    );
}

function find_managed_configuration(): string {
    // Only a build from source may use another file, for example in a test.
    const chosen_path = app.commandLine.getSwitchValue(MANAGED_CONFIGURATION_SWITCH);
    return !app.isPackaged && chosen_path !== ""
        ? chosen_path
        : get_managed_configuration_path(process.platform);
}

// The user may not be there when a login from an earlier run cannot be deleted.
async function report_undeleted_data(window: BrowserWindow): Promise<void> {
    await message_dialog.wait_for_focus(window);
    await dialog.showMessageBox(window, {
        type: "warning",
        message: $t({defaultMessage: "Zulip couldn't delete everything"}),
        detail: $t({
            defaultMessage:
                "Some logins may still be on this computer. Zulip will try again the next time it starts.",
        }),
    });
}

async function main(): Promise<void> {
    // Two copies of the app would overwrite each other's files.
    if (!app.requestSingleInstanceLock()) {
        const user_data_directory = app.getPath("userData");
        // The copy that runs shows its window, also when the disk is full.
        if (!is_other_copy_running(user_data_directory)) {
            try {
                // Without this, the user would not learn why no window appears.
                folder_test.check_folder(user_data_directory);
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
        const reset_errors = user_data_reset.reset_user_data_if_requested(app.getPath("userData"));
        log_file.write_log_file(get_logs_directory());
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
        dialog.showErrorBox($t({defaultMessage: "Zulip couldn't start"}), String(error));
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
