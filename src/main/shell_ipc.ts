import type {IpcMainInvokeEvent, WebContents} from "electron/main";

import {
    ORGANIZATION_MOVED_CHANNEL,
    SHELL_COMMAND_CHANNEL,
    SHELL_STATE_CHANNEL,
    type ShellCommand,
    type ShellRequestName,
    type ShellRequests,
    type ShellState,
    get_shell_request_channel,
    shell_request_names,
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
        shell.ipc.handle(get_shell_request_channel(name), async (event, params: unknown) => {
            if (!is_from_shell_page(event)) {
                throw new Error("This page may not send requests.");
            }
            return handler(shell_request_schemas[name].parse(params));
        });
    }

    for (const name of shell_request_names) {
        handle(name, handlers[name]);
    }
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
