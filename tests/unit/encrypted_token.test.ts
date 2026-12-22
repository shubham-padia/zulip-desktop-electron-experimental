import assert from "node:assert/strict";
import crypto from "node:crypto";
import {test} from "node:test";

import {decrypt_token} from "../../src/main/encrypted_token.ts";
import {encrypt_token} from "../lib/encrypt_token.ts";

test("reads only a token that was encrypted with the key", () => {
    const key = crypto.randomBytes(32);
    const encrypted_token = encrypt_token(key, "login-token");
    assert.equal(decrypt_token(key, encrypted_token), "login-token");

    assert.equal(decrypt_token(crypto.randomBytes(32), encrypted_token), undefined);
    for (const text of ["", "correct horse battery staple", encrypted_token.slice(2)]) {
        assert.equal(decrypt_token(key, text), undefined);
    }
});
