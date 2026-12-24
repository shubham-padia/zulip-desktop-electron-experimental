// The page to add an organization.  It is also the first page of a new user.

import {type TemplateResult, html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";
import {live} from "lit-html/directives/live.js";

import {$t, $t_html, isolate} from "../shared/i18n.ts";
import * as managed_configuration_problem from "../shared/managed_configuration_problem.ts";
import type {SaveFailure} from "../shared/save_failure.ts";
import type {
    FindOrganizationResult,
    FoundOrganization,
    OrganizationSummary,
    ShellState,
} from "../shared/shell_ipc.ts";

import * as current_view from "./current_view.ts";
import {render_icon} from "./icons.ts";
import * as organization_ui from "./organization_ui.ts";
import {redraw} from "./redraw.ts";
import * as requests from "./requests.ts";
import {describe_save_failure} from "./save_failure.ts";
import * as settings_state from "./settings/settings_state.ts";

const ZULIP_CLOUD_URL = "https://zulipchat.com";
const NEW_ORGANIZATION_URL = "https://zulip.com/new/";
// How long the user has to stop typing before the app asks the server.
const LOOKUP_DELAY_MS = 500;

type Problem =
    | Exclude<FindOrganizationResult, {status: "found"}>
    | {status: "not_saved"; failure: SaveFailure}
    | {status: "unknown"};

type Status =
    | {type: "typing"}
    | {type: "found"; found: FoundOrganization}
    | {type: "connecting"; found: FoundOrganization | undefined}
    | {type: "failed"; problem: Problem};

let address = "";
let status: Status = {type: "typing"};
let lookup_timer: ReturnType<typeof setTimeout> | undefined;
// An answer counts only if nothing happened since the question.
let last_question = 0;

export function reset_add_organization_page(): void {
    address = "";
    set_status({type: "typing"});
}

// Also useful while the page is open already, because the button to open it has
// just taken the focus.
export function open_add_organization_page(): void {
    current_view.show_view("add_organization");
    focus_address();
}

export function focus_address(): void {
    document.querySelector<HTMLElement>("#organization-url")?.focus();
}

export function close_add_organization_page(): void {
    // This also stops an attempt to connect.
    reset_add_organization_page();
    current_view.show_view("organization");
}

function set_status(new_status: Status): number {
    clearTimeout(lookup_timer);
    status = new_status;
    last_question += 1;
    return last_question;
}

export function render_add_organization_page(state: ShellState): TemplateResult {
    const {organizations} = state;
    const is_first = organizations.length === 0;
    const is_connecting = status.type === "connecting";
    return html`<main class="page">
        ${is_first ? nothing : render_page_header()}
        <div class="card">
            <h1>
                ${is_first ? $t({defaultMessage: "Welcome to Zulip"}) : $t({defaultMessage: "Connect to an organization"})}
            </h1>
            ${
                is_first
                    ? html`<p class="soft">
                          ${$t({defaultMessage: "Connect to your organization to get started."})}
                      </p>`
                    : nothing
            }
            <form novalidate @submit=${handle_submit}>
                <label for="organization-url">${$t({defaultMessage: "Organization URL"})}</label
                ><input
                    class="field"
                    dir="ltr"
                    id="organization-url"
                    placeholder="your-org.zulipchat.com"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    .value=${live(address)}
                    aria-invalid=${ifDefined(status.type === "failed" ? "true" : undefined)}
                    aria-describedby="organization-url-description"
                    ?disabled=${is_connecting}
                    @input=${handle_address_input}
                />
                <div id="organization-url-description">${render_description(state)}</div>
                <div class="buttons">
                    <button class="button is-primary" ?disabled=${is_connecting}>
                        ${is_connecting ? $t({defaultMessage: "Connecting…"}) : $t({defaultMessage: "Connect"})}</button
                    >${is_first && !is_connecting ? nothing : render_cancel_button(is_first)}
                </div>
            </form>
            ${render_links()}
        </div>
    </main>`;
}

// What a screen reader says while the user stays in the form.
export function get_add_organization_announcement(): string {
    if (status.type === "connecting") {
        return $t({defaultMessage: "Connecting…"});
    }
    if (status.type === "found") {
        const {name, url} = status.found;
        return `${isolate(name)} ${organization_ui.get_display_url(url)}`;
    }
    return "";
}

function render_page_header(): TemplateResult {
    return html`<header class="page-header">
        <button
            type="button"
            class="header-back"
            title=${$t({defaultMessage: "Back (Esc)"})}
            aria-label=${$t({defaultMessage: "Back to your organization"})}
            @click=${close_add_organization_page}
        >
            ${render_icon("arrow-left")}</button
        ><b>${$t({defaultMessage: "Add organization"})}</b>
    </header>`;
}

function render_cancel_button(is_first: boolean): TemplateResult {
    return html`<button
        type="button"
        class="button"
        @click=${() => {
            if (is_first) {
                stop_connecting({type: "typing"});
            } else {
                close_add_organization_page();
            }
        }}
    >
        ${$t({defaultMessage: "Cancel"})}
    </button>`;
}

function render_description(state: ShellState): TemplateResult {
    if (status.type === "failed") {
        return html`<p class="field-error" role="alert">
            ${render_icon("exclamation-circle")}<span
                >${render_problem(status.problem, state)}</span
            >
        </p>`;
    }
    if (status.type !== "typing" && status.found !== undefined) {
        const {found} = status;
        return html`<div class="found-org">
            ${organization_ui.render_organization_icon(found)}<span
                ><b><bdi>${found.name}</bdi></b
                ><span class="soft">${organization_ui.get_display_url(found.url)}</span></span
            >
        </div>`;
    }
    return html`<p class="hint soft">
        ${$t({
            defaultMessage: "A Zulip Cloud organization needs only its name, such as fernwood.",
        })}
    </p>`;
}

function render_problem(
    problem: Problem,
    {organizations, is_managed_configuration_damaged}: ShellState,
): TemplateResult | string {
    if (problem.status === "invalid_address" && looks_like_email(address)) {
        return html`${$t_html(
            {
                defaultMessage:
                    "This looks like an email address. Enter the address of your organization, or <z-accounts-link>find your accounts by email</z-accounts-link>.",
            },
            {"z-accounts-link": (text) => render_external_link(get_accounts_url(), text)},
        )}`;
    }
    if (is_managed_configuration_damaged && problem.status === "unreachable") {
        return managed_configuration_problem.get_managed_configuration_problem_text();
    }
    switch (problem.status) {
        case "already_added":
            return render_already_added_message(
                organizations.find(
                    ({organization_id}) => organization_id === problem.organization_id,
                ),
            );
        case "invalid_address":
            return $t({defaultMessage: "Enter an address such as your-org.zulipchat.com."});
        case "not_zulip":
            return $t(
                {
                    defaultMessage:
                        "No Zulip organization found at {address}. Check the address and try again.",
                },
                {address: isolate(organization_ui.get_display_url(problem.url))},
            );
        case "server_error":
            return $t(
                {
                    defaultMessage:
                        "{address} has a problem right now. Try again in a few minutes.",
                },
                {address: isolate(organization_ui.get_display_url(problem.url))},
            );
        case "unreachable":
            return $t(
                {
                    defaultMessage:
                        "Can't reach {address}. Check the address and your internet connection, and try again.",
                },
                {address: isolate(organization_ui.get_display_url(problem.url))},
            );
        case "untrusted_certificate":
            return $t(
                {
                    defaultMessage:
                        "The certificate for {address} isn't valid, so Zulip didn't connect.",
                },
                {address: isolate(organization_ui.get_display_url(problem.url))},
            );
        case "not_saved":
            return describe_save_failure(problem.failure);
        case "unknown":
            return $t({defaultMessage: "Something went wrong. Try again."});
    }
}

function looks_like_email(text: string): boolean {
    return /^[^\s/:@]+@[^\s/:@]+$/.test(text.trim());
}

function render_already_added_message(
    organization: OrganizationSummary | undefined,
): TemplateResult | string {
    // The user can have disconnected it in the meantime, with the menu.
    if (organization === undefined) {
        return $t({defaultMessage: "Something went wrong. Try again."});
    }
    const {organization_id, name} = organization;
    return html`${$t({defaultMessage: "You're already connected to {name}."}, {name: isolate(name)})}
        <button
            type="button"
            class="link"
            @click=${() => {
                requests.run_in_background(desktop_app.set_active_organization({organization_id}));
            }}
        >
            ${$t({defaultMessage: "Open it"})}
        </button>
        <button
            type="button"
            class="link"
            @click=${() => {
                void add_account(organization_id);
            }}
        >
            ${$t({defaultMessage: "Add another account"})}
        </button>`;
}

function render_links(): TemplateResult {
    return html`<p class="links soft">
            ${$t_html(
                {
                    defaultMessage:
                        "<z-accounts-link>Find your accounts by email</z-accounts-link> or <z-new-organization-link>create an organization</z-new-organization-link>",
                },
                {
                    "z-accounts-link": (text) => render_external_link(get_accounts_url(), text),
                    "z-new-organization-link": (text) =>
                        render_external_link(NEW_ORGANIZATION_URL, text),
                },
            )}
        </p>
        <p class="links soft">
            ${$t({defaultMessage: "Behind a proxy?"})}
            <button
                type="button"
                class="link"
                @click=${() => {
                    settings_state.open_settings("network");
                }}
            >
                ${$t({defaultMessage: "Network settings"})}
            </button>
        </p>`;
}

// Each server only knows its own accounts.
function get_accounts_url(): string {
    const found = "found" in status ? status.found : undefined;
    return new URL("/accounts/find/", found?.url ?? ZULIP_CLOUD_URL).href;
}

function render_external_link(url: string, text: string): TemplateResult {
    return html`<a class="link" href=${url} target="_blank" rel="noreferrer">${text}</a>`;
}

function handle_address_input({currentTarget: input}: Event): void {
    if (!(input instanceof HTMLInputElement)) {
        return;
    }
    address = input.value;
    set_status({type: "typing"});
    if (address.trim() !== "") {
        lookup_timer = setTimeout(() => {
            void show_preview();
        }, LOOKUP_DELAY_MS);
    }
    redraw();
}

async function show_preview(): Promise<void> {
    const question = set_status({type: "typing"});
    try {
        const result = await desktop_app.find_organization({address});
        // The user could still be typing, so this is no time for an error.
        if (question === last_question && result.status === "found") {
            set_status({type: "found", found: result});
            redraw();
        }
    } catch (error) {
        console.error(error);
    }
}

async function handle_submit(event: Event): Promise<void> {
    event.preventDefault();
    if (status.type === "connecting") {
        return;
    }
    const found = status.type === "found" ? status.found : undefined;
    const question = set_status({type: "connecting", found});
    redraw();
    const problem = await connect_to_organization(found, () => question === last_question);
    if (problem !== undefined && question === last_question) {
        stop_connecting({type: "failed", problem});
    }
}

async function connect_to_organization(
    found: FoundOrganization | undefined,
    is_wanted: () => boolean,
): Promise<Problem | undefined> {
    try {
        let url = found?.url;
        if (url === undefined) {
            const result = await desktop_app.find_organization({address});
            if (
                result.status === "already_added" &&
                is_wanted() &&
                (await desktop_app.open_invitation({address}))
            ) {
                close_add_organization_page();
                return undefined;
            }
            if (result.status !== "found") {
                return result;
            }
            ({url} = result);
        }
        // The user can stop until here.
        if (!is_wanted()) {
            return undefined;
        }
        return await finish_adding(desktop_app.add_organization({url, address}));
    } catch (error) {
        console.error(error);
        return {status: "unknown"};
    }
}

async function add_account(organization_id: string): Promise<void> {
    // This also takes the button away, so that a double click adds only one.
    set_status({type: "connecting", found: undefined});
    redraw();
    let problem: Problem | undefined = {status: "unknown"};
    try {
        problem = await finish_adding(desktop_app.add_account({organization_id, address}));
    } catch (error) {
        console.error(error);
    }
    if (problem !== undefined) {
        stop_connecting({type: "failed", problem});
    }
}

async function finish_adding(adding: Promise<SaveFailure | null>): Promise<Problem | undefined> {
    const failure = await adding;
    if (failure !== null) {
        return {status: "not_saved", failure};
    }
    close_add_organization_page();
    return undefined;
}

function stop_connecting(new_status: Status): void {
    set_status(new_status);
    redraw();
    focus_address();
}
