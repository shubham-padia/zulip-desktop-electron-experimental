import {crc32, deflateRawSync} from "node:zlib";

type ZipEntry = {name: string; content: Buffer};

const FILE_SIGNATURE = build_signature(0x04_03_4b_50);
const DIRECTORY_SIGNATURE = build_signature(0x02_01_4b_50);
const END_SIGNATURE = build_signature(0x06_05_4b_50);
const VERSION = 20;
const NAMES_ARE_UTF8 = 0x08_00;
const DEFLATE = 8;
// The first day that the format can express, 1 January 1980.
const DATE = 0x00_21;

// Makes a zip file.  See https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT.
export function make_zip(entries: readonly ZipEntry[]): Buffer {
    const files: Buffer[] = [];
    const directory: Buffer[] = [];
    let offset = 0;
    for (const {name, content} of entries) {
        const name_bytes = Buffer.from(name);
        const compressed = deflateRawSync(content);
        // The same fields come before the file and in the directory at the end.
        const fields = Buffer.alloc(26);
        fields.writeUInt16LE(VERSION, 0);
        fields.writeUInt16LE(NAMES_ARE_UTF8, 2);
        fields.writeUInt16LE(DEFLATE, 4);
        fields.writeUInt16LE(DATE, 8);
        fields.writeUInt32LE(crc32(content), 10);
        fields.writeUInt32LE(compressed.length, 14);
        fields.writeUInt32LE(content.length, 18);
        fields.writeUInt16LE(name_bytes.length, 22);
        const file = Buffer.concat([FILE_SIGNATURE, fields, name_bytes, compressed]);
        files.push(file);

        const made_by = Buffer.alloc(2);
        made_by.writeUInt16LE(VERSION);
        const location = Buffer.alloc(14);
        location.writeUInt32LE(offset, 10);
        directory.push(Buffer.concat([DIRECTORY_SIGNATURE, made_by, fields, location, name_bytes]));
        offset += file.length;
    }
    const end = Buffer.alloc(18);
    end.writeUInt16LE(entries.length, 4);
    end.writeUInt16LE(entries.length, 6);
    end.writeUInt32LE(Buffer.concat(directory).length, 8);
    end.writeUInt32LE(offset, 12);
    return Buffer.concat([...files, ...directory, END_SIGNATURE, end]);
}

function build_signature(value: number): Buffer {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
}
