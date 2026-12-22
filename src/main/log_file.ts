import fs from "node:fs";
import path from "node:path";
import {formatWithOptions} from "node:util";

import type {WebContents} from "electron/main";

const MAX_SIZE = 1_000_000;

// The app logs far less than this when nothing is wrong.
const MAX_LINES = 100;
const INTERVAL_MILLISECONDS = 60_000;

type LogConsole = Pick<Console, "error" | "log" | "warn">;

// Starts a new file when the current one is large, and keeps the previous one.
class LogFile {
    readonly #directory: string;
    readonly #file_path: string;
    #size = 0;

    constructor(directory: string) {
        this.#directory = directory;
        this.#file_path = path.join(directory, "zulip.log");
        try {
            fs.mkdirSync(directory, {recursive: true});
            this.#size = fs.statSync(this.#file_path, {throwIfNoEntry: false})?.size ?? 0;
        } catch (error) {
            console.error("Could not prepare the log file.", error);
        }
    }

    write_line(level: string, text: string): void {
        const line = `${new Date().toISOString()} ${level.toUpperCase()} ${text}\n`;
        try {
            if (this.#size > MAX_SIZE) {
                fs.renameSync(this.#file_path, path.join(this.#directory, "zulip.previous.log"));
                this.#size = 0;
            }
            fs.appendFileSync(this.#file_path, line, {mode: 0o600});
            this.#size += Buffer.byteLength(line);
        } catch {
            // The disk may be full.  Reporting that would come back here.
        }
    }
}

// A page can cause messages without end, for example by opening links.  They
// would push everything else out of the file, and keep the app busy.
class LineLimiter {
    #line_count = 0;
    // Like performance.now(), because someone can change the clock.
    #started_at = 0;

    // Returns how many lines were left before this one.
    take_line(): number {
        const now = performance.now();
        if (now - this.#started_at >= INTERVAL_MILLISECONDS) {
            this.#started_at = now;
            this.#line_count = 0;
        }
        const lines_left = MAX_LINES - this.#line_count;
        this.#line_count = Math.min(this.#line_count + 1, MAX_LINES);
        return lines_left;
    }
}

// Also writes everything that the app logs to a file, where people can find it
// when they report a problem.
export function write_log_file(directory: string, log_console: LogConsole = console): void {
    const file = new LogFile(directory);
    const limiter = new LineLimiter();
    for (const level of ["error", "log", "warn"] as const) {
        const write_to_console = log_console[level].bind(log_console);
        log_console[level] = (...values: unknown[]) => {
            const lines_left = limiter.take_line();
            if (lines_left === 0) {
                return;
            }
            write_to_console(...values);
            file.write_line(level, formatWithOptions({colors: false}, ...values));
            if (lines_left === 1) {
                file.write_line("warn", "Leaving out what the app logs in the next minute.");
            }
        };
    }
}

// Logs what goes wrong in the shell.  Never use this for the page of an
// organization, whose messages can have private content.
export function log_shell_problems(shell: WebContents): void {
    shell.on("console-message", ({level, message, sourceId: source, lineNumber: line}) => {
        if (level === "warning" || level === "error") {
            console.error(`The shell reported at ${source}:${line}: ${message}`);
        }
    });
}
