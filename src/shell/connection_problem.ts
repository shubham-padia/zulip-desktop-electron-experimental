import type {PageFailure} from "../shared/connection.ts";
import {$t} from "../shared/i18n.ts";
import type {OrganizationSummary} from "../shared/shell_ipc.ts";

export function make_connection_problem(
    {organization_id, name}: OrganizationSummary,
    failure: PageFailure,
): HTMLElement {
    const section = document.createElement("section");
    const heading = document.createElement("h1");
    const explanation = document.createElement("p");
    const retry_button = document.createElement("button");
    heading.textContent = $t({defaultMessage: "Could not show {name}"}, {name});
    explanation.textContent = explain(failure);
    retry_button.textContent = $t({defaultMessage: "Try again"});
    retry_button.addEventListener("click", () => {
        void desktop_app.retry_connection({organization_id});
    });
    section.append(heading, explanation, retry_button);
    return section;
}

function explain(failure: PageFailure): string {
    switch (failure.status) {
        case "unreachable":
            return $t(
                {defaultMessage: "The server did not answer ({error})."},
                {error: failure.error},
            );
        case "untrusted_certificate":
            return $t(
                {defaultMessage: "The server's certificate is not valid ({error})."},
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
                defaultMessage: "The page is not responding. Trying again loses unsaved changes.",
            });
    }
}
