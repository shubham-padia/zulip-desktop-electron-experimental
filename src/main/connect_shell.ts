import {shell as file_manager} from "electron/common";

import type {SaveFailure} from "../shared/save_failure.ts";

import type {OrganizationFinder} from "./add_organization.ts";
import {choose_custom_css, choose_download_directory} from "./choose_path.ts";
import {check_chosen_files} from "./chosen_files.ts";
import {
    confirm_disconnect,
    explain_damaged_managed_configuration,
    explain_managed_organization,
    show_organization_menu,
} from "./organization_menu.ts";
import {find_unusable_field} from "./proxy.ts";
import {confirm_reset, reset_app, restart_this_app} from "./reset_app.ts";
import {save_logs} from "./save_logs.ts";
import {parse_invitation} from "./server_settings.ts";
import {
    handle_shell_requests,
    send_organization_moved,
    send_shell_command,
    send_shell_state,
} from "./shell_ipc.ts";
import {type ShellParts, build_shell_state} from "./shell_state.ts";
import {list_spelling_languages} from "./spelling.ts";
import {make_update_request_handlers} from "./updater.ts";

export function connect_shell(
    parts: ShellParts,
    {finder, logs_directory}: {finder: OrganizationFinder; logs_directory: string},
): void {
    const {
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
    } = parts;
    const shell = window.webContents;
    let saved_logs_path: string | null = null;

    function send_state(): void {
        // The answer of a server can arrive while the app quits.
        if (!window.isDestroyed()) {
            send_shell_state(shell, build_shell_state(parts));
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
        get_state: () => build_shell_state(parts),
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
            saved_logs_path = save_logs(logs_directory, settings);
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
