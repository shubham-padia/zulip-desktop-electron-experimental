import {type BrowserWindow, app} from "electron/main";

import type {OrganizationSummary, ShellState} from "../shared/shell_ipc.ts";

import * as account_names from "./account_names.ts";
import type {ChangeSaver} from "./change_saver.ts";
import type {AppLanguage} from "./language.ts";
import type {ManagedOrganizations} from "./managed_organizations.ts";
import type {OrganizationIcons} from "./organization_icons.ts";
import type {OrganizationPages} from "./organization_pages.ts";
import type {Organization, OrganizationStore} from "./organization_store.ts";
import {find_unusable_field} from "./proxy.ts";
import {UNKNOWN_VERSION} from "./server_settings.ts";
import type {SettingsStore} from "./settings_store.ts";
import * as shell_protocol from "./shell_protocol.ts";
import type {UnreadTotal} from "./unread_total.ts";
import type {Updater} from "./updater.ts";

// Servers older than Zulip Server 4.0 do not work well with this app.
const MINIMUM_FEATURE_LEVEL = 65;

// The parts of the app that the shell displays.
export type ShellParts = {
    window: BrowserWindow;
    settings: SettingsStore;
    changes: ChangeSaver;
    organizations: OrganizationStore;
    managed_organizations: ManagedOrganizations;
    icons: OrganizationIcons;
    pages: OrganizationPages;
    unread_total: UnreadTotal;
    app_language: AppLanguage;
    // Undefined if this copy of the app does not know where its updates come from.
    updater: Updater | undefined;
    is_managed_configuration_damaged: boolean;
};

// Returns everything that the shell displays.
export function build_shell_state(parts: ShellParts): ShellState {
    const {
        window,
        settings,
        changes,
        organizations,
        pages,
        unread_total,
        app_language,
        updater,
        is_managed_configuration_damaged,
    } = parts;
    return {
        organizations: organizations.organizations.map((organization) =>
            summarize_organization(organization, parts),
        ),
        active_organization_id: organizations.active_organization?.organization_id ?? null,
        wanted_unread_image: unread_total.wanted_image,
        locale: app_language.translation.locale,
        settings: settings.current,
        locked_settings: settings.locked_names,
        is_proxy_left_to_user: settings.is_proxy_left_to_user,
        is_managed_configuration_damaged,
        // A damaged file is no mistake in one of these fields.
        unusable_proxy_field:
            settings.current.proxy_mode === "manual" && !is_managed_configuration_damaged
                ? find_unusable_field(settings.current)
                : null,
        is_full_screen: window.isFullScreen(),
        is_page_full_screen: pages.active_page?.is_full_screen ?? false,
        save_failure: changes.failure,
        app_version: app.getVersion(),
        update: updater?.status ?? {status: "unavailable"},
        updated_by_package_manager: updater?.updated_by_package_manager ?? false,
    };
}

function summarize_organization(
    organization: Organization,
    {organizations, managed_organizations, icons, pages}: ShellParts,
): OrganizationSummary {
    const {organization_id, url, icon_url, server_version, feature_level} = organization;
    const icon_name = icons.file_name(icon_url);
    const page = pages.get(organization_id);
    return {
        organization_id,
        name: pages.display_name(organization),
        is_named_as_logged_out: pages.is_named_as_logged_out(organization),
        url,
        account: account_names.describe_account(organization, organizations.organizations),
        icon_url: icon_name && shell_protocol.get_icon_address(icon_name),
        outdated_version:
            feature_level < MINIMUM_FEATURE_LEVEL && server_version !== UNKNOWN_VERSION
                ? server_version
                : null,
        connection: page?.connection ?? {status: "loading"},
        next_try_at: page?.next_try_at ?? null,
        unread_count: page?.unread_count ?? 0,
        is_loading: page?.is_loading ?? false,
        is_logged_out: page?.is_logged_out ?? false,
        can_go_back: page?.can_go_back ?? false,
        can_disconnect: managed_organizations.can_disconnect(organization),
    };
}
