import path from "node:path";

import {type WebContents, app} from "electron/main";

import type {ShellState} from "../shared/shell_ipc.ts";

import {add_organization} from "./add_organization.ts";
import {JsonFile} from "./json_file.ts";
import {managed_configuration_path, read_managed_configuration} from "./managed_configuration.ts";
import {OrganizationPages} from "./organization_pages.ts";
import {OrganizationStore} from "./organization_store.ts";
import {SettingsStore} from "./settings_store.ts";
import {handle_shell_requests, send_shell_state} from "./shell_ipc.ts";
import {register_shell_scheme, serve_shell} from "./shell_protocol.ts";
import {create_shell_window} from "./shell_window.ts";
import {hide_on_close, show_window} from "./window_visibility.ts";

// Starts the app without showing its window.
const HIDDEN_SWITCH = "hidden";

async function run_app(): Promise<void> {
    register_shell_scheme();
    await app.whenReady();
    serve_shell(path.join(import.meta.dirname, "../shell"));

    const managed_configuration = read_managed_configuration(
        managed_configuration_path(process.platform),
    );
    // zulip-desktop keeps its files in a folder named "config", which must stay
    // as it is for people who go back to it.
    const state_directory = path.join(app.getPath("userData"), "state");
    const settings = new SettingsStore(
        new JsonFile(path.join(state_directory, "settings.json")),
        managed_configuration.settings,
    );

    const window = create_shell_window();
    hide_on_close(window, settings);
    const organizations = new OrganizationStore(
        new JsonFile(path.join(state_directory, "organizations.json")),
    );
    const pages = new OrganizationPages(window, organizations);
    connect_shell({shell: window.webContents, settings, organizations, pages});
    if (!app.commandLine.hasSwitch(HIDDEN_SWITCH) && !settings.current.start_hidden) {
        window.once("ready-to-show", () => {
            window.show();
        });
    }
    app.on("second-instance", (_event, command_line) => {
        if (!command_line.includes(`--${HIDDEN_SWITCH}`)) {
            show_window(window);
        }
    });
    // macOS sends this when the user clicks the Dock icon.
    app.on("activate", () => {
        show_window(window);
    });
    app.on("window-all-closed", () => {
        app.quit();
    });
}

function connect_shell({
    shell,
    settings,
    organizations,
    pages,
}: {
    shell: WebContents;
    settings: SettingsStore;
    organizations: OrganizationStore;
    pages: OrganizationPages;
}): void {
    function get_state(): ShellState {
        return {
            organizations: organizations.organizations.map(({organization_id, name, url}) => ({
                organization_id,
                name,
                url,
            })),
            active_organization_id: organizations.active_organization?.organization_id ?? null,
            settings: settings.current,
            locked_settings: settings.locked_names,
        };
    }

    function send_state(): void {
        send_shell_state(shell, get_state());
    }

    handle_shell_requests(shell, {
        get_state,
        add_organization: async (params) => add_organization(organizations, params),
        set_active_organization({organization_id}) {
            organizations.set_active(organization_id);
        },
        set_content_bounds(content_bounds) {
            pages.set_content_bounds(content_bounds);
        },
        update_settings(changes) {
            settings.update(changes);
        },
    });
    organizations.on("change", send_state);
    settings.on("change", send_state);
}

async function main(): Promise<void> {
    // Two copies of the app would overwrite each other's files.
    if (!app.requestSingleInstanceLock()) {
        app.quit();
        return;
    }

    try {
        await run_app();
    } catch (error) {
        console.error(error);
        app.exit(1);
    }
}

// By default, Electron shows a dialog that blocks the app.
process.on("uncaughtException", (error) => {
    console.error(error);
});

// This cannot be awaited, because Electron is not ready until this module
// has been evaluated.
void main();
