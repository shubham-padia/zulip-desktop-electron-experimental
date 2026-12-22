// Collects the strings that users can see in translations/en.json, where Weblate
// finds the strings to translate.
//
//   node tools/extract-strings.ts            # update the file
//   node tools/extract-strings.ts --check    # fail if it is out of date

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import ts from "typescript";

const root = path.join(import.meta.dirname, "..");
const output_path = path.join(root, "translations/en.json");

function strings_in(file_path: string): string[] {
    const source = ts.createSourceFile(
        file_path,
        fs.readFileSync(file_path, "utf8"),
        ts.ScriptTarget.Latest,
    );
    const strings: string[] = [];
    function visit(node: ts.Node): void {
        if (
            ts.isPropertyAssignment(node) &&
            ts.isIdentifier(node.name) &&
            node.name.text === "defaultMessage" &&
            ts.isStringLiteralLike(node.initializer)
        ) {
            strings.push(node.initializer.text);
        }
        ts.forEachChild(node, visit);
    }
    visit(source);
    return strings;
}

const strings = fs
    .globSync("src/**/*.ts", {cwd: root})
    .flatMap((file_path) => strings_in(path.join(root, file_path)));
const sorted_strings = [...new Set(strings)].toSorted((a, b) => a.localeCompare(b, "en"));
const content = `${JSON.stringify(
    Object.fromEntries(sorted_strings.map((string) => [string, string])),
    null,
    4,
)}\n`;

if (!process.argv.includes("--check")) {
    fs.writeFileSync(output_path, content);
} else if (fs.readFileSync(output_path, "utf8") !== content) {
    console.error("translations/en.json is out of date.  Run `node tools/extract-strings.ts`.");
    process.exitCode = 1;
}
