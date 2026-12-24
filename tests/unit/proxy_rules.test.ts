import assert from "node:assert/strict";
import {test} from "node:test";

import {get_schemes_without_proxy} from "../../src/shared/proxy_rules.ts";

test("finds the addresses that proxy rules do not cover", () => {
    const rules = {
        "proxy.example.com:8080": [],
        "socks5://127.0.0.1:1080": [],
        "[::1]:8080": [],
        "first.example.com, second.example.com:80, direct://": [],
        "http=proxy.example.com;https=proxy.example.com:8080": [],
        " http = a.example.com ; https = b.example.com ": [],
        "http=proxy.example.com;socks=other.example.com": [],
        "http=proxy.example.com:8080": ["https"],
        "https=proxy.example.com:8080": ["http"],
        "http=proxy.example.com;HTTPS=proxy.example.com": ["https"],
        "SOCKS=proxy.example.com": ["https", "http"],
        "http=proxy.example.com;https=quic://proxy.example.com": ["https"],
        "htp=proxy.example.com": ["https", "http"],
        "https=a.example.com https=b.example.com": ["https", "http"],
        "proxy example.com": ["https", "http"],
        "proxy.example.com:808080": ["https", "http"],
        "ftp://proxy.example.com": ["https", "http"],
        "direct://": ["https", "http"],
        ";": ["https", "http"],
        "": ["https", "http"],
    };
    for (const [text, schemes] of Object.entries(rules)) {
        assert.deepEqual(get_schemes_without_proxy(text), schemes, text);
    }
});
