// Prints the marks that are wrong on the published releases, as arguments for
// "gh release edit".  Reads the output of this command:
//
//     gh release list --exclude-drafts --json=tagName,isPrerelease,isLatest

import {text} from "node:stream/consumers";

export type Release = {tagName: string; isPrerelease: boolean; isLatest: boolean};

export function find_wrong_marks(releases: Release[]): string[] {
    const wrong_marks: string[] = [];
    const unmarked_betas = releases.filter(
        ({tagName, isPrerelease}) => is_beta(tagName) && !isPrerelease,
    );
    for (const {tagName} of unmarked_betas) {
        wrong_marks.push(`${tagName} --prerelease`);
    }
    // A stable version that somebody marked as a pre-release stays as it is,
    // because that is a way to hold it back.
    const [newest] = releases
        .filter(({tagName, isPrerelease}) => is_stable(tagName) && !isPrerelease)
        .toSorted((a, b) => compare_versions(b.tagName, a.tagName));
    if (newest !== undefined && !newest.isLatest) {
        wrong_marks.push(`${newest.tagName} --latest`);
    }
    return wrong_marks;
}

function is_beta(tag: string): boolean {
    return /^v\d+\.\d+\.\d+-/.test(tag);
}

function is_stable(tag: string): boolean {
    return /^v\d+\.\d+\.\d+$/.test(tag);
}

function compare_versions(a: string, b: string): number {
    return a.localeCompare(b, "en", {numeric: true});
}

async function main(): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- gh prints exactly these fields.
    const releases: Release[] = JSON.parse(await text(process.stdin));
    for (const mark of find_wrong_marks(releases)) {
        console.log(mark);
    }
}

if (process.argv[1] === import.meta.filename) {
    await main();
}
