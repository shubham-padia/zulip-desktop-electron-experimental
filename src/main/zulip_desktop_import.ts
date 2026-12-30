import {randomUUID} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type {Rectangle} from "electron/main";
import * as z from "zod/mini";

import {clean_text} from "../shared/clean_text.ts";

import * as json_file from "./json_file.ts";
import type {JsonFile} from "./json_file.ts";
import {convert_legacy_user_settings} from "./legacy_settings.ts";
import {type Organization, get_session_partition} from "./organization_store.ts";
import {UNKNOWN_VERSION} from "./server_settings.ts";
import {type WindowState, window_bounds_schema} from "./window_state.ts";

// zulip-desktop writes an empty object until the user adds an organization.
const organization_list_schema = z.pipe(
    z.object({
        domains: z._default(z.array(z.unknown()), []),
        // The oldest versions had one organization.
        domain: z.optional(z.unknown()),
    }),
    z.transform(({domains, domain}) =>
        domains.length === 0 && typeof domain === "string" ? [{url: domain}] : domains,
    ),
);

// The list of this app.
const saved_list_schema = z.looseObject({
    organizations: z._default(z.array(z.unknown()), []),
    active_organization_id: z.optional(z.nullable(z.string())),
});

const import_problem_schema = z.object({
    is_list_damaged: z.boolean(),
    is_reported: z.boolean(),
});

type ImportProblem = z.infer<typeof import_problem_schema>;

const organization_schema = z.pipe(
    z.object({
        url: z.url({protocol: /^https?$/}),
        // Files from old versions lack some of these.
        alias: z.catch(z.string(), ""),
        zulipVersion: z.catch(z.string(), UNKNOWN_VERSION),
        zulipFeatureLevel: z.catch(z.number(), 0),
    }),
    z.transform((stored): Organization => {
        const {origin, host} = new URL(stored.url);
        const organization_id = randomUUID();
        return {
            organization_id,
            url: origin,
            // The login stays in zulip-desktop, so the user has to log in again.
            session_partition: get_session_partition(organization_id),
            name: clean_text(stored.alias) ?? host,
            // zulip-desktop only has the path of a copy.
            icon_url: null,
            server_version: clean_text(stored.zulipVersion) ?? UNKNOWN_VERSION,
            feature_level: stored.zulipFeatureLevel,
        };
    }),
);

const window_mode_schema = z.object({
    isMaximized: z._default(z.boolean(), false),
    isFullScreen: z._default(z.boolean(), false),
});

const settings_schema = z.record(z.string(), z.unknown());

// These copy the user's data from zulip-desktop. That happens once, and never
// changes the files, because people can use both apps.

// Both apps have their folder in the same place. Old versions of zulip-desktop
// kept their files directly in it.
export function find_zulip_desktop_directory(user_data_directory: string): string {
    const old_user_data_directory = path.join(path.dirname(user_data_directory), "Zulip");
    const directory = path.join(old_user_data_directory, "config");
    return fs.existsSync(directory) ? directory : old_user_data_directory;
}

type SettingsImport = {
    // The settings, if they could not be saved. The app needs them anyway,
    // because the user may have to use a proxy.
    unsaved_settings?: Record<string, unknown>;
    // Whether to tell the user that their settings are lost. Each start says so
    // until this app has saved its own.
    is_damaged: boolean;
};

export function import_settings(zulip_desktop_directory: string, file: JsonFile): SettingsImport {
    if (fs.existsSync(file.file_path)) {
        return {is_damaged: false};
    }
    const old_settings = read_settings(zulip_desktop_directory);
    if (old_settings === undefined) {
        return {is_damaged: fs.existsSync(get_settings_path(zulip_desktop_directory))};
    }
    const settings = convert_legacy_user_settings(old_settings);
    // Two apps would start then.
    delete settings["start_at_login"];
    if (Object.keys(settings).length === 0) {
        return {is_damaged: false};
    }
    try {
        // SettingsStore checks the values when it reads the file.
        file.write(settings);
        return {is_damaged: false};
    } catch (error) {
        console.error("Could not save the imported settings.", error);
        return {unsaved_settings: settings, is_damaged: false};
    }
}

