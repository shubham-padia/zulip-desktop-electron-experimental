import * as z from "zod/mini";

import type {Connection, ServerFailure} from "./connection.ts";
import type {UnusableProxyField} from "./proxy_rules.ts";
import type {SaveFailure} from "./save_failure.ts";
import {
    type SettingName,
    type Settings,
    type SettingsChanges,
    settings_changes_schema,
} from "./settings.ts";
import type {UpdateStatus} from "./update.ts";

export type OrganizationSummary = {
    organization_id: string;
    // With the name of the user, if there is another account on the same server.
    name: string;
    // Whether the name already says that nobody is logged in.
    is_named_as_logged_out: boolean;
    url: string;
    // Only if there is another account on the same server, and somebody has
    // logged in.
    account: {mark: string; email: string} | null;
    // Null while the app has no copy of the icon.
    icon_url: string | null;
    // The version of a server that is too old for the web app to work well.
    outdated_version: string | null;
    connection: Connection;
    // When the app will try to connect again, in milliseconds like Date.now().
    next_try_at: number | null;
    unread_count: number;
    is_loading: boolean;
    is_logged_out: boolean;
    can_go_back: boolean;
    // False if the administrator of the computer wants the user to keep it.
    can_disconnect: boolean;
};

export type Language = {
    locale: string;
    // In the language itself.
    name: string;
};

export type SpellingLanguages = {
    available: readonly Language[];
    // The locales that the app uses, also when the user did not choose any.
    chosen: readonly string[];
};

const manual_proxy_schema = z.object({
    proxy_pac_url: z.string(),
    proxy_rules: z.string(),
    proxy_bypass_rules: z.string(),
});

type ManualProxy = z.infer<typeof manual_proxy_schema>;

export type ChosenFiles = {
    system_download_directory: string;
    can_save_downloads: boolean;
    can_read_custom_css: boolean;
};

export type Translation = {
    locale: string;
    // The English strings are the keys.
    messages: Record<string, string>;
};

export type FoundOrganization = {url: string; name: string; icon_url: string | null};

export type FindOrganizationResult =
    | ({status: "found"} & FoundOrganization)
    | {status: "already_added"; organization_id: string}
    | {status: "invalid_address"}
    // The URL is what the app made of the address.
    | (({status: "not_zulip"} | ServerFailure) & {url: string});

const content_bounds_schema = z.object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
});

const unread_image_schema = z.object({
    unread_count: z.int().check(z.minimum(1)),
    // A data: URL, which cannot make the main process load anything.
    png_url: z.string().check(z.startsWith("data:image/png;base64,")),
});

export type UnreadImage = z.infer<typeof unread_image_schema>;

// Everything that the shell displays.  The main process sends all of it again
// after each change, so that the shell never has to keep its own copy in step.
export type ShellState = {
    organizations: readonly OrganizationSummary[];
    active_organization_id: string | null;
    // The number of unread messages that the main process needs a picture of.
    // It cannot draw one itself.
    wanted_unread_image: number | null;
    // The shell gets the strings with "get_translation" when this changes.
    locale: string;
    settings: Settings;
    // The settings that the user cannot change.
    locked_settings: readonly SettingName[];
    // The administrator wants a manual proxy, but does not say which.  The app
    // connects directly until the user enters an address.
    is_proxy_left_to_user: boolean;
    // The app connects to nothing then.
    is_managed_configuration_damaged: boolean;
    // Why the app blocks all traffic, if the reason is in the saved settings.
    unusable_proxy_field: UnusableProxyField | null;
    is_full_screen: boolean;
    // The user watches a video of the page then, and leaves it with Esc.
    is_page_full_screen: boolean;
    save_failure: SaveFailure | null;
    app_version: string;
    update: UpdateStatus;
    // The app cannot install updates itself then.
    updated_by_package_manager: boolean;
};

