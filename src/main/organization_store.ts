import {randomUUID} from "node:crypto";
import {EventEmitter} from "node:events";
import {isDeepStrictEqual} from "node:util";

import assert from "minimalistic-assert";
import * as z from "zod/mini";

import type {User} from "../shared/organization_ipc.ts";

import type {JsonFile} from "./json_file.ts";
import {report_change} from "./report_change.ts";
import type {ServerSettings} from "./server_settings.ts";

// Keeps fields that it does not know, because a newer version of the app may
// have written them.
const organization_schema = z.looseObject({
    // Never changes and is never used again, unlike the position in the list.
    organization_id: z.string(),
    url: z.url({protocol: /^https?$/}),
    // The browser session that holds the login.
    session_partition: z.string(),
    name: z.string(),
    icon_url: z.nullable(z.string()),
    server_version: z.string(),
    feature_level: z.number(),
    // The address that the administrator of the computer chose, if the server
    // calls itself something else.
    administrator_address: z.optional(z.string()),
    // The addresses that the server has moved away from.
    earlier_urls: z.optional(z.array(z.url({protocol: /^https?$/}))),
    // Who was logged in the last time. The page says it again, so a damaged
    // one must not hide the organization.
    user: z.catch(z.optional(z.looseObject({full_name: z.string(), email: z.string()})), undefined),
});

export type Organization = z.infer<typeof organization_schema>;

type Addresses = Pick<Organization, "administrator_address" | "earlier_urls">;

const removed_organization_schema = z.object({
    url: z.url({protocol: /^https?$/}),
    session_partition: z.string(),
});

// An organization whose data is still on this computer.
export type RemovedOrganization = z.infer<typeof removed_organization_schema>;

const file_schema = z.looseObject({
    organizations: z.array(z.unknown()),
    removed_organizations: z.catch(z.array(z.unknown()), []),
    active_organization_id: z.catch(z.nullable(z.string()), null),
});

function is_complete(value: Record<string, unknown>): boolean {
    const {data} = file_schema.safeParse(value);
    return (
        data?.organizations.every((stored) => organization_schema.safeParse(stored).success) ??
        false
    );
}

// Owns the list of organizations, in the order that the user sees. Emits
// "change" after each change to the organizations or the choice of active
// organization.
export class OrganizationStore extends EventEmitter<{change: []}> {
    readonly #file: JsonFile;
    // Includes fields that a newer version may have written.
    readonly #stored_data: Record<string, unknown>;
    // Entries that this version cannot read. They stay in the file until the
    // user knows about them.
    #unreadable_organizations: readonly unknown[] = [];
    readonly #is_list_lost: boolean;
    #organizations: readonly Organization[];
    #removed_organizations: readonly RemovedOrganization[];
    #active_organization_id: string | null;
    // Whether the file may not have the last user or active organization.
    #is_unsaved = false;

