import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import {write_log_file} from "../../src/main/log_file.ts";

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
    write_log_file(directory, first_console);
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
    write_log_file(directory, second_console);
    second_console.warn("After a restart");
    assert.match(read("zulip.log"), /In a new file\n\S+Z WARN After a restart\n$/);
});

test("leaves out messages while there are too many", (t) => {
    const directory = make_temporary_directory(t);
    const log_console = make_console();
    t.mock.timers.enable({apis: ["Date"], now: 1_000_000});
    let now = 1000;
    t.mock.method(performance, "now", () => now);
    write_log_file(directory, log_console);
    for (let count = 0; count < 10_000; count += 1) {
        log_console.error("Again");
    }
    now += 60_000;
    // Someone has set the clock back.
    t.mock.timers.setTime(0);
    log_console.error("Later");
    const lines = fs.readFileSync(path.join(directory, "zulip.log"), "utf8").trim().split("\n");
    assert.equal(lines.length, 102);
    assert.match(lines[100]!, /Leaving out/);
    assert.match(lines[101]!, /Later/);
});
