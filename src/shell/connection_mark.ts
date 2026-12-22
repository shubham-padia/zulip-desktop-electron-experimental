import type {Connection} from "../shared/connection.ts";
import {$t} from "../shared/i18n.ts";
import type {OrganizationSummary} from "../shared/shell_ipc.ts";

// `description` follows the name of an organization.
export type ConnectionMark = {
    kind: "problem" | "logged_out";
    description: string;
};

// The mark beside an organization, or undefined if there is nothing to say.
export function connection_mark({
    connection,
    is_logged_out,
}: OrganizationSummary): ConnectionMark | undefined {
    if (connection.status === "ready" && is_logged_out) {
        return {
            kind: "logged_out",
            description: $t({defaultMessage: "logged out"}),
        };
    }
    const description = describe_problem(connection);
    return description === undefined ? undefined : {kind: "problem", description};
}

function describe_problem(connection: Connection): string | undefined {
    switch (connection.status) {
        case "loading":
        case "ready":
            return undefined;
        case "unreachable":
            return $t({defaultMessage: "can't connect"});
        case "server_error":
            return $t({defaultMessage: "server error"});
        case "untrusted_certificate":
            return $t({defaultMessage: "certificate problem"});
        case "crashed":
            return $t({defaultMessage: "stopped working"});
        case "unresponsive":
            return $t({defaultMessage: "not responding"});
    }
}
