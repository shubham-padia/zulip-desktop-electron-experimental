import {type PageFailure, is_failure} from "../shared/connection.ts";
import {$t, set_language} from "../shared/i18n.ts";
import type {OrganizationSummary} from "../shared/shell_ipc.ts";

import {make_add_organization_form} from "./add_organization_form.ts";
import {make_connection_problem} from "./connection_problem.ts";
import {draw_unread_image} from "./unread_image.ts";

const organization_list = document.querySelector("#organization-list")!;
const content = document.querySelector("#content")!;

const add_button = make_add_button();
// The elements stay the same while the state changes.  Otherwise, a keyboard
// user would lose the focus whenever a message arrives.
const organization_buttons = new Map<string, HTMLButtonElement>();
let shown_problem: {description: string; element: HTMLElement} | undefined;
let add_organization_form: HTMLFormElement | undefined;
let state = await desktop_app.get_state();
let shown_locale: string | undefined;

async function load_translation(): Promise<void> {
    const {locale, messages} = await desktop_app.get_translation();
    set_language(locale, messages);
    document.documentElement.lang = locale;
    shown_locale = locale;
    organization_list.ariaLabel = $t({defaultMessage: "Organizations"});
    add_button.textContent = $t({defaultMessage: "Add organization"});
    // Everything in these is in the previous language.
    add_organization_form = undefined;
    shown_problem = undefined;
}

function render(): void {
    if (state.organizations.length === 0) {
        add_organization_form ??= make_form();
    }
    render_organization_list();
    render_content();
    report_content_bounds();
}

function render_organization_list(): void {
    const buttons = state.organizations.map((organization) => {
        const {organization_id} = organization;
        const button =
            organization_buttons.get(organization_id) ?? make_organization_button(organization_id);
        organization_buttons.set(organization_id, button);
        update_organization_button(button, organization);
        return button;
    });
    const elements = [...buttons, add_button];
    const has_changed =
        elements.length !== organization_list.children.length ||
        elements.some((element, index) => element !== organization_list.children[index]);
    if (has_changed) {
        organization_list.replaceChildren(...elements);
    }
    for (const [organization_id, button] of organization_buttons) {
        if (!button.isConnected) {
            organization_buttons.delete(organization_id);
        }
    }
}

function render_content(): void {
    const active_organization = state.organizations.find(
        ({organization_id}) => organization_id === state.active_organization_id,
    );
    if (add_organization_form !== undefined) {
        // Putting the form back in its place would lose the focus.
        if (!add_organization_form.isConnected) {
            content.replaceChildren(add_organization_form);
        }
    } else if (active_organization !== undefined && is_failure(active_organization.connection)) {
        show_connection_problem(active_organization, active_organization.connection);
    } else {
        content.replaceChildren();
    }
}

function show_connection_problem(organization: OrganizationSummary, failure: PageFailure): void {
    const {organization_id, name} = organization;
    const description = JSON.stringify([organization_id, name, failure]);
    if (shown_problem?.description !== description) {
        shown_problem = {description, element: make_connection_problem(organization, failure)};
    }
    if (!shown_problem.element.isConnected) {
        content.replaceChildren(shown_problem.element);
    }
}

function make_organization_button(organization_id: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.addEventListener("click", () => {
        close_form();
        void desktop_app.set_active_organization({organization_id});
    });
    return button;
}

function update_organization_button(
    button: HTMLButtonElement,
    {organization_id, name, unread_count}: OrganizationSummary,
): void {
    button.textContent = name;
    if (unread_count > 0) {
        button.textContent = $t(
            {
                defaultMessage:
                    "{name} ({count, plural, one {# unread message} other {# unread messages}})",
            },
            {name, count: unread_count},
        );
    }
    button.ariaCurrent = String(organization_id === state.active_organization_id);
}

function make_add_button(): HTMLButtonElement {
    const button = document.createElement("button");
    button.addEventListener("click", () => {
        open_form();
    });
    return button;
}

function make_form(): HTMLFormElement {
    return make_add_organization_form({on_added: close_form});
}

function open_form(): void {
    add_organization_form ??= make_form();
    render();
}

function close_form(): void {
    add_organization_form = undefined;
    render();
}

// The main process puts the organization's page on top of this element.
function report_content_bounds(): void {
    const {x, y, width, height} = content.getBoundingClientRect();
    const is_covered = add_organization_form !== undefined;
    void desktop_app.set_content_bounds(is_covered ? null : {x, y, width, height});
}

function send_unread_image(): void {
    const unread_count = state.wanted_unread_image;
    if (unread_count !== null) {
        void desktop_app.set_unread_image({
            unread_count,
            png_url: draw_unread_image(unread_count),
        });
    }
}

desktop_app.on_state((new_state) => {
    state = new_state;
    if (state.locale === shown_locale) {
        render();
    } else {
        void load_translation().then(render);
    }
    send_unread_image();
});
const download_sound = new Audio(new URL("sounds/ding.ogg", import.meta.url).href);
desktop_app.on_command((command) => {
    switch (command) {
        case "add_organization":
            open_form();
            break;
        case "play_download_sound":
            void download_sound.play();
            break;
        case "show_organization":
            close_form();
            break;
    }
});
// The main process has no such event.
addEventListener("online", () => {
    void desktop_app.retry_failed_connections();
});
new ResizeObserver(report_content_bounds).observe(content);
await load_translation();
render();
send_unread_image();
