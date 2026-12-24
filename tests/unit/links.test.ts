import assert from "node:assert/strict";
import {test} from "node:test";

import * as links from "../../src/main/links.ts";

const organization_url = "https://chat.example.com";

test("keeps an organization's page in its own site", () => {
    const actions = {
        "https://chat.example.com/login/": "open_here",
        "https://example.com/": "open_in_browser",
        "http://chat.example.com/": "open_in_browser",
        "https://chat.example.com.evil.example/": "open_in_browser",
        "https://chat.example.com@evil.example/": "open_in_browser",
        "vscode://file/etc/passwd": "open_in_browser",
        "data:text/html,hello": "open_in_browser",
    };
    for (const [target_url, action] of Object.entries(actions)) {
        const current_url = "https://chat.example.com/#narrow/is/dm";
        assert.equal(
            links.get_action_for_navigation({organization_url, current_url, target_url}),
            action,
            target_url,
        );
    }
});

test("lets the user finish a login on another site", () => {
    const current_url = "https://login.example.com/start";
    const actions = {
        "https://login.example.com/password": "open_here",
        "https://second-factor.example.net/": "open_here",
        "https://chat.example.com/": "open_here",
        "vscode://file/etc/passwd": "open_in_browser",
    };
    for (const [target_url, action] of Object.entries(actions)) {
        assert.equal(
            links.get_action_for_navigation({organization_url, current_url, target_url}),
            action,
            target_url,
        );
    }
});

test("only downloads the organization's own uploaded files", () => {
    const own_page = `${organization_url}/#narrow/is/dm`;
    const upload = `${organization_url}/user_uploads/2/ab/report.pdf`;
    const cases = [
        {current_url: own_page, target_url: upload, action: "download"},
        {current_url: "https://login.example.com/", target_url: upload, action: "open_in_browser"},
        {
            current_url: own_page,
            target_url: "https://other.example.com/user_uploads/report.pdf",
            action: "open_in_browser",
        },
        {
            current_url: own_page,
            target_url: `${organization_url}/help/?next=/user_uploads/`,
            action: "open_in_browser",
        },
        {
            current_url: own_page,
            target_url: `${organization_url}/user_uploads/../accounts/deactivate`,
            action: "open_in_browser",
        },
    ];
    for (const {current_url, target_url, action} of cases) {
        assert.equal(
            links.get_action_for_new_window({organization_url, current_url, target_url}),
            action,
            target_url,
        );
    }
});

test("knows the links that only the page itself can open", () => {
    const cases = {
        "https://example.com/": true,
        "mailto:someone@example.com": true,
        "vscode://file/etc/passwd": true,
        "about:blank": false,
        "blob:https://chat.example.com/0b9cd6e8": false,
        "data:text/html,hello": false,
        "": false,
    };
    for (const [link, is_expected] of Object.entries(cases)) {
        assert.equal(links.can_open_elsewhere(link), is_expected, link);
    }
});

test("recognizes links to a view of the web app", () => {
    const cases = {
        "https://chat.example.com/#narrow/channel/1-general/near/5": true,
        "https://CHAT.example.com:443/#inbox": true,
        "https://chat.example.com/": false,
        "https://chat.example.com/#": false,
        "https://chat.example.com/?#inbox": false,
        "https://chat.example.com/?reload#inbox": false,
        "https://chat.example.com/help/#section": false,
        "https://chat.example.com/user_uploads/2/ab/report.pdf#page=2": false,
        "http://chat.example.com/#inbox": false,
        "https://user:password@chat.example.com/#inbox": false,
        "https://chat.example.com.evil.example/#inbox": false,
        "vscode://chat.example.com/#inbox": false,
    };
    for (const [link, is_expected] of Object.entries(cases)) {
        assert.equal(links.is_web_app_link(organization_url, link), is_expected, link);
    }
});

test("knows the pages where people log in", () => {
    const pages = {
        "/": false,
        "/#narrow/is/starred": false,
        "/help/login/": false,
        "/login/": true,
        "/accounts/login/?next=/": true,
        "/accounts/password/reset/": true,
        "/join/abcdefghijklmnopqrstu234/": true,
        "/register/": true,
        // An organization can log people in on another site.
        "https://login.example.org/": true,
    };
    for (const [address, is_expected] of Object.entries(pages)) {
        const page_url = new URL(address, organization_url).href;
        assert.equal(links.is_login_page({organization_url, page_url}), is_expected, page_url);
    }
});

