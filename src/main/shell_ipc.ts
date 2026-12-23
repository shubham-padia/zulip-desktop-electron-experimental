import type {IpcMainInvokeEvent, WebContents} from "electron/main";

import {
    ORGANIZATION_MOVED_CHANNEL,
    SHELL_COMMAND_CHANNEL,
    SHELL_STATE_CHANNEL,
    type ShellCommand,
    type ShellRequestName,
    type ShellRequests,
    type ShellState,
    shell_request_channel,
    shell_request_schemas,
} from "../shared/shell_ipc.ts";

import {SHELL_ORIGIN} from "./shell_protocol.ts";

export type ShellRequestHandlers = {
    [Name in ShellRequestName]: (
        params: ShellRequests[Name]["params"],
    ) => ShellRequests[Name]["result"] | Promise<ShellRequests[Name]["result"]>;
};

// Listens on the shell's own WebContents, so that no other page can send these
// requests.
export function handle_shell_requests(shell: WebContents, handlers: ShellRequestHandlers): void {
    function handle<Name extends ShellRequestName>(
        name: Name,
        handler: ShellRequestHandlers[Name],
    ): void {
        shell.ipc.handle(shell_request_channel(name), async (event, params: unknown) => {
            if (!is_from_shell_page(event)) {
                throw new Error("This page may not send requests.");
            }
            return handler(shell_request_schemas[name].parse(params));
        });
    }

    handle("get_state", handlers.get_state);
    handle("get_translation", handlers.get_translation);
    handle("get_languages", handlers.get_languages);
    handle("find_organization", handlers.find_organization);
    handle("add_organization", handlers.add_organization);
    handle("open_invitation", handlers.open_invitation);
    handle("add_account", handlers.add_account);
    handle("retry_failed_connections", handlers.retry_failed_connections);
    handle("retry_connection", handlers.retry_connection);
    handle("set_active_organization", handlers.set_active_organization);
    handle("set_content_bounds", handlers.set_content_bounds);
    handle("set_organization_shown", handlers.set_organization_shown);
    handle("open_organization_menu", handlers.open_organization_menu);
    handle("move_organization", handlers.move_organization);
    handle("focus_shell", handlers.focus_shell);
    handle("focus_page", handlers.focus_page);
    handle("open_organization_settings", handlers.open_organization_settings);
    handle("disconnect_organization", handlers.disconnect_organization);
    handle("reload", handlers.reload);
    handle("go_back", handlers.go_back);
    handle("retry_save", handlers.retry_save);
    handle("dismiss_save_failure", handlers.dismiss_save_failure);
    handle("update_settings", handlers.update_settings);
    handle("set_up_proxy", handlers.set_up_proxy);
    handle("choose_download_directory", handlers.choose_download_directory);
    handle("choose_custom_css", handlers.choose_custom_css);
    handle("save_logs", handlers.save_logs);
    handle("show_saved_logs", handlers.show_saved_logs);
    handle("restart_app", handlers.restart_app);
    handle("reset_app", handlers.reset_app);
    handle("get_spelling_languages", handlers.get_spelling_languages);
    handle("check_chosen_files", handlers.check_chosen_files);
    handle("set_unread_image", handlers.set_unread_image);
    handle("check_for_updates", handlers.check_for_updates);
    handle("download_update", handlers.download_update);
    handle("install_update", handlers.install_update);
}

export function send_shell_state(shell: WebContents, state: ShellState): void {
    shell.send(SHELL_STATE_CHANNEL, state);
}

export function send_shell_command(shell: WebContents, command: ShellCommand): void {
    shell.send(SHELL_COMMAND_CHANNEL, command);
}

export function send_organization_moved(shell: WebContents, organization_id: string): void {
    shell.send(ORGANIZATION_MOVED_CHANNEL, organization_id);
}

function is_from_shell_page(event: IpcMainInvokeEvent): boolean {
    return event.senderFrame?.parent === null && event.senderFrame.origin === SHELL_ORIGIN;
}
