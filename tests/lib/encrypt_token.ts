import crypto from "node:crypto";

// Does the same as finish_desktop_flow in zerver/views/auth.py on the server.
export function encrypt_token(key: Uint8Array, token: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
    return Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString("hex");
}
