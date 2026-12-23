import fs from "node:fs";
import path from "node:path";

import {expect} from "@playwright/test";

// Each entry starts with the time and the level.  Only its last lines can be
// something else, for example a stack trace.
const START_OF_ENTRY = /^(?=\d{4}-\d{2}-\d{2}T\S+Z [A-Z]+ )/m;
const PROBLEM = /^\S+ (?:ERROR|WARN) /;

// What the app also logs while everything works as it should.
const HARMLESS_PROBLEMS = [
    // Electron adds this to each page that cannot load, which the app handles.
    /electron: Failed to load URL: /,
    // Whether the app has the icon before a test breaks the server depends on
    // the speed of the computer.
    /^\S+ ERROR Could not save the icon of an organization\. Error: (?:net::|Got 5)/,
];

// Reads in the log file what went wrong in the app, so that a test fails if it
// did not expect that, or if what it expected never happened.  The app also
// writes the problems of the shell there.
export class AppErrors {
    readonly #directory: string;
    readonly #expected_messages: string[] = [];

    constructor(user_data_directory: string) {
        this.#directory = path.join(user_data_directory, "state/logs");
    }

    // The app may log the message several times.
    expect(message: string): void {
        this.#expected_messages.push(message);
    }

    check_expected(): void {
        for (const message of this.#expected_messages) {
            expect(this.#read(), "errors in the log file").toContainEqual(
                expect.stringContaining(message),
            );
        }
    }

    check_unexpected(): void {
        const unexpected_errors = this.#read().filter((error) =>
            this.#expected_messages.every((message) => !error.includes(message)),
        );
        expect(unexpected_errors, "errors that the test did not expect").toEqual([]);
    }

    #read(): string[] {
        return ["zulip.previous.log", "zulip.log"]
            .map((name) => path.join(this.#directory, name))
            .filter((file_path) => fs.existsSync(file_path))
            .flatMap((file_path) => fs.readFileSync(file_path, "utf8").split(START_OF_ENTRY))
            .filter(
                (entry) =>
                    PROBLEM.test(entry) &&
                    HARMLESS_PROBLEMS.every((problem) => !problem.test(entry)),
            );
    }
}
