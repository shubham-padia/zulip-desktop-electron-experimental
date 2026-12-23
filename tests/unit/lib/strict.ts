import assert from "node:assert/strict";
import {afterEach, beforeEach} from "node:test";
import {inspect} from "node:util";

// `node --run test` loads this before each file with tests.  zulip/zulip has the
// same two checks in its node tests.

type Replacement = {name: string; call_count: () => number};

let unexpected_messages: string[] = [];
let replacements: Replacement[] = [];

function report_message(...values: unknown[]): void {
    unexpected_messages.push(values.map((value) => inspect(value)).join(" "));
}
console.error = report_message;
console.warn = report_message;

beforeEach((t) => {
    assert.ok("mock" in t);
    unexpected_messages = [];
    replacements = [];
    const {mock} = t;
    const replace_method = mock.method.bind(mock);
    Reflect.set(mock, "method", (...values: Parameters<typeof replace_method>) => {
        const replacement = replace_method(...values);
        replacements.push({
            name: String(values[1]),
            call_count: () => replacement.mock.callCount(),
        });
        return replacement;
    });
});

afterEach(() => {
    // A test that expects an error replaces console.error() itself.
    assert.deepEqual(
        unexpected_messages,
        [],
        "The app logged an error that the test did not expect.",
    );
    const unused = replacements.filter(({call_count}) => call_count() === 0);
    assert.deepEqual(
        unused.map(({name}) => name),
        [],
        "The test replaced a function that nothing called.",
    );
});
