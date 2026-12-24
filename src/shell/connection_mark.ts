import type {Connection} from "../shared/connection.ts";
import {$t} from "../shared/i18n.ts";
import type {OrganizationSummary} from "../shared/shell_ipc.ts";

// `description` follows the name of an organization, and `title` stands alone.
export type ConnectionMark = {
    kind: "problem" | "logged_out";
    description: string;
    title: string;
};

// The mark beside an organization, or undefined if there is nothing to say.
export function get_connection_mark({
    connection,
    is_logged_out,
}: OrganizationSummary): ConnectionMark | undefined {
    if (connection.status === "ready" && is_logged_out) {
        return {
            kind: "logged_out",
            description: $t({defaultMessage: "logged out"}),
            title: $t({defaultMessage: "Logged out"}),
        };
    }
    const text = describe_connection_problem(connection);
    return text && {kind: "problem", ...text};
}

function describe_connection_problem(
    connection: Connection,
): Omit<ConnectionMark, "kind"> | undefined {
    switch (connection.status) {
        case "loading":
        case "ready":
            return undefined;
        case "unreachable":
        case "login_site_failure":
            return {
                description: $t({defaultMessage: "can't connect"}),
                title: $t({defaultMessage: "Can't connect"}),
            };
        case "server_error":
            return {
                description: $t({defaultMessage: "server error"}),
                title: $t({defaultMessage: "Server error"}),
            };
        case "untrusted_certificate":
            return {
                description: $t({defaultMessage: "certificate problem"}),
                title: $t({defaultMessage: "Certificate problem"}),
            };
        case "crashed":
            return {
                description: $t({defaultMessage: "stopped working"}),
                title: $t({defaultMessage: "Stopped working"}),
            };
        case "unresponsive":
            return {
                description: $t({defaultMessage: "not responding"}),
                title: $t({defaultMessage: "Not responding"}),
            };
    }
}
