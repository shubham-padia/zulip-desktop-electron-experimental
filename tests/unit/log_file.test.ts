import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import * as log_file from "../../src/main/log_file.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

type LogConsole = Pick<Console, "error" | "log" | "warn">;

function make_console(show: (...values: unknown[]) => void = () => undefined): LogConsole {
    return {error: show, log: show, warn: show};
}

test("writes a log file, and starts a new one when it is large", (t) => {
    const directory = path.join(make_temporary_directory(t), "logs");
    const read = (name: string): string => fs.readFileSync(path.join(directory, name), "utf8");
    const shown: unknown[][] = [];

    const first_console = make_console((...values) => {
        shown.push(values);
    });
    log_file.write_log_file(directory, first_console);
    first_console.error("It failed:", {status: 500});
    first_console.log("x".repeat(1_000_000));
    assert.match(read("zulip.log"), /^\S+Z ERROR It failed: \{ status: 500 \}\n\S+Z LOG x/);
    assert.deepEqual(shown[0], ["It failed:", {status: 500}]);
    if (process.platform !== "win32") {
        assert.match(fs.statSync(path.join(directory, "zulip.log")).mode.toString(8), /600$/);
    }

    first_console.warn("In a new file");
    assert.match(read("zulip.log"), /^\S+Z WARN In a new file\n$/);
    assert.match(read("zulip.previous.log"), /It failed/);

    const second_console = make_console();
    log_file.write_log_file(directory, second_console);
    second_console.warn("After a restart");
    assert.match(read("zulip.log"), /In a new file\n\S+Z WARN After a restart\n$/);
});

test("starts a new file also if an earlier run filled the last one", (t) => {
    const directory = make_temporary_directory(t);
    fs.writeFileSync(path.join(directory, "zulip.log"), "earlier run\n".repeat(100_000));
    const log_console = make_console();
    log_file.write_log_file(directory, log_console);
    log_console.warn("First");
    log_console.warn("Second");
    assert.match(
        fs.readFileSync(path.join(directory, "zulip.log"), "utf8"),
        /^\S+Z WARN First\n\S+Z WARN Second\n$/,
    );
});

test("the app goes on if it cannot save a log", (t) => {
    const log_error = t.mock.method(console, "error", () => undefined);
    const directory = path.join(make_temporary_directory(t), "logs");
    // A file is in the way of the folder.
    fs.writeFileSync(directory, "");
    const shown: unknown[] = [];
    const log_console = make_console((value) => {
        shown.push(value);
    });
    log_file.write_log_file(directory, log_console);
    assert.equal(log_error.mock.callCount(), 1);
    log_console.warn("Still here");
    assert.deepEqual(shown, ["Still here"]);
});

test("leaves out messages while there are too many", (t) => {
    const directory = make_temporary_directory(t);
    const log_console = make_console();
    t.mock.timers.enable({apis: ["Date"], now: 1_000_000});
    let now = 1000;
    t.mock.method(performance, "now", () => now);
    log_file.write_log_file(directory, log_console);
    function log_too_much(): void {
        for (let count = 0; count < 10_000; count += 1) {
            log_console.error("Again");
        }
    }
    log_too_much();
    now += 60_000;
    // Someone has set the clock back.
    t.mock.timers.setTime(0);
    log_console.error("Later");
    log_too_much();
    const lines = fs.readFileSync(path.join(directory, "zulip.log"), "utf8").trim().split("\n");
    assert.equal(lines.length, 202);
    assert.match(lines[100]!, /Leaving out/);
    assert.match(lines[101]!, /Later/);
    assert.match(lines[201]!, /Leaving out/);
});
