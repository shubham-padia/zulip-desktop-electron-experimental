import assert from "node:assert/strict";
import dns from "node:dns";
import {afterEach, beforeEach} from "node:test";
import {inspect} from "node:util";

// `node --run test` loads this before each file with tests.  The tests of
// zulip/zulip have the same checks.

type Replacement = {name: string; call_count: () => number};

let unexpected_messages: string[] = [];
let replacements: Replacement[] = [];
let hostnames: string[] = [];

function report_message(...values: unknown[]): void {
    unexpected_messages.push(values.map((value) => inspect(value)).join(" "));
}
console.error = report_message;
console.warn = report_message;

// All connections to a name use this.
const original_lookup = dns.lookup;
Reflect.set(dns, "lookup", (...values: Parameters<typeof original_lookup>) => {
    const [hostname] = values;
    if (hostname !== "localhost") {
        hostnames.push(hostname);
        throw new Error(`A test cannot connect to ${hostname}.`);
    }
    original_lookup(...values);
});

beforeEach((t) => {
    assert.ok("mock" in t);
    unexpected_messages = [];
    replacements = [];
    hostnames = [];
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
    assert.deepEqual(hostnames, [], "The test used the internet.");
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