    constructor(file: JsonFile) {
        super();
        this.#file = file;
        // The backup may have an organization that is damaged in the file.
        const {data} = file_schema.safeParse(
            file.read(is_complete) ?? file.read((value) => file_schema.safeParse(value).success),
        );
        this.#is_list_lost = file.damage === "lost";
        this.#stored_data = data ?? {};
        this.#organizations = this.#read_organizations(data?.organizations ?? []);
        this.#removed_organizations = (data?.removed_organizations ?? []).flatMap(
            (stored) => removed_organization_schema.safeParse(stored).data ?? [],
        );
        this.#active_organization_id = data?.active_organization_id ?? null;
    }

    // Whether the user has organizations that the app cannot show.
    get is_incomplete(): boolean {
        return this.#is_list_lost || this.#unreadable_organizations.length > 0;
    }

    get organizations(): readonly Organization[] {
        return this.#organizations;
    }

    get removed_organizations(): readonly RemovedOrganization[] {
        return this.#removed_organizations;
    }

    get active_organization(): Organization | undefined {
        return this.get(this.#active_organization_id) ?? this.#organizations[0];
    }

    get(organization_id: string | null): Organization | undefined {
        return this.#organizations.find(
            (organization) => organization.organization_id === organization_id,
        );
    }

    add(server_settings: ServerSettings & Addresses): Organization {
        const organization_id = randomUUID();
        const organization = {
            ...server_settings,
            organization_id,
            session_partition: get_session_partition(organization_id),
        };
        this.#save([...this.#organizations, organization]);
        return organization;
    }

    // Adds the server of an organization once more. Without the addresses, the
    // app would not know that the administrator has chosen this server too.
    add_account({
        url,
        name,
        icon_url,
        server_version,
        feature_level,
        administrator_address,
        earlier_urls,
    }: Organization): Organization {
        return this.add({
            url,
            name,
            icon_url,
            server_version,
            feature_level,
            ...(administrator_address !== undefined && {administrator_address}),
            ...(earlier_urls !== undefined && {earlier_urls}),
        });
    }

    update(organization_id: string, changes: Partial<ServerSettings> & Addresses): void {
        const organization = this.get(organization_id);
        if (organization !== undefined) {
            this.#save(replace_organization(this.#organizations, {...organization, ...changes}));
        }
    }

    // Saves the first name at once. A page could keep the disk busy with new
    // ones, so they wait for the next change or for save_unsaved().
    set_user(organization_id: string, {full_name, email}: User): void {
        const organization = this.get(organization_id);
        if (organization === undefined) {
            return;
        }
        const user = {...organization.user, full_name, email};
        if (isDeepStrictEqual(organization.user, user)) {
            return;
        }
        this.#organizations = replace_organization(this.#organizations, {...organization, user});
        this.#is_unsaved = true;
        if (organization.user === undefined) {
            this.save_unsaved();
        }
        report_change(this.rawListeners("change"));
    }

    // Call this when the app quits.
    save_unsaved(): void {
        if (this.#is_unsaved) {
            try {
                this.#write();
            } catch (error) {
                console.error("Could not save the organizations.", error);
            }
        }
    }

    // Moves an organization down the list, or up if the number is negative. It
    // stops at the ends.
    move_by(organization_id: string, step_count: number): void {
        const {old_position, new_position} = this.#find_move(organization_id, step_count);
        if (new_position === old_position) {
            return;
        }
        const moved = this.#organizations[old_position];
        assert(moved !== undefined);
        this.#save(
            this.#organizations.toSpliced(old_position, 1).toSpliced(new_position, 0, moved),
            // Without a choice, the first one is active.
            this.active_organization?.organization_id,
        );
    }

    can_move_by(organization_id: string, step_count: number): boolean {
        const {old_position, new_position} = this.#find_move(organization_id, step_count);
        return new_position !== old_position;
    }

    // If this is the active organization, the one that takes its place in the
    // list becomes active, or else the last one.
    remove(organization_id: string): void {
        const index = this.#organizations.findIndex(
            (organization) => organization.organization_id === organization_id,
        );
        const removed = this.#organizations[index];
        if (removed === undefined) {
            return;
        }
        const others = this.#organizations.toSpliced(index, 1);
        const is_active = this.active_organization?.organization_id === organization_id;
        const new_active = is_active ? (others[index] ?? others.at(-1)) : this.active_organization;
        const {url, earlier_urls = [], session_partition} = removed;
        this.#save(others, new_active?.organization_id ?? null, [
            ...this.#removed_organizations,
            ...[url, ...earlier_urls].map((old_url) => ({url: old_url, session_partition})),
        ]);
    }

    // For when the user knows that some are missing. A copy of the damaged file
    // stays.
    forget_unreadable(): void {
        const unreadable_organizations = this.#unreadable_organizations;
        this.#unreadable_organizations = [];
        try {
            this.#save(this.#organizations);
        } catch (error) {
            this.#unreadable_organizations = unreadable_organizations;
            throw error;
        }
    }

    // For when the data of a removed organization is gone.
    forget_removed(removed: RemovedOrganization): void {
        this.#save(
            this.#organizations,
            this.#active_organization_id,
            this.#removed_organizations.filter((other) => other !== removed),
        );
    }

    set_active(organization_id: string): void {
        if (this.get(organization_id) === undefined) {
            return;
        }
        if (this.#active_organization_id !== organization_id) {
            this.#active_organization_id = organization_id;
            // This only matters at the next start, so let the user go on.
            void this.#save_choice();
        }
        report_change(this.rawListeners("change"));
    }

    async #save_choice(): Promise<void> {
        this.#is_unsaved = true;
        const organizations = this.#organizations;
        const is_saved = await this.#file.write_later(this.#to_json());
        // The app may have learned the name of a user in the meantime.
        if (is_saved && organizations === this.#organizations) {
            this.#is_unsaved = false;
        }
    }

    #find_move(
        organization_id: string,
        step_count: number,
    ): {old_position: number; new_position: number} {
        const old_position = this.#organizations.findIndex(
            (organization) => organization.organization_id === organization_id,
        );
        const last_position = this.#organizations.length - 1;
        return {
            old_position,
            new_position:
                old_position === -1
                    ? old_position
                    : Math.max(0, Math.min(old_position + step_count, last_position)),
        };
    }

    // One damaged organization must not take the others with it.
    #read_organizations(stored_organizations: unknown[]): Organization[] {
        const organizations = [];
        const unreadable_organizations = [];
        const organization_ids = new Set<string>();
        for (const stored of stored_organizations) {
            const result = organization_schema.safeParse(stored);
            if (result.success) {
                // Somebody may have copied an entry by hand. With the same ID,
                // each of the two would close the page of the other.
                const organization_id = organization_ids.has(result.data.organization_id)
                    ? randomUUID()
                    : result.data.organization_id;
                organization_ids.add(organization_id);
                organizations.push({...result.data, organization_id});
            } else {
                console.error("Ignoring an organization that cannot be read.", result.error);
                unreadable_organizations.push(stored);
            }
        }
        this.#unreadable_organizations = unreadable_organizations;
        return organizations;
    }

    #save(
        organizations: readonly Organization[],
        active_organization_id = this.#active_organization_id,
        removed_organizations = this.#removed_organizations,
    ): void {
        // If this fails, the app goes on without the change.
        this.#write(organizations, active_organization_id, removed_organizations);
        this.#organizations = organizations;
        this.#removed_organizations = removed_organizations;
        this.#active_organization_id = active_organization_id;
        report_change(this.rawListeners("change"));
    }

    #write(
        organizations = this.#organizations,
        active_organization_id = this.#active_organization_id,
        removed_organizations = this.#removed_organizations,
    ): void {
        this.#file.write(
            this.#to_json(organizations, active_organization_id, removed_organizations),
        );
        this.#is_unsaved = false;
    }

    #to_json(
        organizations = this.#organizations,
        active_organization_id = this.#active_organization_id,
        removed_organizations = this.#removed_organizations,
    ): Record<string, unknown> {
        return {
            ...this.#stored_data,
            organizations: [...organizations, ...this.#unreadable_organizations],
            removed_organizations,
            active_organization_id,
        };
    }
}

function replace_organization(
    organizations: readonly Organization[],
    changed: Organization,
): readonly Organization[] {
    return organizations.map((organization) =>
        organization.organization_id === changed.organization_id ? changed : organization,
    );
}

// Each organization has its own logins.
export function get_session_partition(organization_id: string): string {
    return `persist:organization-${organization_id}`;
}
