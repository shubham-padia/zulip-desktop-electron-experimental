import crypto from "node:crypto";

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

// Decrypts what the browser copies to the clipboard after a login there: the
// IV, the ciphertext and the tag in hexadecimal.
//
// Returns undefined for anything that was not encrypted with this key.  So
// this reveals nothing else that the user has copied, no matter which key the
// page chooses.
export function decrypt_token(key: Uint8Array, clipboard_text: string): string | undefined {
    const data = Buffer.from(clipboard_text, "hex");
    if (data.length <= IV_LENGTH + AUTH_TAG_LENGTH) {
        return undefined;
    }
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, data.subarray(0, IV_LENGTH), {
        authTagLength: AUTH_TAG_LENGTH,
    });
    decipher.setAuthTag(data.subarray(-AUTH_TAG_LENGTH));
    try {
        return (
            decipher.update(data.subarray(IV_LENGTH, -AUTH_TAG_LENGTH), undefined, "utf8") +
            decipher.final("utf8")
        );
    } catch {
        return undefined;
    }
}
