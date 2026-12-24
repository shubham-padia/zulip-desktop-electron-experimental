import path from "node:path";

// The limit of the usual file systems.  Linux counts bytes, and the others count
// characters.
const MAX_NAME_LENGTH = 255;

// In bytes.  The end of a longer name is no extension, as in "1. Introduction".
const MAX_EXTENSION_LENGTH = 20;

// Returns a path in `directory` that is not taken.  Like browsers, shortens the
// name of the file or adds a number to it if it has to.
export function choose_download_path(
    directory: string,
    file_name: string,
    is_taken: (file_path: string) => boolean,
    platform = process.platform,
): string {
    const {name, extension} = split_name(file_name);
    const length = platform === "linux" ? get_byte_length : get_character_count;
    const path_with_end = (end: string): string =>
        path.join(directory, shorten_file_name(name, MAX_NAME_LENGTH - length(end), length) + end);
    let file_path = path_with_end(extension);
    for (let number = 1; is_taken(file_path); number += 1) {
        file_path = path_with_end(` (${number})${extension}`);
    }
    return file_path;
}

// Programs know a compressed archive only by both ends of its name.
function split_name(file_name: string): {name: string; extension: string} {
    const {name, ext} = path.parse(file_name);
    if (get_byte_length(ext) > MAX_EXTENSION_LENGTH) {
        return {name: file_name, extension: ""};
    }
    const inner_extension = /(?<=.)\.tar$/i.exec(name)?.[0] ?? "";
    return {
        name: name.slice(0, name.length - inner_extension.length),
        extension: inner_extension + ext,
    };
}

// Paths with the same key can be the same file.  macOS and Windows ignore the
// case of names, and macOS also ignores how accents are encoded.
export function get_path_key(file_path: string): string {
    return file_path.normalize("NFC").toLowerCase();
}

function shorten_file_name(
    name: string,
    max_length: number,
    length: (text: string) => number,
): string {
    let short_name = "";
    for (const character of name) {
        if (length(short_name + character) > max_length) {
            break;
        }
        short_name += character;
    }
    return short_name;
}

function get_byte_length(text: string): number {
    return Buffer.byteLength(text);
}

function get_character_count(text: string): number {
    return text.length;
}
