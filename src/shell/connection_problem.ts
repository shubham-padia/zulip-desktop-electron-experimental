import type {PageFailure} from "../shared/connection.ts";
import {$t} from "../shared/i18n.ts";
import type {OrganizationSummary} from "../shared/shell_ipc.ts";

export function make_connection_problem(
    {name}: OrganizationSummary,
    failure: PageFailure,
): HTMLElement {
    const section = document.createElement("section");
    const heading = document.createElement("h1");
    const explanation = document.createElement("p");
    heading.textContent = $t({defaultMessage: "Could not show {name}"}, {name});
    explanation.textContent = explain(failure);
    section.append(heading, explanation);
    return section;
}

function explain(failure: PageFailure): string {
    switch (failure.status) {
        case "unreachable":
            return $t(
                {defaultMessage: "The server did not answer ({error})."},
                {error: failure.error},
            );
        case "server_error":
            return $t(
                {defaultMessage: "The server has a problem (HTTP status {http_status})."},
                {http_status: failure.http_status},
            );
        case "crashed":
            return $t({defaultMessage: "The page stopped working."});
        case "unresponsive":
            return $t({
                defaultMessage: "The page is not responding.",
            });
    }
}
