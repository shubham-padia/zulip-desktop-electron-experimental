import {$t} from "../shared/i18n.ts";
import type {FindOrganizationResult} from "../shared/shell_ipc.ts";

import {describe_save_failure} from "./save_failure.ts";

export function make_add_organization_form({on_added}: {on_added: () => void}): HTMLFormElement {
    const form = document.createElement("form");
    const label = document.createElement("label");
    const address_input = document.createElement("input");
    const submit_button = document.createElement("button");
    const message = document.createElement("p");

    label.textContent = $t({defaultMessage: "Organization URL"});
    address_input.placeholder = "your-organization.zulipchat.com";
    address_input.autofocus = true;
    label.append(address_input);
    submit_button.textContent = $t({defaultMessage: "Add"});
    message.role = "alert";
    form.append(label, submit_button, message);

    async function add(): Promise<void> {
        submit_button.disabled = true;
        message.textContent = "";
        try {
            const result = await desktop_app.find_organization({address: address_input.value});
            if (result.status !== "found") {
                message.textContent = describe_problem(result);
                return;
            }
            const failure = await desktop_app.add_organization({url: result.url});
            if (failure === null) {
                on_added();
            } else {
                message.textContent = describe_save_failure(failure);
            }
        } catch (error) {
            message.textContent = $t(
                {defaultMessage: "Could not add the organization: {error}"},
                {error: String(error)},
            );
        } finally {
            submit_button.disabled = false;
        }
    }

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        void add();
    });
    return form;
}

function describe_problem(result: Exclude<FindOrganizationResult, {status: "found"}>): string {
    switch (result.status) {
        case "already_added":
            return $t({defaultMessage: "You have already added this organization."});
        case "invalid_address":
            return $t({defaultMessage: "Please enter a valid URL."});
        case "not_zulip":
            return $t({defaultMessage: "There is no Zulip organization at this URL."});
        case "server_error":
            return $t(
                {defaultMessage: "The server has a problem (HTTP status {http_status})."},
                {http_status: result.http_status},
            );
        case "untrusted_certificate":
            return $t(
                {defaultMessage: "The server's certificate is not valid ({error})."},
                {error: result.error},
            );
        case "unreachable":
            return $t(
                {defaultMessage: "Could not connect to the server: {error}"},
                {error: result.error},
            );
    }
}
