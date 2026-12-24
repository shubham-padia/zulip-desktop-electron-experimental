import assert from "node:assert/strict";
import path from "node:path";
import {test} from "node:test";

import * as download_path from "../../src/main/download_path.ts";

test("adds a number before the extension when a name is taken", () => {
    const cases = [
        {file_name: "report.pdf", taken: [], expected: "report.pdf"},
        {file_name: "report.pdf", taken: ["report.pdf"], expected: "report (1).pdf"},
        {
            file_name: "report.pdf",
            taken: ["report.pdf", "report (1).pdf"],
            expected: "report (2).pdf",
        },
        {file_name: "logs.tar.gz", taken: ["logs.tar.gz"], expected: "logs (1).tar.gz"},
        {file_name: "notes.v2.pdf", taken: ["notes.v2.pdf"], expected: "notes.v2 (1).pdf"},
        {file_name: ".tar.gz", taken: [".tar.gz"], expected: ".tar (1).gz"},
        {file_name: "README", taken: ["README"], expected: "README (1)"},
        {file_name: ".profile", taken: [".profile"], expected: ".profile (1)"},
    ];
    for (const {file_name, taken, expected} of cases) {
        const taken_paths = new Set(taken.map((name) => path.join("downloads", name)));
        assert.equal(
            download_path.choose_download_path("downloads", file_name, (file_path) =>
                taken_paths.has(file_path),
            ),
            path.join("downloads", expected),
        );
    }
});

test("leaves room for the number in a long name", () => {
    const file_name = `${"é".repeat(125)}.pdf`;
    const file_path = download_path.choose_download_path(
        "downloads",
        file_name,
        (candidate) => path.basename(candidate) === file_name,
        "linux",
    );
    assert.equal(path.basename(file_path), `${"é".repeat(123)} (1).pdf`);
});

test("shortens a name that is too long for the disk", () => {
    const cases: {file_name: string; platform: NodeJS.Platform; expected: string}[] = [
        // Only Linux counts bytes.
        {
            file_name: `${"报".repeat(200)}.pdf`,
            platform: "linux",
            expected: `${"报".repeat(83)}.pdf`,
        },
        {
            file_name: `${"报".repeat(200)}.pdf`,
            platform: "darwin",
            expected: `${"报".repeat(200)}.pdf`,
        },
        {
            file_name: `${"报".repeat(300)}.pdf`,
            platform: "win32",
            expected: `${"报".repeat(251)}.pdf`,
        },
        // This has no extension.
        {
            file_name: `1. ${"报".repeat(88)}`,
            platform: "linux",
            expected: `1. ${"报".repeat(84)}`,
        },
        {
            file_name: `1. ${"报".repeat(300)}`,
            platform: "darwin",
            expected: `1. ${"报".repeat(252)}`,
        },
    ];
    for (const {file_name, platform, expected} of cases) {
        const file_path = download_path.choose_download_path(
            "downloads",
            file_name,
            () => false,
            platform,
        );
        assert.equal(path.basename(file_path), expected);
    }
});

test("knows which names can be the same file", () => {
    assert.equal(
        download_path.get_path_key("Café.txt".normalize("NFC")),
        download_path.get_path_key("café.TXT".normalize("NFD")),
    );
    assert.notEqual(download_path.get_path_key("a.txt"), download_path.get_path_key("b.txt"));
});