// What the shell can ask of the main process.
export type ShellRequests = {
    get_state: {params: undefined; result: ShellState};
    get_translation: {params: undefined; result: Translation};
    // The languages that the user can choose from.
    get_languages: {params: undefined; result: readonly Language[]};
    find_organization: {params: {address: string}; result: FindOrganizationResult};
    // Takes the URL of an organization that find_organization has found, and the
    // address that led to it.  That can be an invitation, which this opens.
    // Returns why the organization could not be saved, or null.
    add_organization: {params: {url: string; address: string}; result: SaveFailure | null};
    // Opens the invitation at this address in an organization that is already
    // there.  Returns false if there is none, or if the user is not logged out.
    open_invitation: {params: {address: string}; result: boolean};
    // Adds the server of this organization once more, for another login.  The
    // address can be an invitation for that, which this opens.
    add_account: {params: {organization_id: string; address: string}; result: SaveFailure | null};
    // For when the computer is online again.
    retry_failed_connections: {params: undefined; result: undefined};
    retry_connection: {params: {organization_id: string}; result: undefined};
    set_active_organization: {params: {organization_id: string}; result: undefined};
    // Says where to show the active organization, or null to hide it.
    set_content_bounds: {
        params: z.infer<typeof content_bounds_schema> | null;
        result: undefined;
    };
    // Also true if it shows what is wrong with the connection.
    set_organization_shown: {params: boolean; result: undefined};
    // Answers once the menu is closed.
    open_organization_menu: {
        params: {organization_id: string; x: number; y: number};
        result: undefined;
    };
    // Moves it down the list, or up if the number is negative.
    move_organization: {
        params: {organization_id: string; step_count: number};
        result: undefined;
    };
    // Both do nothing while the user works in another app.
    focus_shell: {params: undefined; result: undefined};
    focus_page: {params: undefined; result: undefined};
    open_organization_settings: {params: {organization_id: string}; result: undefined};
    // Asks the user first.
    disconnect_organization: {params: {organization_id: string}; result: undefined};
    reload: {params: {organization_id: string}; result: undefined};
    go_back: {params: {organization_id: string}; result: undefined};
    // Repeats the change that could not be saved.
    retry_save: {params: undefined; result: undefined};
    dismiss_save_failure: {params: undefined; result: undefined};
    update_settings: {params: SettingsChanges; result: undefined};
    // Uses this proxy from now on, unless a field has to change first.
    set_up_proxy: {params: ManualProxy; result: UnusableProxyField | null};
    // These open a dialog, and change the setting if the user chooses something.
    choose_download_directory: {params: undefined; result: undefined};
    choose_custom_css: {params: undefined; result: undefined};
    // Saves a file with the logs in the download folder.  Returns whether that
    // worked.
    save_logs: {params: undefined; result: boolean};
    // Shows the last saved file in its folder.
    show_saved_logs: {params: undefined; result: undefined};
    restart_app: {params: undefined; result: undefined};
    // Deletes every login and setting, and restarts the app, if the user
    // confirms that.
    reset_app: {params: undefined; result: undefined};
    set_unread_image: {params: UnreadImage; result: undefined};
    check_for_updates: {params: undefined; result: undefined};
    // For a version that is available, or whose download failed.
    download_update: {params: undefined; result: undefined};
    // Restarts the app.
    install_update: {params: undefined; result: undefined};
    // macOS has none, because it detects the language itself.
    get_spelling_languages: {params: undefined; result: SpellingLanguages};
    check_chosen_files: {params: undefined; result: ChosenFiles};
};

export type ShellRequestName = keyof ShellRequests;

export const shell_request_schemas: {
    [Name in ShellRequestName]: z.ZodMiniType<ShellRequests[Name]["params"]>;
} = {
    get_state: z.undefined(),
    get_translation: z.undefined(),
    get_languages: z.undefined(),
    find_organization: z.object({address: z.string()}),
    add_organization: z.object({url: z.string(), address: z.string()}),
    open_invitation: z.object({address: z.string()}),
    add_account: z.object({organization_id: z.string(), address: z.string()}),
    retry_failed_connections: z.undefined(),
    retry_connection: z.object({organization_id: z.string()}),
    set_active_organization: z.object({organization_id: z.string()}),
    set_content_bounds: z.nullable(content_bounds_schema),
    set_organization_shown: z.boolean(),
    open_organization_menu: z.object({
        organization_id: z.string(),
        x: z.number(),
        y: z.number(),
    }),
    move_organization: z.object({organization_id: z.string(), step_count: z.int()}),
    focus_shell: z.undefined(),
    focus_page: z.undefined(),
    open_organization_settings: z.object({organization_id: z.string()}),
    disconnect_organization: z.object({organization_id: z.string()}),
    reload: z.object({organization_id: z.string()}),
    go_back: z.object({organization_id: z.string()}),
    retry_save: z.undefined(),
    dismiss_save_failure: z.undefined(),
    update_settings: settings_changes_schema,
    set_up_proxy: manual_proxy_schema,
    choose_download_directory: z.undefined(),
    choose_custom_css: z.undefined(),
    save_logs: z.undefined(),
    show_saved_logs: z.undefined(),
    restart_app: z.undefined(),
    reset_app: z.undefined(),
    set_unread_image: unread_image_schema,
    check_for_updates: z.undefined(),
    download_update: z.undefined(),
    install_update: z.undefined(),
    get_spelling_languages: z.undefined(),
    check_chosen_files: z.undefined(),
};

export const shell_request_names = Object.keys(shell_request_schemas).filter(
    (name): name is ShellRequestName => Object.hasOwn(shell_request_schemas, name),
);

export function get_shell_request_channel(name: ShellRequestName): string {
    return `shell-request:${name}`;
}

export const SHELL_STATE_CHANNEL = "shell-state";

// What the main process asks of the shell.  "add_organization" opens
// the form, and "show_organization" closes anything that covers the active
// organization.  "switch_area" moves the keyboard between the rail and what is
// beside it.
export type ShellCommand =
    | "add_organization"
    | "open_settings"
    | "play_download_sound"
    | "show_organization"
    | "switch_area";

export const SHELL_COMMAND_CHANNEL = "shell-command";

// Sends the ID of an organization after the user has moved it in the list.
export const ORGANIZATION_MOVED_CHANNEL = "organization-moved";

// The type of window.desktop_app in the shell.
export type DesktopApp = {
    [Name in ShellRequestName]: ShellRequests[Name]["params"] extends undefined
        ? () => Promise<ShellRequests[Name]["result"]>
        : (params: ShellRequests[Name]["params"]) => Promise<ShellRequests[Name]["result"]>;
} & {
    on_state: (listener: (state: ShellState) => void) => void;
    on_command: (listener: (command: ShellCommand) => void) => void;
    on_organization_moved: (listener: (organization_id: string) => void) => void;
};
