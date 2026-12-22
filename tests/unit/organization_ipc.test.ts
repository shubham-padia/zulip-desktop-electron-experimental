import assert from "node:assert/strict";
import {test} from "node:test";

import {type User, page_message_schemas} from "../../src/shared/organization_ipc.ts";

const ADA = {
    full_name: "Ada",
    delivery_email: "ada@example.com",
    email: "user1@example.com",
};

function parse_user(user: unknown): User | undefined {
    return page_message_schemas.user.safeParse(user).data;
}

test("uses the email address that the user knows", () => {
    assert.deepEqual(parse_user(ADA), {full_name: "Ada", email: "ada@example.com"});
    for (const delivery_email of [null, undefined, " "]) {
        assert.equal(parse_user({...ADA, delivery_email})?.email, "user1@example.com");
    }
});

test("the name of a user cannot change the text around it", () => {
    const END_OF_ISOLATION = "\u{2069}";
    const full_name = `Ada${END_OF_ISOLATION})?\n\nYour session has expired.`;
    assert.equal(parse_user({...ADA, full_name})?.full_name, "Ada)?Your session has expired.");
    assert.equal(
        parse_user({...ADA, delivery_email: "ada\n@example.com"})?.email,
        "ada@example.com",
    );
    assert.equal(parse_user({...ADA, full_name: "a".repeat(1000)})?.full_name.length, 100);
});

test("shows the email address of a user whose name is invisible", () => {
    const ZERO_WIDTH_SPACE = "\u{200B}";
    const user = parse_user({...ADA, full_name: ` ${ZERO_WIDTH_SPACE}`});
    assert.equal(user?.full_name, "ada@example.com");
});

test("ignores a user without a name or an email address", () => {
    assert.equal(parse_user({...ADA, delivery_email: "", email: ""}), undefined);
    assert.equal(parse_user({email: "user1@example.com"}), undefined);
    assert.equal(parse_user(null), undefined);
});
