import {createHash} from "node:crypto";
import {EventEmitter} from "node:events";
import fs from "node:fs";
import path from "node:path";
import {setTimeout} from "node:timers/promises";

import type {OrganizationStore} from "./organization_store.ts";
import {read_response} from "./read_response.ts";
import {replace_file} from "./replace_file.ts";
import type {Fetch} from "./server_settings.ts";

const MAX_BYTES = 5 * 1024 * 1024;

// Zulip makes icons of 100 pixels. In memory, a picture has four bytes for each
// pixel, so a small file could take gigabytes.
const MAX_SIDE_PIXELS = 2048;
// The signature of a PNG, then the length 13 and the name IHDR. The width and
// the height follow.
const PNG_START = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

const TIMEOUT_MS = 30_000;
const PREVIEW_TIMEOUT_MS = 500;
const TIME_BETWEEN_TRIES_MS = 5 * 60 * 1000;

// Keeps a copy of each organization's icon, so that the list looks the same
// while a server is down. The shell never loads anything from a server.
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
            this.#delete_unused();
            this.fetch_missing();
        });
    }

    // Returns null while there is no copy of the icon.
    file_name(icon_url: string | null): string | null {
        return this.#file_names.get(icon_url ?? "") ?? null;
    }

    // For an organization that is not in the store yet. Does not wait long,
    // because the icon is only decoration.
    async fetch_file_name(icon_url: string | null): Promise<string | null> {
        if (icon_url !== null && !this.#file_names.has(icon_url)) {
            await Promise.race([this.#fetch_icon(icon_url), setTimeout(PREVIEW_TIMEOUT_MS)]);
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
                    TIME_BETWEEN_TRIES_MS
            ) {
                this.#request_times.set(icon_url, performance.now());
                void this.#fetch_icon(icon_url);
            }
        }
    }

    // Deletes the copies that no organization uses. The address of an icon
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
            if (icon_url === null) {
                continue;
            }
            const name = get_copy_name(icon_url);
            if (existing_names.includes(name)) {
                this.#file_names.set(icon_url, name);
                names_in_use.add(name);
            }
        }
        for (const name of existing_names) {
            if (!names_in_use.has(name)) {
                this.#delete_copy(name);
            }
        }
    }

    // A server can give an organization any number of icons.
    #delete_unused(): void {
        const urls_in_use = new Set(
            this.#organizations.organizations.map(({icon_url}) => icon_url),
        );
        for (const [icon_url, name] of this.#file_names) {
            if (!urls_in_use.has(icon_url)) {
                this.#file_names.delete(icon_url);
                this.#request_times.delete(icon_url);
                this.#delete_copy(name);
            }
        }
    }

    #delete_copy(name: string): void {
        try {
            fs.rmSync(path.join(this.directory, name), {force: true});
        } catch (error) {
            // The app can go on with it, for example if the folder is read-only.
            console.error("Could not delete an old icon.", error);
        }
    }

    async #fetch_icon(icon_url: string): Promise<void> {
        try {
            const response = await this.#fetch(icon_url, {
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (!response.ok) {
                throw new Error(`Got ${response.status}.`);
            }
            const content = await read_response(response, MAX_BYTES);
            if (content === "too_large") {
                throw new Error("The icon is too large.");
            }
            if (!is_small_png(content)) {
                throw new Error("The icon is no PNG picture, is animated, or has too many pixels.");
            }
            if (this.#file_names.has(icon_url)) {
                // The app asked twice, for example because the server is back.
                // On Windows, nobody can replace a copy while the shell reads it.
                return;
            }
            const file_name = get_copy_name(icon_url);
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

// Zulip makes a PNG of each icon. The start of another type can say one size
// while the browser shows a larger one. An SVG can contain scripts and links.
function is_small_png(content: Uint8Array): boolean {
    const start = Buffer.from(content.subarray(0, PNG_START.length + 8));
    if (start.length < PNG_START.length + 8 || !start.subarray(0, -8).equals(PNG_START)) {
        return false;
    }
    const width = start.readUInt32BE(PNG_START.length);
    const height = start.readUInt32BE(PNG_START.length + 4);
    // Chromium can keep many pictures of an animation in memory.
    const is_animated = Buffer.from(content).includes("acTL");
    return Math.max(width, height) <= MAX_SIDE_PIXELS && !is_animated;
}

function get_copy_name(icon_url: string): string {
    return `${createHash("sha256").update(icon_url).digest("hex")}.png`;
}
