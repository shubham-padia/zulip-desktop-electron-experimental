import fs from "node:fs";
import path from "node:path";

import * as z from "zod/mini";

import {get_error_code} from "./error_code.ts";
import {replace_file} from "./replace_file.ts";

const WRITE_OPTIONS = {flush: true, mode: 0o600};

// A small JSON file, such as the settings.  Reads and writes are
// synchronous, because they are short and rare, and this way no write can be
// lost when the app quits or overtake another one.  Only write_later() is not.
export class JsonFile {
    readonly file_path: string;
    // Whether read() found a damaged file.  Then it either took everything from
    // the backup, or found nothing to use.
    damage: "none" | "restored" | "lost" = "none";
    readonly #backup_path: string;
    readonly #damaged_path: string;
    // A damaged file must not be replaced before there is a copy of it.
    #is_copy_needed = false;
    #later_value: Record<string, unknown> | undefined;
    #later_write: Promise<void> | undefined;
    #written_value: Record<string, unknown> | undefined;

    constructor(file_path: string) {
        this.file_path = file_path;
        this.#backup_path = `${file_path}.backup`;
        this.#damaged_path = `${file_path}.damaged`;
    }

    // Returns undefined if there is nothing to read.  A file that fails the
    // check counts as damaged.
    read(
        is_valid: (value: Record<string, unknown>) => boolean = () => true,
    ): Record<string, unknown> | undefined {
        this.damage = "none";
        const content = read_if_exists(this.file_path);
        if (content === undefined) {
            return undefined;
        }

        const value = parse_json_object(content);
        if (value !== undefined && is_valid(value)) {
            this.#write_backup(content);
            return value;
        }

        console.error(`${this.file_path} is damaged.  Keeping a copy in ${this.#damaged_path}.`);
        this.#is_copy_needed = true;
        try {
            this.#copy_damaged_file();
        } catch (error) {
            // The app can start without a copy, for example on a full disk.
            console.error(`Could not copy ${this.file_path}.`, error);
        }
        const backup_value = this.#read_backup();
        if (backup_value !== undefined && is_valid(backup_value)) {
            this.damage = "restored";
            return backup_value;
        }
        this.damage = "lost";
        return undefined;
    }

    write(value: Record<string, unknown>): void {
        this.#later_value = undefined;
        this.#written_value = undefined;
        this.#copy_damaged_file();
        fs.mkdirSync(path.dirname(this.file_path), {recursive: true});
        const content = to_text(value);
        write_in_one_step(this.file_path, content);
        this.damage = "none";
        this.#write_backup(content);
    }

    // For what the user must not wait for, because a slow disk can take seconds.
    // The app can quit before this is done.  Leaves the backup as it was.
    // Returns whether the file has this value, and nothing newer replaced it.
    async write_later(value: Record<string, unknown>): Promise<boolean> {
        this.#later_value = value;
        this.#later_write ??= this.#write_later_value();
        await this.#later_write;
        return this.#written_value === value;
    }

    async #write_later_value(): Promise<void> {
        while (this.#later_value !== undefined) {
            const value = this.#later_value;
            await this.#try_write(value);
            if (this.#later_value === value) {
                this.#later_value = undefined;
            }
        }
        this.#later_write = undefined;
    }

    async #try_write(value: Record<string, unknown>): Promise<void> {
        const temporary_path = `${this.file_path}.later`;
        try {
            await fs.promises.writeFile(temporary_path, to_text(value), WRITE_OPTIONS);
            // In the meantime, there may be something newer, also in the file.
            if (this.#later_value === value) {
                this.#copy_damaged_file();
                replace_file(temporary_path, this.file_path);
                this.#written_value = value;
                return;
            }
        } catch (error) {
            console.error(`Could not write ${this.file_path}.`, error);
        }
        try {
            // It can have something that the user has removed.
            await fs.promises.rm(temporary_path, {force: true});
        } catch (error) {
            console.error(`Could not delete ${temporary_path}.`, error);
        }
    }

    #copy_damaged_file(): void {
        if (this.#is_copy_needed) {
            fs.copyFileSync(this.file_path, this.#damaged_path);
            this.#is_copy_needed = false;
        }
    }

    #read_backup(): Record<string, unknown> | undefined {
        try {
            const content = read_if_exists(this.#backup_path);
            return content === undefined ? undefined : parse_json_object(content);
        } catch (error) {
            // The app can start without it, for example if it may not read it.
            console.error(`Could not read the backup of ${this.file_path}.`, error);
            return undefined;
        }
    }

    #write_backup(content: string): void {
        try {
            if (read_if_exists(this.#backup_path) !== content) {
                write_in_one_step(this.#backup_path, content);
            }
        } catch (error) {
            // The app can run without a backup, for example on a full disk.
            console.error(`Could not back up ${this.file_path}.`, error);
        }
    }
}

function to_text(value: Record<string, unknown>): string {
    return `${JSON.stringify(value, null, 4)}\n`;
}

// A crash, a power cut or a full disk leaves either the old content or the new
// content.
function write_in_one_step(file_path: string, content: string): void {
    const temporary_path = `${file_path}.new`;
    fs.writeFileSync(temporary_path, content, WRITE_OPTIONS);
    replace_file(temporary_path, file_path);
}

// Returns what to log.  A syntax error quotes the file, which can hold addresses
// or a password for a proxy.
export function describe_read_error(error: unknown): unknown {
    return error instanceof SyntaxError ? "It is not JSON." : error;
}

export function is_file_missing(error: unknown): boolean {
    return get_error_code(error) === "ENOENT";
}

function read_if_exists(file_path: string): string | undefined {
    try {
        return fs.readFileSync(file_path, "utf8");
    } catch (error) {
        if (is_file_missing(error)) {
            return undefined;
        }
        throw error;
    }
}

// Returns undefined for anything but an object, which every file holds.
function parse_json_object(content: string): Record<string, unknown> | undefined {
    try {
        return z.record(z.string(), z.unknown()).safeParse(JSON.parse(content)).data;
    } catch {
        return undefined;
    }
}
