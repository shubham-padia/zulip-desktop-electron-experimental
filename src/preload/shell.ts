import {contextBridge, ipcRenderer} from "electron/renderer";

import {
    type DesktopApp,
    ORGANIZATION_MOVED_CHANNEL,
    SHELL_COMMAND_CHANNEL,
    SHELL_STATE_CHANNEL,
    type ShellCommand,
    type ShellRequestName,
    type ShellRequests,
    type ShellState,
    get_shell_request_channel,
} from "../shared/shell_ipc.ts";

const desktop_app: DesktopApp = {
    get_state: async () => send_shell_request("get_state", undefined),
    get_translation: async () => send_shell_request("get_translation", undefined),
    get_languages: async () => send_shell_request("get_languages", undefined),
    find_organization: async (params) => send_shell_request("find_organization", params),
    add_organization: async (params) => send_shell_request("add_organization", params),
    open_invitation: async (params) => send_shell_request("open_invitation", params),
    add_account: async (params) => send_shell_request("add_account", params),
    retry_failed_connections: async () => send_shell_request("retry_failed_connections", undefined),
    retry_connection: async (params) => send_shell_request("retry_connection", params),
    set_active_organization: async (params) =>
        send_shell_request("set_active_organization", params),
    set_content_bounds: async (bounds) => send_shell_request("set_content_bounds", bounds),
    set_organization_shown: async (is_shown) =>
        send_shell_request("set_organization_shown", is_shown),
    open_organization_menu: async (params) => send_shell_request("open_organization_menu", params),
    move_organization: async (params) => send_shell_request("move_organization", params),
    focus_shell: async () => send_shell_request("focus_shell", undefined),
    focus_page: async () => send_shell_request("focus_page", undefined),
    open_organization_settings: async (params) =>
        send_shell_request("open_organization_settings", params),
    disconnect_organization: async (params) =>
        send_shell_request("disconnect_organization", params),
    reload: async (params) => send_shell_request("reload", params),
    go_back: async (params) => send_shell_request("go_back", params),
    retry_save: async () => send_shell_request("retry_save", undefined),
    dismiss_save_failure: async () => send_shell_request("dismiss_save_failure", undefined),
    update_settings: async (changes) => send_shell_request("update_settings", changes),
    set_up_proxy: async (proxy) => send_shell_request("set_up_proxy", proxy),
    choose_download_directory: async () =>
        send_shell_request("choose_download_directory", undefined),
    choose_custom_css: async () => send_shell_request("choose_custom_css", undefined),
    show_saved_logs: async () => send_shell_request("show_saved_logs", undefined),
    save_logs: async () => send_shell_request("save_logs", undefined),
    restart_app: async () => send_shell_request("restart_app", undefined),
    reset_app: async () => send_shell_request("reset_app", undefined),
    get_spelling_languages: async () => send_shell_request("get_spelling_languages", undefined),
    check_chosen_files: async () => send_shell_request("check_chosen_files", undefined),
    set_unread_image: async (image) => send_shell_request("set_unread_image", image),
    check_for_updates: async () => send_shell_request("check_for_updates", undefined),
    download_update: async () => send_shell_request("download_update", undefined),
    install_update: async () => send_shell_request("install_update", undefined),
    on_state(listener) {
        ipcRenderer.on(SHELL_STATE_CHANNEL, (_event, state: ShellState) => {
            listener(state);
        });
    },
    on_command(listener) {
        ipcRenderer.on(SHELL_COMMAND_CHANNEL, (_event, command: ShellCommand) => {
            listener(command);
        });
    },
    on_organization_moved(listener) {
        ipcRenderer.on(ORGANIZATION_MOVED_CHANNEL, (_event, organization_id: string) => {
            listener(organization_id);
        });
    },
};

contextBridge.exposeInMainWorld("desktop_app", desktop_app);

async function send_shell_request<Name extends ShellRequestName>(
    name: Name,
    params: ShellRequests[Name]["params"],
): Promise<ShellRequests[Name]["result"]> {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return -- The main process has checked types.
    return ipcRenderer.invoke(get_shell_request_channel(name), params);
}