test("tells which pages an invitation can replace", () => {
    const pages = {
        "https://chat.example.com/login/": true,
        "https://chat.example.com/login/?next=/#narrow/is/dm": true,
        "https://chat.example.com/register/": true,
        "https://chat.example.com/accounts/send_confirm/?email=new@example.com": true,
        "https://chat.example.com/accounts/do_confirm/abcdefghijklmnopqrstu234": true,
        "https://chat.example.com/join/abcdefghijklmnopqrstu234/": true,
        "https://chat.example.com/": false,
        "https://chat.example.com/#login/": false,
        "https://chat.example.com/accounts/register/": false,
        "https://chat.example.com/accounts/password/reset/": false,
        "https://login.example.com/login/": false,
        "": false,
    };
    for (const [page_url, is_expected] of Object.entries(pages)) {
        assert.equal(
            links.has_nothing_to_lose({organization_url, page_url}),
            is_expected,
            page_url,
        );
    }
});

test("recognizes the link that the login page opens by itself", () => {
    const login_page = `${organization_url}/accounts/login/social/google`;
    const cases = {
        [`${login_page}?desktop_flow_otp=0a`]: true,
        [`${login_page}?next=/&desktop_flow_otp=0a`]: true,
        [`${login_page}?next=desktop_flow_otp`]: false,
        "https://evil.example/?desktop_flow_otp=0a": false,
    };
    for (const [target_url, is_expected] of Object.entries(cases)) {
        assert.equal(
            links.is_browser_login_link({organization_url, current_url: login_page, target_url}),
            is_expected,
            target_url,
        );
    }
    assert.equal(
        links.is_browser_login_link({
            organization_url,
            current_url: "https://evil.example/",
            target_url: `${login_page}?desktop_flow_otp=0a`,
        }),
        false,
    );
});

test("a copied email address is only the address", () => {
    assert.equal(
        links.get_email_address("mailto:a%2Bb@example.com?subject=Hello"),
        "a+b@example.com",
    );
    for (const address of [
        "%zz@example.com",
        "a%0Ab@example.com",
        "a%0Db@example.com",
        "a%1Bb@example.com",
        "a%7Fb@example.com",
    ]) {
        assert.equal(links.get_email_address(`mailto:${address}`), address);
    }
    assert.equal(links.get_email_address("https://example.com/mailto:a@example.com"), null);
});

test("an upload can come from another address, but not from the login page", () => {
    const upload_url = "https://chat.example.com/user_uploads/2/ab/report.pdf";
    const login_url = "https://chat.example.com/login/?next=/user_uploads/2/ab/report.pdf";
    const other_site = "https://login.example/";
    for (const [next_urls, expected] of [
        [[], false],
        [["https://chat.example.com/user_uploads/temporary/ab/report.pdf"], false],
        [["https://storage.example/ab/report.pdf"], false],
        [["https://chat.example.com/storage/ab/login/report.pdf"], false],
        [[login_url], true],
        [["https://chat.example.com/accounts/login/sso/", other_site], true],
        // The other site still knew the user.
        [[login_url, other_site, upload_url], false],
        [[login_url, other_site, upload_url, "https://storage.example/ab/report.pdf"], false],
    ] as const) {
        assert.equal(
            links.leads_from_upload_to_login(organization_url, [upload_url, ...next_urls]),
            expected,
            next_urls.join(" "),
        );
    }
    assert.equal(links.leads_from_upload_to_login(organization_url, [login_url]), false);
});

test("the name of a file in an address is readable and safe", () => {
    const names = {
        "a%20b.txt?key=1": "a b.txt",
        "%D7%A9.txt": "ש.txt",
        "%E2%80%AEfdp.exe": "_fdp.exe",
        "a%0Ab.txt": "a_b.txt",
        "50%.txt": "50%.txt",
    };
    for (const [end, name] of Object.entries(names)) {
        assert.equal(
            links.get_file_name_from_url(`https://chat.example.com/user_uploads/2/${end}`),
            name,
        );
    }
});
