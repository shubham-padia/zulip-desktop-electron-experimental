import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";

const organization_list = document.querySelector("#organization-list")!;
const content = document.querySelector("#content")!;

// The elements stay the same while the state changes.  Otherwise, a keyboard
// user would lose the focus with every change.
const organization_buttons = new Map<string, HTMLButtonElement>();
let state = await desktop_app.get_state();

function render(): void {
    const elements = state.organizations.map((organization) => {
        const {organization_id} = organization;
        const button =
            organization_buttons.get(organization_id) ?? make_organization_button(organization_id);
        organization_buttons.set(organization_id, button);
        update_organization_button(button, organization);
        return button;
    });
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

function make_organization_button(organization_id: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.addEventListener("click", () => {
        void desktop_app.set_active_organization({organization_id});
    });
    return button;
}

function update_organization_button(
    button: HTMLButtonElement,
    {organization_id, name}: OrganizationSummary,
): void {
    button.textContent = name;
    button.ariaCurrent = String(organization_id === state.active_organization_id);
}

// The main process puts the organization's page on top of this element.
function report_content_bounds(): void {
    const {x, y, width, height} = content.getBoundingClientRect();
    void desktop_app.set_content_bounds({x, y, width, height});
}

desktop_app.on_state((new_state: ShellState) => {
    state = new_state;
    render();
});
new ResizeObserver(report_content_bounds).observe(content);
render();
