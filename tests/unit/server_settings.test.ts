import assert from "node:assert/strict";
import {once} from "node:events";
import {test} from "node:test";

import {
    type ServerSettingsResult,
    fetch_server_settings,
    parse_invitation,
    parse_organization_address,
} from "../../src/main/server_settings.ts";

test("understands addresses the way people type them", () => {
    const origins = {
        "chat.zulip.org": "https://chat.zulip.org",
        "  Chat.Zulip.org/#narrow/is/starred ": "https://chat.zulip.org",
        "http://zulip.example.com:9991/login": "http://zulip.example.com:9991",
        "zulip.example.com:8443": "https://zulip.example.com:8443",
        "localhost:9991": "http://localhost:9991",
        "https://localhost": "https://localhost",
        "localhost.example.com": "https://localhost.example.com",
        " Your-Org1 ": "https://your-org1.zulipchat.com",
        localhost: "http://localhost",
        "https://zulip": "https://zulip",
        "https//chat.zulip.org": "https://chat.zulip.org",
        "https:/chat.zulip.org/login/": "https://chat.zulip.org",
        "HTTP//zulip.example.com": "http://zulip.example.com",
        "https.example.com": "https://https.example.com",
    };
    for (const [address, origin] of Object.entries(origins)) {
        assert.equal(parse_organization_address(address), origin);
    }
    for (const address of [
        "",
        "two words",
        "file:///etc/passwd",
        "ftp://example.com",
        "iago@example.com",
        "https://iago:secret@zulip.example.com",
    ]) {
        assert.equal(parse_organization_address(address), undefined, address);
    }
});

test("finds the invitation in an address", () => {
    const url = "https://example.zulipchat.com";
    const key = "abcdefghijklmnopqrstu234";
    const invitations = {
        [`${url}/join/${key}/`]: `${url}/join/${key}/`,
        [` example.zulipchat.com/join/${key} `]: `${url}/join/${key}`,
        [`${url}/accounts/do_confirm/${key}`]: `${url}/accounts/do_confirm/${key}`,
        [`${url}/join/${"0a".repeat(20)}/`]: `${url}/join/${"0a".repeat(20)}/`,
        [`${url}/join/${key}/?next=/logout#narrow`]: `${url}/join/${key}/`,
    };
    for (const [address, invitation] of Object.entries(invitations)) {
        assert.equal(parse_invitation(address, url), invitation);
    }
    for (const address of [
        "",
        "example",
        url,
        `${url}/join/`,
        `${url}/join/short/`,
        `${url}/join/${key}/more/`,
        `${url}/join/${key}/../../logout/`,
        `${url}/join/%61${key.slice(1)}/`,
        `${url}/other/join/${key}/`,
        `${url}/accounts/deactivate/${key}`,
        // Another organization has to answer for its own invitations.
        `https://other.zulipchat.com/join/${key}/`,
        `http://example.zulipchat.com/join/${key}/`,
        `${url}:8443/join/${key}/`,
    ]) {
        assert.equal(parse_invitation(address, url), undefined, address);
    }
});

const response = {
    realm_url: "https://chat.example.com",
    realm_uri: "https://chat.example.com",
    realm_name: "Example",
    realm_icon: "/user_avatars/2/realm/icon.png?version=1",
    zulip_version: "12.0",
    zulip_feature_level: 400,
};

async function fetch_response(body: unknown, status = 200): Promise<ServerSettingsResult> {
    return fetch_server_settings(async () => Response.json(body, {status}), "https://example.com");
}

test("reads the settings of a server", async () => {
    const server_settings = {
        url: "https://chat.example.com",
        name: "Example",
        icon_url: "https://chat.example.com/user_avatars/2/realm/icon.png?version=1",
        server_version: "12.0",
        feature_level: 400,
    };
    assert.deepEqual(await fetch_response(response), {status: "ok", server_settings});

    const {realm_url: _, zulip_version: _1, zulip_feature_level: _2, ...old_response} = response;
    assert.deepEqual(await fetch_response(old_response), {
        status: "ok",
        server_settings: {...server_settings, server_version: "unknown", feature_level: 0},
    });
});

