// Prints the release notes for a tag, such as v6.0.1, and fails if the tag
// does not match the version of the app.
//
//     node tools/release-notes.ts TAG

import fs from "node:fs";
import path from "node:path";

// The release workflow runs this without installing the dependencies.
import package_json from "../package.json" with {type: "json"};

const CHANGELOG_PATH = path.join(import.meta.dirname, "../changelog.md");

// Each version has a heading such as "### v6.0.1 --2027-01-31".
export function find_release_notes(changelog: string, tag: string): string {
    const section = changelog
        .split(/^(?=### )/m)
        .find((candidate) => candidate.startsWith(`### ${tag} --`));
    if (section !== undefined && !/ --\d{4}-\d{2}-\d{2}$/.test(section.split("\n", 1)[0]!)) {
        throw new Error(`changelog.md has no release date for ${tag}.`);
    }
    const notes = section?.slice(section.indexOf("\n")).trim() ?? "";
    if (notes === "") {
        throw new Error(`changelog.md has no notes for ${tag}.`);
    }
    return notes;
}

function main(): void {
    const tag = process.argv[2] ?? "";
    const {version} = package_json;
    if (tag !== `v${version}`) {
        throw new Error(`The tag is "${tag}", but package.json has version ${version}.`);
    }
    console.log(find_release_notes(fs.readFileSync(CHANGELOG_PATH, "utf8"), tag));
}

if (process.argv[1] === import.meta.filename) {
    main();
}