export function import_window_state(
    zulip_desktop_directory: string,
    file: JsonFile,
    default_bounds: Rectangle,
): void {
    const old_path = path.join(zulip_desktop_directory, "window-state.json");
    if (fs.existsSync(file.file_path) || !fs.existsSync(old_path)) {
        return;
    }
    const old_state = read_json(old_path);
    const mode = window_mode_schema.safeParse(old_state).data;
    if (mode === undefined) {
        return;
    }
    const {isMaximized: is_maximized, isFullScreen: is_full_screen} = mode;
    const old_bounds = window_bounds_schema.safeParse(old_state).data;
    if (old_bounds === undefined && !is_maximized && !is_full_screen) {
        return;
    }
    // zulip-desktop has no position for a window that was always maximized.
    const state: WindowState = {
        bounds: old_bounds ?? default_bounds,
        is_maximized,
        is_full_screen,
    };
    try {
        file.write(state);
    } catch (error) {
        // The app can start without it.
        console.error("Could not save the imported position of the window.", error);
    }
}

// Returns whether to tell the user that some organizations are missing.
export function import_organizations({
    zulip_desktop_directory,
    organizations_file,
    import_file,
}: {
    zulip_desktop_directory: string;
    organizations_file: JsonFile;
    // Remembers a problem, because the window may not open at this start.
    import_file: JsonFile;
}): boolean {
    const list_path = path.join(zulip_desktop_directory, "domain.json");
    const problem = read_import_problem(import_file);
    const is_done = fs.existsSync(organizations_file.file_path) && !problem?.is_list_damaged;
    if (is_done || !fs.existsSync(list_path)) {
        return problem?.is_reported === false;
    }

    const list = organization_list_schema.safeParse(read_json(list_path));
    if (!list.success) {
        // Tell the user once, but try again at each start.
        const is_reported = problem?.is_reported ?? false;
        write_import_problem(import_file, {is_list_damaged: true, is_reported});
        return !is_reported;
    }
    const imported = list.data.map((stored) => import_organization(stored));
    // This is a position in the list.
    const active_index = read_settings(zulip_desktop_directory)?.["lastActiveTab"];
    const active_url = typeof active_index === "number" ? imported[active_index]?.url : undefined;
    try {
        // The user or the administrator may have added some since the last try.
        const saved = saved_list_schema.parse(organizations_file.read() ?? {});
        const saved_urls = new Set(
            saved.organizations.map((organization) => read_url(organization)),
        );
        const organizations = remove_duplicates(
            imported.filter((organization) => organization !== undefined),
        ).filter(({url}) => !saved_urls.has(url));
        organizations_file.write({
            ...saved,
            organizations: [...saved.organizations, ...organizations],
            active_organization_id:
                saved.active_organization_id ??
                organizations.find(({url}) => url === active_url)?.organization_id ??
                null,
        });
    } catch (error) {
        // The next start tries again.
        console.error("Could not save the imported organizations.", error);
        return true;
    }
    const is_something_missing = imported.includes(undefined);
    if (is_something_missing || problem !== undefined) {
        write_import_problem(import_file, {
            is_list_damaged: false,
            is_reported: !is_something_missing,
        });
    }
    return is_something_missing;
}

export function record_import_report(import_file: JsonFile): void {
    const problem = read_import_problem(import_file);
    if (problem !== undefined) {
        write_import_problem(import_file, {...problem, is_reported: true});
    }
}

function read_import_problem(import_file: JsonFile): ImportProblem | undefined {
    try {
        return import_problem_schema.safeParse(import_file.read()).data;
    } catch (error) {
        console.error("Could not read whether the import had a problem.", error);
        return undefined;
    }
}

function write_import_problem(import_file: JsonFile, problem: ImportProblem): void {
    try {
        import_file.write(problem);
    } catch (error) {
        console.error("Could not save that the import had a problem.", error);
    }
}

function read_url(organization: unknown): string | undefined {
    return z.object({url: z.string()}).safeParse(organization).data?.url;
}

function get_settings_path(zulip_desktop_directory: string): string {
    return path.join(zulip_desktop_directory, "settings.json");
}

function read_settings(zulip_desktop_directory: string): Record<string, unknown> | undefined {
    return settings_schema.safeParse(read_json(get_settings_path(zulip_desktop_directory))).data;
}

function import_organization(stored: unknown): Organization | undefined {
    const result = organization_schema.safeParse(stored);
    if (!result.success) {
        console.error("Not importing an organization that cannot be read.", result.error);
    }
    return result.data;
}

// zulip-desktop could list an organization twice, if its address was typed in
// different ways.
function remove_duplicates(organizations: Organization[]): Organization[] {
    return organizations.filter(
        ({url}, index) => organizations.findIndex((other) => other.url === url) === index,
    );
}

function read_json(file_path: string): unknown {
    try {
        return JSON.parse(fs.readFileSync(file_path, "utf8"));
    } catch (error) {
        if (!json_file.is_file_missing(error)) {
            console.error(
                `Not importing ${file_path}, because it cannot be read.`,
                json_file.describe_read_error(error),
            );
        }
        return undefined;
    }
}