test("reports each kind of failure", async () => {
    const {realm_name: _, ...response_without_organization} = response;
    assert.deepEqual(await fetch_response(response_without_organization), {status: "not_zulip"});
    assert.deepEqual(await fetch_response({...response, realm_uri: "file:///etc"}), {
        status: "not_zulip",
    });
    assert.deepEqual(await fetch_response(response, 502), {
        status: "server_error",
        http_status: 502,
    });

    const fetch_nothing = async (): Promise<Response> => new Response(null, {status: 204});
    assert.deepEqual(await fetch_server_settings(fetch_nothing, "https://example.com"), {
        status: "not_zulip",
    });

    const fetch_page = async (): Promise<Response> => new Response("<html>");
    assert.deepEqual(await fetch_server_settings(fetch_page, "https://example.com"), {
        status: "not_zulip",
    });

    const fail = async (): Promise<Response> => {
        throw new Error("net::ERR_FAILED");
    };
    assert.deepEqual(await fetch_server_settings(fail, "https://example.com"), {
        status: "unreachable",
        error: "Error: net::ERR_FAILED",
    });

    const distrust = async (): Promise<Response> => {
        throw new Error("net::ERR_CERT_DATE_INVALID");
    };
    assert.deepEqual(await fetch_server_settings(distrust, "https://example.com"), {
        status: "untrusted_certificate",
        error: "Error: net::ERR_CERT_DATE_INVALID",
    });
});

test("does not trust the addresses that a server sends", async () => {
    const result = await fetch_response({
        ...response,
        realm_url: "http://chat.example.com",
        realm_icon: "http://",
    });
    assert.ok(result.status === "ok");
    // The request used HTTPS.
    assert.equal(result.server_settings.url, "https://chat.example.com");
    assert.equal(result.server_settings.icon_url, null);
});

test("keeps the address of a server without https", async () => {
    const url = "http://localhost:9991";
    const result = await fetch_server_settings(
        async () => Response.json({...response, realm_url: url}),
        url,
    );
    assert.ok(result.status === "ok");
    assert.equal(result.server_settings.url, url);
});

test("stops waiting for an answer that nobody needs", async () => {
    const abort_controller = new AbortController();
    const result = fetch_server_settings(
        async (_url, {signal}) => {
            await once(signal!, "abort");
            throw new Error("The request was cancelled.");
        },
        "https://example.com",
        abort_controller.signal,
    );
    abort_controller.abort();
    assert.deepEqual(await result, {
        status: "unreachable",
        error: "Error: The request was cancelled.",
    });
});

test("only accepts the address of an icon on a server", async () => {
    const addresses = {
        "https://cdn.example.com/icon.png": "https://cdn.example.com/icon.png",
        "http://localhost:9991/icon.png": "http://localhost:9991/icon.png",
        "file:///etc/passwd": null,
        "ftp://example.com/icon.png": null,
        "data:image/png;base64,AAAA": null,
    };
    for (const [realm_icon, icon_url] of Object.entries(addresses)) {
        const result = await fetch_response({...response, realm_icon});
        assert.ok(result.status === "ok");
        assert.equal(result.server_settings.icon_url, icon_url);
    }
});

test("shortens a name that no Zulip server would allow", async () => {
    const fetch_page = async (): Promise<Response> =>
        Response.json({...response, realm_name: `${"a".repeat(99)}😀${"b".repeat(1000)}`});
    const result = await fetch_server_settings(fetch_page, "https://example.com");
    assert.ok(result.status === "ok");
    assert.equal(result.server_settings.name, "a".repeat(99));
});

const ZERO_WIDTH_NON_JOINER = "\u{200C}";
const PERSIAN_WORD = `می${ZERO_WIDTH_NON_JOINER}خواهم`;

test("a name is visible and does not change the text around it", async () => {
    const names = {
        "\u{202E}example\u{202C}": "example",
        "  Example ": "Example",
        مثال: "مثال",
        " \u{2066}\u{2069}": "chat.example.com",
        "One\u{2028}line\n": "Oneline",
        "\u{200B}": "chat.example.com",
        "\u{3164} \u{FEFF}": "chat.example.com",
        [PERSIAN_WORD]: PERSIAN_WORD,
    };
    for (const [realm_name, name] of Object.entries(names)) {
        const result = await fetch_response({...response, realm_name});
        assert.ok(result.status === "ok");
        assert.equal(result.server_settings.name, name);
    }

    const versions = {"3.4\u{202E}\n": "3.4", "\u{200B}": "unknown"};
    for (const [zulip_version, version] of Object.entries(versions)) {
        const result = await fetch_response({...response, zulip_version});
        assert.ok(result.status === "ok");
        assert.equal(result.server_settings.server_version, version);
    }
});

test("stops reading an answer that is too large", async () => {
    let chunks_left = 100;
    let is_cancelled = false;
    const large_body = new ReadableStream({
        pull(controller) {
            controller.enqueue(new Uint8Array(100_000));
            chunks_left -= 1;
            if (chunks_left === 0) {
                controller.close();
            }
        },
        cancel() {
            is_cancelled = true;
        },
    });
    const result = await fetch_server_settings(
        async () => new Response(large_body),
        "https://example.com",
    );
    assert.deepEqual(result, {status: "not_zulip"});
    assert.equal(is_cancelled, true);
});
