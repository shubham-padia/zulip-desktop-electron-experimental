import {randomUUID} from "node:crypto";
import {EventEmitter} from "node:events";

import * as z from "zod/mini";

import type {JsonFile} from "./json_file.ts";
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
});

export type Organization = z.infer<typeof organization_schema>;

const file_schema = z.looseObject({
    organizations: z.array(z.unknown()),
    active_organization_id: z.catch(z.nullable(z.string()), null),
});

function is_complete(value: Record<string, unknown>): boolean {
    const {data} = file_schema.safeParse(value);
    return (
        data?.organizations.every((stored) => organization_schema.safeParse(stored).success) ??
        false
    );
}

// Owns the list of organizations, in the order that the user sees.  Emits
// "change" after each change to the organizations or the choice of active
// organization.
export class OrganizationStore extends EventEmitter<{change: []}> {
    readonly #file: JsonFile;
    // Includes fields that a newer version may have written.
    readonly #stored_data: Record<string, unknown>;
    // Entries that this version cannot read.  They stay in the file until the
    // user knows about them.
    #unreadable_organizations: readonly unknown[] = [];
    readonly #is_list_lost: boolean;
    #organizations: readonly Organization[];
    #active_organization_id: string | null;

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
        this.#active_organization_id = data?.active_organization_id ?? null;
    }

    // Whether the user has organizations that the app cannot show.
    get is_incomplete(): boolean {
        return this.#is_list_lost || this.#unreadable_organizations.length > 0;
    }

    get organizations(): readonly Organization[] {
        return this.#organizations;
    }

    get active_organization(): Organization | undefined {
        return this.get(this.#active_organization_id) ?? this.#organizations[0];
    }

    get(organization_id: string | null): Organization | undefined {
        return this.#organizations.find(
            (organization) => organization.organization_id === organization_id,
        );
    }

    add(server_settings: ServerSettings): Organization {
        const organization_id = randomUUID();
        const organization = {
            ...server_settings,
            organization_id,
            session_partition: `persist:organization-${organization_id}`,
        };
        this.#save([...this.#organizations, organization]);
        return organization;
    }

    update(organization_id: string, changes: Partial<ServerSettings>): void {
        this.#save(
            this.#organizations.map((organization) =>
                organization.organization_id === organization_id
                    ? {...organization, ...changes}
                    : organization,
            ),
        );
    }

    remove(organization_id: string): void {
        this.#save(
            this.#organizations.filter(
                (organization) => organization.organization_id !== organization_id,
            ),
        );
    }

    // For when the user knows that some are missing.  A copy of the damaged file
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

    set_active(organization_id: string): void {
        if (this.get(organization_id) === undefined) {
            return;
        }
        try {
            this.#save(this.#organizations, organization_id);
        } catch (error) {
            // Only matters at the next start, so let the user go on.
            console.error("Could not save the active organization.", error);
            this.#active_organization_id = organization_id;
            this.emit("change");
        }
    }

    // One damaged organization must not take the others with it.
    #read_organizations(stored_organizations: unknown[]): Organization[] {
        const organizations = [];
        const unreadable_organizations = [];
        for (const stored of stored_organizations) {
            const result = organization_schema.safeParse(stored);
            if (result.success) {
                organizations.push(result.data);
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
    ): void {
        // If this fails, the app goes on with what is in the file.
        this.#file.write({
            ...this.#stored_data,
            organizations: [...organizations, ...this.#unreadable_organizations],
            active_organization_id,
        });
        this.#organizations = organizations;
        this.#active_organization_id = active_organization_id;
        this.emit("change");
    }
}
