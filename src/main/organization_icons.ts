import {createHash} from "node:crypto";
import {EventEmitter} from "node:events";
import fs from "node:fs";
import path from "node:path";
import {setTimeout} from "node:timers/promises";

import type {OrganizationStore} from "./organization_store.ts";
import {read_response} from "./read_response.ts";
import {replace_file} from "./replace_file.ts";
import type {Fetch} from "./server_settings.ts";

// Leaves out SVG, which is a document that can contain scripts and links.
const EXTENSIONS = new Map([
    ["image/gif", ".gif"],
    ["image/jpeg", ".jpg"],
    ["image/png", ".png"],
    ["image/webp", ".webp"],
]);

const MAXIMUM_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MILLISECONDS = 30_000;
const PREVIEW_TIMEOUT_MILLISECONDS = 500;
const TIME_BETWEEN_TRIES_MILLISECONDS = 5 * 60 * 1000;

// Keeps a copy of each organization's icon, so that the list looks the same
// while a server is down.  The shell never loads anything from a server.
// Emits "change" when an icon arrives.
export class OrganizationIcons extends EventEmitter<{change: []}> {
    readonly directory: string;
    readonly #fetch: Fetch;
    readonly #organizations: OrganizationStore;
    // The name of the copy of each address.
    readonly #file_names = new Map<string, string>();
    // When the app last asked for each address, like performance.now().
    readonly #request_times = new Map<string, number>();

    constructor({
        directory,
        organizations,
        fetch,
    }: {
        directory: string;
        organizations: OrganizationStore;
        fetch: Fetch;
    }) {
        super();
        this.directory = directory;
        this.#organizations = organizations;
        this.#fetch = fetch;
        this.#find_copies();
        this.fetch_missing();
        organizations.on("change", () => {
            this.fetch_missing();
        });
    }

    // Returns null while there is no copy of the icon.
    file_name(icon_url: string | null): string | null {
        return this.#file_names.get(icon_url ?? "") ?? null;
    }

    // For an organization that is not in the store yet.  Does not wait long,
    // because the icon is only decoration.
    async fetch_file_name(icon_url: string | null): Promise<string | null> {
        if (icon_url !== null && !this.#file_names.has(icon_url)) {
            await Promise.race([
                this.#fetch_icon(icon_url),
                setTimeout(PREVIEW_TIMEOUT_MILLISECONDS),
            ]);
        }
        return this.file_name(icon_url);
    }

    // For when a server that did not answer is back.
    retry(icon_url: string | null): void {
        this.#request_times.delete(icon_url ?? "");
        this.fetch_missing();
    }

    fetch_missing(): void {
        for (const {icon_url} of this.#organizations.organizations) {
            if (
                icon_url !== null &&
                !this.#file_names.has(icon_url) &&
                performance.now() - (this.#request_times.get(icon_url) ?? -Infinity) >=
                    TIME_BETWEEN_TRIES_MILLISECONDS
            ) {
                this.#request_times.set(icon_url, performance.now());
                void this.#fetch_icon(icon_url);
            }
        }
    }

    // Deletes the copies that no organization uses.  The address of an icon
    // changes with the icon.
    #find_copies(): void {
        let existing_names: string[];
        try {
            existing_names = fs.readdirSync(this.directory);
        } catch {
            // There are no copies yet.
            return;
        }
        const names_in_use = new Set<string>();
        for (const {icon_url} of this.#organizations.organizations) {
            const name = existing_names.find(
                (existing_name) =>
                    icon_url !== null && path.parse(existing_name).name === hash(icon_url),
            );
            if (icon_url !== null && name !== undefined) {
                this.#file_names.set(icon_url, name);
                names_in_use.add(name);
            }
        }
        for (const name of existing_names) {
            if (!names_in_use.has(name)) {
                try {
                    fs.rmSync(path.join(this.directory, name), {force: true});
                } catch (error) {
                    // The app can start with it, for example if the folder is
                    // read-only.
                    console.error("Could not delete an old icon.", error);
                }
            }
        }
    }

    async #fetch_icon(icon_url: string): Promise<void> {
        try {
            const response = await this.#fetch(icon_url, {
                signal: AbortSignal.timeout(TIMEOUT_MILLISECONDS),
            });
            const [content_type] = (response.headers.get("Content-Type") ?? "").split(";", 1);
            const extension = EXTENSIONS.get(content_type ?? "");
            if (!response.ok || extension === undefined) {
                throw new Error(`Got ${response.status} ${content_type}.`);
            }
            const content = await read_response(response, MAXIMUM_BYTES);
            if (content === "too_large") {
                throw new Error("The icon is too large.");
            }
            if (this.#file_names.has(icon_url)) {
                // The app asked twice, for example because the server is back.
                // On Windows, nobody can replace a copy while the shell reads it.
                return;
            }
            const file_name = hash(icon_url) + extension;
            fs.mkdirSync(this.directory, {recursive: true});
            const file_path = path.join(this.directory, file_name);
            // A part of an icon would look like a copy at the next start.
            fs.writeFileSync(`${file_path}.new`, content, {flush: true});
            replace_file(`${file_path}.new`, file_path);
            this.#file_names.set(icon_url, file_name);
            this.emit("change");
        } catch (error) {
            console.error("Could not save the icon of an organization.", error);
        }
    }
}

function hash(icon_url: string): string {
    return createHash("sha256").update(icon_url).digest("hex");
}
